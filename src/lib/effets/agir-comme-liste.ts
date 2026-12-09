import type { Prisma } from "@prisma/client";
import { prismaBrut } from "@/lib/prisma";
import {
  gestesADefaire, gesteDeRecette, naissanceDeRecette, ORIGINE_PURGE, plusRecentDAbord, type CreationLue, type GesteLu, type NaissanceDeRecette,
} from "./recette-a-defaire";

/**
 * Ce qui n'est jamais « à défaire » : une annulation (elle se rétablit, elle ne se défait pas), et une tranche de PURGE de
 * recette (09/12/2026) — la défaire recréerait toute la recette qu'elle a retirée ; elle se rétablit par son propre bouton.
 */
const JAMAIS_A_DEFAIRE = ["annulation", ORIGINE_PURGE];

/**
 * LES GESTES FAITS EN « AGIR COMME » (Direction, 16/11/2026) — ce que le Super Admin a fait dans la peau d'une personne, du
 * plus récent au plus ancien, avec ce que chaque geste a touché et s'il est déjà annulé. Lu par la page du Super Admin seul.
 */
export interface GesteAgirComme {
  id: string;
  quand: string;
  libelle: string;
  personneId: string;
  personne: string;
  superAdmin: string;
  ecritures: number;
  modeles: string[];
  annuleLe: string | null;
  issue: string | null;
}

export async function gestesAgirComme(limite = 300): Promise<GesteAgirComme[]> {
  const gestes = await prismaBrut.assistantGesteJournal.findMany({
    where: { parVueExacteId: { not: null }, origine: { not: "annulation" } },
    orderBy: { creeLe: "desc" }, take: limite,
    select: {
      id: true, creeLe: true, libelle: true, principalId: true, parVueExacteId: true, annuleLe: true, annulation: true,
      effets: { select: { modele: true, type: true } },
    },
  });
  const ids = [...new Set(gestes.flatMap((g) => [g.principalId, g.parVueExacteId!]))];
  const noms = new Map((ids.length ? await prismaBrut.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  return gestes.map((g) => ({
    id: g.id, quand: g.creeLe.toISOString(), libelle: g.libelle, personneId: g.principalId,
    personne: noms.get(g.principalId) ?? "—", superAdmin: noms.get(g.parVueExacteId!) ?? "—",
    ecritures: g.effets.filter((e) => e.type === "ECRITURE").length,
    modeles: [...new Set(g.effets.map((e) => e.modele).filter((m): m is string => Boolean(m)))].slice(0, 6),
    annuleLe: g.annuleLe?.toISOString() ?? null,
    issue: (g.annulation as { resume?: string } | null)?.resume ?? null,
  }));
}

/** Les gestes du journal encore à défaire — ni annulés, ni une annulation, ni une purge —, du plus récent au plus ancien. */
async function lireGestes(where: Prisma.AssistantGesteJournalWhereInput, auteurId: string): Promise<GesteLu[]> {
  return (await prismaBrut.assistantGesteJournal.findMany({
    where: { ...where, annuleLe: null, origine: { notIn: JAMAIS_A_DEFAIRE } },
    orderBy: { creeLe: "desc" },
    select: { id: true, creeLe: true, libelle: true, effets: { where: { type: "ECRITURE" }, select: { modele: true, enregistrementId: true, operation: true } } },
  })).map((g) => ({ id: g.id, creeLe: g.creeLe, libelle: g.libelle, ecritures: g.effets, auteurId }));
}

/**
 * CE QUE « DÉFAIRE LA RECETTE » LIT D'UN SUPER ADMIN (06/12/2026) — ses gestes en « Agir comme », et ceux de SON compte
 * depuis le premier d'entre eux. Le tri (ce qui est de la recette, ce qui ne l'est pas) est celui de `gestesADefaire`.
 */
async function journalDeRecette(auteurId: string): Promise<{ agirComme: GesteLu[]; directs: GesteLu[] }> {
  const agirComme = await lireGestes({ parVueExacteId: auteurId }, auteurId);
  const debut = agirComme.length ? agirComme[agirComme.length - 1]!.creeLe : null;
  const directs = debut ? await lireGestes({ principalId: auteurId, parVueExacteId: null, creeLe: { gte: debut } }, auteurId) : [];
  return { agirComme, directs };
}

const ensemble = (lus: readonly { agirComme: GesteLu[]; directs: GesteLu[] }[]): GesteLu[] =>
  gestesADefaire(lus.flatMap((l) => l.agirComme), lus.flatMap((l) => l.directs));

/**
 * LES GESTES DE RECETTE À DÉFAIRE d'un ou de plusieurs Super Admins (déjà vérifiés par l'appelant), ENSEMBLE, du plus récent
 * au plus ancien. Un seul auteur : exactement sa recette à lui.
 */
export async function gestesDeRecette(auteurIds: readonly string[]): Promise<GesteLu[]> {
  return ensemble(await Promise.all(auteurIds.map(journalDeRecette)));
}

export interface AuteurDeRecette {
  id: string;
  nom: string;
  /** Ses gestes de recette encore à défaire. */
  restants: number;
}

/**
 * LES SUPER ADMINS QUI ONT ENCORE DES GESTES DE RECETTE À DÉFAIRE (06/12/2026) — un bouton chacun sur la page « Agir comme »
 * (l'action revérifie l'auteur choisi), et le nombre de leurs gestes ENSEMBLE : défaits d'un seul passage, aucun geste de
 * l'un n'est refusé parce qu'un geste plus récent de l'autre a touché la même fiche. Un compte qui n'est plus Super Admin
 * n'a pas de bouton.
 */
export async function auteursDeRecette(): Promise<{ auteurs: AuteurDeRecette[]; ensemble: number }> {
  const marques = await prismaBrut.assistantGesteJournal.findMany({
    where: { parVueExacteId: { not: null }, annuleLe: null, origine: { notIn: JAMAIS_A_DEFAIRE } },
    distinct: ["parVueExacteId"], select: { parVueExacteId: true },
  });
  const ids = marques.map((m) => m.parVueExacteId).filter((id): id is string => Boolean(id));
  const comptes = ids.length
    ? await prismaBrut.user.findMany({ where: { id: { in: ids }, role: "SUPER_ADMIN" }, select: { id: true, name: true }, orderBy: { name: "asc" } })
    : [];
  const lus = await Promise.all(comptes.map(async (c) => ({ c, j: await journalDeRecette(c.id) })));
  const retenus = lus.map((l) => ({ ...l, restants: ensemble([l.j]).length })).filter((l) => l.restants > 0);
  return {
    auteurs: retenus.map((l) => ({ id: l.c.id, nom: l.c.name, restants: l.restants })),
    ensemble: retenus.length > 1 ? ensemble(retenus.map((l) => l.j)).length : retenus[0]?.restants ?? 0,
  };
}

/** Un geste encore ouvert après la purge, et s'il n'est que du travail de fond (rien de métier : tout y reste tel quel). */
export type GesteAClore = GesteLu & { travailDeFond: boolean };

/**
 * LES GESTES À CLORE APRÈS LA PURGE DE RECETTE (09/12/2026) — TOUS ceux encore ouverts faits en « Agir comme », quel que soit
 * le Super Admin, travail de fond compris, et ceux de son compte qui ont touché une fiche née de la recette
 * (`gestesADefaire`) ; ensemble, du plus récent au plus ancien. Jamais une annulation ni une purge.
 */
export async function gestesACloreApresPurge(): Promise<GesteAClore[]> {
  const marques = await prismaBrut.assistantGesteJournal.findMany({
    where: { parVueExacteId: { not: null }, annuleLe: null, origine: { notIn: JAMAIS_A_DEFAIRE } },
    distinct: ["parVueExacteId"], select: { parVueExacteId: true },
  });
  const lus = await Promise.all(marques.map((m) => m.parVueExacteId).filter((id): id is string => Boolean(id)).map(journalDeRecette));
  const recette = ensemble(lus);
  const pris = new Set(recette.map((g) => g.id));
  const fond = lus.flatMap((l) => l.agirComme).filter((g) => !pris.has(g.id));
  return [
    ...recette.map((g) => ({ ...g, travailDeFond: false })),
    ...fond.map((g) => ({ ...g, travailDeFond: !gesteDeRecette(g) })),
  ].sort(plusRecentDAbord);
}

/** Les tranches de purge de recette encore en place (non rétablies) — le bouton « Rétablir la purge » en dit le nombre. */
export async function purgesARetablir(): Promise<number> {
  return prismaBrut.assistantGesteJournal.count({ where: { origine: ORIGINE_PURGE, annuleLe: null } });
}

/**
 * LES FICHES NÉES DE LA RECETTE (purge de recette, 06/12/2026) — parmi les fiches de ces modèles (de ces identifiants,
 * s'ils sont donnés), celles dont la première création au journal est un geste « Agir comme » (`naissanceDeRecette`),
 * rendues par `Modele:id` avec ce geste. Une création, au journal, c'est un effet `ECRITURE` / `CREATE` qui nomme le
 * modèle et l'identifiant de la ligne. Deux lectures, jamais une par geste : les créations faites en « Agir comme », puis
 * TOUTES les créations de ces seules fiches (une fiche née d'un geste ordinaire en sort). Les annulations ne comptent pas :
 * une fiche qu'une annulation a fait revenir n'est pas née de cette annulation.
 */
export async function naissancesDeRecette(modeles: readonly string[], ids?: readonly string[]): Promise<Map<string, NaissanceDeRecette>> {
  const creation = { type: "ECRITURE", operation: "CREATE", modele: { in: [...modeles] } } satisfies Prisma.AssistantEffetWhereInput;
  const enAgirComme = await prismaBrut.assistantEffet.findMany({
    where: {
      ...creation, enregistrementId: ids ? { in: [...ids] } : { not: null },
      geste: { parVueExacteId: { not: null }, origine: { not: "annulation" } },
    },
    select: { enregistrementId: true }, distinct: ["enregistrementId"],
  });
  const fiches = enAgirComme.map((e) => e.enregistrementId).filter((id): id is string => Boolean(id));
  if (!fiches.length) return new Map();
  const creations = await prismaBrut.assistantEffet.findMany({
    where: { ...creation, enregistrementId: { in: fiches }, geste: { origine: { not: "annulation" } } },
    select: { modele: true, enregistrementId: true, geste: { select: { id: true, creeLe: true, principalId: true, parVueExacteId: true } } },
  });
  const parFiche = new Map<string, CreationLue[]>();
  for (const e of creations) {
    const cle = `${e.modele}:${e.enregistrementId}`;
    parFiche.set(cle, [...(parFiche.get(cle) ?? []), { gesteId: e.geste.id, creeLe: e.geste.creeLe, principalId: e.geste.principalId, parVueExacteId: e.geste.parVueExacteId }]);
  }
  const nees = new Map<string, NaissanceDeRecette>();
  for (const [cle, liste] of parFiche) {
    const n = naissanceDeRecette(liste);
    if (n) nees.set(cle, n);
  }
  return nees;
}
