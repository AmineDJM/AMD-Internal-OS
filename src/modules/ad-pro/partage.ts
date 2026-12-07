/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE AD & PRO — LA PORTE PURE (règles du métier, importables partout, navigateur compris).
 *
 * Elle ne réexporte que `domaine/` : les natures de demande et leurs états (`unified`), les postes
 * (`postes` : ventilation, émission d'ordre), le centre de validation (`centre`), la clôture d'un
 * sponsoring, les fiches voyageurs / hébergements, la prise en charge (`prise-en-charge/`), l'état et
 * la portée de modification d'un événement (`evenements/`), la correction d'une demande (`edition`), le registre des
 * avantages aux professionnels de santé (`avantages`).
 * Aucune base, aucun Node, aucun React.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export { budgetDesPostesAccordes, noteBudgetDesPostes } from "./domaine/budget-demande";
export { attachHint, canAttachToAdPro, isOwnBusiness } from "./domaine/attachments";
// LE REGISTRE DES AVANTAGES AUX PROFESSIONNELS DE SANTÉ (Super Admin seul, 24/11/2026) — agrégation, concentration, fiche.
export {
  adresseRegistre, agregerRegistre, anneeDeLAvantage, type Avantage, CLE_NON_RATTACHES, concentrationDesAvantages, type ConcentrationAvantages,
  cleDuProfessionnel, estNatureAvantage, type FicheAvantages, ficheDuProfessionnel, FILTRES_AVANTAGES_VIDES, filtrerAvantages, type FiltresAvantages,
  LIBELLE_NATURE_AVANTAGE, LIBELLE_NON_RATTACHES, type LigneRegistreAvantages, lireFiltresAvantages, type NatureAvantage, NATURES_AVANTAGE, partPayee,
  type ProfessionnelAvantages, type RegistreAvantages, resoudreFusions, resteAPayer, type TotalAvantages, TOUTES_ANNEES, type TrancheConcentration,
} from "./domaine/avantages";
export { barreDesEtapes, postesTousRegles } from "./domaine/barre-etapes";
export { beneficiaireDuPaiement, gesteVisaPoste, memePrestataire } from "./domaine/bc-poste";
// LES NATURES QU'UNE ENVELOPPE NE SAIT PORTER NULLE PART — la règle de « Choisir le budget », lue par Budget Marketing › Réglages (recette 01/12/2026).
export { type CategorieDeLEnveloppe, type NatureSansCategorie, naturesSansCategorie } from "./domaine/categorie-budgetaire";
export { estFormeBC, type FormeBC, type FormePorte, type LigneCentre, REFUS_BC_CENTRE_AD_PRO, REFUS_CENTRE_AD_PRO, siegeAuCentreAdPro, trierCentre } from "./domaine/centre";
export { type AlerteCentre, alertesDeLaLigne, alerteCourte, type ChoixCentre, cleLigne, CONTEXTE_VIDE, type ContexteLigneCentre, type DecisionCentre, DORMANTE_JOURS, type EtatDecide, etatApresDecision, gestesDeLaForme, joursDAttente, montantsDuBC, type PieceCentre, type PosteCentre, natureDeLaDemande, natureDeLaLigne, natureDeLaLigneCourte, phraseApresDecision, phraseAttente, phraseSeuils, societesDuCentre } from "./domaine/centre-vue";
// LES CLÉS QUI OUVRENT LES GESTES DES POSTES (recette 03/12/2026) : celles de la console, sauf pour l'assistante de direction.
export { clesDeGeste, type ClesDuModule, decritLesPostes, estAssistanteDeDirection, type PorteurDeCles, ROLE_ASSISTANTE_DE_DIRECTION, trancheLaDemande } from "./domaine/cles-de-geste";
export { bilanCloture, type BilanCloture, etatPostesSponsoring, LIBELLE_QUI_CLOTURE, peutCloturer, quiCloture, type QuiCloture, refusCloture } from "./domaine/cloture-sponsoring";
export { composerContexte, type ConseilPiece, CONSIGNE_CONSEIL, type ContexteConseil, lireConseilModele, lireEmplacement, type NatureDemandeConseil, NATURES_DEMANDE_CONSEIL, type PosteDuContexte, SCHEMA_CONSEIL } from "./domaine/conseil-pieces";
export { billingSuffix, isAwaitingDecision, isContractEditable, isOverdue, nextConsultingStatus, totalCommitment } from "./domaine/consulting";
export { type AdProCreateData, adProOtherCreateFields, businessUnitField, CHAMP_PIECES_COMPLEMENTAIRES, consultingCreateFields, consultingRhCreateFields, sponsoringCreateFields, toPeople } from "./domaine/create-fields";
export { type ArticleADeviser, ETAPE_DEMANDE_DEVIS, lettreDeSecours, type LettreDevis, lettreValide, quantiteEnLettre, texteDeLaLettre } from "./domaine/demande-devis-lettre";
export { doutesDeLaLecture, type LigneDevisPoste, lignesDepuisLaLecture, noteApresCorrection, noteDeLecture, refusChangementDeValidation, refusDepassement, refusEditionDesLignes, refusGenerationBC, refusTauxDuDevis, reservesEncoreVraies } from "./domaine/devis-poste";
export { AD_PRO_DOC_CATEGORIES, categorieDuPdf, categoriesDuDepotDeLaDemande, type NatureDeChaine, natureDeLaCategorie, naturesDEngagement, PROMO_MATERIAL_DOC_CATEGORIES, sectionDeLaNature, type SectionPieces } from "./domaine/doc-categories";
export { canEditAdProRequest, describeChanges, editableField, isAdProDecided, type NatureEditable, PERIODE_DE_LA_DEMANDE, noteDuPosteDeNaissance, posteDeNaissanceSuit } from "./domaine/edition";
export { estStatutInscriptionRetire, estStatutOrganisation, estTypeExterne, REFUS_INSCRIPTION_PUBLIQUE, REFUS_LISTE_ATTENTE, REFUS_ORGANISATION, TYPES_EVENEMENT_EXTERNE } from "./domaine/evenements/externe";
export { CHAMPS_ORGANISATION, champsModifies, porteeModificationEvenement } from "./domaine/evenements/modification";
export { estStatutDuCircuit, statutDepuisCircuit, statutManuelOuRien, STATUTS_MANUELS } from "./domaine/evenements/statut";
export { FICHES_MAX, prefixeFiche, prefixesRecus, refusDeFiche } from "./domaine/fiches-saisie";
export { changementsHebergement, type HebergementLu, lireHebergement, nuitsLisibles, porteDesHebergements, refusChangementNatureFiches } from "./domaine/hebergements";
export { CHEMIN_DEMANDE, demandeAbandonnee, estTypeMedecinsConcernes, LIBELLE_NATURE_DEMANDE, LIBELLE_ROLE_MEDECIN, type RoleMedecin, type TypeMedecinsConcernes, TYPES_MEDECINS_CONCERNES } from "./domaine/medecins-concernes";

export { availableProductOptions, CHAMPS_MEDECINS, doctorOptions, type DoctorRow, lireMedecinsDemande, type ProductRow, readMultiField, repartirMedecins, specialtyOptions, type SpecialtyRow, splitMulti } from "./domaine/pickers";
export { estDemandeBcAEtablir, type NaturePieceSecretariat, NATURES_PIECE_SECRETARIAT, peutDemanderPiece, PIECE_SECRETARIAT, TITRE_BC_A_ETABLIR, titrePiece } from "./domaine/pieces-secretariat";
export { type DemandeDuPoste, POSTE_DE_LA_NATURE, posteDuSponsoring } from "./domaine/poste-du-sponsoring";
export { etatDuPaiement, facturePourPayer, justificatifDirect, justificatifDirectMinuscule, LIBELLE_JUSTIFICATIF_DIRECT, phrasePaiementBloque, sansBonDeCommande, STATUTS_EDITABLES, VERSEMENT_SANS_BC } from "./domaine/poste-etapes";
export { conformiteParDefaut, etapeAgence, type EtapeAgence, type EtapeFriseAgence, type FaitsAgence, type FaitsPosteAgence, friseAgence, type GesteAgence, LIBELLE_ETAPE_AGENCE, lireStatutConformite, pasAgence, type PasAgence, type RegardAgence, type StatutConformite, STATUTS_CONFORMITE, voieAgencePossible, voieParDefaut } from "./domaine/parcours-agence";
export { type LigneSaisie, NATURES_DU_FICHIER, type NatureDuFichier, natureLaPlusProche, nomDuCahier, type PosteDuFichier, posteDepuisLaSaisie, versFormulaireDuPoste } from "./domaine/postes-fichier";
export { type PostePropose, versFormulairePoste } from "./domaine/postes-luna";
export { AD_PRO_PARENTS, type AdProParent, breakdown, budgetKindLocked, canEmitOrder, canRemoveItem, canRequestPurchaseOrder, canSubmitItem, creationAValider, REFUS_CREATION_NON_VALIDEE, ITEM_KIND_LABELS, ITEM_KINDS, PARENT_COLONNE, PARENT_ENTITE, parentDuPoste, REFUS_INDIRECT_NON_REPARTI } from "./domaine/postes";
// LES NATURES D'UNE PRISE EN CHARGE (Direction, 06/12/2026) — le menu par nature, les préréglages reconnus au libellé, la voie directe de l'inscription.
export { AIDE_INSCRIPTION_DIRECTE, avertissementDoubleReservation, clePreset, estParentPriseEnCharge, libelleNature, type NatureProposee, natureParDefaut, natureProposeeDe, naturesProposees, presetDuPoste, type PresetPoste, PRESETS_POSTE, type TracesDossierDetaille, voieDuNouveauPoste } from "./domaine/postes";
export { casesDeLaCategorie, type CellRow, detailsStockes, type DetailTrajet, deviseDuDevis, deviseDuPoste, etapesDuBillet, etapesStockees, hotelPrerempli, libelleNouveauPoste, lireDetailsTrajets, lireMode, lireMontant, lirePosteSaisi, manquesBillet, manquesHotel, montantLisible, type Perimetre, personnePasseport, personneVivante, peutMarquerRealisee, peutTeleverserBillet, resumeBillet, resumeDesFiches, resumeHotel, TAUX_USD_DZD_DEFAUT, tauxDeLaDemande, typePoste, versDzd } from "./domaine/prise-en-charge/fiches";
export { cleLivret, natureDuLivret, peutLirePiecePriseEnCharge } from "./domaine/prise-en-charge/pieces-acces";
export { estDirectionMarketing, etatDuPoste, etatDuProfessionnel, jugerNouveauPrix, LIBELLE_ETAPE_CIRCUIT_BC, MARGE_PRIX, refusAchatDeLaLigne, refusPaiementDuBc, resteAMettreEnBc, tientLesMontants, totalAPayer, type EtapeCircuitBc, type EtatAchat, type EtatLu, type StatutLigneAchat } from "./domaine/prise-en-charge/achats";
export { etatApresRetrait, fichiersDeLaCase, phraseDepot, principalApresDepot } from "./domaine/prise-en-charge/pieces";
export { beneficiaryName, careProgress, defaultCells, financeReadiness, OPINION_LABELS, piecesADemander, piecesAttendues, quoteConflicts, refusDejaTransmise, SERVICE_KIND_LABELS } from "./domaine/prise-en-charge/regles";
// ROUVRIR UNE DEMANDE VALIDÉE ET CLÔTURÉE (Direction, 06/12/2026) — la Direction Marketing, le Super Admin, jamais l'auteur.
export { type NatureReouvrable, peutRouvrir, peutRouvrirLeContrat, REFUS_MOTIF_REOUVERTURE, REFUS_REOUVERTURE_CONCURRENTE, refusReouverture, refusReouvertureContrat, REOUVERTURE, type Reouverture } from "./domaine/reouverture";
export { ecrireRepartition } from "./domaine/repartition-ecriture";
export { lireRepartition } from "./domaine/repartition";
export { estDemandeAdProSupprimable, REFUS_SUPPRESSION_AD_PRO } from "./domaine/suppression";
export { estNatureSuppressionDefinitive, NATURES_SUPPRESSION_DEFINITIVE, type NatureSuppressionDefinitive, referenceConfirmee, referenceDeLaDemande, REFUS_REFERENCE, REFUS_SOUS_VUE_EXACTE, REFUS_SUPPRESSION_DEFINITIVE, refusSuppressionDefinitive } from "./domaine/suppression-definitive";
export { AD_PRO_ENTITY_TYPE, AD_PRO_KINDS, AD_PRO_STATE, type AdProKind, type AdProRequest, adProState, type AdProState, countByState, creatableKinds, dejaPorteParSaFiche, kindSpec, type KindSpec, TYPES_ENTITE_AD_PRO } from "./domaine/unified";
export { attenteDuTemps, estDirectionMarketingPoste, estDirectionOperations, libelleTemps, opsFranchiALaSoumission, peutTenir, tempsEnAttente } from "./domaine/validation-poste";
export { changementsVoyageur, type EtapeTrajet, ligneVoyageur, lireEtapes, lireVoyageur, manquesPourReserver, nomComplet, porteDesVoyageurs, type SaisieVoyageur, TRAJET_LIBELLE, TRANSPORT_LIBELLE, type VoyageurLu } from "./domaine/voyageurs";
export { colonneDuKind, colonnesDe, COLONNES_PEC, type BcVue, type CaseVue, type ChampsCase, type ColonnePec, type DefinitionColonne, type DetailRepas, type EtatCase, type EtatPiece, etatEngage, kindDeLaColonne, LIBELLE_ETAT_CASE, LIBELLE_ETAT_PIECE, LIBELLE_TYPE_PIECE, type LigneVue, type ModeRepas, type PieceVue, type PosteHistorique, regrouperSelection, type RegardTableau, type RegroupementSelection, REPAS, type Repas, repasAffiches, type RepasDeLaCase, REPAS_VIDE, type TableauPec, type TypePiece, voieDeLaColonne, type VoieColonne, type VoiePaiement } from "./domaine/prise-en-charge/tableau";
