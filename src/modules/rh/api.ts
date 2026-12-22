/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE RH — LA PORTE SERVEUR (congés, paie, avances, notes de frais, documents RH, organisation).
 *
 * Hors de `src/modules/rh/`, on importe CE fichier (ou `./partage` pour les règles pures, ou les
 * fichiers d'actions), jamais `domaine/` ni `infra/` : tenu par ESLint et `src/modules/frontieres.test.ts`.
 *
 * Tables possédées : `Employee` (fiche RH), `LeaveRequest`, `SalaryAdvance`, `PayrollEntry`, `PayrollWire`,
 * `HrDocumentRequest` (demandes, notes de frais, entrevues), `EmployeeDocument`.
 *
 * Ce que la porte ne fait PAS :
 *   - elle ne DÉCHIFFRE rien : salaires, IBAN et NIN se lisent par `@/modules/coffre/api-lecture`,
 *     depuis les pages RH seulement (une action, que l'assistant peut appeler, n'écrit que) ;
 *   - elle ne PAIE pas : la paie part au centre de paiement (Finances) comme une demande, et c'est
 *     le règlement de l'ordre qui rappelle `solderVirementPaie` (fait du virement, masse salariale) ;
 *   - les droits délégués d'un absent (`lib/hr/stand-in*`) et « qui voit les salaires »
 *     (`lib/hr/confidentialite`) restent au socle des droits : `rbac.ts` et le coffre les lisent.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export * from "./partage";

// ── Congés : la fiche, le circuit N+1 → RH → DG, la file, l'escalade, les absences d'équipe
export { attachLeaveFiles, createLeaveRequest, HR_TYPE_TO_LEAVE, hrTypeIsLeave, leaveDecider, revalidateLeaveViews, superieurHierarchiqueDe } from "./infra/leave-core";
export { leaveFormContext } from "./infra/leave-form-context";
export { remonterConge, trancherSousEscalade } from "./infra/conge-escalade";

// ── Paie : coût, masse, correction, virement au centre de paiement, rattachement
export { chargerSalairesPartis } from "./infra/salaires-partis";

// ── Demandes et documents RH, notes de frais, attestation de travail, ordre de mission
export { estEtatRhTraite, marquerDemandeRhTraitee } from "./infra/hr-demande-traitee";
export { archiveHrRequestIfDone } from "./infra/archive-demande-rh";
export { mirrorEmployeeContractToDrive } from "./infra/hr-drive-mirror";
export { genererEtRemettreAttestation, type PreparationAttestation, preparerAttestationTravail } from "./infra/attestation-travail-depot";
export { remplirOrdreDeMission } from "./infra/ordre-mission/modele";
export { genererEtRemettreOrdreDeMission, referenceOrdreMissionSuggeree, societeDeLOrdreDeMission } from "./infra/ordre-mission-depot";
// La signature et le cachet en ligne des documents générés (20/12/2026) : qui signe, ce qui attend, le geste, la tâche.
export { estSuperAdminRh, peutSignerDocumentsRh, type SignataireRhOption, signataireRhChoisi, signatairesRhPossibles, societeDeLaDemandeRh } from "./infra/signature-rh/signataires";
export { demandeSigneePar, designerSignataireRh, etatSignatureDemandeRh, prevenirSignataireRh, type SignatureEnAttente, signatureEnAttente, type TacheSignatureRh, tachesSignatureRh } from "./infra/signature-rh/remise";
export { type ResultatSignatureRh, signerDocumentDemandeRh } from "./infra/signature-rh/signer";
// Les générateurs du Lot B (20/12/2026) : titre et attestation de congé, convocation à un entretien — générés, puis signés en ligne.
export { CHAMP_AUDIT_DOCUMENT_CONGE, type CongeAccordeOption, genererEtRattacherDocumentConge, type PreparationDocumentConge, preparerDocumentConge } from "./infra/documents-rh/conge-depot";
export { CHAMP_AUDIT_CONVOCATION, genererEtRattacherConvocation, type PreparationConvocation, preparerConvocation } from "./infra/documents-rh/convocation-depot";

// ── Organisation : ligne hiérarchique, arbre d'équipe, indicateurs, départ, directeurs
export { compteSuitLaFiche } from "./infra/depart";
export { autorisateursDeLaFormation, departementsDiriges, societesOuJAutoriseLesFormations } from "./infra/directeurs";

// ── Le compte applicatif créé avec la fiche ; la fin de contrat (circuit, sortie, solde, certificat, fermeture)
export { creerCompteDuSalarie, etatCompteSalarie, type IssueCompte, renouvelerInvitationSalarie } from "./infra/compte-salarie";
export { annulerDepart, corrigerDepart, ouvrirDepart, type SaisieDepart, suiteDecisionDepart } from "./infra/depart-circuit";
export { cocherTacheDeSortie, ecrireTacheDeSortie, enregistrerSolde, preparerLaSortie, retirerTacheDeSortie, transfererAuRepreneur } from "./infra/depart-sortie";
export { champsCertificatPreremplis, emettreCertificat, enregistrerCertificat } from "./infra/depart-certificat";
export { fermerLesDepartsEchus, fermerSiEchu } from "./infra/depart-cloture";
export { type DepartDTO, getDepartDeLaFiche } from "./infra/requetes/depart";

// ── Lectures des écrans
export { getLeavesToDecide, getMyAdvances, getMyLeaveBalance, getMyLeaveRequests, getRhData } from "./infra/requetes/hr";
export { getEmployeeHrDossier, getHrRequestQueue, getHrRequestsPretes, getMyHrDossier, type HrDocumentDTO, type HrQueueItem, type HrRequestDTO } from "./infra/requetes/hr-documents";
// La fiche d'UNE demande (20/12/2026) : tous statuts, même périmètre que la file (`clauseSalariesVisibles`).
export { type DemandeRhDetail, type EvenementDemandeRh, lireDemandeRh } from "./infra/requetes/demande-rh";
export { getHrPulse } from "./infra/requetes/hr-pulse";
// Les échéances de la fiche (fin de contrat, essai, visite médicale) — branchées dans « Aujourd'hui » (`lib/echeances/registre.ts`).
export { lireEcheancesRh } from "./infra/requetes/echeances";
export { complementsConges, discussionsDesConges } from "./infra/requetes/conges-discussion";
