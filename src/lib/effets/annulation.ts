import { Prisma } from "@prisma/client";
import { attendu, sansBloquer } from "@/lib/journal";
import type { CurrentUser } from "@/lib/session";
import { prismaBrut } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { notifyUser } from "@/lib/notify";
import { lienAdmis } from "@/lib/notifications/admission";
import { composer, type Changement, type EtatActuel } from "@/lib/annulation/plan";
import { classerGeste, natureDe as natureDuJournal, type NatureGeste } from "@/lib/annulation/reversibilite";
import { construireDiff, natureDe } from "./diff";
import { annulerEffetSortant } from "./fenetre";
import { etatDuGeste, sousGeste, type Capture, type EcritureCapturee, type EffetExterneCapture } from "./magasin";
import { journaliserGeste } from "./journal";
import { politiqueDe, type PolitiqueAnnulation } from "./politiques";
import { defaireEcritureTresorerie, gesteDePaiement, MODELES_ARGENT } from "./argent";
import { infoModele, MODELES_COMPTEURS, MODELES_JOURNAUX_ENVOI, MODELES_PIECES_NUMEROTEES, type InfoModele } from "./modeles";
import { cleDeValeur, memeValeur, serialiserLigne, valeurLisible } from "./valeurs";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * L'ANNULATION HONNÊTE D'UN GESTE DE L'ASSISTANT (J7, décision 0029) — sur le journal des effets.
 *
 * Pour chaque effet d'un geste, du plus récent au plus ancien, UNE des quatre issues, avec sa raison :
 *
 *   • ANNULÉ — l'effet est défait : un champ remis à sa valeur d'avant (invariant de `annulation/plan.ts` : SEULEMENT
 *     si la valeur actuelle est encore celle que le geste a écrite) ; une ligne créée retirée (intacte, et rien ne
 *     s'y est rattaché) ; une ligne supprimée recréée à l'identique, MÊME identifiant (rien n'avait suivi en cascade).
 *   • COMPENSÉ — l'effet ne se retire pas mais un geste inverse le neutralise (`annulation/reversibilite.ts`) : une
 *     ligne créée à laquelle on a touché depuis passe à son statut d'annulation, la trace reste.
 *   • IMPOSSIBLE — et POURQUOI : quelqu'un a changé la valeur depuis (son travail n'est jamais écrasé), un courriel
 *     est parti, une écriture en lot n'a pas d'identifiants… avec ce qu'on peut faire à la place.
 *   • SANS OBJET — l'effet n'existe déjà plus (retiré par ailleurs).
 *
 * ── LA COURSE, FERMÉE À L'ÉCRITURE ───────────────────────────────────────────────────────
 *
 * Le plan se compose sur l'état lu ; l'écriture se fait ligne par ligne dans une transaction qui VERROUILLE la ligne
 * (`FOR UPDATE`), la RELIT, et n'écrit que si chaque champ vaut encore ce que le geste y avait laissé. Une valeur
 * changée entre le plan et l'écriture sort en IMPOSSIBLE — jamais écrasée.
 *
 * ── QUI ──────────────────────────────────────────────────────────────────────────────────
 *
 * La personne au nom de qui le geste s'est fait (elle avait le droit de le faire, elle défait ses effets directs), ou
 * le Super Admin. Une annulation est elle-même un changement : elle va à l'audit, et le geste garde son compte rendu.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type IssueEffet = "ANNULE" | "COMPENSE" | "IMPOSSIBLE" | "SANS_OBJET";

export interface DetailEffet {
  effetId: string;
  issue: IssueEffet;
  /** La phrase de l'effet : « tâche « Stand » créée », « courriel à … ». */
  quoi: string;
  pourquoi: string;
  /** Ce qu'on peut faire à la place, quand c'est impossible. */
  aLaPlace?: string | null;
  /** Un effet SORTI de l'ERP (courriel, poussée, appel) — dit tel quel, il ne bloque pas un « tout ou rien » (K10c). */
  externe?: boolean;
  /** Défait EN PARTIE seulement (des champs changés depuis laissés tels quels) — bloque un « tout ou rien » (K10c). */
  partiel?: boolean;
}

export interface CompteRenduAnnulation {
  gesteId: string;
  libelle: string;
  details: DetailEffet[];
  compte: Record<IssueEffet, number>;
  /** VRAI seulement si tout ce qui pouvait l'être est défait ou compensé (et rien n'est impossible). */
  complet: boolean;
  resume: string;
  /** VRAI quand tout ce qui est DANS l'ERP est défait ou compensé — seuls des effets déjà sortis restent (K10c). */
  baseDefaite?: boolean;
  /** Le geste qui porte l'annulation elle-même (K10c) — ce que « rétablir » défait. */
  gesteAnnulationId?: string | null;
}

type Delegue = {
  findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
  count: (a: unknown) => Promise<number>;
  update: (a: unknown) => Promise<unknown>;
  delete: (a: unknown) => Promise<unknown>;
  create: (a: unknown) => Promise<unknown>;
};
export type Client = Record<string, unknown>;

/**
 * LE CLIENT QUI ÉCRIT L'ANNULATION (K10c) — celui du geste en cours : l'annulation s'exécute sous SON propre journal
 * (`annulerGeste`), ses écritures y entrent comme celles de n'importe quel geste, et « rétablir » les défait.
 */
const ecrivain = (): typeof prismaBrut => (etatDuGeste()?.client as typeof prismaBrut | null | undefined) ?? prismaBrut;

/**
 * CE QU'UNE ANNULATION LAISSE TEL QUEL (purge de recette, 09/12/2026) — rend la raison à dire, ou `null` : l'effet passe par
 * l'annulation ordinaire. Un effet laissé est « sans objet » et rien n'y est écrit ; le tout-ou-rien ne porte que sur les autres.
 * Sert la clôture des gestes de recette après la purge (`purge-de-recette.ts`) : le travail du système, les écritures SQL et
 * les fiches de la recette restent comme la purge les a laissées, seules les fiches RÉELLES sont remises.
 */
export type Laisser = (e: EffetLu) => string | null;

export interface EffetLu {
  id: string; ordre: number; type: string; modele: string | null; operation: string | null; enregistrementId: string | null;
  avant: unknown; apres: unknown; champs: string[]; cascade: number | null; nombre: number | null; imbriquee: boolean;
  acte: string | null; cible: string | null; apercu: string | null; effetSortantId?: string | null;
}

export const delegue = (c: Client, info: InfoModele) => c[info.delegue] as Delegue;
export const ligne = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Une valeur sérialisée, rendue au type de son champ pour l'écrire. `undefined` : elle ne se restaure pas. */
export function deserialiser(info: InfoModele, champ: string, v: unknown): unknown {
  const t = info.types.get(champ);
  if (!t) return undefined;
  const un = (x: unknown): unknown => {
    if (x === null) return null;
    if (x && typeof x === "object") {
      const o = x as Record<string, unknown>;
      if ("$date" in o) return o.$date === null ? null : new Date(String(o.$date));
      if ("$decimal" in o) return new Prisma.Decimal(String(o.$decimal));
      if ("$bigint" in o) return BigInt(String(o.$bigint));
      if ("$octets" in o) return undefined;
    }
    return x;
  };
  if (t.type === "Json") return v === null ? (t.obligatoire ? Prisma.JsonNull : Prisma.DbNull) : v;
  if (t.liste) return Array.isArray(v) ? v.map(un) : v;
  return un(v);
}

/** La ligne telle qu'elle est maintenant, sérialisée (scalaires sans octets) — `null` si elle n'existe plus. */
export async function lireActuelle(c: Client, info: InfoModele, id: string): Promise<Record<string, unknown> | null> {
  if (!info.cle) return null;
  const r = await delegue(c, info).findUnique({ where: { [info.cle]: id } }).catch(sansBloquer("effets.annulation.lecture", null));
  return serialiserLigne(r, new Set(info.scalaires));
}

/**
 * L'ÉCRITURE VERROUILLÉE — la ligne est verrouillée (`FOR UPDATE`), RELUE, et l'écriture n'a lieu que si `verifier`
 * accepte la relecture. Rend `false` si la ligne a bougé entre le plan et l'écriture (ou si la base refuse).
 */
export async function ecrireVerrouille(
  info: InfoModele, id: string, verifier: (relue: Record<string, unknown> | null) => boolean, ecrire: (t: Client) => Promise<unknown>,
): Promise<boolean> {
  return (ecrivain().$transaction(async (tx) => {
    const t = tx as unknown as Client;
    await verrouiller(t, info, id);
    if (!verifier(await lireActuelle(t, info, id))) return false;
    await ecrire(t);
    return true;
  }) as Promise<boolean>).catch(attendu("la ligne a bougé sous le verrou, ou une contrainte a refusé : rien n'est écrit", false));
}

async function verrouiller(tx: Client, info: InfoModele, id: string): Promise<void> {
  const t = tx as { $executeRawUnsafe: (q: string, ...v: unknown[]) => Promise<number> };
  await t.$executeRawUnsafe(`SELECT 1 FROM "${info.table.replace(/"/g, "")}" WHERE "${(info.cleColonne ?? "id").replace(/"/g, "")}" = $1 FOR UPDATE`, id);
}

/** Les lignes qui POINTENT vers celle-ci (hors celles créées par le même geste, défaites avant elle). */
async function rattaches(c: Client, info: InfoModele, id: string, ignorer: ReadonlySet<string>, remis: ReadonlySet<string> = new Set()): Promise<{ n: number; quoi: string[] }> {
  let n = 0;
  const quoi: string[] = [];
  for (const e of info.enfants) {
    const d = c[e.delegue] as Delegue | undefined;
    const enfant = infoModele(e.modele);
    if (!d || !enfant?.cle) continue;
    // K10b : une ligne EXISTANTE que le même geste avait rattachée (son lien posé par une modification), et dont cette
    // annulation remet le lien — elle ne compte pas, même à blanc (le plan ne l'a pas encore écrit).
    const exclus = [...ignorer, ...[...remis].filter((r) => r.startsWith(`${e.modele}#`) && r.endsWith(`#${e.champ}`)).map((r) => r.split("#")[1]!)];
    const k = await d.count({ where: { [e.champ]: id, ...(exclus.length ? { NOT: { [enfant.cle]: { in: exclus } } } : {}) } }).catch(sansBloquer("effets.annulation.rattaches", 0));
    if (k) { n += k; quoi.push(`${k} ${natureDe(e.modele)}`); }
  }
  return { n, quoi };
}

const OCTETS = new Set(["FileBlob", "FileBlobChunk", "StoredFile"]);
/** Des statuts d'AFFICHAGE dont les mots (« SUBMITTED ») ressemblent à un dépôt sans en être un (K10a). */
const STATUTS_AFFICHES: ReadonlySet<string> = new Set(["RegulatoryProduct.externalStatus"]);

const ACTE_NATURE: Readonly<Record<string, NatureGeste>> = {
  COURRIEL: "MESSAGE_ENVOYE", NOTIFICATION_PUSH: "MESSAGE_ENVOYE", INVITATION_AGENDA: "MESSAGE_ENVOYE", PAIEMENT: "PAIEMENT_EXECUTE",
};

function enCapture(effets: readonly EffetLu[]): Capture {
  return {
    ecritures: effets.filter((e) => e.type === "ECRITURE").map((e) => ({
      modele: e.modele ?? "?", operation: (e.operation ?? "SQL") as EcritureCapturee["operation"], id: e.enregistrementId,
      avant: ligne(e.avant), apres: ligne(e.apres), champs: e.champs, cascade: e.cascade ?? undefined, nombre: e.nombre ?? undefined, imbriquee: e.imbriquee,
    })),
    effets: effets.filter((e) => e.type === "EXTERNE").map((e) => ({ acte: (e.acte ?? "RESEAU") as EffetExterneCapture["acte"], cible: e.cible ?? "", apercu: e.apercu ?? undefined, neutralise: false })),
  };
}

const phraseEcriture = (e: EffetLu): string => {
  const d = construireDiff(enCapture([e]), { debut: 0, fin: 0 });
  return d.lignes[0]?.phrase ?? (e.operation === "SQL" ? "une écriture SQL directe" : `${natureDe(e.modele ?? "")} ${e.operation?.toLowerCase() ?? ""}`);
};

/** L'issue d'un effet EXTERNE : il est sorti — rien ici ne le reprend. */
function issueExterne(e: EffetLu): DetailEffet {
  const quoi = construireDiff(enCapture([e]), { debut: 0, fin: 0 }).effets[0]?.phrase ?? "un effet externe";
  if (e.acte === "STOCKAGE") {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "les octets déposés ne servent plus si la pièce est retirée : la purge des fichiers orphelins les efface", aLaPlace: null };
  }
  const nature = ACTE_NATURE[e.acte ?? ""];
  const v = nature ? classerGeste(nature) : null;
  const pourquoi = v?.raison
    ?? (e.acte === "ECRITURE_EXTERNE" ? "la publication est partie sur le site Adventum : elle ne se reprend pas d'ici" : "l'appel est parti vers un service extérieur : rien ici ne peut le reprendre");
  const aLaPlace = v?.compensation
    ?? (e.acte === "ECRITURE_EXTERNE" ? "retirer ou corriger la publication depuis l'écran du site" : "prévenir le destinataire de l'appel par son canal habituel");
  return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi, aLaPlace, externe: true };
}

interface Contexte {
  user: CurrentUser;
  libelle: string;
  c: Client;
  agent: string;
  creeLe: Date;
  crees: Set<string>;
  /** K10b : les lignes GARDÉES de ce geste (pièce numérotée annulée, et ses fichiers) — leurs rattachements ne bloquent pas. */
  gardes: Set<string>;
  /** K10b : les liens remis par cette annulation (`Modele#id#champ`) — ils ne comptent pas comme rattachements. */
  remis: Set<string>;
  appliquer: boolean;
  nomDe: (id: string | null | undefined) => Promise<string | null>;
  /** Le geste a passé un modèle d'argent à « payé » (K10a, `argent.ts`) : son statut se remet, l'argent se compense. */
  paiement: boolean;
  /** La politique de l'action annulée (K10c) — `null` : l'annulation J7 telle quelle. */
  politique: PolitiqueAnnulation | null;
  /** Qui annule — le rectificatif le nomme. */
  parNom: string;
}

/** Les champs MODIFIÉS d'une ligne : l'invariant de `plan.ts`, puis l'écriture verrouillée. */
async function defaireModification(e: EffetLu, info: InfoModele, ctx: Contexte, argentCompense = false): Promise<DetailEffet> {
  const quoi = phraseEcriture(e);
  const id = e.enregistrementId!;
  const avant = ligne(e.avant) ?? {};
  const apres = ligne(e.apres) ?? {};
  const champs = e.champs.filter((c) => !info.auto.has(c) && info.types.has(c));
  if (!champs.length) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "seuls des horodatages avaient changé" };
  const actuelle = await lireActuelle(ctx.c, info, id);
  // Supprimée DEPUIS (par quelqu'un d'autre, ou partie en cascade avec son parent) : il n'y a plus rien à remettre — sans
  // objet, ce n'est pas un refus ; le reste du geste se défait (K10c : une purge qui touche toute la base ne bloque plus).
  if (!actuelle) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: `${natureDe(e.modele!)} a été supprimé(e) depuis : il n'y a plus rien à remettre` };
  // Un statut « payé » (argent compensé) ou « transmis » au centre (K10a) se juge comme un champ : la valeur n'entre pas dans la phrase.
  const resume = (c: string) => (argentCompense ? `${e.modele}.${c} (circuit d'argent interne, argent compensé)` : `${e.modele}.${c} → ${valeurLisible(apres[c])}`);
  const changements: Changement[] = champs.map((c) => ({
    id: `${e.id}:${c}`, auteurId: null, auteurNom: ctx.agent, parAdam: true, quand: ctx.creeLe, action: "UPDATE",
    module: e.modele!, entite: e.modele, entiteId: id, champ: c, avant: cleDeValeur(avant[c] ?? null), apres: cleDeValeur(apres[c] ?? null), resume: resume(c),
  }));
  const etats: EtatActuel[] = champs.map((c) => ({ entite: e.modele!, entiteId: id, champ: c, valeur: cleDeValeur(actuelle[c] ?? null) }));
  const plan = composer(changements, etats, [], ctx.agent);
  const aRemettre = plan.gestes.map((g) => g.champ);
  const refuses = plan.ecartes.map((x) => {
    const c = x.changementId.slice(e.id.length + 1);
    if (x.motif === "MODIFIE_DEPUIS") return `« ${c} » vaut maintenant « ${valeurLisible(actuelle[c])} » (le geste y avait mis « ${valeurLisible(apres[c])} »)`;
    return `« ${c} » : ${x.explication}`;
  });
  let ecrits: string[] = [];
  if (aRemettre.length && ctx.appliquer) {
    ecrits = await (ecrivain().$transaction(async (tx) => {
      const t = tx as unknown as Client;
      await verrouiller(t, info, id);
      const relue = await lireActuelle(t, info, id);
      const ok = aRemettre.filter((c) => relue && memeValeur(relue[c] ?? null, apres[c] ?? null));
      const data: Record<string, unknown> = {};
      for (const c of ok) {
        const v = deserialiser(info, c, avant[c] ?? null);
        if (v !== undefined) data[c] = v;
      }
      if (Object.keys(data).length) await delegue(t, info).update({ where: { [info.cle!]: id }, data });
      return Object.keys(data);
    }) as Promise<string[]>);
    for (const c of aRemettre.filter((x) => !ecrits.includes(x))) refuses.push(`« ${c} » a changé au moment même de l'annulation : laissé tel quel`);
  } else {
    ecrits = aRemettre;
  }
  const remis = ecrits.map((c) => `« ${c} » remis à « ${valeurLisible(avant[c])} »`);
  if (!ecrits.length) {
    return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: `${refuses.join(" ; ")} — quelqu'un a changé ces valeurs depuis : les remettre effacerait son travail`, aLaPlace: "reprendre la valeur voulue à la main, en connaissance du changement" };
  }
  return {
    effetId: e.id, issue: "ANNULE", quoi,
    pourquoi: refuses.length ? `${remis.join(", ")} ; mais ${refuses.join(" ; ")} — laissé(s) tel(s) quel(s)` : remis.join(", "),
    aLaPlace: refuses.length ? "reprendre à la main les champs laissés, en connaissance du changement" : null,
    ...(refuses.length ? { partiel: true } : {}),
  };
}

/** Une ligne CRÉÉE : retirée si intacte et sans rattachement ; sinon compensée par son statut d'annulation. */
async function defaireCreation(e: EffetLu, info: InfoModele, ctx: Contexte): Promise<DetailEffet> {
  const quoi = phraseEcriture(e);
  const id = e.enregistrementId!;
  const apres = ligne(e.apres) ?? {};
  const actuelle = await lireActuelle(ctx.c, info, id);
  if (!actuelle) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "elle a déjà été retirée par ailleurs" };
  const touches = Object.keys(apres).filter((c) => !info.auto.has(c) && info.types.has(c) && !memeValeur(actuelle[c] ?? null, apres[c] ?? null));
  const lies = await rattaches(ctx.c, info, id, ctx.crees, ctx.remis);
  const verdict = classerGeste("ENREGISTREMENT_CREE");
  if (e.modele === "Notification" && actuelle.isRead === true) {
    const qui = await ctx.nomDe(String(actuelle.userId ?? ""));
    // K10b (décision 0040) : LA COMPENSATION, codée — un rectificatif dans l'ERP, au même destinataire ; la lue reste.
    if (ctx.appliquer) {
      const ecrit = await prismaBrut.notification.create({
        data: {
          // Le lien de la notification reprise, s'il lui est encore ouvrable (droits retirés depuis : le rectificatif part sans lien).
          userId: String(actuelle.userId), type: (actuelle.type ?? "GENERIC") as never,
          link: await lienAdmis(String(actuelle.userId), (actuelle.link as string | null) ?? null, "annulation.rectificatif") ? (actuelle.link as string | null) ?? null : null,
          title: `Rectificatif — ${String(actuelle.title ?? "")}`.slice(0, 300), body: `Annulé par ${ctx.user.name ?? "son auteur"} : n'en tenez plus compte.`,
        },
      }).then(() => true, async (err) => { if (await destinataireDisparu("Notification", actuelle)) return false; throw err; });
      // K10c : son compte a disparu entre la lecture et le rectificatif — plus personne à prévenir.
      if (!ecrit) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "son destinataire n'a plus de compte : il n'y a plus personne à prévenir" };
    }
    return { effetId: e.id, issue: "COMPENSE", quoi, pourquoi: `${qui ?? "son destinataire"} l'a déjà lue : elle ne se reprend pas — un rectificatif lui ${ctx.appliquer ? "est envoyé" : "sera envoyé"} dans l'ERP (« n'en tenez plus compte »)` };
  }
  if (touches.length && MODELES_JOURNAUX_ENVOI.has(e.modele ?? "")) {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "journal d'un envoi parti : il reste comme la trace de ce qui est sorti (l'envoi lui-même est compensé)" };
  }
  const numerotee = MODELES_PIECES_NUMEROTEES.has(e.modele ?? "");
  if (numerotee) ctx.gardes.add(id);
  // LE DOSSIER DE CLASSEMENT JURIDIQUE CRÉÉ PAR LE GESTE (Direction, 03/11/2026, décision 0061 : « un dossier vide est supprimé
  // quand on annule un rangement ») : il ne contient plus que les pièces que CE geste a créées — annulées, gardées comme
  // trace — et aucun sous-dossier : il est RETIRÉ, ses pièces annulées passent « non classées ». Un dossier qui contient
  // autre chose, ou qui existait avant le geste (il n'est alors pas une création du geste), n'est jamais touché.
  // (Un sous-dossier est un rattachement : `rattaches` le compte, sauf s'il est né du même geste.)
  if (e.modele === Prisma.ModelName.LegalFolder && !touches.length && !(await rattaches(ctx.c, info, id, new Set([...ctx.crees, ...ctx.gardes]), ctx.remis)).n) {
    if (ctx.appliquer) {
      const fait = await ecrireVerrouille(info, id, (relue) => !!relue, (t) => delegue(t, info).delete({ where: { [info.cle!]: id } }));
      if (!fait) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "le dossier a changé au moment même de l'annulation : laissé tel quel", aLaPlace: verdict.compensation };
    }
    return { effetId: e.id, issue: "ANNULE", quoi, pourquoi: "dossier créé par le rangement, vide une fois les pièces annulées : retiré (les pièces annulées restent, non classées)" };
  }
  // LE DOCUMENT D'UNE PIÈCE NUMÉROTÉE (K10b) : le Word, le PDF, le dossier « Factures émises » nés du même geste restent
  // AVEC la pièce annulée, comme sa trace — ils ne bloquent pas l'annulation et ne sont pas retirés.
  if (!numerotee && lies.n && !touches.length && ctx.gardes.size && !(await rattaches(ctx.c, info, id, new Set([...ctx.crees, ...ctx.gardes]), ctx.remis)).n) {
    ctx.gardes.add(id);
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "document d'une pièce numérotée annulée : il reste avec elle, comme sa trace" };
  }
  if (!touches.length && !lies.n && !numerotee) {
    if (ctx.appliquer) {
      const fait = await ecrireVerrouille(info, id,
        (relue) => !!relue && !Object.keys(apres).some((c) => !info.auto.has(c) && info.types.has(c) && !memeValeur(relue[c] ?? null, apres[c] ?? null)),
        (t) => delegue(t, info).delete({ where: { [info.cle!]: id } }));
      if (!fait) {
        // K10c : relue après le refus — retirée entre-temps par ailleurs (son destinataire supprimé : la notification part
        // avec lui), c'est sans objet ; une notification LUE à l'instant même suit le chemin du rectificatif.
        const relue = await lireActuelle(ctx.c, info, id);
        if (!relue) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "elle a été retirée par ailleurs au moment même de l'annulation" };
        if (e.modele === "Notification" && relue.isRead === true && actuelle.isRead !== true) return defaireCreation(e, info, ctx);
        return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "elle a changé au moment même de l'annulation (ou une ligne y tient encore) : laissée telle quelle", aLaPlace: verdict.compensation };
      }
    }
    const lue = e.modele === "Notification" ? " avant d'avoir été lue" : "";
    return { effetId: e.id, issue: "ANNULE", quoi, pourquoi: `retirée${lue} : personne n'y avait touché et rien ne s'y était rattaché` };
  }
  const raison = numerotee && !touches.length && !lies.n ? "pièce numérotée : elle ne s'efface pas (son numéro est consommé, elle a pu être transmise)" : [
    touches.length ? `modifiée depuis (${touches.slice(0, 4).map((c) => `« ${c} »`).join(", ")})` : "",
    lies.n ? `${lies.quoi.join(", ")} s'y ${lies.n > 1 ? "sont" : "est"} rattaché${lies.n > 1 ? "s" : ""} depuis` : "",
  ].filter(Boolean).join(" ; ");
  // LA COMPENSATION : le statut d'annulation, seulement si le statut lui-même n'a pas bougé depuis.
  const a = info.annulation;
  if (a && memeValeur(actuelle[a.champ] ?? null, apres[a.champ] ?? null) && actuelle[a.champ] !== a.valeur) {
    if (ctx.appliquer) {
      const fait = await ecrireVerrouille(info, id,
        (relue) => !!relue && memeValeur(relue[a.champ] ?? null, apres[a.champ] ?? null),
        (t) => delegue(t, info).update({ where: { [info.cle!]: id }, data: { [a.champ]: a.valeur } }));
      if (!fait) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: `${raison} ; et son statut a changé au moment même de l'annulation`, aLaPlace: verdict.compensation };
    }
    return { effetId: e.id, issue: "COMPENSE", quoi, pourquoi: `${raison} — la retirer effacerait ce travail : passée à ${a.valeur}, la trace reste, l'effet cesse` };
  }
  return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: `${raison} — ${verdict.raison}`, aLaPlace: a ? `son statut a changé depuis : la clore à la main depuis son écran` : verdict.compensation };
}

/** Une ligne SUPPRIMÉE : recréée à l'identique (même identifiant), si rien n'a suivi en cascade. */
/**
 * UNE NOTIFICATION DONT LE DESTINATAIRE N'EXISTE PLUS (K10c) — son compte a été supprimé depuis (la notification est
 * partie avec lui, en cascade) : il n'y a plus personne à prévenir ni rien à rendre. « Sans objet », jamais un refus.
 */
export async function destinataireDisparu(modele: string | null, ligneNotif: Record<string, unknown> | null): Promise<boolean> {
  if (modele !== "Notification" || typeof ligneNotif?.userId !== "string") return false;
  return !(await prismaBrut.user.findUnique({ where: { id: ligneNotif.userId }, select: { id: true } }).catch(sansBloquer("effets.annulation.lecture", { id: "?" })));
}

async function defaireSuppression(e: EffetLu, info: InfoModele, ctx: Contexte): Promise<DetailEffet> {
  const quoi = phraseEcriture(e);
  const id = e.enregistrementId!;
  const avant = ligne(e.avant);
  const verdict = classerGeste("ENREGISTREMENT_SUPPRIME");
  if (!avant) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "le journal ne porte pas la ligne supprimée", aLaPlace: verdict.compensation };
  if (e.cascade) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: `${e.cascade} élément(s) lié(s) ont été supprimés avec elle, en cascade, et ne sont pas au journal : la recréer seule laisserait un dossier amputé`, aLaPlace: verdict.compensation };
  if (await lireActuelle(ctx.c, info, id)) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "une ligne porte de nouveau cet identifiant : elle a été rétablie par ailleurs" };
  if (await destinataireDisparu(e.modele, avant)) return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "son destinataire n'a plus de compte : il n'y a plus personne à prévenir" };
  const data: Record<string, unknown> = {};
  for (const [c, v] of Object.entries(avant)) {
    if (!info.types.has(c)) continue;
    const x = deserialiser(info, c, v);
    if (x === undefined) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: `« ${c} » portait un fichier, que le journal ne recopie pas`, aLaPlace: verdict.compensation };
    data[c] = x;
  }
  const manquants = info.octets.filter((c) => info.types.get(c)?.obligatoire && !info.types.get(c)?.defaut);
  if (manquants.length) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "la ligne portait des octets, que le journal ne recopie pas", aLaPlace: verdict.compensation };
  if (ctx.appliquer) {
    try {
      await delegue(ecrivain() as unknown as Client, info).create({ data });
    } catch (err) {
      const code = (err as { code?: string }).code;
      const pourquoi = code === "P2003" ? "un élément auquel elle était rattachée a disparu depuis"
        : code === "P2002" ? "une autre ligne occupe désormais sa place (valeur unique déjà prise)"
          : "la base a refusé de la recréer";
      return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi, aLaPlace: verdict.compensation };
    }
  }
  return { effetId: e.id, issue: "ANNULE", quoi, pourquoi: "recréée à l'identique, avec le même identifiant : les liens vers elle tiennent de nouveau" };
}

/**
 * UN EFFET SORTANT DIFFÉRÉ (K10b, décision 0040) — la fenêtre d'annulation tranche : pas encore parti, il est annulé
 * et RIEN ne sort ; parti, sa compensation (rectificatif différé, lui-même annulable) — jamais « effacé ».
 */
async function issueSortant(e: EffetLu, ctx: Contexte): Promise<DetailEffet | null> {
  if (!e.effetSortantId) return null;
  const l = await prismaBrut.effetSortantDiffere.findUnique({ where: { id: e.effetSortantId }, select: { id: true, statut: true, parti: true, compensation: true, erreur: true } }).catch(sansBloquer("effets.annulation.sortant", null));
  if (!l) return null;
  const quoi = construireDiff(enCapture([e]), { debut: 0, fin: 0 }).effets[0]?.phrase ?? "un effet externe";
  if (!ctx.appliquer) {
    if (l.statut === "EN_ATTENTE") return { effetId: e.id, issue: "ANNULE", quoi, pourquoi: "il attend encore sa fenêtre d'annulation : il ne partira pas" };
    if (l.statut === "ANNULE" || l.statut === "ECHEC") return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: l.statut === "ANNULE" ? "son envoi est déjà annulé : rien n'est parti" : "il n'est jamais parti (échec d'envoi)" };
    if (l.statut === "COMPENSE") return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: `déjà compensé : ${l.compensation ?? ""}` };
    return { effetId: e.id, issue: "COMPENSE", quoi, pourquoi: "il est parti : il ne sera pas effacé chez son destinataire ; sa compensation (un rectificatif au même destinataire, annulable lui aussi) partira" };
  }
  const r = await annulerEffetSortant(l.id, ctx.user, { motif: `annulation de « ${ctx.libelle} »` });
  if (r.issue === "ANNULE") return { effetId: e.id, issue: "ANNULE", quoi, pourquoi: "annulé dans sa fenêtre : rien n'est parti" };
  if (r.issue === "COMPENSE") return { effetId: e.id, issue: "COMPENSE", quoi, pourquoi: r.message };
  if (r.issue === "SANS_OBJET" || r.issue === "RETABLI") return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: r.message };
  return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: r.message, aLaPlace: "prévenir le destinataire par son canal habituel" };
}

/**
 * UNE PUBLICATION AU SITE DÉJÀ PARTIE (K10b, décision 0040) — la file l'a envoyée après sa fenêtre : la remettre en base
 * ne retirerait rien du site. La compensation : la VERSION D'AVANT renvoyée (ou, pour une page née du geste, son
 * RETRAIT), par la même file. Elle a pu être lue : le compte rendu le dit. Pas encore partie : `null` (J7 ordinaire).
 */
async function compenserPublicationPartie(e: EffetLu, ctx: Contexte, quoi: string): Promise<DetailEffet | null> {
  const info = infoModele("SitePublication");
  if (!info) return null;
  const actuelle = await lireActuelle(ctx.c, info, e.enregistrementId!);
  const apres = ligne(e.apres) ?? {};
  if (!actuelle || (actuelle.state === "PENDING" && memeValeur(actuelle.version ?? null, apres.version ?? null) && memeValeur(actuelle.lastAttemptAt ?? null, apres.lastAttemptAt ?? null))) return null;
  if (!memeValeur(actuelle.version ?? null, apres.version ?? null)) {
    return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "une version plus récente a été envoyée au site depuis : la remplacer effacerait ce travail", aLaPlace: "corriger la page depuis son écran du site" };
  }
  const avant = ligne(e.avant);
  const pourquoi = avant ? "la publication était partie sur le site (elle a pu être lue) : la version d'avant y est renvoyée par la file" : "la publication était partie sur le site (elle a pu être lue) : sa page est retirée du site par la file";
  if (ctx.appliquer) {
    const data = avant
      ? { operation: String(avant.operation), body: (avant.body as string | null) ?? null, bodyHash: (avant.bodyHash as string | null) ?? null }
      : { operation: "DELETE", body: null, bodyHash: null };
    await prismaBrut.sitePublication.update({
      where: { id: e.enregistrementId! },
      data: { ...data, version: { increment: 1 }, state: "PENDING", attempts: 0, nextAttemptAt: new Date(), claimedAt: null, lastError: null },
    });
  }
  return { effetId: e.id, issue: "COMPENSE", quoi, pourquoi };
}

async function issueEffet(e: EffetLu, ctx: Contexte): Promise<DetailEffet> {
  if (e.type === "EXTERNE") return (await issueSortant(e, ctx)) ?? issueExterne(e);
  const quoi = phraseEcriture(e);
  if (e.modele === "SitePublication" && e.enregistrementId && (e.operation === "CREATE" || e.operation === "UPDATE")) {
    const d = await compenserPublicationPartie(e, ctx, quoi);
    if (d) return d;
  }
  if (MODELES_COMPTEURS.has(e.modele ?? "")) {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "un numéro de pièce attribué ne se rend jamais (deux pièces porteraient le même) : la pièce est annulée, son numéro reste consommé" };
  }
  // La FILE D'INDEXATION de la bibliothèque (une fiche prise par l'ingestion) : un état technique qui suit sa pièce
  // (cascade) — rien de métier à défaire.
  if (e.operation === "SQL" && e.modele === "BibliothequeFiche") {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "indexation de la bibliothèque (file technique d'ingestion) : elle suit sa pièce, retirée ou gardée avec elle" };
  }
  // LA LECTURE EN CACHE D'UN FICHIER (`pieces-lues/lecture-fichier.ts`, réservée par empreinte) : partagée par tous ceux qui
  // déposent les mêmes octets, recalculable — pas un effet du geste. Avant : « impossible », et « Bon de commande créé depuis
  // un devis — Annuler » disait « ce n'est PAS une annulation complète » pour une ligne de cache (Direction, 03/11/2026).
  if (e.operation === "SQL" && e.modele === "LecturePiece") {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "lecture en cache du fichier (partagée par empreinte, recalculable) : rien de métier à défaire" };
  }
  // Une écriture SQL qui n'a touché AUCUNE ligne (un `ON CONFLICT DO NOTHING`, un `UPDATE` sans correspondance) : rien à défaire.
  if (e.operation === "SQL" && e.nombre === 0) {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "l'écriture n'a touché aucune ligne : il n'y a rien à défaire" };
  }
  if (e.operation === "SQL" && OCTETS.has(e.modele ?? "")) {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "compteur de références des octets d'une pièce : la purge des fichiers orphelins s'en charge" };
  }
  if (e.operation === "SQL" || !e.enregistrementId) {
    return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: e.operation === "SQL" ? "une écriture SQL directe n'est pas détaillée au journal" : "une écriture en lot n'a pas d'identifiants au journal : on ne sait pas quelles lignes défaire", aLaPlace: "reprendre à la main depuis l'écran concerné" };
  }
  const info = infoModele(e.modele ?? "");
  if (!info || !info.cle) return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: "cette table n'a pas de clé simple : la ligne ne se désigne pas", aLaPlace: "reprendre à la main depuis l'écran concerné" };
  // UN CHANGEMENT DE STATUT QUI VAUT PAIEMENT, DÉPÔT OU SIGNATURE ne se « remet » pas : la table de réversibilité tranche.
  if (e.operation === "UPDATE") {
    const apres = ligne(e.apres) ?? {};
    let argentCompense = false;
    for (const c of e.champs) {
      const nature = natureDuJournal({ action: "UPDATE", module: e.modele, resume: `${c} ${valeurLisible(apres[c])}`, champ: c });
      const v = classerGeste(nature);
      // K10a : le statut « payé » d'un modèle d'argent se remet quand le geste est un paiement — l'argent, lui, est
      // compensé par l'écriture « à récupérer » (`argent.ts`), jamais effacé. Et un « SUBMITTED » d'un modèle d'argent
      // est une transmission INTERNE (au centre de paiement), pas un dépôt à une autorité : il se remet comme un champ.
      const argent = (MODELES_ARGENT.has(e.modele ?? "") && ((nature === "PAIEMENT_EXECUTE" && ctx.paiement) || nature === "DEPOT_AUTORITE"))
        // Le statut que le PORTAIL FOURNISSEUR affiche (« soumis », « en revue ») n'est pas le dépôt lui-même : un champ.
        || STATUTS_AFFICHES.has(`${e.modele}.${c}`);
      argentCompense ||= argent;
      if (nature !== "CHAMP_MODIFIE" && v.reversibilite !== "REVERSIBLE" && !argent) {
        return { effetId: e.id, issue: "IMPOSSIBLE", quoi, pourquoi: v.raison, aLaPlace: v.compensation ?? v.delegueA };
      }
    }
    return defaireModification(e, info, ctx, argentCompense);
  }
  // LES OCTETS D'UNE PIÈCE (blob, tranches) : comptés par références, retirés par la purge des orphelins dès que plus
  // rien n'y renvoie — les supprimer ici casserait une autre pièce qui partagerait les mêmes octets (dédoublonnage).
  if (e.operation === "CREATE" && OCTETS.has(e.modele ?? "")) {
    return { effetId: e.id, issue: "SANS_OBJET", quoi, pourquoi: "octets d'une pièce, partagés par empreinte : la purge des fichiers orphelins les retire dès que plus rien n'y renvoie" };
  }
  if (e.operation === "CREATE") {
    const argent = await defaireEcritureTresorerie(e, {
      effetId: e.id, quoi, appliquer: ctx.appliquer, paiement: ctx.paiement, acteurId: ctx.user.id,
      lire: (i, x) => lireActuelle(ctx.c, i, x), ecrireVerrouille,
    });
    return argent ?? defaireCreation(e, info, ctx);
  }
  return defaireSuppression(e, info, ctx);
}

function conclure(gesteId: string, libelle: string, details: DetailEffet[], deja: boolean): CompteRenduAnnulation {
  const compte: Record<IssueEffet, number> = { ANNULE: 0, COMPENSE: 0, IMPOSSIBLE: 0, SANS_OBJET: 0 };
  for (const d of details) compte[d.issue]++;
  const complet = compte.IMPOSSIBLE === 0;
  const sortis = details.filter((d) => d.issue === "IMPOSSIBLE" && d.externe).length;
  const baseDefaite = compte.IMPOSSIBLE === sortis;
  const parts = [
    compte.ANNULE ? `${compte.ANNULE} annulé(s)` : "",
    compte.COMPENSE ? `${compte.COMPENSE} compensé(s)` : "",
    compte.IMPOSSIBLE ? `${compte.IMPOSSIBLE} impossible(s)` : "",
    compte.SANS_OBJET ? `${compte.SANS_OBJET} sans objet` : "",
  ].filter(Boolean);
  const verbe = deja ? "Prévu" : "Fait";
  const resume = details.length === 0
    ? "Ce geste n'a rien laissé à défaire."
    : `${verbe} : ${parts.join(", ")} sur ${details.length} effet(s).${complet ? ""
      : baseDefaite ? ` Ce n'est PAS une annulation complète : tout est défait dans l'ERP, mais ${sortis} effet(s) déjà sorti(s) (notification poussée, envoi) ne se reprennent pas — chacun dit quoi faire à la place.`
        : " Ce n'est PAS une annulation complète : chaque effet dit pourquoi."}`;
  return { gesteId, libelle, details, compte, complet, baseDefaite, resume };
}

async function charger(gesteId: string, user: CurrentUser) {
  const g = await prismaBrut.assistantGesteJournal.findUnique({ where: { id: gesteId }, include: { effets: { orderBy: { ordre: "desc" } } } });
  if (!g) return { refus: "Ce geste n'est plus au journal (durée de garde dépassée, ou jamais journalisé)." } as const;
  if (g.principalId !== user.id && user.role !== "SUPER_ADMIN") return { refus: "Seule la personne au nom de qui l'assistant a agi (ou le Super Admin) peut défaire ce geste." } as const;
  return { g } as const;
}

const nomsEnCache = () => {
  const cache = new Map<string, string | null>();
  return async (id: string | null | undefined) => {
    if (!id) return null;
    if (!cache.has(id)) cache.set(id, (await prismaBrut.user.findUnique({ where: { id }, select: { name: true } }).catch(sansBloquer("effets.annulation.lecture", null)))?.name ?? null);
    return cache.get(id) ?? null;
  };
};

/**
 * L'ENFANT D'ABORD (K10a) — une ligne créée par ce geste et vers laquelle une AUTRE ligne créée par ce geste renvoie
 * (sa clé dans l'« après » de l'autre) se défait APRÈS elle, quel que soit l'ordre d'écriture : la remise de caisse
 * naît avant son ordre de dépense, puis le pointe. Sans cela l'ordre, jugé le premier, voyait la remise « rattachée »
 * et n'était que compensé, alors que le même geste allait la retirer.
 */
export function enfantsDAbord<E extends { operation: string | null; enregistrementId: string | null; apres: unknown }>(effets: E[]): E[] {
  const out = [...effets];
  const renvoie = (f: E, id: string) => f.operation === "CREATE" && f.enregistrementId !== id && Object.values(ligne(f.apres) ?? {}).includes(id);
  for (let passe = 0; passe < out.length; passe += 1) {
    let bouge = false;
    for (let i = 0; i < out.length; i += 1) {
      const id = out[i]!.operation === "CREATE" ? out[i]!.enregistrementId : null;
      if (!id) continue;
      let dernier = -1;
      for (let j = i + 1; j < out.length; j += 1) if (renvoie(out[j]!, id)) dernier = j;
      if (dernier > i) { out.splice(dernier, 0, ...out.splice(i, 1)); bouge = true; }
    }
    if (!bouge) break;
  }
  return out;
}

async function derouler(
  g: { id: string; libelle: string; creeLe: Date; effets: EffetLu[] }, appliquer: boolean,
  opts: { politique?: PolitiqueAnnulation | null; user: CurrentUser; laisser?: Laisser },
): Promise<CompteRenduAnnulation> {
  // Les lignes créées par ce geste et RETIRÉES (ou à retirer) : elles ne comptent pas comme rattachement de leur parent.
  const retirees = new Set<string>();
  const { user } = opts;
  const politique = opts.politique ?? null;
  const ctx: Contexte = { user, libelle: g.libelle, politique, parNom: user.name ?? "Quelqu'un", c: prismaBrut as unknown as Client, agent: "l'assistant", creeLe: g.creeLe, crees: retirees, remis: new Set(), appliquer, nomDe: nomsEnCache(),
    // Les pièces numérotées nées de ce geste sont GARDÉES (annulées, jamais retirées) : connues d'avance, quel que soit
    // l'ordre où leurs fichiers ont été écrits.
    gardes: new Set(g.effets.filter((e) => e.operation === "CREATE" && e.enregistrementId && MODELES_PIECES_NUMEROTEES.has(e.modele ?? "")).map((e) => e.enregistrementId!)),
    paiement: gesteDePaiement(g.effets) };
  const details: DetailEffet[] = [];
  // LE GESTE INVERSE MÉTIER (K10c) d'abord — la corbeille restaurée, par exemple : les effets qu'il prend en charge
  // ne repassent pas par l'annulation ligne à ligne.
  const traites = new Set<string>();
  if (politique?.metier) {
    const m = await politique.metier({ geste: g, appliquer, user });
    details.push(...m.details);
    for (const id of m.traites) traites.add(id);
  }
  g = { ...g, effets: g.effets.filter((e) => !traites.has(e.id)) };
  // DU PLUS RÉCENT AU PLUS ANCIEN (`plan.ts`) : l'enfant créé après son parent est défait avant lui. Le SQL brut, lui,
  // se juge en DERNIER : il suit ce qu'est devenue la ligne dont sa table dépend.
  const sql = g.effets.filter((e) => e.type === "ECRITURE" && e.operation === "SQL");
  // Ce que l'appelant LAISSE (`Laisser`) : dit « sans objet » avec sa raison, et rien n'y est écrit.
  const laisse = (e: EffetLu): DetailEffet | null => {
    const pourquoi = e.type === "ECRITURE" ? opts.laisser?.(e) ?? null : null;
    return pourquoi ? { effetId: e.id, issue: "SANS_OBJET", quoi: phraseEcriture(e), pourquoi } : null;
  };
  for (const e of enfantsDAbord(g.effets.filter((x) => !sql.includes(x)))) {
    const d = laisse(e) ?? await issueEffet(e, ctx).catch((err): DetailEffet => ({
      effetId: e.id, issue: "IMPOSSIBLE", quoi: e.type === "EXTERNE" ? e.cible ?? "effet" : phraseEcriture(e),
      pourquoi: `l'annulation a échoué sur cet effet (${err instanceof Error ? err.message.slice(0, 160) : String(err)}) — rien n'y a été écrit`, aLaPlace: null,
    }));
    if (e.operation === "CREATE" && d.issue === "ANNULE" && e.enregistrementId) retirees.add(e.enregistrementId);
    if (e.operation === "UPDATE" && d.issue === "ANNULE" && e.enregistrementId) for (const c of e.champs) ctx.remis.add(`${e.modele}#${e.enregistrementId}#${c}`);
    details.push(d);
  }
  // UNE ÉCRITURE SQL sur une table qui suit en CASCADE une ligne née de ce geste, et retirée : partie avec elle.
  const parentsRetires = new Set(g.effets.filter((e) => e.operation === "CREATE" && e.enregistrementId && retirees.has(e.enregistrementId)).map((e) => e.modele ?? ""));
  for (const e of sql) {
    const suit = [...parentsRetires].some((p) => infoModele(p)?.cascades.some((c) => c.modele === e.modele));
    details.push(laisse(e) ?? (suit
      ? { effetId: e.id, issue: "SANS_OBJET", quoi: phraseEcriture(e), pourquoi: `écriture SQL sur ${natureDe(e.modele ?? "")}, qui suit en cascade une ligne née de ce geste et retirée` }
      : await issueEffet(e, ctx)));
  }
  return conclure(g.id, g.libelle, details, !appliquer);
}

/** CE QUE L'ANNULATION FERAIT — sans rien écrire (l'écran le montre avant le clic). */
export async function planDAnnulation(gesteId: string, user: CurrentUser): Promise<CompteRenduAnnulation | { refus: string }> {
  const r = await charger(gesteId, user);
  if ("refus" in r) return { refus: r.refus! };
  if (r.g.annuleLe) return { refus: `Ce geste a déjà été annulé le ${r.g.annuleLe.toLocaleDateString("fr-FR")} (il se rétablit).` };
  return derouler(r.g, false, { politique: await politiqueDe(r.g.capaciteId), user });
}

/** Un refus d'annulation : la phrase, et — quand des effets bloquent — leur liste, chacun avec sa raison. */
export interface RefusAnnulation { refus: string; bloquants?: DetailEffet[] }

/**
 * LA CASCADE, TOUT OU RIEN (K10c) : une action métier dont un effet ne peut pas être défait (un BC payé depuis, une
 * valeur changée par quelqu'un) ne s'annule PAS à moitié — rien n'est écrit, la liste dit pourquoi. Les effets
 * sortis (poussée, appel externe) ne bloquent pas : ils sont dits tels quels, avec ce qu'on peut faire à la place.
 */
function bloquantsDe(g: { effets: EffetLu[] }, plan: CompteRenduAnnulation): DetailEffet[] {
  const externes = new Set(g.effets.filter((e) => e.type === "EXTERNE").map((e) => e.id));
  return plan.details.filter((d) => (d.issue === "IMPOSSIBLE" || d.partiel) && !d.externe && !externes.has(d.effetId));
}

/** Hors du journal d'un geste parent : l'annulation ouvre le SIEN (sinon ses écritures iraient au geste qui la contient). */
function horsGesteParent<T>(fn: () => Promise<T>): Promise<T> {
  const parent = etatDuGeste();
  return parent ? sousGeste({ ...parent, capture: null, client: null }, fn) : fn();
}

/**
 * ANNULER un geste de l'assistant — détail par effet, jamais un « annulé » de façade. `laisser` (clôture de la recette après
 * sa purge) : les effets qu'il désigne restent tels quels, dits « sans objet » avec sa raison.
 */
export async function annulerGeste(gesteId: string, user: CurrentUser, opts: { laisser?: Laisser } = {}): Promise<CompteRenduAnnulation | RefusAnnulation> {
  // Une SIMULATION n'annule rien : elle montre le plan (aucune réclamation, aucune écriture hors de sa transaction).
  if (etatDuGeste()?.mode === "SIMULATION") return planDAnnulation(gesteId, user);
  const r = await charger(gesteId, user);
  if ("refus" in r) return { refus: r.refus! };
  if (r.g.annuleLe) return { refus: `Ce geste a déjà été annulé le ${r.g.annuleLe.toLocaleDateString("fr-FR")} (il se rétablit).` };
  // LES CASCADES, TOUT OU RIEN (K10b et K10c, décisions 0040 et 0044) : un geste d'ÉCRAN, ou une action métier déclarée
  // sous sa politique, se défait EN ENTIER ou pas du tout. Si une de ses écritures ne se défait pas (l'ordre né de la
  // décision est déjà payé, quelqu'un a changé une valeur, un champ ne se remet qu'en partie…), défaire le reste
  // laisserait un état incohérent : rien n'est écrit, la liste dit pourquoi. Un effet EXTERNE impossible (une poussée
  // affichée) ne bloque pas : il est dit, la base reste juste.
  const politique = await politiqueDe(r.g.capaciteId);
  // « Agir comme » (16/11/2026) : un geste du Super Admin dans la peau d'une personne se défait aussi en entier, ou pas du tout.
  // Une tranche de « Purger toute la recette » (09/12/2026) aussi : rétablie à moitié, elle laisserait des branches sans leur
  // fiche — et, marquée « annulée », elle ne se rétablirait plus.
  if (politique?.toutOuRien || r.g.origine === "ecran" || r.g.origine === "vue-exacte" || r.g.origine === "purge-recette") {
    const bloquants = bloquantsDe(r.g, await derouler(r.g, false, { politique, user, laisser: opts.laisser }));
    if (bloquants.length) {
      return {
        refus: `Rien n'est annulé : ${bloquants.length} effet(s) ne se défont pas, et défaire le reste laisserait un état incohérent — ${bloquants.map((d) => `${d.quoi} : ${d.pourquoi}`).join(" ; ")}`.slice(0, 1500),
        bloquants,
      };
    }
  }
  // LA RÉCLAMATION ATOMIQUE : une seule annulation par geste, même en deux onglets.
  const prise = await prismaBrut.assistantGesteJournal.updateMany({ where: { id: gesteId, annuleLe: null }, data: { annuleLe: new Date(), annuleParId: user.id } });
  if (prise.count !== 1) return { refus: "Ce geste a déjà été annulé (ou l'est en ce moment même, depuis un autre écran)." };
  // L'ANNULATION SOUS SON PROPRE JOURNAL (K10c) : ce qu'elle écrit est au journal des effets — « rétablir » le défait.
  const { resultat: compte, gesteId: gesteAnnulationId } = await horsGesteParent(() => journaliserGeste(
    user, { origine: "annulation", capaciteId: `annulation:${gesteId}`, libelle: `Annulation — ${r.g.libelle}`.slice(0, 300) },
    () => derouler(r.g, true, { politique, user, laisser: opts.laisser }),
  ));
  const garde: CompteRenduAnnulation = { ...compte, gesteAnnulationId };
  await prismaBrut.assistantGesteJournal.update({ where: { id: gesteId }, data: { annulation: garde as unknown as Prisma.InputJsonValue } });
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "ASSISTANT_IA", entityId: gesteId,
    summary: `Annulation d'un geste de l'assistant (« ${r.g.libelle} ») — ${compte.resume}`.slice(0, 500),
  });
  return garde;
}

/**
 * RÉTABLIR PAR LE JOURNAL (K10c) — une annulation journalisée (`gesteAnnulationId`) est elle-même un geste : la
 * défaire remet ce qu'elle avait retiré, gestes inverses métier compris (le poste remis en corbeille, le rectificatif
 * non lu retiré) — mêmes règles : verrou, relecture, rien d'écrasé. Le geste d'origine redevient annulable.
 * `retablissement.ts` (`retablirGeste`, K10b) y passe la main quand l'annulation porte son geste.
 */
export async function retablirParLeJournal(gesteId: string, user: CurrentUser): Promise<CompteRenduAnnulation | RefusAnnulation> {
  if (etatDuGeste()?.mode === "SIMULATION") return { refus: "Une simulation ne rétablit rien." };
  const r = await charger(gesteId, user);
  if ("refus" in r) return { refus: r.refus! };
  const a = r.g.annulation as unknown as CompteRenduAnnulation | null;
  if (!r.g.annuleLe || !a) return { refus: "Ce geste n'a pas été annulé : il n'y a rien à rétablir." };
  if (!a.gesteAnnulationId) return { refus: "Cette annulation n'a pas été journalisée : elle se rétablit effet par effet." };
  const compte = await annulerGeste(a.gesteAnnulationId, user);
  if ("refus" in compte) return compte;
  const libere = await prismaBrut.assistantGesteJournal.updateMany({
    where: { id: gesteId, annuleLe: r.g.annuleLe },
    data: { annuleLe: null, annuleParId: null, annulation: { ...a, retabliLe: new Date().toISOString(), retablissement: compte } as unknown as Prisma.InputJsonValue },
  });
  if (libere.count !== 1) return { refus: "Le geste a changé pendant le rétablissement : rechargez l'écran." };
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "ASSISTANT_IA", entityId: gesteId,
    summary: `Rétablissement d'un geste annulé (« ${r.g.libelle} ») — ${compte.resume}`.slice(0, 500),
  });
  return compte;
}

export interface GesteListe {
  id: string;
  quand: string;
  origine: string;
  libelle: string;
  resultat: string;
  message: string | null;
  resume: string;
  ecart: boolean;
  annuleLe: string | null;
  annulation: CompteRenduAnnulation | null;
  principal: string | null;
}

/** « CE QUE L'ASSISTANT A FAIT » — les gestes d'une personne (le Super Admin : de tous), les plus récents d'abord. */
export async function gestesDeLAssistant(user: CurrentUser, opts: { tous?: boolean; limite?: number } = {}): Promise<GesteListe[]> {
  const tous = opts.tous && user.role === "SUPER_ADMIN";
  const gestes = await prismaBrut.assistantGesteJournal.findMany({
    where: tous ? {} : { principalId: user.id },
    orderBy: { creeLe: "desc" }, take: Math.min(200, opts.limite ?? 50),
    include: { effets: { orderBy: { ordre: "asc" } } },
  });
  const noms = new Map((await prismaBrut.user.findMany({ where: { id: { in: [...new Set(gestes.map((g) => g.principalId))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  return gestes.map((g) => ({
    id: g.id, quand: g.creeLe.toISOString(), origine: g.origine, libelle: g.libelle, resultat: g.resultat, message: g.message,
    resume: g.effets.length ? construireDiff(enCapture(g.effets), { debut: 0, fin: 0 }).resume : "Aucune écriture.",
    ecart: g.ecart, annuleLe: g.annuleLe?.toISOString() ?? null,
    annulation: (g.annulation as unknown as CompteRenduAnnulation | null) ?? null,
    principal: noms.get(g.principalId) ?? null,
  }));
}
