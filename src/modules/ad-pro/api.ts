/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE AD & PRO — LA PORTE SERVEUR.
 *
 * Le métier Ad & Pro : sponsoring, congrès nationaux et internationaux (prise en charge des
 * professionnels), événements, matériel promotionnel (sa demande ; le stock vit chez `promo/`),
 * « autres » demandes, et ce qu'elles partagent — les POSTES (devis, BC, facture, paiement), la
 * porte du DG, le centre de validation, la clôture.
 *
 * Hors de `src/modules/ad-pro/`, on importe CE fichier (ou `./partage` pour les règles pures, ou un
 * `./actions-*` pour une action), jamais `domaine/` ni `infra/` : tenu par ESLint et
 * `src/modules/frontieres.test.ts`.
 *
 * Tables possédées : `SponsoringRequest`, `CongressNational`, `CongressInternational`, `Event`,
 * `EventRegistration`, `AdProOtherRequest` ; les postes `AdProItem`, `AdProItemPiece`,
 * `AdProItemDecision`, `AdProDevis`, `AdProDevisLigne`, `AdProVoyageur`, `AdProVoyageurDevis`,
 * `AdProHebergement`, `AdProStockLine`, `AdProProductAllocation`, `AdProMedecin` ; la prise en charge
 * `CareBeneficiary`, `CareCell`, `CareQuote`, `CareQuoteCell`, `CareGroupPoste`, `CareChiffrage`, `CarePrixHistorique`,
 * `CarePecBc`, `CarePecBcLigne` (circuit d'achat par BC numérotés) ; les portes
 * `AdProGateVisa`, `AdProPorteDg`. (L'intégration des dépenses 2026 — `AdProIntegration*`,
 * `AdProRapprochement*` — reste chez le budget marketing.) Les écrivains du stock promotionnel, des bons de commande,
 * des ordres de dépense et du circuit de validation restent chez leurs domaines (`DETTE_HERITEE`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export * from "./partage";

// UNE DEMANDE QUI MEURT EMPORTE SES ORDRES NON RÉGLÉS (Direction, 08/12/2026) — l'annulation, le refus définitif, l'événement annulé.
export { annulerLesOrdresNonReglesDeLaDemande, type AnnulationDesOrdres } from "./infra/annulation-ordres";
export { apercuDuBC, type ApercuDuBC, composerApercuDuBC, genererLesBCsDuPoste, lignesDuBCDuDevis, phraseBilanGeneration, refusPlafondDuPoste, tiersDuDevis, type PosteAGenerer } from "./infra/bc-devis";
export { annulerBcNonSigne, bcEtablisDuPoste, bcVivantsDesPostes, refusAnnulationBcDuPoste, refusBcEtabli } from "./infra/bc-etablis";
export { businessUnitDuDemandeur, gammeImposee } from "./infra/business-unit-auto";

export { getAdProEventsAsCalendar } from "./infra/calendrier";
export { categoriesQuiConviennentALaDemande, type NatureDemandeAdPro, refusCategoriePourLaDemande } from "./infra/categorie-budgetaire-serveur";
export { lireFactureDuPoste } from "./infra/facture-poste-lecture";
export { creerPosteEtFiches, donneesVoyageur, lireFichesDuFormulaire } from "./infra/fiches-poste";
export { ecrireAuFil } from "./infra/fil";
export { lireLaMarcheDuBC, notificationDuCentreBC, REFUS_MARCHE_PRISE, relacherLesPostesSousLeSeuil } from "./infra/marche-bc";
export { type DemandeAvecMedecins, relierMedecinsCoches } from "./infra/medecins-coches";
export { peutLirePasseportDuSujet, peutLirePieceDePriseEnCharge } from "./infra/passeport-acces";
export { peutLireFichierDuPosteConfie } from "./infra/postes/discussion";
// LE DEVIS DE L'AGENCE D'UNE FICHE DE VOYAGE (07/12/2026) : la Direction Marketing l'accepte (jamais le délégué) ; joint par elle, il l'est d'office.
export { accepteurDuDevisAgence, laDirectionMarketingDuPoste, peutTrancherLeDevisAgence } from "./infra/postes/devis-direction";
// LES DROITS DE LA FICHE SUR SES POSTES — la règle des actions (`canEditItems`, `canAllocate`), lue par les cinq fiches (recette 03/12/2026).
export { droitsSurLesPostes, type DroitsSurLesPostes, porteurDeCles } from "./infra/postes/commun";
// LE POSTE DU SPONSORING NAÎT À SA PRÉVALIDATION (recette 24/11/2026) — appelé par le moteur du circuit.
export { naitrePosteDuSponsoring, type NaissancePoste } from "./infra/postes/naissance-sponsoring";
export { lienDuPostePour, requireModuleOuAgences } from "./infra/porte-assistante";
export { accesPiecesLiees, contextePiecesLiees } from "./infra/pieces-liees";
export { annulerDemandesPiecesDuPoste, assistantesDeDirection, demandesBCDesPostes, natureDePiece, piecesDesPostes, rattacherPieceAuPoste, societeDuPoste } from "./infra/pieces-poste";
export { demandeDeLaPiece, rangerPiecesNonClasseesDesPostes } from "./infra/classement-juridique";
export { lirePorteDg, refusSiPorteDgFermee, refusPorteDgDuPoste, signalerPorteDgSiBesoin, statuerSurLeTotal, totalDeLaDemande, totauxEnAttenteDuDg } from "./infra/porte-dg";
export { proposerPostesParModele, type ResultatPostes } from "./infra/postes-luna-ia";
export { peutSaisirLesDevis } from "./infra/prise-en-charge/devis-acces";
// LE CIRCUIT D'ACHAT DES PRISES EN CHARGE (24/11/2026) : les gardes que relisent les dépôts et la signature des Finances,
// les lectures de la fiche, des pages « Chiffrer » / « Acheter », et les deux familles de lignes du bureau du secrétariat.
export { apresSignatureFinancesPec, marquerAcheteeParDepot, refusAchatHorsBcPec } from "./infra/prise-en-charge/achats";
export * from "./api-bc-pec";
export {
  lignesBureauPecAchat, lignesBureauPecChiffrage, pageAchat, pageChiffrage, pilotePriseEnCharge, tachesAchatsPec, tientLesMontantsDe, vueAchatsPec,
  type PageAchatVue, type PageChiffrageVue, type TachePec, type VueAchatsPec,
} from "./infra/requetes/achats-pec";
export { demandePrevalidee, prendreLesCasesDuDevis, REFUS_NON_PREVALIDEE, refusEngagementPriseEnCharge, rendreLaReserveDuDevis } from "./infra/prise-en-charge/engagement";
export { deposerFichiersSurLaPiece, retirerFichierDeLaPiece } from "./infra/prise-en-charge/pieces-db";
export { ENVOI_FINANCES_CHAMP, ENVOI_FINANCES_RESUME, envoiAuxFinances, envoyerAuxFinancesUneFois } from "./infra/prise-en-charge/realisation";
export { referentAInscrire } from "./infra/referent-de-la-gamme";
// QUI ROUVRE UNE DEMANDE CLÔTURÉE (Direction, 06/12/2026) — lu par les actions de réouverture ET par les fiches qui montrent le geste.
export { faitsDeReouverture, quiRouvreLaDemande } from "./infra/reouverture";
// LE REGISTRE DES AVANTAGES AUX PROFESSIONNELS DE SANTÉ (Super Admin seul, 24/11/2026) — ce que l'Ad & Pro leur a accordé.
export { avantagesAdPro } from "./infra/requetes/avantages";
export { demandeAttendLeCentre, demandesAuCentreAdPro, demandeurDuVisa, peutResoumettreAuCentre, visasTranchesCentreAdPro, type VisaTranche } from "./infra/requetes/centre";
export { decisionsRecentesCentreAdPro } from "./infra/requetes/centre-decides";
export { type CongressDetail, type CongressListRow, getCongressDetail, getCongressList } from "./infra/requetes/congres";
export { getAdProCreateData, getAdProRequests, lignesDepensesAdPro } from "./infra/requetes/demandes";
export { devisDesPostes, empreintesDesDevis } from "./infra/requetes/devis-poste";
export { adProEditValues } from "./infra/requetes/edition";
export { type EventDetail, getEventDetail, getEvents, getPublicEvent } from "./infra/requetes/evenements";
export { chargerLiensAdPro, medecinsParDemande } from "./infra/requetes/medecins";
export { adProBudgetOptions, contexteMaterielStock, contextePostes, loadAdProItems, postesPourCloture } from "./infra/requetes/postes";
export { etapeDeLaFile, type EtapeFile, fileAgences, LIBELLE_ETAPE_FILE, type LigneFileAgence, posteDeLAssistante, tachesAgence, tachesPostesDirects, type TacheAgence } from "./infra/requetes/file-agences";
export { fileConformite, type FileConformite, type LigneBat } from "./infra/requetes/conformite";
export { postesDeclares, type PosteDeclare } from "./infra/requetes/postes-declares";
export { getCareDossier } from "./infra/requetes/prise-en-charge";
export { peutSupprimerUneDemandeAdPro } from "./infra/requetes/suppression";
export { ajusterVisaAuMontant, blocageCentreAdPro, lireVisaAdPro, montantPourLeVisa, phraseGesteVisa, poserVisaAdPro, retirerVisaEnAttente, seuilAdProEnVigueur } from "./infra/visa";
export { chargerTableauPec } from "./infra/requetes/tableau-pec";
