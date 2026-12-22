import type { DeclarationAnnulation } from "../declarations";

/**
 * K10c — LES AUTRES ACTIONS MÉTIER (décision 0044) : Ad & Pro, congrès, avances RH, juridique, promo, réservations,
 * validations, réglages de l'Assistant IA, diffusion de masse. Chaque ligne est enveloppée par `actionReversible`
 * (`lib/effets/reversible.ts`), suit la politique d'annulation (`lib/effets/politiques.ts` : tout ou rien, rectificatif,
 * gestes inverses métier), et a son banc qui l'EXÉCUTE puis l'ANNULE contre la base (`lib/effets/reversibles-*.test.ts`,
 * cliquet `reversibles-metiers.test.ts`).
 *
 *   • « retour »       — l'état d'avant revient (statut remis, valeurs d'avant réécrites, création retirée, corbeille).
 *   • « compensation » — un geste inverse tracé : ordre de paiement passé à ANNULÉ, rectificatif à qui avait lu, envoi
 *                        retiré dans sa fenêtre ou compensé après.
 */

const retour = (raison: string): DeclarationAnnulation => ({ annulation: "retour", mecanisme: "journal", raison });
const compensation = (raison: string): DeclarationAnnulation => ({ annulation: "compensation", mecanisme: "compensation-metier", raison });
const fenetre = (raison: string): DeclarationAnnulation => ({ annulation: "compensation", mecanisme: "fenetre", raison });
const sansEffet = (raison: string): DeclarationAnnulation => ({ annulation: "retour", mecanisme: "sans-effet", raison });

const REGLAGE = "un réglage : l'annulation remet la valeur d'avant (journal des effets), si personne ne l'a changée depuis";
const ORDRE = "l'ordre de paiement, sa pièce et le dossier compagnon sont retirés (ou passés à ANNULÉ s'ils ont bougé) ; refusée, avec la liste, si l'ordre est payé";
const FICHE = "la fiche revient à son état d'avant ; la notification à l'assistante est retirée si elle n'a pas été lue, rectifiée sinon";

export const DECLARATIONS_METIERS: Readonly<Record<string, DeclarationAnnulation>> = {
  "ad-pro-item-actions:annulerOrdrePoste": retour("l'ordre, la facture et le poste reprennent leur statut d'avant ; refusée si l'ordre a été réémis depuis"),
  "ad-pro-item-actions:deleteAdProItem": retour("le poste revient de la corbeille avec ses éléments liés (même identifiant), l'ordre reprend son statut"),
  "ad-pro-item-actions:demanderPaiementPoste": compensation(ORDRE),
  // Finances › Impôts & cotisations (24/11/2026) — l'envoi émet un ordre : l'annuler le retire (ou le passe à ANNULÉ).
  "impots-cotisations-actions:envoyerImpotAuCentre": compensation(ORDRE),
  "impots-cotisations-actions:envoyerPaiementPonctuel": compensation(ORDRE),
  "impots-cotisations-actions:enregistrerBrouillonImpot": retour("les saisies d'avant reviennent (journal des effets), si la ligne n'est pas partie depuis"),
  "impots-cotisations-actions:retirerImpotDuCentre": retour("l'ordre reprend son statut « en attente du centre » et la ligne s'y rattache, si le centre n'a rien décidé entre-temps"),
  "impots-cotisations-actions:corrigerImpotRefuse": retour("la ligne se rattache de nouveau à l'ordre refusé (journal des effets)"),
  "impots-cotisations-actions:joindreQuittanceImpot": retour("la quittance jointe est retirée de la ligne et de l'ordre (journal des effets)"),
  "impots-cotisations-actions:enregistrerCalendrierFiscal": retour("chaque obligation reprend ses valeurs d'avant, les retirées reviennent, les lignes créées par l'enregistrement sont retirées si rien ne les a touchées"),
  // D2 (décision 0057) : l'accès par base — un réglage daté se révoque ; l'annulation remet l'état d'avant.
  "acces-bases-actions:poserReglageBase": retour("le réglage créé est retiré (journal des effets) : la base revient à son niveau d'avant"),
  "acces-bases-actions:revoquerReglageBase": retour("le réglage révoqué reprend vigueur (journal des effets)"),
  "acces-bases-actions:reglerPropresDonneesBase": retour(REGLAGE),
  // D4 : l'interrupteur de l'application stricte — l'annulation remet le mode d'avant (désactivé par défaut).
  "acces-bases-actions:reglerAccesBasesStrict": retour(REGLAGE),
  "assistant-ia-actions:reglerMaReponseVocale": retour(REGLAGE),
  "assistant-ia-actions:reglerMaMemoireAuto": retour(REGLAGE),
  // S1 (décision 0048) : tutoiement / vouvoiement de SON assistant.
  "assistant-ia-actions:reglerMonAdresse": retour(REGLAGE),
  "assistant-ia-conversations-actions:reglerMaConversationPrivee": retour(REGLAGE),
  "assistant-ia-proactivite-actions:reglerConsoleProactivite": retour(REGLAGE),
  "assistant-ia-proactivite-actions:reglerMaVeille": retour(REGLAGE),
  "assistant-ia-proactivite-actions:reglerMonVeilleur": retour(`${REGLAGE} ; les constats écartés par l'arrêt reviennent en attente`),
  "assistant-ia-travaux-actions:reglerMaPreferenceDOffice": retour(REGLAGE),
  // C1 (décision 0042) : la carte de validation d'un chantier (fusion, production, rollback).
  "assistant-ia-travaux-actions:validerMonChantier": compensation("rien n'a encore agi : la validation est retirée et le geste attend de nouveau ; la PR a été fusionnée : une PR de REVERT est ouverte et proposée (jamais un force-push), sa fusion repasse par la validation ; un déploiement ou un rollback de production fait se défait par un rollback ou un nouveau chantier"),
  "assistant-ia-travaux-actions:reglerPrioriteMonTravail": retour(REGLAGE),
  // T3 : la mise à jour des dossiers en lot (Excel) — UN geste : l'annulation remet chaque dossier du lot comme avant.
  "dossier-actions:mettreAJourDossiersEnLot": retour("chaque dossier du lot retrouve son statut, son échéance et sa priorité d'avant (journal des effets) ; un dossier modifié depuis est signalé, jamais écrasé"),
  // La signature en ligne d'un document RH (20/12/2026) : l'annuler défait la remise — la demande revient « en cours », la
  // pièce non signée lui est rattachée de nouveau (cachée au salarié), la pièce signée est retirée.
  // Les générateurs du Lot B (20/12/2026) : l'annulation retire la pièce générée (Word et PDF), rattache de nouveau à la demande
  // la version précédente (qui retrouve sa propre désignation : la signature se cherche par la pièce, 22/12/2026), rend à la
  // demande son statut d'avant.
  "hr-generation-actions:genererTitreOuAttestationConge": retour("le titre ou l'attestation de congé généré est retiré (Word et PDF), la version précédente est rattachée de nouveau à la demande, qui retrouve son statut d'avant, et attend de nouveau la signature de SA désignation ; la référence attribuée au registre est retirée (journal des effets) ; la ligne de désignation de la pièce retirée reste au journal d'audit, sans effet ; la notification au signataire est retirée si elle n'a pas été lue, rectifiée sinon"),
  "hr-generation-actions:genererConvocationEntretien": retour("la convocation générée est retirée (Word et PDF), la version précédente est rattachée de nouveau à la demande, qui retrouve son statut d'avant, et attend de nouveau la signature de SA désignation ; la référence attribuée au registre est retirée (journal des effets) ; la ligne de désignation de la pièce retirée reste au journal d'audit, sans effet ; la notification au signataire est retirée si elle n'a pas été lue, rectifiée sinon"),
  "hr-signature-actions:signerDocumentRh": retour("la demande retrouve son statut d'avant (« en cours » ; « prête » pour une entrevue confirmée), la pièce non signée lui est rattachée de nouveau, cachée au salarié, et la pièce signée est retirée (journal des effets) ; la notification au salarié est retirée si elle n'a pas été lue, rectifiée sinon"),
  // T3 : les salles et leurs réservations (clé historique du premier registre des moyens généraux, décision 0051).
  "moyens-generaux-registre-actions:creerMoyenGeneral": retour("la fiche créée est retirée (journal des effets) ; refusée si une réservation s'y est rattachée depuis"),
  "moyens-generaux-registre-actions:modifierMoyenGeneral": retour("la fiche retrouve ses valeurs d'avant (journal des effets), si personne ne l'a changée depuis"),
  "moyens-generaux-registre-actions:archiverMoyenGeneral": retour("la fiche retrouve son statut d'avant"),
  "moyens-generaux-registre-actions:reserverMoyenGeneral": retour("la réservation créée est retirée : le créneau se libère"),
  "moyens-generaux-registre-actions:modifierReservationSalle": retour("la réservation reprend son créneau d'avant, si personne ne l'a pris depuis (la base refuse un chevauchement)"),
  "moyens-generaux-registre-actions:annulerReservationMoyenGeneral": retour("la réservation reprend son statut confirmé, si le créneau est toujours libre"),
  // Le département Informatique (24/11/2026) : ses registres et l'imputation du coût de l'IA.
  "informatique-abonnements-actions:creerAbonnement": retour("la fiche créée est retirée, sa pièce jointe avec elle (journal des effets)"),
  "informatique-abonnements-actions:modifierAbonnement": retour("la fiche retrouve ses valeurs d'avant (journal des effets), si personne ne l'a changée depuis"),
  "informatique-abonnements-actions:resilierAbonnement": retour("l'abonnement redevient actif"),
  "informatique-parc-actions:creerMateriel": retour("la fiche créée est retirée (journal des effets)"),
  "informatique-parc-actions:modifierMateriel": retour("la fiche retrouve ses valeurs d'avant (journal des effets), si personne ne l'a changée depuis"),
  "informatique-cout-ia-actions:imputerCoutIa": retour("les imputations du mois et leurs lignes de dépense budgétaire retrouvent leurs montants d'avant (journal des effets) ; celles créées sont retirées"),

  // T2 (décision 0052) : l'annuaire tenu en lot — un geste, tout le lot revient à ses valeurs d'avant.
  "fournisseurs-annuaire-actions:appliquerLotAnnuaire": retour("chaque fiche du lot reprend ses valeurs d'avant (journal des effets), en un geste ; refusée si une fiche a été changée depuis par quelqu'un d'autre"),
  "fournisseurs-annuaire-actions:fusionnerEtablissementsAnnuaire": retour("les fiches absorbées sont réactivées, leurs praticiens et secteurs leur reviennent, la fiche gardée perd ce qu'elle avait reçu"),
  // T2 bis (décision 0062) : la décision du Super Admin sur deux fiches médecins en double.
  "medical-directory-crud-actions:fusionnerMedecinsEnDouble": retour("la fiche absorbée sort des archives, ses visites, rapports, demandes Ad & Pro, remises, segmentation et liens d'influence lui reviennent, la fiche gardée perd les champs reçus ; la paire est de nouveau proposée"),
  "medical-directory-crud-actions:ecarterFusionMedecin": retour("la proposition écartée revient dans la liste du Super Admin"),
  "budget-pole-actions:imputerBv": retour("l'ordre (ou l'écriture payée) retrouve sa catégorie budgétaire d'avant"),
  "congress-request-actions:finalDecision": compensation("l'étape de décision est rouverte ; l'ordre de paiement et la déclaration nés de l'accord sont retirés ou annulés ; le demandeur reçoit un rectificatif s'il avait lu"),
  "congress-request-actions:updateGrantedBudget": retour("le montant accordé, celui de la déclaration et celui de l'ordre non réglé reviennent"),
  "hr-actions:cancelAdvance": retour("l'avance revient en attente ; la notification est retirée ou rectifiée"),
  "hr-actions:decideAdvance": compensation(`l'avance revient en attente de décision ; ${ORDRE}`),
  "hr-actions:requestAdvance": retour("la demande d'avance est retirée (ou passée à ANNULÉE si elle a bougé)"),
  "legal-actions:cancelLegalDocument": retour("la pièce, son ordre non réglé et les visas du BC reprennent leur statut d'avant"),
  "legal-actions:createLegalDocument": compensation("la pièce créée passe à ANNULÉE — une pièce numérotée n'est jamais retirée (règle K10b) ; ses visas et l'écriture de règlement suivent ; rétablir lui rend son statut"),
  "legal-actions:sendLegalInvoiceToSettlement": compensation(ORDRE),
  "legal-actions:updateLegalDocument": retour("les champs de la pièce reprennent leur valeur d'avant (une signature tombée revient avec eux)"),
  "lieux-actions:reglerDoubleEcritureLieux": retour(REGLAGE),
  "natures-moyens-generaux-actions:classerDepensesNonClassees": retour("chaque dépense reclassée retrouve sa catégorie d'avant ; les natures créées sont retirées si rien ne s'y rattache"),
  "notification-actions:sendBroadcast": fenetre("la diffusion attend sa fenêtre d'annulation : annulée dedans, rien n'est parti ; après, les notifications non lues sont retirées et un rectificatif va à qui l'a lue — la poussée affichée ne se reprend pas"),
  "onlyoffice-diagnostic-actions:testerEditeurOffice": sansEffet("un diagnostic en lecture : il n'écrit rien, il n'y a rien à défaire"),
  "organisation-actions:reglerDoubleEcritureOrganisations": retour(REGLAGE),
  "process-intelligence-actions:reglerDelaiEtape": retour(`${REGLAGE} ; un délai retiré est recréé à l'identique`),
  "promo-budget-actions:imputerBudgetMaterielPromo": retour("le dossier, ses ordres et leurs écritures retrouvent leur catégorie d'avant"),
  "promo-execution-actions:annulerFacturePromo": retour("la facture et son ordre non réglé reprennent leur statut d'avant"),
  "care-actions:demanderPaiementBcPec": compensation(`${ORDRE} ; le BC de la prise en charge redevient « paiement à demander », sa facture reste dans les pièces`),
  "care-actions:demanderPaiementPiecePec": compensation(`${ORDRE} ; la pièce du tableau redevient « acceptée », ses cases ne portent plus l'ordre`),
  "care-actions:repondreRemboursementPec": retour("la réponse « Remboursé ? » est effacée (la ligne attend de nouveau) ; l'ordre non réglé du BC reprend son montant d'avant"),
  "promo-execution-actions:demanderPaiementFacturePromo": compensation(`${ORDRE} ; la déclaration à l'information médicale suit, les lignes abandonnées reviennent`),
  "promo-material-actions:cancelPromoMaterial": retour("le dossier, ses demandes au secrétariat, leurs validations et leurs ordres reprennent leur statut d'avant"),
  "promo-material-actions:initiatePayment": compensation(`le dossier revient au BC envoyé ; ${ORDRE}`),
  "promo-material-actions:settle": compensation(`le dossier revient à « facturé » (ou l'ordre de règlement est retiré) ; ${ORDRE}`),
  "regulatory-actions:requestBV": compensation("la demande au Centre de validations est retirée avec ses étapes, ses notifications non lues aussi (rectificatif à qui l'a lue) ; l'étape du processus revient ; la pièce déposée suit sa ligne"),
  "relance-paiement-actions:relancerPaiement": compensation("la relance est retirée du fil ; les notifications non lues sont retirées, un rectificatif va à qui l'a lue — la poussée ne se reprend pas"),
  "reservation-fiche-actions:deposerBillet": compensation("la fiche revient à son état d'avant la réservation ; les billets déposés sont retirés ; la notification est retirée ou rectifiée"),
  "reservation-fiche-actions:envoyerFiche": compensation(FICHE),
  "reservation-fiche-actions:envoyerFichesPretes": compensation(FICHE),
  "reservation-fiche-actions:joindreDevisAgence": compensation("le devis et sa demande de pièce sont retirés (ou annulés s'ils ont bougé) ; la fiche revient à son état d'avant"),
  "reservation-fiche-actions:prendreFiche": retour(FICHE),
  "reservation-fiche-actions:relancerFiche": retour(FICHE),
  "reservation-fiche-actions:retirerFiche": retour(FICHE),
  "reservation-fiche-actions:signalerManque": retour(FICHE),
  "validation-actions:decideValidation": compensation("l'étape est rouverte (décision effacée, demande en attente) ; l'ordre né de l'accord est retiré ou annulé ; refusée, avec la liste, si l'ordre est payé ; rectificatif à qui avait lu"),
};
