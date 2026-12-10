import type { Prisma } from "@prisma/client";
import { prisma, prismaBrut } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/session";
import { inventorier, ouIdentite, RELATIONS, type Inventaire } from "@/lib/suppression/lot";
import { ENTITE_DU_MODELE, nomDe, REFERENTS } from "@/lib/suppression/branches";
import { journaliserGeste } from "./journal";
import { infoModele, MODELES_TRACE } from "./modeles";
import { annulerGeste } from "./annulation";
import { gestesACloreApresPurge, naissancesDeRecette } from "./agir-comme-liste";
import {
  aTenterApres, apresLeCurseur, cleCible, curseurDe, curseurDePurge, issueDesDependants, MODELES_LAISSES, ORIGINE_PURGE, ordreDePurge,
  raisonDeLaisser, regrouper, type CibleDePurge, type Dependant,
} from "./recette-a-defaire";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * PURGER TOUTE LA RECETTE — le moteur (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde rien »).
 * La règle et l'ordre sont dans `recette-a-defaire.ts` (pur) ; ici, ce qui lit et écrit :
 *
 *   1. LES CIBLES (`lireLaRecette`) — chaque fiche MÉTIER née en « Agir comme » encore là (sa première création au journal est
 *      un geste « Agir comme ») ; les écritures « à récupérer » qui compensent un paiement né de la recette ; les rectificatifs
 *      qu'une annulation a envoyés pour une notification née de la recette ; les entrées de corbeille d'une fiche née de la
 *      recette ; les notifications dont le lien ne mène plus qu'à une fiche de la recette disparue.
 *   2. LE PLAN d'une cible (`planifier`) — l'inventaire de la corbeille (`inventorier` : branches en cascade, couples type/
 *      identifiant, pièces jointes, commentaires), puis trois questions : le journal sait-il TOUT rendre ? une branche est-elle
 *      antérieure à la recette ? qui, DEHORS, y renvoie ? Une autre fiche de la recette : la cible ATTEND (la vague suivante la
 *      reprend). Une fiche réelle : la cible est GARDÉE, et la phrase dit laquelle.
 *   3. LA PURGE (`executer`) — sous un geste JOURNALISÉ (origine `purge-recette`), ligne par ligne, les enfants d'abord, sur le
 *      client qui capture : chaque ligne laisse au journal sa valeur AVANT. Rétablir la tranche (`retablirLaPurge`) les recrée,
 *      parents d'abord, avec leurs identifiants. Les index dérivés (texte du Drive, bibliothèque, connaissances) partent hors
 *      journal : ils se recalculent depuis le document — comme le fait déjà « Défaire la recette ».
 *   4. LA CLÔTURE (`cloreLaRecette`) — chaque geste encore ouvert est annulé en LAISSANT ce que la purge a réglé ou que le
 *      système tient (`raisonDeLaisser`) : seules les fiches réelles que le test avait touchées sont remises, jamais écrasées.
 *
 * Rien ici n'efface le journal « Agir comme » ni l'audit : ils restent, clos, pour l'histoire.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Delegue = {
  findMany: (a: unknown) => Promise<Record<string, unknown>[]>;
  updateMany: (a: unknown) => Promise<{ count: number }>;
  deleteMany: (a: unknown) => Promise<{ count: number }>;
  count: (a: unknown) => Promise<number>;
};
const delegue = (client: unknown, modele: string): Delegue | undefined => {
  const info = infoModele(modele);
  return info ? (client as Record<string, Delegue | undefined>)[info.delegue] : undefined;
};

/**
 * LES INDEX DÉRIVÉS — recalculés depuis le document qu'ils indexent, jamais une cible, et retirés HORS journal avant lui :
 * la bibliothèque tient à sa pièce par une clé qui n'est pas un identifiant (la capture la compterait « en cascade », et le
 * rétablissement de la pièce serait refusé).
 */
const DERIVES: ReadonlySet<string> = new Set(["DriveTextIndex", "EntityMention", "BibliothequeFiche", "BibliothequePassage", "KnowledgeItem", "KnowledgeChunk"]);

/** Jamais une cible : le système, les caches, les compteurs (un numéro reste consommé), les traces, les index dérivés. */
const JAMAIS_CIBLE: string[] = [...new Set([...MODELES_LAISSES, ...MODELES_TRACE, ...DERIVES])];

/** Ce qu'un lien SetNull ou texte depuis une ligne du système ou une trace devient n'arrête pas la purge (`planifier`). */
const LIEN_TOLERE = (modele: string) => MODELES_LAISSES.has(modele) || MODELES_TRACE.has(modele) || DERIVES.has(modele);

const PAR_ENFANT = new Map<string, typeof RELATIONS[number][]>();
for (const r of RELATIONS) PAR_ENFANT.set(r.enfant, [...(PAR_ENFANT.get(r.enfant) ?? []), r]);
/** Les cascades que le schéma porte par l'IDENTIFIANT (l'inventaire les suit) — les autres se vérifient à part. */
const CASCADES_SUIVIES = new Set(RELATIONS.filter((r) => r.action === "Cascade").map((r) => `${r.enfant}.${r.champ}`));

const tranches = <T,>(xs: readonly T[], n = 1000): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const separer = (cle: string): [string, string] => { const i = cle.indexOf(":"); return [cle.slice(0, i), cle.slice(i + 1)]; };
const jour = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Africa/Algiers" });

export interface EtatDeLaRecette {
  /** Dans l'ordre de la purge (`ordreDePurge`). */
  cibles: CibleDePurge[];
  /** Les fiches MÉTIER nées en « Agir comme », encore là ou non (`Modele:id`). */
  nees: Set<string>;
  /** Le premier geste « Agir comme » : rien d'antérieur n'est de la recette. `null` : aucune recette. */
  debut: Date | null;
}

/** Le DÉBUT de la recette : le premier geste fait en « Agir comme » — rien d'antérieur n'en est. `null` : aucune recette. */
export async function debutDeLaRecette(): Promise<Date | null> {
  const premier = await prismaBrut.assistantGesteJournal.findFirst({ where: { parVueExacteId: { not: null } }, orderBy: { creeLe: "asc" }, select: { creeLe: true } });
  return premier?.creeLe ?? null;
}

/**
 * LES FICHES NÉES DE LA RECETTE (`Modele:id` → leur naissance) — celles dont la première création au journal est un geste
 * « Agir comme » ; et celles CRÉÉES par un geste journalisé que l'un de ces Super Admins a fait DE SON COMPTE pendant la
 * recette, quand ce geste ne touche QUE la recette (09/12/2026, lu sur la base : la pièce juridique d'un poste de test, dont
 * la `sourceId` est le poste ; le règlement d'un ordre de test). Un tel geste « tient » à la recette s'il modifie ou supprime
 * des fiches de la recette, et elles seules, ou si une ligne qu'il crée en désigne une. Un geste qui touche aussi une fiche
 * réelle (la décision d'une vraie validation) n'en est jamais : ce qu'il a créé reste. Plusieurs passes : la facture créée
 * après la pièce juridique la désigne.
 */
export async function neesDeLaRecette(): Promise<{ nees: Map<string, Date>; debut: Date | null }> {
  const debut = await debutDeLaRecette();
  if (!debut) return { nees: new Map(), debut: null };
  const modeles = (await prismaBrut.assistantEffet.findMany({
    where: {
      type: "ECRITURE", operation: "CREATE", enregistrementId: { not: null }, modele: { notIn: JAMAIS_CIBLE },
      geste: { parVueExacteId: { not: null }, origine: { notIn: ["annulation", ORIGINE_PURGE] } },
    },
    distinct: ["modele"], select: { modele: true },
  })).map((m) => m.modele).filter((m): m is string => Boolean(m));
  const nees = new Map<string, Date>();
  if (modeles.length) for (const [k, n] of await naissancesDeRecette(modeles)) nees.set(k, n.creeLe);

  const auteurs = (await prismaBrut.assistantGesteJournal.findMany({
    where: { parVueExacteId: { not: null } }, distinct: ["parVueExacteId"], select: { parVueExacteId: true },
  })).map((a) => a.parVueExacteId).filter((id): id is string => Boolean(id));
  const directs = auteurs.length ? await prismaBrut.assistantGesteJournal.findMany({
    where: { parVueExacteId: null, principalId: { in: auteurs }, creeLe: { gte: debut }, origine: { notIn: ["annulation", ORIGINE_PURGE] } },
    orderBy: { creeLe: "asc" },
    select: { creeLe: true, effets: { where: { type: "ECRITURE", modele: { notIn: JAMAIS_CIBLE } }, select: { operation: true, modele: true, enregistrementId: true, apres: true } } },
  }) : [];
  for (let passe = 0; passe < 6; passe++) {
    const ids = new Set([...nees.keys()].map((k) => separer(k)[1]));
    let ajout = false;
    for (const g of directs) {
      const touchees = g.effets.filter((e) => (e.operation === "UPDATE" || e.operation === "DELETE") && e.enregistrementId);
      if (touchees.some((e) => !ids.has(e.enregistrementId!))) continue;
      const designe = (e: (typeof g.effets)[number]) => e.operation === "CREATE" && e.apres && typeof e.apres === "object"
        && Object.entries(e.apres as Record<string, unknown>).some(([c, v]) => c !== "id" && typeof v === "string" && ids.has(v));
      if (!touchees.length && !g.effets.some(designe)) continue;
      for (const e of g.effets) {
        if (e.operation !== "CREATE" || !e.modele || !e.enregistrementId) continue;
        const k = cleCible(e.modele, e.enregistrementId);
        if (!nees.has(k)) { nees.set(k, g.creeLe); ajout = true; }
      }
    }
    if (!ajout) break;
  }
  return { nees, debut };
}

/** LES CIBLES DE LA PURGE — voir l'en-tête (1). Recalculées à chaque tranche : ce qui est parti n'y est plus. */
export async function lireLaRecette(): Promise<EtatDeLaRecette> {
  const { nees: naissances, debut } = await neesDeLaRecette();
  if (!debut) return { cibles: [], nees: new Set(), debut: null };
  const nees = new Set<string>(naissances.keys());
  const cibles: CibleDePurge[] = [];

  // Les fiches nées encore là.
  const parModele = new Map<string, string[]>();
  for (const k of nees) { const [m, id] = separer(k); parModele.set(m, [...(parModele.get(m) ?? []), id]); }
  const vivantes = new Set<string>();
  for (const [modele, ids] of parModele) {
    const info = infoModele(modele);
    const d = delegue(prismaBrut, modele);
    if (!info?.cle || !d) continue;
    for (const lot of tranches(ids)) {
      for (const r of await d.findMany({ where: { [info.cle]: { in: lot } }, select: { [info.cle]: true } })) {
        const id = String(r[info.cle]);
        vivantes.add(cleCible(modele, id));
        cibles.push({ modele, id, nature: "NEE", creeLe: naissances.get(cleCible(modele, id))! });
      }
    }
  }
  const idsNees = [...nees].map((k) => separer(k)[1]);

  // Les écritures « à récupérer » (et leurs contre-passations) qui compensent un paiement né de la recette.
  let frontiere = parModele.get("FinanceTransaction") ?? [];
  const vues = new Set(frontiere);
  while (frontiere.length) {
    const suivante: string[] = [];
    for (const lot of tranches(frontiere)) {
      for (const c of await prismaBrut.financeTransaction.findMany({ where: { compensationDeId: { in: lot } }, select: { id: true, createdAt: true } })) {
        if (vues.has(c.id)) continue;
        vues.add(c.id);
        suivante.push(c.id);
        cibles.push({ modele: "FinanceTransaction", id: c.id, nature: "COMPENSATION", creeLe: c.createdAt });
      }
    }
    frontiere = suivante;
  }

  // Les rectificatifs d'une notification née de la recette (même destinataire, « Rectificatif — » suivi de son titre).
  const attendus = new Set<string>();
  for (const lot of tranches(parModele.get("Notification") ?? [])) {
    const creations = await prismaBrut.assistantEffet.findMany({
      where: { type: "ECRITURE", operation: "CREATE", modele: "Notification", enregistrementId: { in: lot } }, select: { apres: true },
    });
    for (const e of creations) {
      const a = e.apres as { userId?: unknown; title?: unknown } | null;
      if (a?.userId && a.title != null) attendus.add(`${String(a.userId)}|${`Rectificatif — ${String(a.title)}`.slice(0, 300)}`);
    }
  }
  if (attendus.size) {
    const rectificatifs = await prismaBrut.notification.findMany({
      where: { title: { startsWith: "Rectificatif — " }, createdAt: { gte: debut } }, select: { id: true, userId: true, title: true, createdAt: true },
    });
    for (const n of rectificatifs) if (attendus.has(`${n.userId}|${n.title}`)) cibles.push({ modele: "Notification", id: n.id, nature: "RECTIFICATIF", creeLe: n.createdAt });
  }

  // Les entrées de corbeille d'une fiche née de la recette.
  for (const lot of tranches(idsNees)) {
    for (const r of await prismaBrut.deletedRecord.findMany({ where: { sourceId: { in: lot } }, select: { id: true, deletedAt: true } })) {
      cibles.push({ modele: "DeletedRecord", id: r.id, nature: "CORBEILLE", creeLe: r.deletedAt });
    }
  }

  // Les notifications dont le lien ne mène plus qu'à une fiche de la recette disparue.
  const disparues = new Set([...nees].filter((k) => !vivantes.has(k)).map((k) => separer(k)[1]));
  if (disparues.size) {
    let apres: string | null = null;
    for (;;) {
      const page: { id: string; link: string | null; createdAt: Date }[] = await prismaBrut.notification.findMany({
        where: { createdAt: { gte: debut }, link: { not: null } }, select: { id: true, link: true, createdAt: true },
        orderBy: { id: "asc" }, take: 5000, ...(apres ? { cursor: { id: apres }, skip: 1 } : {}),
      });
      for (const n of page) {
        if ((n.link?.match(/c[a-z0-9]{20,32}/g) ?? []).some((x) => disparues.has(x))) cibles.push({ modele: "Notification", id: n.id, nature: "NOTIFICATION", creeLe: n.createdAt });
      }
      if (page.length < 5000) break;
      apres = page[page.length - 1]!.id;
    }
  }
  return { cibles: ordreDePurge(cibles), nees, debut };
}

export interface Ligne { modele: string; id: string; donnees: Record<string, unknown> }
type LienExterne = Inventaire["liensExternes"][number];

export type Plan =
  | { issue: "PURGER"; lignes: Ligne[]; aVider: LienExterne[]; noeuds: string[]; pieces: string[]; ids: string[]; faits: string[] }
  | { issue: "DEJA" }
  | { issue: "ATTEND" | "GARDEE"; raison: string };

export interface ContexteDePurge {
  /** Toutes les cibles de la vague (`Modele:id`). */
  cibles: ReadonlySet<string>;
  /** Les fiches nées de la recette (`Modele:id`). */
  nees: ReadonlySet<string>;
  debut: Date;
}

const garder = (raison: string): Plan => ({ issue: "GARDEE", raison });

const EMPORTEES = REFERENTS.filter((r) => r.conduite === "EMPORTEE");

/**
 * LA LIGNE N'EXISTE QUE PAR LE LOT — une branche en cascade d'une ligne du lot, ou un dossier qui DÉSIGNE une ligne du lot par
 * son couple type/identifiant (l'ordre de dépense, la validation, la demande au secrétariat NÉS d'une fiche de test, même
 * quand une personne réelle les a faits). Ce qu'une ligne du lot désigne, elle, n'en dépend pas.
 */
export function dependDuLot(l: Ligne, cles: ReadonlySet<string>, parId: ReadonlyMap<string, Ligne>): boolean {
  const enCascade = (PAR_ENFANT.get(l.modele) ?? []).some((r) => {
    const v = l.donnees[r.champ];
    return r.action === "Cascade" && typeof v === "string" && cles.has(cleCible(r.parent, v));
  });
  if (enCascade) return true;
  return EMPORTEES.some((ref) => {
    if (ref.modele !== l.modele) return false;
    const type = l.donnees[ref.champType];
    const id = l.donnees[ref.champId];
    const cible = typeof id === "string" ? parId.get(id) : undefined;
    return Boolean(cible && cible !== l && typeof type === "string" && ENTITE_DU_MODELE[cible.modele] === type);
  });
}

/** La ligne est RANGÉE dans une ligne du lot de son propre modèle (un arbre : le dossier dans son dossier parent). */
export function rangeeDansLeLot(l: Ligne, cles: ReadonlySet<string>): boolean {
  return (PAR_ENFANT.get(l.modele) ?? []).some((r) => {
    const v = l.donnees[r.champ];
    return r.parent === r.enfant && r.action === "Cascade" && typeof v === "string" && cles.has(cleCible(r.parent, v));
  });
}

/** « Ordre de dépense OD-2026-039 (cm…) » — avec son numéro (ou son nom) quand la ligne en porte un : la phrase doit se reconnaître. */
const designer = (l: Ligne): string => {
  const ref = ["reference", "numero", "number", "name", "title", "label"].map((c) => l.donnees[c]).find((v): v is string => typeof v === "string" && v.length > 0);
  return `${nomDe(l.modele)}${ref ? ` « ${ref.slice(0, 60)} »` : ""} (${l.id})`;
};

/**
 * LES ENFANTS D'ABORD — un ordre de suppression où toute ligne du lot qui en désigne une autre (quelle que soit la clé :
 * cascade, mise à vide, restriction) part AVANT elle. Le journal rétablit dans l'ordre inverse : parents d'abord. Une boucle
 * rend `null` — on ne devine pas un ordre qu'on ne saurait pas tenir.
 */
export function enfantsDabord(lignes: readonly Ligne[]): Ligne[] | null {
  const k = (l: Ligne) => cleCible(l.modele, l.id);
  const index = new Map(lignes.map((l) => [k(l), l]));
  const enfants = new Map<string, Set<string>>();
  const parents = new Map<string, Set<string>>();
  for (const l of lignes) {
    for (const r of PAR_ENFANT.get(l.modele) ?? []) {
      const v = l.donnees[r.champ];
      if (typeof v !== "string") continue;
      const p = cleCible(r.parent, v);
      if (p === k(l) || !index.has(p)) continue;
      enfants.set(p, (enfants.get(p) ?? new Set()).add(k(l)));
      parents.set(k(l), (parents.get(k(l)) ?? new Set()).add(p));
    }
  }
  const restants = new Map(lignes.map((l) => [k(l), enfants.get(k(l))?.size ?? 0]));
  const prets = lignes.filter((l) => restants.get(k(l)) === 0);
  const out: Ligne[] = [];
  while (prets.length) {
    const l = prets.shift()!;
    out.push(l);
    for (const p of parents.get(k(l)) ?? []) {
      const n = restants.get(p)! - 1;
      restants.set(p, n);
      if (n === 0) prets.push(index.get(p)!);
    }
  }
  return out.length === lignes.length ? out : null;
}

const dateDe = (row: Record<string, unknown>): Date | null => {
  const v = row.createdAt ?? row.creeLe;
  return v instanceof Date ? v : null;
};

/** LE PLAN D'UNE CIBLE — voir l'en-tête (2). Rien n'est écrit. */
export async function planifier(c: CibleDePurge, ctx: ContexteDePurge): Promise<Plan> {
  if (infoModele(c.modele)?.cle !== "id") return garder(`${nomDe(c.modele)} : sa clé n'est pas un identifiant simple, la purge ne sait pas la désigner`);
  const inv = await inventorier(c.modele, c.id, { faitsBloquent: false, recreer: false });
  if (!inv) return { issue: "DEJA" };
  const trop = inv.bloquants.find((b) => b.startsWith("plus de"));
  if (trop) return garder(trop);
  const tete = cleCible(c.modele, c.id);
  const vues = new Set<string>();
  const lignes: Ligne[] = [];
  for (const l of [
    ...inv.lignes,
    ...inv.documents.map((d) => ({ modele: "Document", id: String(d.id), donnees: d })),
    ...inv.commentaires.map((d) => ({ modele: "Comment", id: String(d.id), donnees: d })),
  ]) {
    if (vues.has(cleCible(l.modele, l.id))) continue;
    vues.add(cleCible(l.modele, l.id));
    lignes.push(l);
  }
  const journalisees = lignes.filter((l) => !DERIVES.has(l.modele));
  const parId = new Map(lignes.map((l) => [l.id, l]));

  // Ce que le journal ne sait pas rendre, ce qui est antérieur à la recette, et le DOSSIER RÉEL qu'un lien ferait suivre.
  for (const l of journalisees) {
    const info = infoModele(l.modele);
    const k = cleCible(l.modele, l.id);
    if (MODELES_TRACE.has(l.modele)) return garder(`elle emporterait ${designer(l)}, une trace que la purge ne retire jamais`);
    if (!info?.cle) return garder(`elle emporterait ${nomDe(l.modele)}, dont la clé n'est pas simple : le journal ne saurait pas le rendre`);
    if (info.octets.some((o) => l.donnees[o] != null)) return garder(`elle emporterait ${designer(l)}, qui porte un fichier que le journal ne recopie pas`);
    const nee = dateDe(l.donnees);
    if (k !== tete && nee && nee < ctx.debut) return garder(`elle emporterait ${designer(l)}, du ${jour(nee)} — antérieur(e) à la recette`);
    // L'inventaire fait aussi suivre ce qu'une ligne du lot DÉSIGNE (`LIENS_DIRECTS` : l'ordre de dépense d'un poste, le bon
    // de versement d'une déclaration). Ce qui n'est ni né de la recette, ni une cible, ni n'existe que PAR le lot (sa branche
    // en cascade, ou un dossier qui désigne une ligne du lot par son couple type/identifiant) est un dossier RÉEL qu'une fiche
    // de test désigne : on ne l'emporte jamais — la fiche est gardée, et la phrase le nomme.
    // Un ARBRE (dossier juridique, dossier du Drive) : ce qu'on y a RANGÉ depuis n'en dépend pas. Le dossier d'une vraie
    // demande, classé sous « Sponsorings / 2026 » que la recette avait créé (lu sur la base le 09/12 : SPO-2026-031,
    // AUT-2026-005), n'est jamais emporté avec lui : le dossier de la recette est gardé, et la phrase nomme ce qu'il range.
    if (k !== tete && !ctx.nees.has(k) && !ctx.cibles.has(k) && rangeeDansLeLot(l, vues)) {
      return garder(`elle emporterait ${designer(l)}, rangé(e) dedans sans être né(e) de la recette`);
    }
    if (k !== tete && !ctx.nees.has(k) && !ctx.cibles.has(k) && l.modele !== "Document" && l.modele !== "Comment" && !dependDuLot(l, vues, parId)) {
      return garder(`elle emporterait ${designer(l)}, un dossier réel qu'elle désigne`);
    }
    // Une cascade que l'inventaire ne suit pas (une clé qui n'est pas l'identifiant) : la capture la compterait, et le
    // rétablissement de la ligne serait refusé.
    for (const cas of info.cascades) {
      if (CASCADES_SUIVIES.has(`${cas.modele}.${cas.champ}`) || DERIVES.has(cas.modele)) continue;
      const n = await delegue(prismaBrut, cas.modele)?.count({ where: { [cas.champ]: String(l.donnees[info.cle]) } }) ?? 0;
      if (n) return garder(`${n} ${nomDe(cas.modele)} tiennent à ${nomDe(l.modele)} (${l.id}) en cascade, hors du lot : le journal ne saurait pas les rendre`);
    }
  }

  // Qui, DEHORS, y renvoie : une mise à vide, un lien texte (l'inventaire), une restriction (ci-dessous).
  const dependants: Dependant[] = [];
  const aVider: LienExterne[] = [];
  for (const l of inv.liensExternes) {
    if (LIEN_TOLERE(l.modele)) continue;
    const id = String(l.cle.id ?? Object.values(l.cle).join("|"));
    const k = cleCible(l.modele, id);
    // Une AUTRE fiche de la recette qui y renvoie sans en dépendre : son lien se VIDE par le journal (il revient si l'on
    // rétablit la tranche), sans attendre qu'elle parte — deux fiches de test qui se désignent ne s'attendent plus sans fin.
    if (ctx.cibles.has(k)) { aVider.push(l); continue; }
    dependants.push({ cle: k, quoi: `${nomDe(l.modele)} (${id}) y renvoie par « ${l.champ} »` });
  }
  const idsParModele = new Map<string, string[]>();
  for (const l of lignes) idsParModele.set(l.modele, [...(idsParModele.get(l.modele) ?? []), l.id]);
  for (const [modele, ids] of idsParModele) {
    for (const r of RELATIONS) {
      if (r.parent !== modele || r.action !== "Restrict") continue;
      const info = infoModele(r.enfant);
      const d = delegue(prismaBrut, r.enfant);
      if (!d) continue;
      const rows = await d.findMany({ where: { [r.champ]: { in: ids } }, ...(info?.cle ? { select: { [info.cle]: true } } : { take: 1 }) });
      for (const row of rows) {
        const id = info?.cle ? String(row[info.cle]) : "?";
        if (vues.has(cleCible(r.enfant, id))) continue;
        dependants.push({ cle: cleCible(r.enfant, id), quoi: `${nomDe(r.enfant)} (${id}) en dépend par « ${r.champ} »` });
      }
    }
  }
  const { attend, garde } = issueDesDependants(dependants, ctx.cibles);
  if (garde.length) return garder(`une fiche hors de la recette en dépend — ${garde.slice(0, 3).join(" ; ")}${garde.length > 3 ? ` (et ${garde.length - 3} autre(s))` : ""}`);
  if (attend.length) return { issue: "ATTEND", raison: `attend que partent d'abord ${attend.length} autre(s) fiche(s) de la recette qui y renvoient` };

  const ordre = enfantsDabord(journalisees);
  if (!ordre) return garder("des éléments liés se désignent en boucle : le journal ne saurait pas dans quel ordre les rendre");
  return {
    issue: "PURGER", lignes: ordre, aVider, faits: inv.faits,
    noeuds: lignes.filter((l) => l.modele === "DriveNode").map((l) => l.id),
    pieces: lignes.filter((l) => l.modele === "Piece").map((l) => l.id),
    ids: lignes.map((l) => l.id),
  };
}

/** LA PURGE D'UN PLAN — voir l'en-tête (3). À appeler SOUS un geste journalisé : `prisma` y est le client qui capture. */
async function executer(p: Extract<Plan, { issue: "PURGER" }>): Promise<void> {
  const sansBloquer = () => undefined;
  if (p.noeuds.length) {
    await prismaBrut.driveTextIndex.deleteMany({ where: { nodeId: { in: p.noeuds } } }).catch(sansBloquer);
    await prismaBrut.entityMention.deleteMany({ where: { nodeId: { in: p.noeuds } } }).catch(sansBloquer);
  }
  if (p.pieces.length) {
    await prismaBrut.bibliothequePassage.deleteMany({ where: { pieceId: { in: p.pieces } } }).catch(sansBloquer);
    await prismaBrut.bibliothequeFiche.deleteMany({ where: { pieceId: { in: p.pieces } } }).catch(sansBloquer);
  }
  for (const lot of tranches(p.ids)) await prismaBrut.knowledgeItem.deleteMany({ where: { sourceId: { in: lot } } }).catch(sansBloquer);
  // Les liens qu'une autre fiche de la recette y porte : vidés par le client qui capture (la ligne qui porte encore CETTE
  // valeur seulement) — le journal garde leur valeur, rétablie avec la tranche.
  for (const lien of p.aVider) {
    const d = delegue(prisma, lien.modele);
    if (!d) throw new Error(`table inconnue : ${lien.modele}`);
    await d.updateMany({ where: { ...lien.cle, [lien.champ]: lien.valeur }, data: { [lien.champ]: null } });
  }
  for (const l of p.lignes) {
    const d = delegue(prisma, l.modele);
    if (!d) throw new Error(`table inconnue : ${l.modele}`);
    await d.deleteMany({ where: ouIdentite(l.modele, l.donnees) });
  }
}

export interface BilanDePurge {
  /** Fiches purgées (ou purgeables, en aperçu) dans cette tranche. */
  purgees: number;
  /** Lignes retirées (ou à retirer), branches comprises, par table lisible. */
  lignes: number;
  parTable: Record<string, number>;
  attente: string[];
  gardees: string[];
  faits: string[];
  echecs: string[];
  /** Où la tranche suivante reprend — `null` : la vague est allée au bout de la liste. */
  suite: string | null;
  /** Les cibles de la vague (à son début). */
  total: number;
}

/** Au-delà, un geste de purge se ferme et le suivant s'ouvre : un journal de taille raisonnable, qui se rétablit d'un clic. */
const LIGNES_PAR_GESTE = 400;

export type PlanAPurger = Extract<Plan, { issue: "PURGER" }>;
export const bilanVide = (total = 0): BilanDePurge => ({ purgees: 0, lignes: 0, parTable: {}, attente: [], gardees: [], faits: [], echecs: [], suite: null, total });
const nommer = (c: CibleDePurge) => `${nomDe(c.modele)} ${c.id}`;

/** Ce qu'une fiche purgée (ou purgeable, en aperçu) ajoute au bilan. */
function compter(bilan: BilanDePurge, p: PlanAPurger): void {
  bilan.purgees += 1;
  bilan.lignes += p.lignes.length;
  for (const l of p.lignes) bilan.parTable[nomDe(l.modele)] = (bilan.parTable[nomDe(l.modele)] ?? 0) + 1;
  bilan.faits.push(...p.faits);
}

/**
 * UN GESTE DE PURGE — ces fiches, sous un geste JOURNALISÉ (origine `purge-recette`) : chaque ligne laisse au journal sa valeur
 * AVANT, et « Rétablir la purge » la recrée. Une fiche qui échoue est dite (`echecs`) ; les autres partent.
 */
export async function purgerCesFiches(user: CurrentUser, lot: readonly { c: CibleDePurge; p: PlanAPurger }[], bilan: BilanDePurge): Promise<void> {
  if (!lot.length) return;
  const lignes = lot.reduce((n, x) => n + x.p.lignes.length, 0);
  await journaliserGeste(
    user,
    { origine: ORIGINE_PURGE, capaciteId: ORIGINE_PURGE, libelle: `Purge de la recette « Agir comme » — ${lot.length} fiche(s), ${lignes} ligne(s)`, parVueExacteId: null },
    async () => {
      let faites = 0;
      for (const { c, p } of lot) {
        try {
          await executer(p);
          compter(bilan, p);
          faites += 1;
        } catch (err) {
          bilan.echecs.push(`${nommer(c)} : ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`);
        }
      }
      return { ok: faites === lot.length, message: `${faites} fiche(s) purgée(s) sur ${lot.length}` };
    },
  );
}

/**
 * UNE TRANCHE DE PURGE — les cibles après `suite`, jusqu'à `fin`. `appliquer` faux : l'APERÇU, rien n'est écrit (une cible
 * qui attend une autre fiche de la recette y est dite « en attente » : la purge la prendra à la vague suivante).
 */
export async function purgerUneTranche(user: CurrentUser, o: { appliquer: boolean; suite: string | null; fin: number }): Promise<BilanDePurge> {
  const etat = await lireLaRecette();
  const bilan = bilanVide(etat.cibles.length);
  if (!etat.debut) return bilan;
  const ctx: ContexteDePurge = { cibles: new Set(etat.cibles.map((c) => cleCible(c.modele, c.id))), nees: etat.nees, debut: etat.debut };
  const aTenter = apresLeCurseur(etat.cibles, o.suite);
  let i = 0;
  let dernier: CibleDePurge | null = null;
  while (i < aTenter.length && Date.now() < o.fin) {
    const lot: { c: CibleDePurge; p: PlanAPurger }[] = [];
    let lignes = 0;
    while (i < aTenter.length && Date.now() < o.fin && lignes < LIGNES_PAR_GESTE) {
      const c = aTenter[i++]!;
      dernier = c;
      const p = await planifier(c, ctx).catch((err): Plan => garder(`l'inventaire a échoué (${err instanceof Error ? err.message.slice(0, 160) : String(err)})`));
      if (p.issue === "PURGER") { lot.push({ c, p }); lignes += p.lignes.length; }
      else if (p.issue === "ATTEND") bilan.attente.push(`${nommer(c)} : ${p.raison}`);
      else if (p.issue === "GARDEE") bilan.gardees.push(`${nommer(c)} : ${p.raison}`);
    }
    if (!o.appliquer) { for (const { p } of lot) compter(bilan, p); continue; }
    await purgerCesFiches(user, lot, bilan);
  }
  bilan.suite = dernier && dernier !== aTenter[aTenter.length - 1] ? curseurDePurge(dernier) : null;
  bilan.faits = regrouper(bilan.faits, 20);
  return bilan;
}

export interface BilanDeCloture {
  clos: number;
  refus: string[];
  restants: number;
  suite: string | null;
}

/**
 * LA CLÔTURE — voir l'en-tête (4). Chaque geste encore ouvert, du plus récent au plus ancien, est annulé en laissant ce que
 * `raisonDeLaisser` désigne. Un refus (une fiche réelle a changé depuis) laisse le geste ouvert, et la phrase le dit ;
 * `forcer` le referme quand même, la fiche réelle restant telle quelle.
 */
export async function cloreUneTranche(user: CurrentUser, o: { forcer: boolean; suite: string | null; fin: number }): Promise<BilanDeCloture> {
  const liste = await gestesACloreApresPurge();
  const aTenter = aTenterApres(liste, o.suite);
  if (!aTenter.length) return { clos: 0, refus: [], restants: liste.length, suite: null };
  const nees = new Set<string>((await neesDeLaRecette()).nees.keys());
  let clos = 0;
  let dernier: (typeof liste)[number] | null = null;
  const refus: string[] = [];
  for (const g of aTenter) {
    if (Date.now() > o.fin) break;
    dernier = g;
    const res = await annulerGeste(g.id, user, { laisser: (e) => raisonDeLaisser(e, { travailDeFond: g.travailDeFond, nees, forcer: o.forcer }) });
    if ("refus" in res) { refus.push(`« ${g.libelle} » (${g.creeLe.toISOString().slice(0, 16).replace("T", " ")} UTC) : ${res.refus}`); continue; }
    clos += 1;
    // Un geste du travail de fond porte des centaines d'effets « laissés » : le compte rendu gardé sur le geste n'en garde que
    // le début (la page « Agir comme » le relit à chaque affichage), le résumé dit le tout.
    if (res.details.length > 60) {
      await prismaBrut.assistantGesteJournal.update({
        where: { id: g.id },
        data: { annulation: { ...res, details: res.details.slice(0, 60), detailsTronques: res.details.length } as unknown as Prisma.InputJsonValue },
      }).catch(() => undefined);
    }
  }
  const suite = dernier && dernier !== aTenter[aTenter.length - 1] ? curseurDe(dernier) : null;
  return { clos, refus, restants: liste.length - clos, suite };
}

export interface BilanDeRetablissement {
  retablies: number;
  refus: string[];
  restantes: number;
}

/** RÉTABLIR LA PURGE — chaque tranche, de la plus récente à la plus ancienne, recrée ses lignes par le journal (parents d'abord). */
export async function retablirUneTranche(user: CurrentUser, o: { fin: number }): Promise<BilanDeRetablissement> {
  const tranchesDePurge = await prismaBrut.assistantGesteJournal.findMany({
    where: { origine: ORIGINE_PURGE, annuleLe: null }, orderBy: { creeLe: "desc" }, select: { id: true, libelle: true },
  });
  let retablies = 0;
  const refus: string[] = [];
  for (const t of tranchesDePurge) {
    if (Date.now() > o.fin) break;
    const res = await annulerGeste(t.id, user);
    if ("refus" in res) refus.push(`« ${t.libelle} » : ${res.refus}`);
    else retablies += 1;
  }
  return { retablies, refus, restantes: tranchesDePurge.length - retablies };
}
