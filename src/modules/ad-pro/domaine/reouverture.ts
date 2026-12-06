/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * ROUVRIR UNE DEMANDE VALIDÉE ET CLÔTURÉE — la règle commune des natures d'Ad & Pro.
 *
 * « Quand une demande est validée et clôturée, elle peut être réouverte par la Direction Marketing »
 * (Direction, 06/12/2026).
 *
 * Le sponsoring avait déjà ce geste (`rouvrirSponsoring`, §118.151) : sa clôture fige les postes, et sans
 * réouverture, une facture arrivée pour un autre montant faisait de la clôture une impasse (§118.63). Les
 * autres natures ont chacune leur clôture — « Terminée » pour une demande « autre », « Marquer réalisée »
 * pour une prise en charge, « Arrivé à terme » pour un contrat de consulting — et aucune n'avait le geste
 * inverse : une demande close par erreur, ou trop tôt, ne se reprenait qu'en en créant une seconde, qui
 * perdait ses postes, ses pièces et sa discussion.
 *
 * ── CE QUE CE MODULE DÉCIDE ────────────────────────────────────────────────────────────────
 *
 *   · QUELLE CLÔTURE SE ROUVRE, et vers QUEL ÉTAT — celui d'AVANT la clôture, jamais plus loin : rouvrir ne
 *     défait que la clôture, pas la validation qui l'a précédée.
 *
 *         sponsoring             CLOSED (avec sa date de clôture)  →  PRE_VALIDATED
 *         demande « autre »      DONE                              →  APPROVED
 *         prise en charge        COMPLETED                         →  APPROVED
 *         contrat de consulting  EXPIRED                           →  ACTIVE
 *
 *     Une ANNULATION n'est pas une clôture : elle est définitive (son motif l'a dit à l'annulation), et rien
 *     ici ne la rouvre. Un ÉVÉNEMENT n'a pas de clôture — aucun geste ne pose « réalisé » sur sa demande ; seul
 *     l'import de l'historique 2026 l'écrit —, donc pas de réouverture : rouvrir une ligne d'historique la
 *     laisserait « validée » sans aucun geste pour la refermer (§118.63). Le matériel promotionnel ne se clôt
 *     pas d'un geste non plus : le dossier se termine de lui-même quand son dernier chantier l'est.
 *
 *   · QUI ROUVRE : l'autorité de la CLÔTURE du sponsoring (`peutCloturer`) — la Direction Marketing, ou la
 *     Direction quand le parcours GELÉ de la demande s'arrêtait à elle (demande de la Direction Marketing née
 *     avant le 27/10/2026) ; le Super Admin toujours ; JAMAIS l'auteur de la demande. Défaire une clôture
 *     rouvre l'argent de la demande — ses postes, ses montants —, et l'on ne se rouvre pas un budget à
 *     soi-même. Une seule règle pour clore et rouvrir le sponsoring, et pour rouvrir les autres : deux
 *     lectures de « qui peut » finiraient par diverger (§118.5).
 *
 *   · LE MOTIF, obligatoire : défaire une validation se justifie, et c'est ce que le demandeur lira.
 *
 * Module PUR — l'action le relit au clic, l'écran le lit pour montrer (ou non) le geste.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import { LIBELLE_QUI_CLOTURE, peutCloturer, type FaitsCloturant, type QuiCloture } from "./cloture-sponsoring";

/** Les natures dont une clôture se rouvre. */
export type NatureReouvrable = "SPONSORING" | "AD_PRO_OTHER" | "CONGRESS_NATIONAL" | "CONGRESS_INTERNATIONAL" | "CONSULTING_CONTRACT";

export interface Reouverture {
  /** Le statut que la clôture écrit — le seul que la réouverture défait. */
  close: string;
  /** Le statut d'AVANT la clôture, que la réouverture rend. */
  rouverte: string;
  /** Ce que la personne lit avant de rouvrir : ce qui revient, et le geste qui referme. */
  consequence: string;
}

/**
 * LA TABLE DES RÉOUVERTURES — `as const` : les actions y lisent des statuts TYPÉS (Prisma refuse un statut
 * qui n'existe pas), et l'écran la même phrase que l'action applique.
 */
export const REOUVERTURE = {
  SPONSORING: {
    close: "CLOSED", rouverte: "PRE_VALIDATED",
    consequence: "Rouverte, elle revient à ses postes : le montant accordé et la validation finale sont retirés, puis « Valider et clôturer » la referme.",
  },
  AD_PRO_OTHER: {
    close: "DONE", rouverte: "APPROVED",
    consequence: "Rouverte, elle redevient prévalidée : ses postes se reprennent, puis « Terminée » la referme.",
  },
  CONGRESS_NATIONAL: {
    close: "COMPLETED", rouverte: "APPROVED",
    consequence: "Rouverte, elle redevient validée : ses professionnels et ses postes se reprennent, puis « Marquer réalisée » la referme.",
  },
  CONGRESS_INTERNATIONAL: {
    close: "COMPLETED", rouverte: "APPROVED",
    consequence: "Rouverte, elle redevient validée : ses professionnels et ses postes se reprennent, puis « Marquer réalisée » la referme.",
  },
  CONSULTING_CONTRACT: {
    close: "EXPIRED", rouverte: "ACTIVE",
    consequence: "Rouvert, il redevient en cours, à la même date de fin : « Prolonger » la repousse, « Arrivé à terme » le referme.",
  },
} as const satisfies Readonly<Record<NatureReouvrable, Reouverture>>;

/**
 * PEUT-ELLE ROUVRIR CETTE DEMANDE ? — l'autorité de la clôture, mot pour mot (`peutCloturer`) : le Super Admin
 * toujours ; sinon qui tient l'étape qui a tranché (la Direction Marketing, ou la Direction quand `qui` le
 * dit) ; jamais l'auteur de la demande.
 */
export function peutRouvrir(faits: FaitsCloturant, qui: QuiCloture): boolean {
  return peutCloturer(faits, qui);
}

/** Le refus de qui n'a pas l'autorité — il nomme qui l'a. */
export function refusReouverture(qui: QuiCloture): string {
  return `La réouverture de cette demande revient à ${LIBELLE_QUI_CLOTURE[qui]} (ou au Super Admin) — jamais à son auteur.`;
}

/**
 * UN CONTRAT DE CONSULTING n'a pas de circuit : sa réouverture revient à la Direction Marketing — sur le pôle Ad & Pro
 * SEULEMENT. Un contrat passé aux RH (§118.150, `pole: "RH"`) n'est plus une demande Ad & Pro : la Direction Marketing n'y
 * tranche rien, et seul le Super Admin le rouvre. Le pôle arrive en texte (`poleDe`, chez l'appelant) : ce module reste pur.
 */
export function peutRouvrirLeContrat(faits: FaitsCloturant, pole: string): boolean {
  return peutRouvrir({ ...faits, porteLeRoleQuiTranche: faits.porteLeRoleQuiTranche && pole === "AD_PRO" }, "DIRECTION_MARKETING");
}

export function refusReouvertureContrat(pole: string): string {
  return pole === "AD_PRO"
    ? refusReouverture("DIRECTION_MARKETING")
    : "Ce contrat est suivi par les Ressources humaines : sa réouverture ne revient pas à la Direction Marketing (le Super Admin seul).";
}

/** Le motif manque : on ne défait pas une clôture sans dire pourquoi. */
export const REFUS_MOTIF_REOUVERTURE = "Le motif de la réouverture est obligatoire : défaire une clôture se justifie, et le demandeur le lira.";

/** La phrase d'une écriture conditionnelle qui n'a rien trouvé : un autre geste est passé entre la lecture et l'écriture. */
export const REFUS_REOUVERTURE_CONCURRENTE = "La demande a changé entre-temps (déjà rouverte ?) : rechargez la fiche.";
