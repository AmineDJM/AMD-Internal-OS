/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CARTE DES MODULES — qui a le droit de lire qui (rapport d'audit 08, §3.1 règle 4).
 *
 * Chaque module migré sous `src/modules/<module>/` figure ici avec la liste des modules qu'il
 * peut importer (par leur porte). Un module absent de la liste d'un autre lui est INTERDIT.
 * `frontieres.test.ts` mesure les imports réels et exige : arêtes mesurées ⊆ carte, carte sans
 * cycle, et chaque arête déclarée réellement utilisée (une permission morte se retire).
 *
 * LE SOCLE MÉTIER (`SOCLE_METIER`) : les référentiels que tout le monde lit. Ils ne lisent que
 * d'autres modules du socle — jamais un métier (proposition §5.3 : « tout le monde le lit, lui ne
 * lit personne »).
 *
 * Donnée pure, sans import : lue par les tests et par la documentation (`docs/architecture/MODULES.md`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
export const CARTE = {
  // ── Socle métier : les référentiels ────────────────────────────────────────────────────────
  /** Wilayas et communes : normaliser un lieu écrit à la main, poser `wilayaCode`. */
  lieux: [],
  /** Données sensibles chiffrées (IBAN, RIB, NIN, salaire) : double écriture, lecture journalisée. */
  coffre: [],
  /** Personnes, organisations, coordonnées : double écriture, doublons, fusion, reprises. */
  referentiels: ["lieux", "coffre"],

  // ── Métiers ────────────────────────────────────────────────────────────────────────────────
  /** Consumption Intelligence : imports de ventes, résolution, affinité (module pilote). */
  consommation: [],
  /** Ordres de dépense, centre de paiement, demandes de paiement, règlement, trésorerie et comptes. */
  finances: ["referentiels", "coffre"],
  /**
   * Ad & Pro : sponsoring, congrès, événements, « autres », prise en charge, postes, porte du DG,
   * centre de validation, clôture. Relie les personnes qu'il crée au référentiel (double écriture).
   */
  "ad-pro": ["referentiels", "finances", "pilotage"],
  /** RH : congés, paie (par le centre de paiement), avances, notes de frais, documents RH, organisation. */
  rh: ["coffre", "referentiels", "finances", "bibliotheque", "pilotage"],
  /**
   * Bibliothèque (J1) : toute pièce entrée est inscrite au registre (`Piece`/`PieceLien`), lue une fois, découpée,
   * vectorisée ; une requête la retrouve par son contenu, sous la règle d'ouverture de l'écran qui la sert.
   */
  bibliotheque: ["assistant-ia"],
  /**
   * Assistant IA (« Adventum Brain », décision 0013) : le fil gardé, la mémoire, les routines, les opérations
   * confirmées, la console d'accès. Lit Ad & Pro (ses créations, par les actions de l'écran) et le coffre (ce qui
   * ne déchiffre pas). La Bibliothèque lit sa règle de confidentialité (ce qui ne part jamais à un modèle).
   * Lit les référentiels (T2, décision 0062) : les fiches médecins en double qu'il PROPOSE au Super Admin.
   * Lit la visite médicale (lot 4, 12/2026) : ses opérations terrain ouvrent un plan de tournée et y planifient des visites.
   */
  "assistant-ia": ["ad-pro", "coffre", "recettes", "salles", "suivi-dossiers", "acces-bases", "referentiels", "visite-medicale"],
  /**
   * Graphe de l'entreprise (J9, décision 0021) : une VUE sur les fiches canoniques et les arêtes déjà écrites, faits
   * datés. Lit les référentiels (normaliser un nom) et la Bibliothèque (la règle d'ouverture d'une pièce et d'un fait).
   */
  "graphe-entreprise": ["referentiels", "bibliotheque"],
  /**
   * Recettes (J10, décision 0028) : la mémoire procédurale — tirée des circuits réels (Prisma seul), validée par le responsable du
   * processus. Lue par l'Assistant IA (`recette_pour`, la version validée seulement).
   */
  recettes: [],
  /** Données marché (11/2026) : nomenclature nationale et audit IQVIA déposés, flux du service Portefeuille DCI. */
  "donnees-marche": [],
  /** Salles de réunion et leurs réservations (T3, décision 0051) : ouvertes à tous les employés, créneau sans chevauchement. */
  salles: [],
  /**
   * Accès par base (D1-D5, décision 0057) : le catalogue des bases (familles de tables) et un niveau au-dessus des modules
   * — Normal / Lecture seule / Fermée / Ouverte, par rôle ou par personne, daté et motivé. Ne lit aucun module.
   */
  "acces-bases": [],
  /** Suivi de dossiers (T3, décision 0051) : la mise à jour EN LOT depuis un tableau (rapprochement contrôlé, plan). */
  "suivi-dossiers": [],
  /**
   * Pilotage (lot « mémoire », 24/11/2026) : les SIGNAUX DATÉS — ce que les IA produisent et ce que les humains en font,
   * gardé au lieu d'être purgé. Lit les finances (santé d'enveloppe, trésorerie) pour l'instantané quotidien par société.
   */
  pilotage: ["finances"],
  /**
   * Département Informatique (24/11/2026) : abonnements & licences, parc, et le coût de l'IA imputé chaque mois au budget
   * Informatique de chaque société (journal `ModelCallLog` → `BudgetExpenseLine`). Ne lit aucun module.
   */
  informatique: [],
  /**
   * Visite médicale (lot 4 du plan CRM & délégués, 12/2026) : la tournée du délégué (plan, grille, validation), le
   * rapport de visite (planifiée ou hors plan), « Ma journée », la relecture du superviseur et la lecture IA des comptes
   * rendus (pharmacovigilance). Ne lit aucun module ; le périmètre de la force de vente (`lib/sfe`), les territoires et
   * le panel restent dans `src/lib/` (dette nommée dans `frontieres.test.ts`).
   */
  "visite-medicale": [],
  /**
   * Webmail autonome (12/2026) : la boîte Infomaniak de chaque employé (@pharmagenedz.com, @adventumdz.com) sous
   * `/webmail`, avec sa propre connexion (IMAP réel), sa propre session (cookie `amd_webmail`) et son propre écran.
   * Ne lit aucun module ; IMAP/SMTP restent dans `lib/mail.ts` (dette nommée dans `frontieres.test.ts`).
   */
  webmail: [],
} as const satisfies Record<string, readonly string[]>;

export type NomModule = keyof typeof CARTE;

/** Les modules du socle métier : lus par tous, ils ne lisent que le socle. */
export const SOCLE_METIER: readonly NomModule[] = ["lieux", "coffre", "referentiels"];
