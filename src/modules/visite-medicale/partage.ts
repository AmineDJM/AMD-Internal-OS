/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE VISITE MÉDICALE — LA PORTE PURE (lot 4 du plan CRM & délégués, 12/2026).
 *
 * Importable PARTOUT, navigateur compris : elle ne réexporte que `domaine/` — règles de la tournée, du rapport de
 * visite, de la journée du délégué —, qui n'importe ni base, ni Next, ni Node. Un composant client, un autre
 * `domaine/` ou une page l'importent ici ; ce qui lit ou écrit la base passe par `./api`. Généré au déménagement
 * (seuls les noms que le reste du dépôt importe), puis tenu à la main.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export { CENTRE_PAR_DEFAUT, coordonneesUtilisables, COULEUR_TON, type EntreeCarte, itineraireVers, LEGENDE_TON, lireJourCarte, phraseSansPosition, type PointCarte, regrouperParEtablissement, type TonPoint, tonDuGroupe, tonDuStatut, TUILES_CARTE, ZOOM_PAR_DEFAUT } from "./domaine/carte";
export { cheminDeDestination, type Destination, destinationVisite, type FaitsAiguillage } from "./domaine/aiguillage-visite";
export { aEnvoyer, apresEnvoi, type BrouillonVisite, champsDuFormulaire, CLE_BROUILLONS_VISITE, type IssueEnvoiBrouillon, lireBrouillons, nouveauBrouillon, phraseAttente, rangerBrouillon, type SorteBrouillon } from "./domaine/brouillons-visite";
export { alertePvOuverte, comptesRendusEnRetard, etatLectureIa, etatRelecture, type LectureDuCompteRendu, refusEcarterAlertePv, tonDuDelai } from "./domaine/compte-rendu-envoye";
export { deplacerCellule, ETAT_CELLULE_LABELS, etatCellule, type EtatCellule, gesteCellule, grilleModifiable, jourIso, lireCellule, planDejaValide, praticiensParJour, retirerCellule, semaineInitiale, semainesDuPlan, tonEtatCellule } from "./domaine/grille-tournee";
export { type CarteVisite, cibleDuPraticien, type CibleVisite, etatDuPlanPourJournee, fusionnerJournee, jourLocal, ligneDeChiffres, prochaineVisite } from "./domaine/journee-visite";
export { DELAI_POSITION_MS, distanceMetres, limiteConservation, lirePointage, lirePosition, type LecturePointage, NOTICE_POINTAGE, phrasePointage, type Position, POSITION_CONSERVATION_MOIS, PRECISION_MAX_PROPOSITION_M, proposeCoordonnees } from "./domaine/pointage";
export { CACHE_JOURNEE_HORS_LIGNE, COPIE_HORS_LIGNE_MAX_JOURS, copieEncoreValable, phraseCopieHorsLigne } from "./domaine/hors-ligne";
export { estModuleVisite, MODULE_AUDIT_VISITE } from "./domaine/module-visite";
export { type CausePanelVide, diagnosticPanelVide } from "./domaine/panel-diagnostic";
export { nomDuPdf, pagesDuPlan, resumeDuPlan, type VisitePdf } from "./domaine/plan-pdf";
export { appelleUnHumain, COMMENTAIRE_RELECTURE_MAX, CONSIGNE_PV_VISITE, diagnostiquerDetectionPv, estNiveauPv, type EtatDetectionPv, exigencesDuRapport, type FaitsDetectionPv, FENETRE_RELECTURE_JOURS, type LecturePv, LIBELLE_PV, lireLecturePv, manqueAuRapport, peutRelireRapport, phraseBandeauSuperviseur, REFUS_SANS_MESSAGE, REFUS_SANS_PRODUIT, SCHEMA_PV_VISITE, type StatutTache, texteAAnalyser, trierARelire } from "./domaine/rapport-visite";
export { accesAuPlan, aResoumettre, avancementTournee, type AvancementTournee, bloquantsDeSoumission, clausePlansADecider, echeanceDeSoumission, escaladeDuPlan, estGranularite, estJourOuvrePourTournee, estVue, ETAT_VISITE_LABELS, etatVisite, type EtatVisite, fenetreDeVue, fenetreRapport, gestesPossibles, type Granularite, GRANULARITE_LABELS, GRANULARITES, jour, JOURS_AVANT_ECHEANCE_MAX, limiteResoumission, periodeDe, periodeSuivante, peutEcrireMessagesPromo, refusSuppressionRapportDeVisite, refusVisiteHorsDelai, reglageDepuisJson, type ReglageTournee, retardDeSoumission, type RetardDeSoumission, retraitInterditApresRevision, reviseurDuPlan, STATUT_PLAN_LABELS, type StatutPlan, VUE_LABELS, VUES, type VueTournee } from "./domaine/tournee";
