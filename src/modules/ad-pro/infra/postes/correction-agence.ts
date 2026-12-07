import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { hasRole } from "@/lib/rbac/roles";
import { sansBloquer } from "@/lib/journal";
import { toNumber } from "@/lib/utils";
import { lienPosteAdPro, lienPosteAssistante } from "@/lib/chemins/ad-pro";
import { ecrireAuFil } from "../fil";
import { audit, devisDuPoste, peutTrancherSur, prevenirDuPoste, reprojeterMontantDemande } from "./commun";
import { montantDesLignesRetenues } from "../../domaine/choix-agences";
import { phraseMontantSuivi, REFUS_CORRECTION_AGENCE, refusCorrectionSousBc } from "../../domaine/correction-lignes";
import type { AdProParent } from "../../domaine/postes";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CORRIGER LES LIGNES D'UN DEVIS D'AGENCE APRÈS SA TRANSMISSION (Super Admin, 07/12/2026) — ce que la base lit et écrit.
 *
 * Les règles sont dans `domaine/correction-lignes.ts` ; les gestes restent ceux d'avant (`enregistrerLignesDuDevis`,
 * `validerLignesDuDevis`, `lireLesLignesDuDevis`) : ce module leur donne le parcours du poste (qui corrige, l'agence est-elle
 * choisie ?), le refus d'un BC émis, et la SUITE d'une correction — le montant du poste qui suit ses lignes retenues (et, avec
 * lui, la demande, la déclaration et la porte du DG), la discussion du poste et les personnes à prévenir. Le brouillon du BC
 * refait sur les lignes corrigées vit avec les autres gestes du brouillon (`brouillonSurLesLignesCorrigees`, `infra/bc-devis`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le parcours agence d'un poste dont les devis sont transmis, lu pour corriger leurs lignes. */
export interface ParcoursCorrection {
  /** L'assistante chargée de la prospection. */
  assistanteId: string | null;
  /** La Direction Marketing qui a choisi l'agence (à défaut, celle qui a demandé la prospection) — prévenue d'une correction. */
  directionId: string | null;
  /** L'agence est choisie : ses lignes cochées sont retenues pour ce poste. */
  retenue: boolean;
  /** Le devis de l'agence retenue (pièce Legal). */
  agenceDevisId: string | null;
  /** Qui corrige : la Direction Marketing (ou le Super Admin)… */
  marketing: boolean;
  /** … ou l'assistante du poste. */
  assistante: boolean;
}

/**
 * LE PARCOURS AGENCE DU POSTE, POUR CORRIGER SES LIGNES — `parcours: null` hors du parcours agence ou avant la transmission
 * des devis (la règle d'avant : l'assistante les dépose et les corrige). Transmis, les lignes se corrigent par l'assistante du
 * poste, la Direction Marketing ou le Super Admin — toute autre personne (le délégué, un collègue qui décrit les postes) est
 * refusée.
 */
export async function parcoursDeLaCorrection(
  user: SessionUser, item: { id: string; voie?: string | null }, owner: { parent: AdProParent; id: string },
): Promise<{ ok: true; parcours: ParcoursCorrection | null } | { ok: false; error: string }> {
  if (item.voie !== "AGENCE") return { ok: true, parcours: null };
  const exec = await prisma.adProExecutionPoste.findUnique({
    where: { itemId: item.id },
    select: { assistanteId: true, devisTransmisAt: true, agenceDevisId: true, agenceRetenueAt: true, agenceRetenueParId: true, prospectionDemandeeParId: true },
  });
  if (!exec?.devisTransmisAt) return { ok: true, parcours: null };
  const assistante = Boolean(exec.assistanteId) && exec.assistanteId === user.id;
  const marketing = hasRole(user, "SUPER_ADMIN") || (await peutTrancherSur(user, owner)).marketing;
  if (!assistante && !marketing) return { ok: false, error: REFUS_CORRECTION_AGENCE };
  return {
    ok: true,
    parcours: {
      assistanteId: exec.assistanteId, directionId: exec.agenceRetenueParId ?? exec.prospectionDemandeeParId,
      retenue: Boolean(exec.agenceRetenueAt), agenceDevisId: exec.agenceDevisId, marketing, assistante,
    },
  };
}

/** Le refus d'une correction sous un BC émis (07/12/2026) : son état — signé par la Direction Marketing, par les Finances, facturé — et le remède. */
export async function refusSousLeBc(bc: { id: string; reference: string | null; signe: boolean; facture: string | null }): Promise<string> {
  const sig = await prisma.signatureBC.findUnique({ where: { legalDocumentId_qualite: { legalDocumentId: bc.id, qualite: "DIRECTION_MARKETING" } }, select: { id: true } });
  return refusCorrectionSousBc({ reference: bc.reference, signe: bc.signe, facture: bc.facture, signeMarketing: Boolean(sig) });
}

/** Le montant du poste avant et après une correction de ses lignes retenues. */
export interface MontantSuivi { avant: number | null; apres: number; ttc: boolean }

/**
 * LE MONTANT DU POSTE SUIT SES LIGNES RETENUES — la même arithmétique que le choix de l'agence (`montantDesLignesRetenues`).
 * Changé, il change le total de la demande : la reprojection suit, comme pour tout montant de poste (montant de la demande,
 * déclaration, porte du DG — rouverte et signalée quand le total dépasse ce que le DG a validé). `null` : rien n'a changé.
 */
export async function suivreLeMontantDuPoste(
  user: SessionUser, item: { id: string; label: string }, owner: { parent: AdProParent; id: string }, pieceId: string,
): Promise<MontantSuivi | null> {
  const d = await devisDuPoste(item.id, pieceId);
  if (!d || d.nbValidees === 0) return null;
  const apres = montantDesLignesRetenues(d);
  const lu = await prisma.adProItem.findUnique({ where: { id: item.id }, select: { amountGranted: true } });
  const avant = lu?.amountGranted != null ? toNumber(lu.amountGranted) : null;
  if (avant !== null && Math.round(avant * 100) === Math.round(apres * 100)) return null;
  // Un poste accordé, sans ordre de dépense : un montant sur lequel une pièce comptable est née ne change pas en silence.
  const r = await prisma.adProItem.updateMany({
    where: { id: item.id, status: "APPROVED", expenseOrderId: null, orderStage: { not: "ISSUED" } },
    data: { amountGranted: apres, updatedById: user.id },
  });
  if (r.count === 0) return null;
  await audit(user, owner.parent, owner.id, "UPDATE",
    `Poste « ${item.label} » — montant accordé suivi de ses lignes retenues corrigées : ${avant === null ? "—" : avant.toLocaleString("fr-FR")} → ${apres.toLocaleString("fr-FR")} DZD.`);
  await reprojeterMontantDemande(owner.parent, owner.id);
  return { avant, apres, ttc: d.entete.tvaRate !== null };
}

/**
 * DIRE LA CORRECTION — dans la discussion du poste (sans montants ni quantités : le délégué la lit, il suit sans les détails),
 * à la Direction Marketing quand c'est l'assistante qui corrige, et à l'assistante quand la Direction Marketing corrige le
 * devis dont elle finalise le BC (avec les valeurs : avant → après). Best-effort : la correction est déjà écrite.
 */
export async function direLaCorrection(a: {
  user: SessionUser & { name?: string | null };
  item: { id: string; label: string };
  owner: { parent: AdProParent; id: string };
  ref: string;
  parcours: ParcoursCorrection;
  devis: string;
  geste: "CORRECTION" | "COMMANDE";
  /** Les changements avec leurs valeurs (`phrasesDesChangements(…, { valeurs: true })`). */
  details: readonly string[];
  /** Les mêmes, sans valeurs. */
  resume: readonly string[];
  montant: MontantSuivi | null;
  brouillonRefait: boolean;
}): Promise<void> {
  if (a.details.length === 0) return;
  const quoi = a.geste === "CORRECTION" ? `Lignes du devis « ${a.devis} » corrigées après leur transmission` : `Lignes commandées du devis « ${a.devis} » modifiées`;
  const suite = [a.montant ? "Le montant du poste suit ses lignes retenues." : "", a.brouillonRefait ? "Le BC à finaliser reprend les lignes corrigées." : ""].filter(Boolean).join(" ");
  await ecrireAuFil({ entityType: "AD_PRO_ITEM", entityId: a.item.id, authorId: a.user.id, body: `${quoi} : ${a.resume.join(" ; ")}.${suite ? ` ${suite}` : ""}`.slice(0, 2000) })
    .catch(sansBloquer("ad-pro.correction.ecrireAuFil"));
  const body = `${a.ref} — « ${a.item.label} », devis « ${a.devis} » : ${a.details.join(" ; ")}.${a.montant ? ` ${phraseMontantSuivi(a.montant.avant, a.montant.apres, a.montant.ttc)}` : ""}`.slice(0, 600);
  const qui = a.user.name ?? "Quelqu'un";
  // L'ASSISTANTE A CORRIGÉ : la Direction Marketing, qui choisit et signe la commande, le sait (et ce que ça change).
  if (!a.parcours.marketing && a.parcours.directionId && a.parcours.directionId !== a.user.id) {
    await prevenirDuPoste({ userId: a.parcours.directionId, title: `Lignes d'un devis d'agence corrigées par ${qui}`, body, link: lienPosteAdPro(a.owner.parent, a.owner.id, a.item.id) });
  }
  // LA DIRECTION MARKETING A CORRIGÉ le devis dont l'assistante finalise le BC : elle le sait avant de le soumettre.
  if (!a.parcours.assistante && a.parcours.retenue && a.parcours.assistanteId && a.parcours.assistanteId !== a.user.id) {
    await prevenirDuPoste({ userId: a.parcours.assistanteId, title: `Lignes du devis corrigées par ${qui}`, body, link: lienPosteAssistante(a.item.id) });
  }
}
