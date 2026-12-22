import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/session";
import { toNumber } from "@/lib/utils";
import { enSerie } from "@/lib/refs";
import { lireCorrections, type CorrectionsBc } from "@/lib/bons-de-commande/brouillon";
import { previsualiserDocument, type ApercuDocument, type DemandeDocument } from "@/platform/ia/artifact/factory";
import {
  brouillonPecPerime, empreinteDesPostes, lireSurcharges, NUMERO_A_LA_CONFIRMATION, REFUS_BROUILLON_PERIME, type SurchargesLignes,
} from "../../domaine/prise-en-charge/bc-brouillon";
import { montantLisible } from "../../domaine/prise-en-charge/fiches";
import { type Scope, SPEC, loadRequest, parentWhere } from "./actions-commun";
import {
  demandeDuBcPec, emettreBcPec, postesAMettreEnBc, postesDuTableauPourBc, prochainNumeroBcPec, REFUS_SANS_SOCIETE, societeDeLaDemande,
  type PosteAMettreEnBc, type ResultatLancement,
} from "./bc-pec";
import { refusEngagementPriseEnCharge } from "./engagement";
import { refusSiPorteDgFermee, signalerPorteDgSiBesoin } from "../porte-dg";
import { refusCategoriePourLaDemande } from "../categorie-budgetaire-serveur";
import { tiersDuFournisseurPec } from "../tiers-fiche";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BROUILLON DU BC D'UNE PRISE EN CHARGE, EN BASE (recette du 20/12/2026, PN12) — les règles pures sont dans
 * `domaine/prise-en-charge/bc-brouillon.ts`, la composition commune de la pièce dans `bc-pec.ts` (`demandeDuBcPec` : la même
 * pour l'aperçu et pour l'émission).
 *
 *   créer     « Préparer le BC » (tableau, un brouillon par fournisseur) et « Lancer les achats » (circuit d'avant) : les cases
 *             sont RETENUES (`CarePecBcBrouillonCase.cellId` unique), sous le verrou de la demande, après relecture ;
 *   relire    l'aperçu à blanc (« N° À attribuer à la confirmation ») — aucun numéro, aucune pièce au registre, aucun fichier ;
 *   confirmer les mêmes portes que l'émission d'avant (engagement, porte du DG, société, budget), l'empreinte relue (périmé :
 *             refusé), puis `emettreBcPec` — le numéro, le Word, le PDF ; le brouillon s'efface avec l'écriture des lignes ;
 *   supprimer rien n'est consommé : les cases redeviennent « à mettre en BC ».
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type OrigineBrouillon = "TABLEAU" | "LANCEMENT";

/**
 * UNE PRISE EN CHARGE CLOSE N'ENGAGE PLUS RIEN (recette du 20/12/2026) — réalisée, refusée ou annulée (transférée) : son
 * brouillon ne se relit, ne se corrige ni ne se confirme plus (la même règle que « Préparer le BC ») ; il se supprime seulement.
 * L'instance de circuit reste APPROVED quand la demande se clôt : la porte d'engagement seule ne le voyait pas.
 */
const PEC_CLOSES = ["REJECTED", "CANCELLED", "COMPLETED"];
export const REFUS_PEC_CLOSE = "Cette prise en charge est close (réalisée, refusée ou annulée) : son brouillon de BC ne se confirme plus — supprimez-le.";
export const pecClose = (req: { requestStatus: string }) => PEC_CLOSES.includes(req.requestStatus);

/**
 * LA FILE DE LA DEMANDE (recette du 20/12/2026) — préparer, corriger, supprimer et confirmer un brouillon passent l'un après
 * l'autre : une suppression ou une correction n'arrive plus entre l'émission de la pièce (numéro, Word, PDF) et l'écriture
 * de ses lignes — le numéro n'est plus consommé puis annulé, une correction n'est plus « enregistrée » après coup.
 */
export const dansLaFileDeLaPec = <T>(requestId: string, fn: () => Promise<T>): Promise<T> => enSerie(`pec-achats:${requestId}`, fn);

export interface BrouillonPec {
  id: string;
  scope: Scope;
  requestId: string;
  origine: OrigineBrouillon;
  fournisseur: string;
  fournisseurId: string | null;
  budgetCategoryId: string | null;
  empreinte: string;
  corrections: CorrectionsBc | null;
  numeroChoisi: string | null;
  surcharges: SurchargesLignes;
  /** Les cases retenues, dans l'ordre des lignes du BC. */
  cellIds: string[];
  montants: Map<string, number>;
  creeParId: string;
  createdAt: Date;
  updatedAt: Date;
}

const texte = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Les corrections gardées en JSON : `CorrectionsBc` et, à côté, le numéro choisi au registre (NNN/DG/AAAA). */
export function correctionsEnJson(c: CorrectionsBc | null, numeroChoisi: string | null): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (!c && !numeroChoisi) return Prisma.DbNull;
  return { ...(c ?? {}), ...(numeroChoisi ? { numeroChoisi } : {}) } as unknown as Prisma.InputJsonValue;
}

const SELECT = {
  id: true, congressNationalId: true, congressInternationalId: true, origine: true, fournisseur: true, fournisseurId: true, budgetCategoryId: true,
  empreinte: true, corrections: true, lignes: true, creeParId: true, createdAt: true, updatedAt: true,
  cases: { orderBy: { position: "asc" }, select: { cellId: true, montantDzd: true } },
} as const satisfies Prisma.CarePecBcBrouillonSelect;

function versBrouillon(r: Prisma.CarePecBcBrouillonGetPayload<{ select: typeof SELECT }>): BrouillonPec | null {
  const requestId = r.congressNationalId ?? r.congressInternationalId;
  if (!requestId) return null;
  const brutes = r.corrections && typeof r.corrections === "object" && !Array.isArray(r.corrections) ? (r.corrections as Record<string, unknown>) : null;
  return {
    id: r.id, scope: r.congressNationalId ? "NATIONAL" : "INTERNATIONAL", requestId,
    origine: r.origine === "LANCEMENT" ? "LANCEMENT" : "TABLEAU",
    fournisseur: r.fournisseur, fournisseurId: r.fournisseurId, budgetCategoryId: r.budgetCategoryId, empreinte: r.empreinte,
    corrections: lireCorrections(brutes), numeroChoisi: texte(brutes?.numeroChoisi), surcharges: lireSurcharges(r.lignes),
    cellIds: r.cases.map((c) => c.cellId), montants: new Map(r.cases.map((c) => [c.cellId, toNumber(c.montantDzd)])),
    creeParId: r.creeParId, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

export async function chargerBrouillonPec(id: string | null): Promise<BrouillonPec | null> {
  if (!id) return null;
  const r = await prisma.carePecBcBrouillon.findUnique({ where: { id }, select: SELECT });
  return r ? versBrouillon(r) : null;
}

/** Les brouillons d'une prise en charge, du plus ancien au plus récent. */
export async function brouillonsDeLaPec(scope: Scope, requestId: string): Promise<BrouillonPec[]> {
  const rows = await prisma.carePecBcBrouillon.findMany({ where: parentWhere(scope, requestId), orderBy: { createdAt: "asc" }, select: SELECT });
  return rows.map(versBrouillon).filter((b): b is BrouillonPec => b !== null);
}

/**
 * LES CASES DU BROUILLON TELLES QU'ELLES PARTIRAIENT AUJOURD'HUI — la même lecture que sa préparation (le tableau : billets et
 * hôtel acceptés ; le lancement : les postes validés du circuit d'avant), ses propres cases comprises. Dans l'ordre du brouillon.
 */
export async function relirePostesDuBrouillon(b: Pick<BrouillonPec, "id" | "scope" | "requestId" | "origine" | "cellIds">): Promise<PosteAMettreEnBc[]> {
  if (b.origine === "TABLEAU") return postesDuTableauPourBc(b.scope, b.requestId, b.cellIds, { brouillonId: b.id });
  const parId = new Map((await postesAMettreEnBc(b.scope, b.requestId, { brouillonId: b.id })).map((p) => [p.cellId, p]));
  return b.cellIds.map((id) => parId.get(id)).filter((p): p is PosteAMettreEnBc => Boolean(p));
}

/**
 * CRÉER LE BROUILLON — sous le verrou de la demande, après relecture (`relire` rend les mêmes postes, aux mêmes montants), les
 * cases retenues d'un coup. Une case déjà retenue par un autre brouillon (deux clics, deux onglets) fait tout refuser.
 */
export async function creerBrouillonPec(
  user: Pick<CurrentUser, "id">, scope: Scope, requestId: string,
  i: { origine: OrigineBrouillon; fournisseur: string; fournisseurId: string | null; budgetCategoryId: string | null; postes: PosteAMettreEnBc[]; relire: () => Promise<PosteAMettreEnBc[]> },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const CHANGE = "Les cases à mettre en BC viennent de changer (ou sont déjà dans un brouillon) : rechargez la page.";
  try {
    const id = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pec-achats'), hashtext(${requestId}))`;
      const relus = await i.relire();
      const pareil = relus.length === i.postes.length && relus.every((r, k) => r.cellId === i.postes[k]!.cellId && r.montant === i.postes[k]!.montant);
      if (!pareil) return null;
      const b = await tx.carePecBcBrouillon.create({
        data: {
          ...parentWhere(scope, requestId), origine: i.origine, fournisseur: i.fournisseur.slice(0, 160), fournisseurId: i.fournisseurId,
          budgetCategoryId: i.budgetCategoryId, empreinte: empreinteDesPostes(i.postes), creeParId: user.id,
          cases: { create: i.postes.map((p, k) => ({ cellId: p.cellId, montantDzd: p.montant, position: k })) },
        },
        select: { id: true },
      });
      return b.id;
    });
    return id ? { ok: true, id } : { ok: false, error: CHANGE };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: CHANGE };
    throw e;
  }
}

/**
 * LES PORTES DU BC, LES MÊMES À LA PRÉPARATION ET À LA CONFIRMATION — rien ne s'engage avant la prévalidation et l'accord, ni
 * au-dessus du seuil sans le DG (qui est alors prévenu) ; la demande a sa société ; la catégorie convient (nature, exercice, BU).
 */
export async function portesDuBcPec(
  scope: Scope, requestId: string, req: { companyId: string | null; requesterId: string | null; requestStatus: string }, cellIds: string[], budgetCategoryId: string | null,
): Promise<{ ok: true; societe: string } | { ok: false; error: string }> {
  if (pecClose(req)) return { ok: false, error: REFUS_PEC_CLOSE };
  const refus = await refusEngagementPriseEnCharge(scope, requestId, cellIds);
  if (refus) return { ok: false, error: refus };
  const refusDg = await refusSiPorteDgFermee(SPEC[scope].module, requestId);
  if (refusDg) {
    // LE DG EST PRÉVENU (recette 06/12/2026) : sans ce signal, la prise en charge n'entrait ni dans le centre Ad & Pro ni dans
    // le Mon espace du DG — bloquée en silence.
    await signalerPorteDgSiBesoin(SPEC[scope].module, requestId);
    return { ok: false, error: refusDg };
  }
  const societe = await societeDeLaDemande(req);
  if (!societe) return { ok: false, error: REFUS_SANS_SOCIETE };
  const refusCat = budgetCategoryId ? await refusCategoriePourLaDemande(budgetCategoryId, SPEC[scope].module, requestId) : null;
  if (refusCat) return { ok: false, error: refusCat };
  return { ok: true, societe };
}

export type ResultatPreparation =
  | { ok: true; brouillonId: string; fournisseur: string; total: number; lignes: number }
  | { ok: false; error: string };

/**
 * « LANCER LES ACHATS » (le circuit d'avant, 24/11/2026) — l'appelant a vérifié que c'est la Direction Marketing, sur une
 * demande qu'elle voit. Ce qui est validé et pas encore en BC est RETENU dans un brouillon (recette du 20/12/2026, PN12) :
 * la Direction Marketing le relit, le corrige, puis le confirme — c'est la confirmation qui numérote, comme au tableau.
 */
export async function lancerLesAchats(
  user: CurrentUser, scope: Scope, requestId: string, opts: { fournisseur?: string | null; budgetCategoryId?: string | null },
): Promise<ResultatPreparation> {
  return enSerie(`pec-achats:${requestId}`, async () => {
    const req = await loadRequest(scope, requestId);
    if (!req) return { ok: false, error: "Demande introuvable." };
    const postes = await postesAMettreEnBc(scope, requestId);
    if (postes.length === 0) return { ok: false, error: "Rien de validé n'attend un BC : validez d'abord les montants chiffrés des professionnels accordés (un poste déjà dans un brouillon de BC y attend sa confirmation)." };
    const portes = await portesDuBcPec(scope, requestId, req, postes.map((p) => p.cellId), opts.budgetCategoryId ?? null);
    if (!portes.ok) return portes;
    const fournisseur = opts.fournisseur?.trim() || `Prestataires de la prise en charge « ${req.name} »`;
    const cellIds = postes.map((p) => p.cellId);
    const cree = await creerBrouillonPec(user, scope, requestId, {
      origine: "LANCEMENT", fournisseur, fournisseurId: null, budgetCategoryId: opts.budgetCategoryId ?? null, postes,
      relire: async () => { const tous = new Map((await postesAMettreEnBc(scope, requestId)).map((p) => [p.cellId, p])); return cellIds.map((id) => tous.get(id)).filter((p): p is PosteAMettreEnBc => Boolean(p)); },
    });
    if (!cree.ok) return cree;
    return { ok: true, brouillonId: cree.id, fournisseur, total: totalDe(postes), lignes: postes.length };
  });
}

export const totalDe = (postes: readonly { montant: number }[]) => Math.round(postes.reduce((s, p) => s + p.montant * 100, 0)) / 100;

/** Ce que l'aperçu ou l'émission prend du brouillon : ses corrections, ses lignes, son numéro — ou la saisie en cours. */
export type ContenuDuBrouillon = Pick<BrouillonPec, "corrections" | "surcharges" | "numeroChoisi">;

/**
 * L'APERÇU DU BROUILLON, COMPOSÉ À BLANC — la demande de la fabrique de l'émission (`demandeDuBcPec`), le numéro remplacé par
 * « À attribuer à la confirmation » ; `contenu` : la saisie du composeur posée en mémoire (rien n'est écrit). Sous la
 * délégation de la prise en charge : la Direction Marketing relit son BC sans droit d'écriture Legal.
 */
export async function composerApercuBrouillonPec(
  user: CurrentUser, b: BrouillonPec, contenu: ContenuDuBrouillon | null, opts: { avecPdf?: boolean } = {},
): Promise<{ ok: true; r: ApercuDocument; demande: DemandeDocument; postes: PosteAMettreEnBc[]; annuaire: boolean; nom: string } | { ok: false; error: string }> {
  const req = await loadRequest(b.scope, b.requestId);
  if (!req) return { ok: false, error: "Prise en charge introuvable." };
  if (pecClose(req)) return { ok: false, error: REFUS_PEC_CLOSE };
  const postes = await relirePostesDuBrouillon(b);
  if (postes.length === 0 || brouillonPecPerime(b.empreinte, postes)) return { ok: false, error: REFUS_BROUILLON_PERIME };
  const societe = await societeDeLaDemande(req);
  if (!societe) return { ok: false, error: REFUS_SANS_SOCIETE };
  const [numero, { tiers, annuaire }] = await Promise.all([
    prochainNumeroBcPec(b.scope, b.requestId), tiersDuFournisseurPec({ fournisseurId: b.fournisseurId, fournisseur: b.fournisseur }),
  ]);
  const demande = demandeDuBcPec({ societe, tiers, postes, nom: req.name, numero, brouillon: contenu ?? b });
  const r = await previsualiserDocument(user, demande, {
    avecPdf: opts.avecPdf, numeroAffiche: NUMERO_A_LA_CONFIRMATION,
    delegation: `Prise en charge « ${req.name} » — aperçu du brouillon de BC (${b.fournisseur}, ${montantLisible(totalDe(postes))}), relu par la Direction Marketing`,
  });
  if (!r.ok) return { ok: false, error: r.motif };
  return { ok: true, r, demande, postes, annuaire, nom: req.name };
}

/**
 * CONFIRMER LE BROUILLON — dans la file de la demande : les portes de l'émission relues, l'empreinte relue (« brouillon
 * périmé »), puis `emettreBcPec` avec le contenu du brouillon : le numéro NNN/DG/AAAA, le Word, le PDF, le BC retenu jusqu'à
 * la signature de la Direction Marketing. Le brouillon disparaît dans la transaction qui écrit les lignes.
 */
export async function confirmerBrouillonPec(
  user: CurrentUser, brouillonId: string,
  opts: {
    /** Écrire la saisie du composeur DANS la file de la demande, juste avant l'émission (recette du 20/12/2026) : une
     *  correction, une suppression ou une autre confirmation ne s'intercale plus entre l'écriture et l'émission. */
    avantEmission?: (b: BrouillonPec) => Promise<{ ok: false; error: string } | null>;
  } = {},
): Promise<ResultatLancement> {
  const avant = await chargerBrouillonPec(brouillonId);
  if (!avant) return { ok: false, error: "Ce brouillon de BC n'existe plus (confirmé ou supprimé entre-temps) : rechargez la page." };
  return enSerie(`pec-achats:${avant.requestId}`, async () => {
    const lu = await chargerBrouillonPec(brouillonId);
    if (!lu) return { ok: false, error: "Ce brouillon de BC vient d'être confirmé ou supprimé : rechargez la page." };
    const req = await loadRequest(lu.scope, lu.requestId);
    if (!req) return { ok: false, error: "Prise en charge introuvable." };
    if (pecClose(req)) return { ok: false, error: REFUS_PEC_CLOSE };
    if (opts.avantEmission) {
      const refus = await opts.avantEmission(lu);
      if (refus) return refus;
    }
    const b = opts.avantEmission ? await chargerBrouillonPec(brouillonId) : lu;
    if (!b) return { ok: false, error: "Ce brouillon de BC vient d'être confirmé ou supprimé : rechargez la page." };
    const postes = await relirePostesDuBrouillon(b);
    if (postes.length === 0 || brouillonPecPerime(b.empreinte, postes)) return { ok: false, error: REFUS_BROUILLON_PERIME };
    const portes = await portesDuBcPec(b.scope, b.requestId, req, b.cellIds, b.budgetCategoryId);
    if (!portes.ok) return portes;
    const { tiers } = await tiersDuFournisseurPec({ fournisseurId: b.fournisseurId, fournisseur: b.fournisseur });
    const origine = b.origine === "TABLEAU" ? "préparé par la Direction Marketing depuis le tableau" : "lancé par la Direction Marketing d'après les montants validés";
    return emettreBcPec(user, b.scope, b.requestId, {
      req, societe: portes.societe, fournisseur: b.fournisseur, budgetCategoryId: b.budgetCategoryId, postes, tiers,
      brouillon: { id: b.id, corrections: b.corrections, surcharges: b.surcharges, numeroChoisi: b.numeroChoisi },
      relire: () => relirePostesDuBrouillon(b),
      delegation: (numero) => `Prise en charge « ${req.name} » — BC n°${numero} (${b.fournisseur}) ${origine}, brouillon relu et confirmé`,
    });
  });
}
