/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE RH — LA PORTE PURE (congés, paie, demandes et documents RH, notes de frais, organisation).
 *
 * Importable PARTOUT, navigateur compris : elle ne réexporte que `domaine/` — la fiche de congé, le
 * circuit N+1 → RH → DG, le coût d'une ligne de paie, l'état d'un virement, la fenêtre d'édition
 * d'une note de frais, la ligne hiérarchique. Aucune base, aucun Node, aucun montant déchiffré.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

// ── Congés : la fiche, le circuit N+1 → RH → DG, la file, l'escalade, les absences d'équipe
export { applyLeaveDecision, canDecideLeave, LEAVE_STAGE_LABELS, type LeaveStage, stageNotifyRoles } from "./domaine/leave-workflow";
export { type AbsenceDEquipe, aujourdhuiAlger, chevauchementsDe, couvreLeJour, jourDuConge, minuitUtc, type PeriodeCommune, periodesCommunes, plusJours } from "./domaine/absences";
export { refusDecisionSurSoi } from "./domaine/decision-sur-soi";

// ── Paie : coût, masse, correction, virement au centre de paiement, rattachement
export { amendImpact, canAmend, resolvedGross, validateAmounts } from "./domaine/payroll-amend";
export { decisionRattachement, phraseRattachement } from "./domaine/rattachement-paie";

// ── Demandes et documents RH, notes de frais, attestation de travail, ordre de mission
export { CATEGORIE_DU_DEPOT, HR_DOCUMENT_STATUSES, hrNature, suitesTraitementRh, refusTransitionDemandeRh, type HrNature } from "./domaine/hr-request-flow";
export { defaultVisibleToEmployee, resolveVisibility, shouldMirrorToDrive, visibilityLabel } from "./domaine/document-visibility";
export { canEditExpenseClaim, EXPENSE_EDIT_MINUTES, expenseAmountError, expenseEditDeadline, expenseEditLabel, type ExpenseEditState } from "./domaine/expense-claim";
export { accords, type ChampsAttestation, type Civilite, CIVILITES, dateCourteFr, dateLongueFr, LIBELLE_PROVENANCE, phraseNaissance, type ProvenanceChamp } from "./domaine/attestation-travail/regles";
export { MODES_TRANSPORT_MISSION, VALEURS_DU_MODELE } from "./domaine/ordre-mission/constantes";
// La signature et le cachet en ligne des documents RH générés (20/12/2026) : qui signe, ce que dit le sceau.
export {
  CHAMP_DESIGNATION_SIGNATAIRE_RH, CHAMP_SIGNATURE_RH, type DesignationSignataireRh, ecrireDesignation, enSuppleanceRh, estSigneEnLigne,
  type EtatSignatureRh, lireDesignation, lireSignaturePosee, mentionSceauRh, nomDuDocumentSigne, PHRASE_AUCUN_SIGNATAIRE_RH,
  REFUS_DROIT_SIGNATURE_RH, REFUS_RELECTURE_RH, refusSignataireRh, signataireRhPropose, type SignatureRhPosee, titreSignataireRh, TYPES_SIGNES_EN_LIGNE,
} from "./domaine/signature-rh";
// Les générateurs du Lot B (20/12/2026) : titre et attestation de congé, convocation à un entretien (les formulaires les lisent).
export {
  CHAMPS_DOCUMENT_CONGE, type ChampsDocumentConge, type CongeAccorde, joursEnToutesLettres, LIBELLE_DOCUMENT_CONGE, LIBELLE_TYPE_CONGE,
  NATURE_DOCUMENT_CONGE, type NatureDocumentConge, refusDocumentConge,
} from "./domaine/documents-rh/conge";
export { type ChampsConvocation, dateAvecJourFr, heureFr, LIBELLE_CONVOCATION, refusConvocation } from "./domaine/documents-rh/convocation";

// ── Organisation : ligne hiérarchique, arbre d'équipe, indicateurs, départ
export { type DepartmentNodeLite, type EmployeeNode, managementChainOf, type ManagerSource, managesAnyone, resolveManager } from "./domaine/reporting-line";
export { echeancesDeLaFiche, type EcheanceRh, type FicheEcheances, finDEssai } from "./domaine/echeances";
export { flattenTree, subtreeOf, type TeamTreeNode } from "./domaine/team-tree";
export { avecLiens, type CommonCounts, commonKpis, JOB_LABEL, type JobCounts, jobKpis, jobOf, type LiensKpi, NO_JOB_KPI_NOTE, type TeamJob, type TeamKpi } from "./domaine/team-kpis";

// ── Les directeurs : le responsable de chaque département (organigramme), la Direction des opérations, qui autorise une formation
export { type DepartementOrganigramme, estDirecteurDe, estDirectionDesOperations } from "./domaine/directeurs";

// ── Fin de contrat : motifs, circuit RH → N+1 → DG, liste de sortie, solde de tout compte, certificat de travail
export {
  CATEGORIES_TACHE, circuitDuDepart, departEchu, estCategorieTache, estMotifDepart, LIBELLE_CATEGORIE_TACHE, LIBELLE_MARCHE,
  LIBELLE_MOTIF_DEPART, LIBELLE_STATUT_DEPART, lireSoldeSaisi, MOTIFS_DEPART, OBJET_DEPART_SALARIE, refusSaisieDepart,
  soldePrerempli, SOURCE_CERTIFICAT, SOURCE_COMPTE, SOURCE_SOLDE, SOURCE_TRANSFERT_SUJETS, SOURCE_TRANSFERT_TACHES,
  statutApresValidation, STATUTS_DEPART, STATUTS_DEPART_OUVERTS, tachesDeSortie, totauxSolde,
  type CategorieTache, type EtapeDepart, type LigneSolde, type MarcheDepart, type MotifDepart, type SensSolde,
  type SourcesSolde, type SourcesSortie, type StatutDepart, type TacheProposee,
} from "./domaine/depart/regles";
export { corpsCertificatParDefaut, lireCertificatSaisi, nomCertificat, refusCertificat, valeursCertificat, type ChampsCertificat } from "./domaine/depart/certificat";

// ── Le compte applicatif naît avec la fiche (invitation, jamais de mot de passe)
export { decisionCompteSalarie, emailDeConnexion, roleDuCompteSalarie, type DecisionCompte } from "./domaine/compte-salarie";
