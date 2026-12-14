/**
 * Libellés — les ONGLETS des entrées fusionnées du menu (`NavTab` et les listes `*_TABS`).
 * Module PUR (composants client compris) : `navigation.ts` les range dans le menu ; réexporté par `lib/labels`.
 */

import type { AnnuaireAccordable } from "../annuaires/acces";
import type { Module } from "../rbac/modules";
import { CHEMIN_CATALOGUE_PROMO, CHEMIN_FICHE_STOCK_PROMO, CHEMIN_STOCK_PROMO } from "../chemins/stock-promo";
import { CHEMIN_PV_KAM, CHEMIN_RAPPORTS_TERRAIN } from "../chemins/rapports-terrain";

/** Un onglet d'une entrée fusionnée (sous-module + route). */
export interface NavTab {
  module: Module;
  label: string;
  href: string;
  /** Le libellé COURT d'une barre compacte (07/12/2026 : « que le tableau domine ») — le libellé entier reste en info-bulle. */
  court?: string;
  /**
   * L'ANNUAIRE que cet onglet montre (§118.147). Présent = l'onglet s'affiche selon la règle de
   * l'accès par annuaire — le module de son référentiel OU l'annuaire coché dans la console —,
   * et plus selon le seul `module`. Absent = la règle ordinaire du module.
   */
  annuaire?: AnnuaireAccordable;
  /**
   * Nouveauté livrée derrière un drapeau de version (`src/lib/features.ts`) : l'onglet
   * n'apparaît qu'aux comptes qui la voient (stade TEST → testeurs, stade PROD → tout le
   * monde). Absent = onglet visible dès que le module est autorisé.
   */
  feature?: string;
  /**
   * Une RÈGLE nommée qui décide de l'affichage à la place du seul `module` — la même que la page et
   * les actions lisent (`nav-tabs.ts` la traduit). `"specialites"` : `peutGererSpecialites`, qui ouvre
   * le référentiel aux deux directeurs des opérations même sans la Promotion médicale en écriture.
   * `"marche-cockpit"` / `"argent-cockpit"` : le module PUIS la règle du marché ou de l'argent du Marketing cockpit
   * (`marketing-cockpit/acces.ts`). `"delegue"` : les écrans du délégué de la Visite médicale — à qui l'aiguillage
   * (`aiguillerVisite`) mène vers « Ma journée ».
   */
  regle?: "specialites" | "marche-cockpit" | "argent-cockpit" | "delegue";
}
/**
 * L'ESPACE PERSONNEL — UN SEUL ENDROIT.
 *
 * Il y en avait trois : « Mon travail » (ce qu'on doit signer et traiter), « Mon espace » (ses
 * tâches, ses congés) et « Mon dossier RH » (ses documents, ses demandes) — trois écrans pour
 * une seule question, « qu'est-ce qui me concerne ? ». On les ouvrait l'un après l'autre pour
 * en faire le tour, et l'on manquait celui qu'on n'avait pas pensé à ouvrir.
 *
 * « Mon travail » a fondu DANS « Mon espace » : ce qui attend une signature s'y lit en tête, les
 * tâches en dessous — puis les ordres de mission et les pièces demandées y sont devenus des
 * SECTIONS à leur tour. « Mon dossier RH » reste le seul onglet frère : c'est le dossier de la
 * personne (documents, demandes, congés), pas son travail. Le « Dashboard » a disparu.
 */
export const WORKSPACE_TABS: NavTab[] = [
  // « AUJOURD'HUI » REMPLACE « MON ESPACE » (Direction, 14/10/2026 — maquette « Mon espace par métier ») :
  // l'onglet principal de `/mon-espace` porte désormais la journée du MÉTIER (file groupée par lot, semaine,
  // équipe). L'ancien onglet « Aujourd'hui » (`/aujourdhui`, nouveauté `home_today` au stade TEST) quitte la
  // barre : deux onglets du même nom ne se distinguent pas. Sa page reste servie, inchangée (accueil des
  // testeurs, liens existants).
  { module: "WORKSPACE", label: "Aujourd'hui", href: "/mon-espace" },
  // TOUTES LES TÂCHES EN UN SEUL ENDROIT (Direction, 07/10) — à accepter, à faire, demandées, partagées, terminées.
  // Le compteur de l'onglet est posé par `ongletsEspace` (`queries/mes-taches.ts`).
  { module: "WORKSPACE", label: "Tâches", href: "/mon-espace/taches" },
  { module: "WORKSPACE", label: "Mon dossier RH", href: "/mon-dossier" },
  // TROIS ONGLETS (maquette « Aujourd'hui » validée par le Super Admin, 24/11/2026). La maquette nommait « Mes demandes »
  // le deuxième : aucun écran ne réunit aujourd'hui paiements, congés et notes de frais demandés par la personne
  // (paiements → /validations, congés et notes de frais → Mon dossier RH), et l'on n'invente pas de lecture pour un
  // onglet — « Tâches » garde donc sa place.
  // · MISSIONS TERRAIN (ex-« Mes missions » ; missions d'ÉQUIPE confiées entre collègues — MissionAssignment) quitte la
  //   barre : ses invitations et ses ordres de mission à valider sont des lignes de la file d'Aujourd'hui, et la page
  //   `/mon-espace/missions` reste servie (lien en bas de la file, notifications, `/missions` y renvoie).
  // · MON BILAN (KPI sans code, Direction 08/10) quitte la barre : il se rejoint depuis Mon dossier RH ; `/mon-espace/bilan`
  //   reste servie, gardée par le module KPI.
  // PLUS D'ONGLET « ANNUAIRE » (Direction, 06/10 : « enlève Annuaire de Mon espace ») : les carnets vivent dans le
  // module Annuaires. La page `/mon-espace/annuaire` reste servie — liens et notifications y pointent encore.
  // Les pièces demandées ne sont PLUS un onglet : elles s'affichent en SECTION dans « Mon espace »
  // (la page /pieces survit — liens et notifications y pointent encore).
  // PLUS D'ONGLET « DIRECTIVES » (Direction, 07/10) : elles restent dans « Aujourd'hui », le centre d'actions, la
  // recherche et les notifications ; /directives reste servie.
];
/**
 * L'AGENDA — le calendrier ET les réunions, au même endroit.
 *
 * C'étaient deux entrées de menu, dans deux groupes différents, pour une seule journée : le
 * « Calendrier » projetait DÉJÀ les réunions planifiées (`getScheduledMeetingsAsEvents`), et
 * « Réunions & appels » listait les mêmes objets sous un autre angle. On planifiait d'un côté,
 * on retrouvait de l'autre, et l'on cherchait toujours dans celui qu'on n'avait pas ouvert.
 *
 * Une entrée, deux vues : le MOIS (où l'on voit sa journée) et la LISTE des réunions (où l'on
 * ouvre un compte rendu). Elles n'ont pas le même module — l'une tient à l'espace de travail,
 * l'autre à la messagerie — et c'est justement ce que les onglets savent faire : chacun
 * n'apparaît qu'à qui y a droit.
 */
export const AGENDA_TABS: NavTab[] = [
  { module: "WORKSPACE", label: "Calendrier", href: "/calendar" },
  { module: "MESSAGING", label: "Réunions & appels", href: "/meetings" },
  // La salle de réunion (14/12/2026) : ouverte à tous — voir quand elle est occupée, la réserver.
  { module: "WORKSPACE", label: "Salle de réunion", href: "/salles" },
];

// BUDGETS — trois écrans au lieu d'un seul écran fourre-tout : on REGARDE (vue d'ensemble
// graphique), on TRAVAILLE (dépenses à imputer), on RÈGLE (enveloppe, catégories, total).

export const BUDGET_TABS: NavTab[] = [
  { module: "BUDGETS", label: "Vue d'ensemble", href: "/budgets" },
  { module: "BUDGETS", label: "Dépenses", href: "/budgets/depenses" },
  { module: "BUDGETS", label: "Départements", href: "/budgets/departements" },
  // LE BUDGET PAR GAMME — une Business Unit EST un sous-département, mais on ne vient pas la
  // chercher dans une liste où elle voisine avec les Finances et les Ressources humaines : la
  // question « combien l'oncologie a-t-elle dépensé ? » se pose sur les gammes, entre elles.
  { module: "BUDGETS", label: "Business Units", href: "/budgets/business-units" },
  { module: "BUDGETS", label: "Réglages", href: "/budgets/reglages" },
];

// BUDGET MARKETING (Direction, 08/10) — les écrans de Budgets, bornés aux enveloppes de la Direction Marketing, plus
// la liste des demandes Ad & Pro qui consomment l'enveloppe. Mêmes lignes en base : Budgets les lit aussi.
export const BUDGET_MARKETING_TABS: NavTab[] = [
  { module: "BUDGET_MARKETING", label: "Vue d'ensemble", href: "/budget-marketing" },
  { module: "BUDGET_MARKETING", label: "Dépenses", href: "/budget-marketing/depenses" },
  { module: "BUDGET_MARKETING", label: "Demandes Ad & Pro", href: "/budget-marketing/ad-pro" },
  { module: "BUDGET_MARKETING", label: "Réglages", href: "/budget-marketing/reglages" },
];

// BUDGET REGULATORY et BUDGET OPERATIONS & SALES (Direction, 08/10) — la même mécanique que Budget Marketing : les écrans
// de Budgets bornés aux enveloppes du pôle, plus l'écran propre au pôle (les BV par dossier ; la masse salariale).
export const BUDGET_REGULATORY_TABS: NavTab[] = [
  { module: "BUDGET_REGULATORY", label: "Vue d'ensemble", href: "/budget-regulatory" },
  { module: "BUDGET_REGULATORY", label: "BV par dossier", href: "/budget-regulatory/bv" },
  { module: "BUDGET_REGULATORY", label: "Dépenses", href: "/budget-regulatory/depenses" },
  { module: "BUDGET_REGULATORY", label: "Réglages", href: "/budget-regulatory/reglages" },
];
export const BUDGET_OPERATIONS_TABS: NavTab[] = [
  { module: "BUDGET_OPERATIONS", label: "Vue d'ensemble", href: "/budget-operations" },
  { module: "BUDGET_OPERATIONS", label: "Masse salariale", href: "/budget-operations/masse-salariale" },
  { module: "BUDGET_OPERATIONS", label: "Dépenses", href: "/budget-operations/depenses" },
  { module: "BUDGET_OPERATIONS", label: "Réglages", href: "/budget-operations/reglages" },
];

// VENTES PCH (Direction, 08/10) — les fichiers de la PCH lus par BU. Il remplace « Ventes » (saisie manuelle, module
// `SALES` retiré du service) : son historique reste lisible, en lecture seule, dans le dernier onglet.
export const VENTES_PCH_TABS: NavTab[] = [
  { module: "PCH_VENTES", label: "Synthèse", href: "/sales" },
  { module: "PCH_VENTES", label: "Contrats", href: "/sales/contrats" },
  { module: "PCH_VENTES", label: "Territoires", href: "/sales/territoires" },
  { module: "PCH_VENTES", label: "Non servi", href: "/sales/non-servi" },
  { module: "PCH_VENTES", label: "Importer", href: "/sales/importer" },
  { module: "PCH_VENTES", label: "Historique", href: "/sales/historique" },
];
// LES SOUS-MODULES RH (Direction, 06/10) — indépendants (chacun son droit, réglable dans la console) mais reliés (un même
// groupe « Ressources humaines » dans le menu, et chaque page renvoie aux autres).
// « Employés » : l'équipe, les consultants suivis par les RH (§118.150), la structure (départements).
export const EMPLOYES_TABS: NavTab[] = [
  { module: "EMPLOYEES", label: "Équipe", href: "/rh/equipe" },
  // Les contrats des consultants suivis par les RH — les mêmes contrats qu'Ad & Pro › Consulting, au pôle RH : c'est ici
  // qu'arrive un contrat transféré depuis Ad & Pro.
  { module: "EMPLOYEES", label: "Consultants", href: "/rh/consultants" },
  { module: "EMPLOYEES", label: "Départements", href: "/rh/departements" },
];
// « Demandes RH » : les demandes des salariés (attestations, ordres de mission, notes de frais, entrevues) et les congés.
export const DEMANDES_RH_TABS: NavTab[] = [
  { module: "HR_REQUESTS", label: "Demandes", href: "/rh/demandes" },
  { module: "HR_REQUESTS", label: "Congés et absences", href: "/rh/conges" },
];// « Ad & Pro » : sponsoring + congrès (international/national) + événements +
// matériel promotionnel, sous un seul module. Le matériel promotionnel a été
// déplacé ici depuis « Promotion médicale » (sa fonctionnalité est inchangée).
/**
 * VENTES · LOGISTIQUE · PCH — TROIS MODULES SÉPARÉS, plus une entrée à onglets.
 *
 * Les regrouper supposait qu'on passe de l'un à l'autre ; en réalité on ouvre les Ventes pour
 * le chiffre d'affaires, la Logistique pour une livraison et PCH pour un appel d'offres — trois
 * métiers, trois moments. Chacun a désormais sa propre entrée de menu (Ventes sous Sales &
 * Marketing, Marchés PCH sous Business Development, Commandes & logistique sous Supply Chain).
 */

export const EVENTS_TABS: NavTab[] = [
  // UNE SEULE DEMANDE : la vue unifiée ouvre le pôle. Les écrans par nature restent derrière —
  // ils portent les champs propres (billets, visas, devis d'agence) et leurs circuits.
  { module: "SPONSORING", label: "Toutes les demandes", href: "/ad-pro" },
  { module: "SPONSORING", label: "Sponsoring", href: "/sponsoring" },
  { module: "CONGRESS_INTERNATIONAL", label: "Prises en charge Internationales", court: "PEC internationales", href: "/congress-international" },
  { module: "CONGRESS_NATIONAL", label: "Prises en charge Nationales", court: "PEC nationales", href: "/congress-national" },
  { module: "EVENTS", label: "Événements", href: "/events" },
  { module: "PROMO_MATERIAL", label: "Matériel promotionnel", court: "Matériel promo", href: "/promo-material" },
  // LE STOCK ET LE CATALOGUE NE SONT PLUS DES ONGLETS D'AD & PRO (§118.173) — décision de la
  // Direction (01/10) : « un sous-module à part de Sales & Marketing, totalement à part ». Ils ont
  // leur propre entrée de menu (`STOCK_PROMO_TABS`), et restent reliés aux achats par leurs liens :
  // une réception de facture entre au magasin, un poste Ad & Pro y réserve son matériel.
  { module: "CONSULTING", label: "Consulting", href: "/consulting" },
  { module: "AD_PRO_OTHER", label: "Autres demandes", href: "/ad-pro/autres" },
];
/**
 * LE STOCK PROMOTIONNEL — un sous-module À PART du pôle Sales & Marketing (§118.173).
 *
 * Deux écrans, deux questions : le STOCK (« qu'avons-nous, où, et qu'est-ce qui est en route ? »,
 * module `PROMO_STOCK` : le directeur des opérations tient le stock de ses équipes sans instruire
 * d'achat) et le CATALOGUE (les supports qu'on peut commander, triés en trois familles, module
 * `PROMO_CATALOG` : au Super Admin par défaut, ouvert par lui à qui il veut). L'entrée de menu
 * s'ouvre sur le premier des deux que la personne a le droit de voir. Les adresses vivent au socle
 * (`chemins/stock-promo.ts`) : le menu, les actions, les rappels et les écrans les lisent.
 */
export const STOCK_PROMO_TABS: NavTab[] = [
  { module: "PROMO_STOCK", label: "Stock", href: CHEMIN_STOCK_PROMO },
  { module: "PROMO_CATALOG", label: "Catalogue", href: CHEMIN_CATALOGUE_PROMO },
  // LES FICHES (13/12/2026) : les entrées et sorties de chaque détenteur — la même porte que le stock.
  { module: "PROMO_STOCK", label: "Entrées et sorties", href: CHEMIN_FICHE_STOCK_PROMO },
];
/**
 * MARKETING COCKPIT — le tableau de la Direction Marketing (Direction, 07/10 — maquette validée). UNE page,
 * `/marketing-cockpit`, et ses vues par `?vue=` : le produit choisi (`?produit=`) suit d'une vue à l'autre, ce
 * qu'une route par onglet perdrait. La page rend elle-même la barre (l'onglet actif est un paramètre, pas un
 * chemin) : l'entrée de menu n'a donc pas de `tabs`. « Spécialités » est parti dans les Annuaires (07/10).
 * « Marché » s'affiche à qui a DÉJÀ le marché (Business Development) ; « Investissements » à qui lit l'argent.
 */
export const MARKETING_COCKPIT_TABS: NavTab[] = [
  { module: "MARKETING_COCKPIT", label: "Vue d'ensemble", href: "/marketing-cockpit" },
  { module: "MARKETING_COCKPIT", label: "Leaders d'opinion", href: "/marketing-cockpit?vue=leaders" },
  { module: "MARKETING_COCKPIT", label: "Messages", href: "/marketing-cockpit?vue=messages" },
  { module: "MARKETING_COCKPIT", label: "Marché", href: "/marketing-cockpit?vue=marche", regle: "marche-cockpit" },
  { module: "MARKETING_COCKPIT", label: "Investissements", href: "/marketing-cockpit?vue=investissements", regle: "argent-cockpit" },
];
/**
 * FORCE DE VENTE — l'outil du superviseur et de la Direction (Direction, 07/10 — maquette validée). Trois vues :
 * « Pilotage » (l'ouverture), « Territoires » (secteurs, panel par lettre, charge, cibles hors panel), « Produits »
 * (P1/P2/P3 par délégué). Business units, secteurs et paramètres sont un module à part : « Business Units » (08/10).
 */
export const SALES_PLANNING_TABS: NavTab[] = [
  { module: "SALES_PLANNING", label: "Pilotage", href: "/planning" },
  { module: "SALES_PLANNING", label: "Territoires", href: "/planning/territoires" },
  { module: "SALES_PLANNING", label: "Produits", href: "/planning/produits" },
];
/**
 * BUSINESS UNITS — le montage de la force de vente (Direction, 08/10 : « tu crées dans le menu un module "Business Units"
 * et tu y mets BU et secteurs et paramètres »). Il vivait dans le « ⋯ Réglages » de la Force de vente.
 */
export const BUSINESS_UNITS_TABS: NavTab[] = [
  { module: "BUSINESS_UNITS", label: "Business units", href: "/business-units" },
  { module: "BUSINESS_UNITS", label: "Secteurs", href: "/business-units/secteurs" },
  { module: "BUSINESS_UNITS", label: "Paramètres", href: "/business-units/parametres" },
];
// Module « Drive » (Drive personnel). L'onglet « Documents » a été retiré (tout est consolidé
// dans le Drive + les catégories partagées ; on y glisse des dossiers à la souris).
export const DOCS_TABS: NavTab[] = [
  { module: "DRIVE", label: "Drive", href: "/drive" },
];
// Promotion médicale (annuaire, segmentation) et Rapports terrain sont désormais DEUX modules
// distincts (accès configurables séparément dans Administration). Les onglets partagés sont retirés.
// Adventum Brain + Process Intelligence, dans un seul cockpit Super Admin.
export const BRAIN_TABS: NavTab[] = [
  { module: "ADVENTUM_BRAIN", label: "Adventum Brain", href: "/adventum-brain" },
  { module: "PROCESS_INTELLIGENCE", label: "Process Intelligence", href: "/process-intelligence" },
];
// Administration : console + Contrôle de l'IA + Score d'adoption.
export const ADMIN_TABS: NavTab[] = [
  { module: "ADMIN", label: "Administration", href: "/admin" },
  { module: "ADMIN", label: "Bases de données", href: "/admin/bases" },
  // L'arbre entité → gammes → produits : de lui découle ce que chacun voit de la plateforme.
  { module: "ADMIN", label: "Gammes & produits", href: "/admin/gammes" },
  { module: "ADMIN", label: "Contrôle de l'IA", href: "/admin/ai" },
  // Le catalogue des KPI et les modèles par rôle (KPI sans code) — Super Admin seul.
  { module: "ADMIN", label: "KPI & modèles", href: "/admin/kpi" },
  { module: "ADMIN", label: "Coût IA & audit Regulatory", href: "/admin/regulatory-ia" },
  { module: "ADMIN", label: "Score d'adoption", href: "/admin/adoption" },
  { module: "ADMIN", label: "Diagnostic", href: "/admin/diagnostic" },
  // La couche de connaissance tourne en fond, donc invisible par construction : sans cet écran,
  // une file qui s'engorge ou une dérive vers les modèles chers se découvre sur une facture.
  { module: "ADMIN", label: "Couche de connaissance", href: "/admin/connaissance" },
  { module: "ADMIN", label: "Messagerie & notifications", href: "/admin/messagerie" },
  // La LIAISON au site public (§118.160) : la clé, la vérification, le rapprochement à la demande,
  // la mise en service — Super Admin seul. Les contenus se publient, eux, depuis le module « Site web ».
  { module: "ADMIN", label: "Site web (connexion)", href: "/admin/site-web" },
  // C2 (décision 0043) : les connecteurs des chantiers (Claude Code, GitHub, Render, MiMo) — état et sondes, Super Admin seul.
  { module: "ADMIN", label: "Développement", href: "/admin/developpement" },
  { module: "ADMIN", label: "Test Center", href: "/admin/test-center" },
];

// Navigation simplifiée : modules fusionnés en onglets (`tabs`) pour réduire le
// nombre d'entrées. Messagerie & Notifications ne sont PLUS dans le menu — elles
// restent accessibles via leurs icônes dans la barre du haut (les routes /messages
// et /notifications et leurs modules RBAC sont inchangés).
/**
 * PROMOTION MÉDICALE — « Ma journée » (le terrain) et l'annuaire (le référentiel).
 *
 * Le premier onglet est celui qu'on ouvre chaque matin ; le second celui qu'on consulte. Mettre
 * l'annuaire en tête obligeait un délégué à traverser un référentiel pour noter une visite.
 */
export const MEDICAL_TABS: NavTab[] = [
  { module: "MEDICAL", label: "Ma journée", href: "/medical/ma-journee" },
  // LE PLAN DE TOURNÉE — là où le KAM prépare son mois et où son N+1 le tranche. Il vient
  // AVANT l'annuaire : un engagement validé passe devant un référentiel qu'on consulte.
  { module: "MEDICAL", label: "Plan de tournée", href: "/medical/plan-de-tournee" },
  // L'INTERFACE DU DÉLÉGUÉ (maquette VALIDÉE le 24/11/2026) — ses écrans, dans l'ordre de la maquette, ne s'affichent
  // qu'à lui (`regle: "delegue"`) : le superviseur et la Direction ont leurs propres écrans. Chacun RELIT l'existant
  // (panel, KPI, signalements, relectures, stock promotionnel, demandes RH et prises en charge) ; rien n'y est recopié.
  { module: "MEDICAL", label: "Mes médecins", href: "/medical/mes-medecins", regle: "delegue" },
  { module: "MEDICAL", label: "Mes objectifs", href: "/medical/objectifs", regle: "delegue" },
  { module: "MEDICAL", label: "Pharmacovigilance", href: CHEMIN_PV_KAM, regle: "delegue" },
  { module: "MEDICAL", label: "Retours du superviseur", href: "/medical/retours", regle: "delegue" },
  { module: "MEDICAL", label: "Mon sac", href: "/medical/mon-sac", regle: "delegue" },
  { module: "MEDICAL", label: "Mes demandes", href: "/medical/mes-demandes", regle: "delegue" },
  // LE COACHING — la fiche « tournée en double » (§118.157), juste après le plan de tournée : on
  // l'écrit au retour d'une tournée. Sa grille est administrée par le directeur des opérations,
  // qui n'a que la LECTURE du module — l'onglet s'affiche donc sur le droit de voir, et ce que
  // chacun y FAIT vient de la règle du coaching (`lib/coaching/acces.ts`).
  { module: "MEDICAL", label: "Coaching", href: "/medical/coaching" },
  // LES RAPPORTS TERRAIN (Direction, 07/10) — plus une entrée de menu à part : le KAM rapporte depuis son planning, et
  // cet onglet n'est que la LISTE des rapports. Il porte le module `FIELD_REPORTS` : la console décide toujours qui le
  // voit (la Direction et les managers : tous les rapports ; un délégué : les siens). `/field-reports` y REDIRIGE.
  { module: "FIELD_REPORTS", label: "Rapports", href: CHEMIN_RAPPORTS_TERRAIN },
  // PLUS D'ONGLET « ANNUAIRE » (Direction, 06/10) : les praticiens se tiennent dans Annuaires › Médecins / Pharmaciens.
  // PLUS D'ONGLET « ÉTABLISSEMENTS » ICI (décision de la Direction, 09/2026 — §118.138) : « on
  // les crée et on les gère depuis les Annuaires ». Le référentiel des hôpitaux ne vit donc plus
  // qu'à UN endroit, Administration › Annuaires › Établissements. Deux portes vers le même
  // référentiel n'était pas une fuite — les deux lisaient le même chargeur — mais c'était deux
  // endroits où chercher, et la Direction a tranché lequel garder. `/medical/etablissements`
  // REDIRIGE (les liens déjà envoyés restent valides).
];

/**
 * ANNUAIRES — le sous-module du pôle Administration qui centralise TOUS les annuaires.
 *
 * Demande de la Direction (09/2026) : « un module à part dans Administration nommé Annuaires qui
 * contiendra tous les annuaires (partenaires, médecins, pharmaciens, établissements, et autres),
 * tous centralisés ». Chaque onglet porte le MODULE du référentiel qu'il montre : c'est lui qui
 * décide de son affichage (`visibleTabs`), pas la porte « Annuaires » — un onglet Médecins
 * visible à qui n'a pas la Promotion médicale serait une fuite par le menu.
 *
 * Les écrans de chaque onglet rendent les MÊMES composants et lisent les MÊMES chargeurs que les
 * pages des modules d'origine (`lib/queries/annuaires.ts`) : deux écrans qui chargent
 * séparément le même annuaire divergent, toujours (§118.5).
 */
export const ANNUAIRES_TABS: NavTab[] = [
  { module: "MEDICAL", label: "Médecins", href: "/annuaires/medecins", annuaire: "MEDECINS" },
  { module: "MEDICAL", label: "Pharmaciens", href: "/annuaires/pharmaciens", annuaire: "PHARMACIENS" },
  { module: "MEDICAL", label: "Établissements", href: "/annuaires/etablissements", annuaire: "ETABLISSEMENTS" },
  // LES SPÉCIALITÉS REVIENNENT DANS LES ANNUAIRES (Direction, 07/10 : « Spécialités → Annuaires ») — porte UNIQUE ;
  // les anciennes adresses (Marketing cockpit, Force de vente) y mènent. Le référentiel suit `peutGererSpecialites`
  // (la Promotion médicale, les directeurs des opérations, la Direction Marketing), pas une case d'annuaire.
  { module: "MEDICAL", label: "Spécialités", href: "/annuaires/specialites", regle: "specialites" },
  // « Autres annuaires » disparaît : ses fournisseurs deviennent un annuaire à part entière ;
  // les partenaires du courrier et les lieux de stock restent dans leurs modules.
  { module: "WORKSPACE", label: "Partenaires", href: "/annuaires/partenaires", annuaire: "PARTENAIRES" },
  { module: "WORKSPACE", label: "Partenaires publics", href: "/annuaires/partenaires-publics", annuaire: "PARTENAIRES_PUBLICS" },
  { module: "DIRECTORIES", label: "Fournisseurs Regulatory", href: "/annuaires/fournisseurs", annuaire: "FOURNISSEURS" },
  { module: "WORKSPACE", label: "Personnes", href: "/annuaires/personnes", annuaire: "PERSONNES" },
];

/**
 * LE SITE PUBLIC (§118.158) — trois écrans d'un même module : l'état de la publication (ce qui est
 * en ligne, en file, refusé ; la réconciliation quotidienne), les articles de blog, et les offres
 * d'emploi. Les offres s'ÉCRIVENT par les RH (droit `RH` en écriture), qui y arrivent aussi depuis
 * le Recrutement ; l'onglet les montre à qui tient le module, en lecture.
 */
export const SITE_WEB_TABS: NavTab[] = [
  { module: "SITE_WEB", label: "Publication", href: "/site-web" },
  { module: "SITE_WEB", label: "Articles", href: "/site-web/articles" },
  { module: "SITE_WEB", label: "Offres d'emploi", href: "/site-web/offres" },
  { module: "SITE_WEB", label: "Audience", href: "/site-web/audience" },
];

/**
 * L'ÉCRAN D'ADAM DU SUPER ADMIN (Direction, 02/11/2026 : « un seul assistant : Adam ») — la conversation, et ce que
 * « My Chief of Staff » portait à part : la boîte de réception, les réglages et l'ancien bureau, intact, en onglet
 * transitoire. Ces onglets ne s'affichent QU'AU Super Admin (`peutVoirAdam`, lu par l'écran) : un employé qui a Adam
 * voit la conversation, sans barre d'onglets. Les adresses `/chief-of-staff/*` y mènent (`versEcranAdam`).
 */
export const ADAM_TABS: NavTab[] = [
  { module: "ASSISTANT_IA", label: "Conversation", href: "/assistant" },
  { module: "CHIEF_OF_STAFF", label: "Boîte de réception", href: "/adam/boite" },
  { module: "CHIEF_OF_STAFF", label: "Réglages d'Adam", href: "/adam/reglages" },
  { module: "CHIEF_OF_STAFF", label: "Bureau d'Adam", href: "/adam/bureau" },
];

/** Les paramètres d'un lien `/chief-of-staff?…` qui parlent au BUREAU (question, référence, appel, planche de rendu). */
const PARAMS_DU_BUREAU = ["q", "ref", "call", "apercu"] as const;

/**
 * OÙ MÈNE UNE ANCIENNE ADRESSE `/chief-of-staff/*` — pure, testée. Les paramètres suivent (retour Google `?connecte=`).
 * La racine sans paramètre du bureau mène à la conversation : c'est l'écran d'Adam ; avec une question, une référence
 * ou un appel, elle mène au bureau, qui sait les traiter.
 */
export function versEcranAdam(
  onglet: "bureau" | "boite" | "reglages",
  params: Record<string, string | string[] | undefined>,
): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  }
  const suite = q.toString() ? `?${q.toString()}` : "";
  if (onglet === "bureau" && !PARAMS_DU_BUREAU.some((k) => q.has(k))) return `/assistant${suite}`;
  return `/adam/${onglet}${suite}`;
}
