import type { AdProItemKind, AdProItemStatus } from "@prisma/client";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * ENVOYER LE POSTE À L'ASSISTANTE — après la validation de sa création (Direction, 06/12/2026, redit le 07/12).
 *
 * « Tout poste ajouté par une autre personne qu'Assia attend la prévalidation d'Assia ; ensuite, on peut l'envoyer à Radia,
 * qui commence à travailler dessus. » Le délégué ajoute donc ses postes, et son suivi simple lui donne le geste qui suit :
 *   • poste « par une agence » : la PROSPECTION d'agences (`demanderProspection`), avec son cahier des charges ;
 *   • billetterie, hôtellerie : les FICHES PRÊTES (`envoyerFichesPretes`, le geste de « Envoyer les fiches prêtes ») — une
 *     fiche par personne, qui font naître les lignes « Billet » / « Hôtel » du bureau du secrétariat (07/12/2026) ;
 *   • tout autre poste : la demande de DEVIS au secrétariat (`demanderPieceSecretariat`, nature DEVIS).
 * Rien ne part avant la validation de la création (`creationAValider`, les gardes des actions le redisent).
 *
 * Module PUR : il se lit à l'écran et dans les tests.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type EnvoiAssistante =
  /** La Direction Marketing n'a pas encore validé la création du poste. */
  | { etat: "A_VALIDER" }
  /** Validé, pas encore parti : le geste à proposer. */
  | { etat: "A_ENVOYER"; geste: "PROSPECTION" | "DEVIS" | "FICHES" }
  /** Billetterie, hôtellerie : aucune fiche n'est prête — il manque des informations, ou il n'y a pas encore de fiche. */
  | { etat: "A_COMPLETER" }
  /** Déjà chez l'assistante (prospection demandée, une demande de devis ouverte, ou toutes les fiches parties). */
  | { etat: "ENVOYE" }
  /** Rien à envoyer : poste du stock, ou poste déjà décidé. */
  | { etat: "SANS_OBJET" };

/** Où en sont les fiches d'un poste de billetterie ou d'hôtellerie (une par personne) — lues sur leur envoi (`EnvoiVue`). */
export interface FichesEnvoi {
  /** Combien de fiches le poste porte. */
  total: number;
  /** Prêtes à partir : complètes, jamais envoyées — ou modifiées après l'envoi (les mêmes que « Envoyer les fiches prêtes »). */
  pretes: number;
  /** Chez l'assistante, ou déjà réservées. */
  parties: number;
  /** Pas prêtes : il manque quelque chose (ou l'assistante l'a signalé). */
  incompletes: readonly { nom: string; manques: readonly string[] }[];
}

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
  /** Billetterie, hôtellerie : l'état de ses fiches. Absent : aucune fiche lue. */
  fiches?: FichesEnvoi;
}

/** Les statuts où le poste se prépare encore : au-delà, il est décidé, et l'assistante travaille déjà dans son circuit. */
const EN_PREPARATION: readonly AdProItemStatus[] = ["DRAFT", "REVISION", "PENDING"];

/** Les natures qui partent FICHE PAR FICHE : une personne, un billet ou un hôtel. */
const PAR_FICHES: readonly AdProItemKind[] = ["TICKETING", "ACCOMMODATION"];
export const envoiParFiches = (kind: AdProItemKind): boolean => PAR_FICHES.includes(kind);

export function envoiALAssistante(f: FaitsEnvoi): EnvoiAssistante {
  if (f.kind === "STOCK_MATERIAL") return { etat: "SANS_OBJET" };
  const parFiches = envoiParFiches(f.kind);
  // Les fiches vivent au-delà de l'accord : l'assistante réserve après lui, et une fiche à compléter revient au demandeur.
  if (!EN_PREPARATION.includes(f.status) && !(parFiches && f.status === "APPROVED")) return { etat: "SANS_OBJET" };
  // La même règle que `creationAValider` (domaine/postes.ts) : un brouillon dont la création n'est pas validée.
  if (f.status === "DRAFT" && f.creationValideeLe === null) return { etat: "A_VALIDER" };
  if (parFiches) {
    const x = f.fiches ?? { total: 0, pretes: 0, parties: 0, incompletes: [] };
    if (x.pretes > 0) return { etat: "A_ENVOYER", geste: "FICHES" };
    if (x.incompletes.length > 0 || x.total === 0) return { etat: "A_COMPLETER" };
    return { etat: "ENVOYE" };
  }
  if (f.voie === "AGENCE") return f.prospectionDemandee ? { etat: "ENVOYE" } : { etat: "A_ENVOYER", geste: "PROSPECTION" };
  return f.demandesOuvertes.includes("DEVIS") ? { etat: "ENVOYE" } : { etat: "A_ENVOYER", geste: "DEVIS" };
}

/** Les états d'une fiche qui disent qu'elle est partie (chez l'assistante, ou réservée). */
const PARTIES = ["ENVOYEE", "PRISE", "DEVIS_RECU", "RESERVEE"];

/**
 * LES FICHES D'UN POSTE, RÉSUMÉES POUR L'ENVOI — la même lecture que « Envoyer les fiches prêtes » (`fichesAEnvoyer`) : prête
 * (ou modifiée après l'envoi) et rien qui manque. `etat: null` : fiche sans état lu — elle se compte, elle n'est pas prête.
 */
export function fichesDeLEnvoi(fiches: readonly { nom: string; etat: string | null; manques: readonly string[]; motif?: string | null }[]): FichesEnvoi {
  let pretes = 0;
  let parties = 0;
  const incompletes: { nom: string; manques: readonly string[] }[] = [];
  for (const f of fiches) {
    if (f.manques.length === 0 && (f.etat === "PRETE" || f.etat === "MODIFIEE_APRES_ENVOI")) pretes += 1;
    else if (f.etat !== null && PARTIES.includes(f.etat)) parties += 1;
    else if (f.manques.length > 0 || f.etat === "BROUILLON" || f.etat === "MANQUE_SIGNALE" || f.etat === null) {
      incompletes.push({ nom: f.nom, manques: f.manques.length > 0 ? f.manques : f.motif ? [f.motif] : ["à vérifier"] });
    }
  }
  return { total: fiches.length, pretes, parties, incompletes };
}

/** La phrase du suivi simple, pour chaque état. */
export const PHRASE_ENVOI: Record<EnvoiAssistante["etat"], string> = {
  A_VALIDER: "En attente de la validation de la Direction Marketing.",
  A_ENVOYER: "Création validée par la Direction Marketing : envoyez-le à l'assistante, qui commence à travailler dessus.",
  A_COMPLETER: "Création validée par la Direction Marketing : complétez les fiches qui le disent, puis envoyez-les à l'assistante.",
  ENVOYE: "Chez l'assistante, qui travaille dessus.",
  SANS_OBJET: "",
};

/** La phrase d'un poste sans fiche — le délégué ne les ajoute pas depuis son suivi : la Direction Marketing le fait sur le poste. */
export const PHRASE_SANS_FICHE = "Aucune fiche sur ce poste : demandez à la Direction Marketing d'y ajouter les personnes (une fiche par personne).";
