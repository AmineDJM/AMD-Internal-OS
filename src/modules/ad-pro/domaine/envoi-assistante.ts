import type { AdProItemKind, AdProItemStatus } from "@prisma/client";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * ENVOYER LE POSTE À L'ASSISTANTE — après la validation de sa création (Direction, 06/12/2026).
 *
 * « Tout poste ajouté par une autre personne qu'Assia attend la prévalidation d'Assia ; ensuite, on peut l'envoyer à Radia,
 * qui commence à travailler dessus. » Le délégué ajoute donc ses postes, et son suivi simple lui donne le geste qui suit :
 *   • poste « par une agence » : la PROSPECTION d'agences (`demanderProspection`), avec son cahier des charges ;
 *   • tout autre poste : la demande de DEVIS au secrétariat (`demanderPieceSecretariat`, nature DEVIS).
 * Rien ne part avant la validation de la création (`creationAValider`, les gardes des deux actions le redisent).
 *
 * Module PUR : il se lit à l'écran et dans les tests.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type EnvoiAssistante =
  /** La Direction Marketing n'a pas encore validé la création du poste. */
  | { etat: "A_VALIDER" }
  /** Validé, pas encore parti : le geste à proposer. */
  | { etat: "A_ENVOYER"; geste: "PROSPECTION" | "DEVIS" }
  /** Déjà chez l'assistante (prospection demandée, ou une demande de devis ouverte). */
  | { etat: "ENVOYE" }
  /** Rien à envoyer : poste du stock, ou poste déjà décidé. */
  | { etat: "SANS_OBJET" };

export interface FaitsEnvoi {
  kind: AdProItemKind;
  status: AdProItemStatus;
  voie: "AGENCE" | "DIRECT" | null;
  /** ISO, ou `null` tant que la Direction Marketing n'a pas validé la création. */
  creationValideeLe: string | null;
  /** Poste « par une agence » : la prospection est-elle déjà demandée ? */
  prospectionDemandee: boolean;
  /** Les natures des demandes au secrétariat encore ouvertes sur le poste (« DEVIS », « FACTURE »…). */
  demandesOuvertes: readonly string[];
}

/** Les statuts où le poste se prépare encore : au-delà, il est décidé, et l'assistante travaille déjà dans son circuit. */
const EN_PREPARATION: readonly AdProItemStatus[] = ["DRAFT", "REVISION", "PENDING"];

export function envoiALAssistante(f: FaitsEnvoi): EnvoiAssistante {
  if (f.kind === "STOCK_MATERIAL") return { etat: "SANS_OBJET" };
  if (!EN_PREPARATION.includes(f.status)) return { etat: "SANS_OBJET" };
  // La même règle que `creationAValider` (domaine/postes.ts) : un brouillon dont la création n'est pas validée.
  if (f.status === "DRAFT" && f.creationValideeLe === null) return { etat: "A_VALIDER" };
  if (f.voie === "AGENCE") return f.prospectionDemandee ? { etat: "ENVOYE" } : { etat: "A_ENVOYER", geste: "PROSPECTION" };
  return f.demandesOuvertes.includes("DEVIS") ? { etat: "ENVOYE" } : { etat: "A_ENVOYER", geste: "DEVIS" };
}

/** La phrase du suivi simple, pour chaque état. */
export const PHRASE_ENVOI: Record<EnvoiAssistante["etat"], string> = {
  A_VALIDER: "En attente de la validation de la Direction Marketing.",
  A_ENVOYER: "Création validée par la Direction Marketing : envoyez-le à l'assistante, qui commence à travailler dessus.",
  ENVOYE: "Chez l'assistante, qui travaille dessus.",
  SANS_OBJET: "",
};
