/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — module PUR (navigateur compris), exporté par `partage.ts`.
 *
 * « Une ligne par professionnel, une colonne par nature. » La fiche d'une prise en charge nationale ou internationale
 * perd « Médecins concernés » et la carte « Postes » : à leur place, ce tableau, bâti sur le modèle par professionnel qui
 * existe déjà (`CareBeneficiary` = la ligne, `CareCell` = la case, `CareQuote` = la pièce qui couvre des cases,
 * `CarePecBc` + `CarePecBcLigne` = le BC numéroté dont chaque ligne est une case).
 *
 * LES DÉCISIONS DE LA DIRECTION (07/12/2026) :
 *   1. Assia (Direction Marketing) accepte ou refuse chaque professionnel, puis valide TOUTES les cases cochées d'un clic
 *      (« Valider les cases cochées ») ; le montant se décide ensuite en acceptant la pièce qui couvre la case.
 *   2. Un BC par agence, plusieurs colonnes possibles : billets et hôtel chez la même agence partent dans le même BC.
 *   3. BC seulement pour la Billetterie et l'Hôtellerie (et les repas COMPRIS dans l'hôtel, qui sont une option de la case
 *      Hôtellerie) ; tout le reste se paie directement, sur pro forma ou reçu — nationale comme internationale.
 *   4. Une dernière ligne « Pour le groupe » (`CareBeneficiary.estGroupe`) : navette, dîner de groupe, salle ; hors des
 *      avantages d'un professionnel.
 *   5. Repas précis : petit-déjeuner, déjeuner, dîner — compris dans l'hôtel, pris en charge à part (un nombre et des
 *      dates), ou non.
 *   6. « Activités » : une ou plusieurs par professionnel (atelier, visite, soirée). « Autres postes » : per diem,
 *      assurance… plusieurs aussi.
 *   7. Une pièce (devis, pro forma, reçu, facture) peut couvrir des cases de plusieurs colonnes. Jointe par la Direction
 *      Marketing (ou le Super Admin), elle est acceptée d'office ; jointe par l'assistante, la Direction l'accepte.
 *   8. Le délégué demandeur coche et complète les cases, sans jamais voir montants, fournisseurs ni pièces.
 *   9. « Frais de visa » n'existe qu'à l'international.
 *  10. Les postes (`AdProItem`) d'une prise en charge d'avant le tableau restent lisibles : rangés dans la ligne « Pour le
 *      groupe », sous leur colonne, avec un lien vers le poste.
 *  11. (08/12/2026) TOUT LE MONDE CRÉE, LA DIRECTION MARKETING PRÉ-VALIDE : quiconque travaille sur la demande (le délégué
 *      demandeur, l'assistante, un lecteur qui peut modifier la demande) ajoute un professionnel (« À décider ») et coche ou
 *      complète une case (« À valider ») — la Direction Marketing est prévenue. Ce que la Direction Marketing (ou le Super
 *      Admin) ajoute est pré-validé d'office : le professionnel est accepté, la case validée (« À chiffrer »). Chacun retire
 *      la case qu'il a cochée tant qu'elle attend la validation ; les montants restent cachés au délégué (décision 8).
 *  12. (08/12/2026) UN BUDGET PAR DEMANDE, choisi une fois par la Direction Marketing (ou le Super Admin) en tête du tableau,
 *      « modifiable par colonne si besoin » : chaque BC et chaque paiement direct y est imputé, sauf choix contraire pour ce BC
 *      ou ce paiement ; sans budget, ni BC ni paiement. Le menu ne propose que les catégories que la règle accepte pour la
 *      demande (nature, exercice, Business Unit) ; le changer ne touche que les BC et paiements pas encore créés. L'assistante
 *      et les lecteurs le voient ; le délégué, rien.
 *
 * CE FICHIER EST LE CONTRAT entre le serveur (`infra/requetes/tableau-pec.ts`, `actions-prise-en-charge-tableau.ts`) et
 * l'écran (`ecrans/prise-en-charge/tableau/`). Ajouter un champ FACULTATIF est permis ; renommer ou retirer, non.
 *
 * LES ACTIONS (« use server », `actions-prise-en-charge-tableau.ts`, toutes `(prev, formData) => Promise<ActionResult>`) :
 *   cocherCasePec       entityType, entityId, beneficiaireId (ou "GROUPE" : la ligne du groupe, créée au besoin),
 *                       colonne (ColonnePec), [libelle, dateDebut, dateFin, villeDepart, villeArrivee, transport, trajet,
 *                       hotel, ville, chambre, notes, repasCompris (JSON Repas[]), repas (JSON RepasDeLaCase),
 *                       — fenêtres complètes (07/12/2026) — heureDebut, heureFin (HH:MM), adresse, classe, preferences,
 *                       typeInscription, statutParticipant, nombreJours, typeVisa, typeDeplacement, detail]
 *                       → `id` de la case créée. Les champs exigés par colonne (`CHAMPS_REQUIS`) se refusent vides.
 *                       Cochée par la Direction Marketing (ou le Super Admin), la case naît validée (décision 11).
 *   modifierCasePec     id, mêmes champs facultatifs (un champ absent ne change pas ; un champ exigé ne s'efface pas).
 *   joindrePieceProfessionnelPec  beneficiaireId, piece (PieceProfessionnel), fichier (File, répétable), [remplacer = "1" :
 *                       les fichiers d'avant sont retirés] — la pièce du PROFESSIONNEL (passeport, lettre d'invitation), la
 *                       case PIÈCE de sa ligne : reprise si elle existe, créée sinon → `id` de la case PIÈCE.
 *   retirerCasePec      id.
 *   validerCasesPec     entityType, entityId — valide d'un clic toutes les cases cochées pas encore validées des lignes
 *                       acceptées (et du groupe) ; prévient l'assistante.
 *   joindrePiecePec     entityType, entityId, type (TypePiece), fournisseur, [fournisseurId — la fiche de l'annuaire, vérifiée
 *                       dans le périmètre de la personne (20/12/2026)], [reference], fichier (File),
 *                       cases (JSON { id: string; montantDzd: number | null }[]) → `id` de la pièce.
 *   lirePiecePecAvantDepot  entityType, entityId, fichier (File) — l'IA lit la pièce (référence, émetteur, total imprimé,
 *                       lignes) ; rien n'est écrit (`actions-prise-en-charge-lecture.ts`, 20/12/2026).
 *   deciderPiecePec     id, decision ("ACCEPTER" | "REFUSER"), [motif — exigé pour refuser].
 *   demanderDevisPec    entityType, entityId, cases (JSON string[]), [note] — une demande à l'assistante.
 *   preparerBcPec       entityType, entityId, cases (JSON string[]), [budgetCategoryId] — un BC par fournisseur, cases BC
 *                       acceptées seulement ; imputé au budget de la prise en charge, ou à `budgetCategoryId` (décision 12).
 *   demanderPaiementPiecePec  id, [budgetCategoryId] — le paiement direct d'une pièce acceptée (pro forma, reçu), sans BC ;
 *                       même imputation (décision 12).
 *   choisirBudgetPec    entityType, entityId, budgetCategoryId — le budget de la prise en charge (décision 12).
 * Réutilisées telles quelles : addCareBeneficiary, decideCareBeneficiary, removeCareBeneficiary (actions-prise-en-charge.ts) —
 * ajouté par la Direction Marketing (ou le Super Admin), le professionnel est accepté d'office (décision 11).
 *
 * LA LECTURE : `chargerTableauPec(user, entityType, entityId, [{ optionsBudget }]): Promise<TableauPec | null>`
 * (infra/requetes/tableau-pec.ts, exportée par `api.ts`) — `optionsBudget` : lire aussi le menu du budget (la fiche ; les
 * gestes n'en ont pas besoin).
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
import type { CareBeneficiaryStatus, CareServiceKind } from "@prisma/client";
import type { EtapeCircuitBc } from "./achats";

// ───────────────────────────────────────── Les colonnes ─────────────────────────────────────────

export type ColonnePec = "BILLETTERIE" | "HOTELLERIE" | "REPAS" | "INSCRIPTION" | "VISA" | "DEPLACEMENT" | "ACTIVITES" | "AUTRES";

/** Comment une case de la colonne se paie : par BC à l'agence, directement (pro forma, reçu), ou selon le repas. */
export type VoieColonne = "BC" | "DIRECT" | "MIXTE";
export type VoiePaiement = "BC" | "DIRECT";

export interface DefinitionColonne {
  cle: ColonnePec;
  libelle: string;
  court: string;
  /** Les natures (`CareCell.serviceKind`) que la colonne range — la première est celle d'une case nouvelle. */
  kinds: readonly CareServiceKind[];
  voie: VoieColonne;
  internationaleSeulement: boolean;
  /** Plusieurs cases pour un même professionnel (Activités, Autres). */
  plusieursParPersonne: boolean;
  aide: string;
}

export const COLONNES_PEC: readonly DefinitionColonne[] = [
  { cle: "BILLETTERIE", libelle: "Billetterie", court: "Billets", kinds: ["TICKET"], voie: "BC", internationaleSeulement: false, plusieursParPersonne: false,
    aide: "Billets d'avion, de train ou de bus — commandés à l'agence par bon de commande." },
  { cle: "HOTELLERIE", libelle: "Hôtellerie", court: "Hôtel", kinds: ["HOTEL"], voie: "BC", internationaleSeulement: false, plusieursParPersonne: false,
    aide: "Les nuitées, par bon de commande. Les repas compris dans l'hôtel se cochent dans cette case." },
  { cle: "REPAS", libelle: "Repas", court: "Repas", kinds: ["CATERING"], voie: "MIXTE", internationaleSeulement: false, plusieursParPersonne: false,
    aide: "Petit-déjeuner, déjeuner, dîner : compris dans l'hôtel (avec son BC), ou pris en charge à part (paiement direct)." },
  { cle: "INSCRIPTION", libelle: "Inscription au congrès", court: "Inscription", kinds: ["REGISTRATION"], voie: "DIRECT", internationaleSeulement: false, plusieursParPersonne: false,
    aide: "Droits d'inscription, payés directement à l'organisateur sur sa pro forma." },
  { cle: "VISA", libelle: "Frais de visa", court: "Visa", kinds: ["VISA_FEE"], voie: "DIRECT", internationaleSeulement: true, plusieursParPersonne: false,
    aide: "Frais du consulat ou de VFS, payés directement, reçu à l'appui." },
  { cle: "DEPLACEMENT", libelle: "Transport / déplacement sur place", court: "Déplacement", kinds: ["TRANSPORT"], voie: "DIRECT", internationaleSeulement: false, plusieursParPersonne: false,
    aide: "Transferts, taxi, navette, location — payés directement." },
  { cle: "ACTIVITES", libelle: "Activités", court: "Activités", kinds: ["ACTIVITY"], voie: "DIRECT", internationaleSeulement: false, plusieursParPersonne: true,
    aide: "Atelier, visite, soirée : une ou plusieurs par professionnel, payées directement." },
  { cle: "AUTRES", libelle: "Autres postes", court: "Autres", kinds: ["OTHER", "PROMO_MATERIAL"], voie: "DIRECT", internationaleSeulement: false, plusieursParPersonne: true,
    aide: "Per diem, assurance, poster… avec leur libellé, payés directement." },
];

/** Les colonnes d'une prise en charge — sans « Frais de visa » pour une nationale. */
export function colonnesDe(internationale: boolean): DefinitionColonne[] {
  return COLONNES_PEC.filter((c) => internationale || !c.internationaleSeulement);
}

/** La colonne d'une case, d'après sa nature. */
export function colonneDuKind(kind: CareServiceKind): ColonnePec {
  return COLONNES_PEC.find((c) => c.kinds.includes(kind))?.cle ?? "AUTRES";
}

/** La nature d'une case nouvelle dans la colonne. */
export function kindDeLaColonne(colonne: ColonnePec): CareServiceKind {
  return (COLONNES_PEC.find((c) => c.cle === colonne) ?? COLONNES_PEC[COLONNES_PEC.length - 1]).kinds[0];
}

/** Comment la case se paie : BC pour les billets et l'hôtel, direct pour tout le reste (un repas à part est direct ; un
 *  repas compris dans l'hôtel n'a pas de case à lui — il vit dans la case Hôtellerie). */
export function voieDeLaColonne(colonne: ColonnePec): VoiePaiement {
  return colonne === "BILLETTERIE" || colonne === "HOTELLERIE" ? "BC" : "DIRECT";
}

// ───────────────────────────────────────── Les repas ─────────────────────────────────────────

export type Repas = "PETIT_DEJEUNER" | "DEJEUNER" | "DINER";
export const REPAS: readonly { cle: Repas; libelle: string; court: string }[] = [
  { cle: "PETIT_DEJEUNER", libelle: "Petit-déjeuner", court: "Pdj" },
  { cle: "DEJEUNER", libelle: "Déjeuner", court: "Déj" },
  { cle: "DINER", libelle: "Dîner", court: "Dîner" },
];
/** NON : pas pris en charge · HOTEL : compris dans l'hôtel (case Hôtellerie) · PRIS_EN_CHARGE : à part, paiement direct. */
export type ModeRepas = "NON" | "HOTEL" | "PRIS_EN_CHARGE";
export interface DetailRepas { mode: ModeRepas; nombre: number | null; dates: string | null }
export type RepasDeLaCase = Record<Repas, DetailRepas>;

export const REPAS_VIDE: RepasDeLaCase = {
  PETIT_DEJEUNER: { mode: "NON", nombre: null, dates: null },
  DEJEUNER: { mode: "NON", nombre: null, dates: null },
  DINER: { mode: "NON", nombre: null, dates: null },
};

/** Ce que la colonne Repas affiche pour un professionnel : son détail, les repas compris dans son hôtel l'emportant. */
export function repasAffiches(repas: RepasDeLaCase | null, comprisHotel: readonly Repas[]): RepasDeLaCase {
  const base: RepasDeLaCase = { ...REPAS_VIDE, ...(repas ?? {}) };
  const r = { ...base };
  for (const k of comprisHotel) r[k] = { mode: "HOTEL", nombre: base[k]?.nombre ?? null, dates: base[k]?.dates ?? null };
  return r;
}

// ───────────────────────────────────────── Les états ─────────────────────────────────────────

export type EtatCase =
  | "A_VALIDER"         // cochée, pas encore validée par la Direction Marketing
  | "A_CHIFFRER"        // validée, aucune pièce
  | "PIECE_A_ACCEPTER"  // une pièce la couvre, jointe par l'assistante, pas encore acceptée
  | "ACCEPTEE"          // pièce acceptée : montant connu
  | "DANS_UN_BC"        // engagée dans un BC (billets, hôtel)
  | "EMISE"             // billet, voucher ou confirmation déposé
  | "PAIEMENT_DEMANDE"  // paiement demandé (centre de paiement, Finances)
  | "PAYEE"
  | "REFUSEE";          // ligne refusée, ou case retirée par la Direction

export const LIBELLE_ETAT_CASE: Record<EtatCase, string> = {
  A_VALIDER: "À valider",
  A_CHIFFRER: "À chiffrer",
  PIECE_A_ACCEPTER: "Pièce à accepter",
  ACCEPTEE: "Acceptée",
  DANS_UN_BC: "Dans un BC",
  EMISE: "Émise / réservée",
  PAIEMENT_DEMANDE: "Paiement demandé",
  PAYEE: "Payée",
  REFUSEE: "Refusée",
};

/** Les états où le montant de la case compte dans les totaux (budget de la demande, avantages). */
export function etatEngage(e: EtatCase): boolean {
  return e === "ACCEPTEE" || e === "DANS_UN_BC" || e === "EMISE" || e === "PAIEMENT_DEMANDE" || e === "PAYEE";
}

/** PLUS RIEN N'ATTEND LA CASE : payée, ou refusée — comme un poste « réglé ». La règle de « La suite » (`etapeSuivanteDeLaCase`)
 *  et de « Marquer réalisée » (`refusRealisationDuTableau`, Direction, 14/12/2026). */
export function etatRegle(e: EtatCase): e is "PAYEE" | "REFUSEE" {
  return e === "PAYEE" || e === "REFUSEE";
}

export type TypePiece = "DEVIS" | "PRO_FORMA" | "RECU" | "FACTURE";
export const LIBELLE_TYPE_PIECE: Record<TypePiece, string> = { DEVIS: "Devis", PRO_FORMA: "Pro forma", RECU: "Reçu", FACTURE: "Facture" };
export type EtatPiece = "A_ACCEPTER" | "ACCEPTEE" | "REFUSEE" | "PAIEMENT_DEMANDE" | "PAYEE";
export const LIBELLE_ETAT_PIECE: Record<EtatPiece, string> = {
  A_ACCEPTER: "À accepter", ACCEPTEE: "Acceptée", REFUSEE: "Refusée", PAIEMENT_DEMANDE: "Paiement demandé", PAYEE: "Payée",
};

// ───────────────────────────────────────── La vue ─────────────────────────────────────────

/** Les valeurs brutes d'une case, éditables dans sa fenêtre (dates au format AAAA-MM-JJ, heures HH:MM). */
export interface ChampsCase {
  libelle: string | null;
  dateDebut: string | null;
  dateFin: string | null;
  villeDepart: string | null;
  villeArrivee: string | null;
  transport: string | null;
  trajet: string | null;
  hotel: string | null;
  ville: string | null;
  chambre: string | null;
  notes: string | null;
  // ── Fenêtres complètes (07/12/2026) — facultatifs : une lecture d'avant ne les porte pas. ──
  /** Billetterie : l'heure souhaitée à l'aller ; Visa : l'heure du rendez-vous ; Déplacement, Activités : l'heure (`timeStart`). */
  heureDebut?: string | null;
  /** Billetterie : l'heure souhaitée au retour (`champs`). */
  heureFin?: string | null;
  /** Hôtellerie : l'adresse ; Activités : le lieu ; Visa : le consulat ou le centre (`address`). */
  adresse?: string | null;
  /** Billetterie : `CLASSES_BILLET` (`champs`). */
  classe?: string | null;
  /** Billetterie : siège, bagage, repas à bord… (`champs`). */
  preferences?: string | null;
  /** Inscription : `TYPES_INSCRIPTION` (`champs`). */
  typeInscription?: string | null;
  /** Inscription : `STATUTS_PARTICIPANT` (`champs`). */
  statutParticipant?: string | null;
  /** Inscription : le nombre de jours (`champs`). */
  nombreJours?: number | null;
  /** Visa : `TYPES_VISA` (`champs`). */
  typeVisa?: string | null;
  /** Déplacement : `TYPES_DEPLACEMENT` (`champs`). */
  typeDeplacement?: string | null;
  /** Inscription, Visa : la précision du type (« Atelier d'échographie », « visa d'affaires ») ; Autres postes : le détail (`champs`). */
  detail?: string | null;
}

// ───────────────────────────────────────── Les choix des fenêtres ─────────────────────────────────────────

export interface Choix { cle: string; libelle: string }

/** Billetterie : le mode (`AdProTransport`, sans le taxi : il est un déplacement sur place). */
export const TRANSPORTS_BILLET: readonly Choix[] = [{ cle: "AVION", libelle: "Avion" }, { cle: "TRAIN", libelle: "Train" }, { cle: "BUS", libelle: "Bus" }];
/** Billetterie : le trajet (`AdProTrajet`). */
export const TRAJETS_BILLET: readonly Choix[] = [{ cle: "ALLER_SIMPLE", libelle: "Aller simple" }, { cle: "ALLER_RETOUR", libelle: "Aller-retour" }];
export const CLASSES_BILLET: readonly Choix[] = [{ cle: "ECONOMIQUE", libelle: "Économique" }, { cle: "AFFAIRES", libelle: "Affaires" }];
/** Hôtellerie : la chambre, écrite telle quelle (`roomType`, texte d'avant compris). */
export const TYPES_CHAMBRE: readonly Choix[] = [{ cle: "Single", libelle: "Single" }, { cle: "Double", libelle: "Double" }, { cle: "Twin", libelle: "Twin" }];
export const TYPES_INSCRIPTION: readonly Choix[] = [
  { cle: "COMPLETE", libelle: "Inscription complète" }, { cle: "JOURNEE", libelle: "À la journée" }, { cle: "ATELIER", libelle: "Atelier" },
  { cle: "AUTRE", libelle: "Autre (préciser)" },
];
export const STATUTS_PARTICIPANT: readonly Choix[] = [{ cle: "PARTICIPANT", libelle: "Participant" }, { cle: "ORATEUR", libelle: "Orateur" }, { cle: "MODERATEUR", libelle: "Modérateur" }];
export const TYPES_VISA: readonly Choix[] = [{ cle: "SCHENGEN_COURT_SEJOUR", libelle: "Schengen court séjour" }, { cle: "AUTRE", libelle: "Autre (préciser)" }];
export const TYPES_DEPLACEMENT: readonly Choix[] = [
  { cle: "TAXI", libelle: "Taxi" }, { cle: "NAVETTE", libelle: "Navette" }, { cle: "TRANSFERT", libelle: "Transfert" },
  { cle: "LOCATION", libelle: "Location de voiture" }, { cle: "TRAIN", libelle: "Train" },
];

/** Les nuits entre deux dates AAAA-MM-JJ (`null` si l'une manque ou si elles se suivent mal). */
export function nuits(debut: string | null | undefined, fin: string | null | undefined): number | null {
  if (!debut || !fin) return null;
  const n = Math.round((Date.parse(`${fin.slice(0, 10)}T00:00:00Z`) - Date.parse(`${debut.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Le libellé d'un choix (`null` si la clé n'en est pas un). */
export const libelleDuChoix = (choix: readonly Choix[], cle: string | null | undefined): string | null => choix.find((c) => c.cle === cle)?.libelle ?? null;

/** LES CHAMPS QU'UNE CASE EXIGE, par colonne (noms du `FormData`) — l'écran les marque et les vérifie, l'action les refuse. */
export const CHAMPS_REQUIS: Partial<Record<ColonnePec, readonly { nom: string; libelle: string }[]>> = {
  BILLETTERIE: [{ nom: "villeDepart", libelle: "la ville de départ" }, { nom: "villeArrivee", libelle: "la ville d'arrivée" }, { nom: "dateDebut", libelle: "la date aller" }],
  HOTELLERIE: [{ nom: "dateDebut", libelle: "la date d'arrivée" }, { nom: "dateFin", libelle: "la date de départ" }],
  VISA: [{ nom: "typeVisa", libelle: "le type de visa" }],
  ACTIVITES: [{ nom: "libelle", libelle: "le libellé de l'activité" }],
  AUTRES: [{ nom: "libelle", libelle: "le libellé du poste" }],
};

/**
 * Ce qui manque à une saisie, en une phrase (`null` : rien). `valeur(nom)` lit un champ ; `present(nom)` dit s'il est dans la
 * saisie — une case nouvelle (`toutes`) les exige tous, une modification seulement ceux qu'elle porte (vides, ils s'effaceraient).
 */
export function champsManquants(
  colonne: ColonnePec, valeur: (nom: string) => string | null | undefined, toutes: boolean, present: (nom: string) => boolean = () => true,
): string | null {
  const manquent = (CHAMPS_REQUIS[colonne] ?? []).filter((c) => (toutes || present(c.nom)) && !valeur(c.nom)?.trim()).map((c) => c.libelle);
  if (manquent.length === 0) return null;
  const liste = manquent.length === 1 ? manquent[0] : `${manquent.slice(0, -1).join(", ")} et ${manquent[manquent.length - 1]}`;
  return `Précisez ${liste}.`;
}

// ───────────────────────────────────────── Les pièces du professionnel ─────────────────────────────────────────

/** Les pièces d'un PROFESSIONNEL (cases PIÈCE `DOCUMENT` de sa ligne) que les fenêtres reçoivent. `reconnait` : une case
 *  d'avant (« Copie du passeport ») vaut la pièce — la même règle que les pièces attendues (`piecesAttendues`). */
export type PieceProfessionnel = "PASSEPORT" | "LETTRE_INVITATION";
export const PIECES_PROFESSIONNEL: readonly { cle: PieceProfessionnel; libelle: string; feminin: boolean; reconnait: RegExp }[] = [
  { cle: "PASSEPORT", libelle: "Passeport", feminin: false, reconnait: /passeport/i },
  { cle: "LETTRE_INVITATION", libelle: "Lettre d'invitation", feminin: true, reconnait: /invitation/i },
];
/** « Passeport reçu. », « Lettre d'invitation remplacée. » */
export function phrasePieceJointe(cle: PieceProfessionnel, remplacee: boolean): string {
  const p = PIECES_PROFESSIONNEL.find((x) => x.cle === cle) ?? PIECES_PROFESSIONNEL[0];
  return `${p.libelle} ${remplacee ? "remplacé" : "reçu"}${p.feminin ? "e" : ""}.`;
}
/** Les pièces qu'une fenêtre montre et reçoit : le passeport pour le billet ; passeport et lettre d'invitation pour le visa. */
export const PIECES_DE_LA_COLONNE: Partial<Record<ColonnePec, readonly PieceProfessionnel[]>> = {
  BILLETTERIE: ["PASSEPORT"],
  VISA: ["PASSEPORT", "LETTRE_INVITATION"],
};
export type EtatPieceProfessionnel = "A_JOINDRE" | "RECUE" | "VALIDEE" | "SANS_OBJET";
export const LIBELLE_ETAT_PIECE_PROFESSIONNEL: Record<EtatPieceProfessionnel, string> = {
  A_JOINDRE: "À joindre", RECUE: "Reçue", VALIDEE: "Validée", SANS_OBJET: "Sans objet",
};
export interface PieceProfessionnelVue {
  cle: PieceProfessionnel;
  /** Le libellé de la case PIÈCE (« Copie du passeport »), sinon celui de la pièce. */
  libelle: string;
  etat: EtatPieceProfessionnel;
  fichiers: { documentId: string; nom: string; url: string }[];
  /** Joindre ou remplacer : ligne ouverte, regard qui complète (Direction, assistante, demandeur, lecteur qui peut modifier
   *  la demande), pièce ni validée ni sans objet. */
  peut: { joindre: boolean };
}

export interface CaseVue {
  id: string;
  beneficiaireId: string;
  colonne: ColonnePec;
  kind: CareServiceKind;
  /** « Billet Alger → Barcelone », « Per diem », « Atelier pratique… » */
  libelle: string;
  etat: EtatCase;
  validee: boolean;
  /** null : pas encore chiffrée, ou regard sans montants (délégué). */
  montantDzd: number | null;
  /** null en regard sans montants. */
  fournisseur: string | null;
  /** La fiche d'annuaire du fournisseur de sa pièce ACCEPTÉE (20/12/2026) — les BC se regroupent par elle. null : nom seul. */
  fournisseurId?: string | null;
  voie: VoiePaiement;
  /** Ce que la fenêtre affiche, dans l'ordre. */
  details: { libelle: string; valeur: string }[];
  champs: ChampsCase;
  /** HÔTELLERIE : les repas compris dans l'hôtel. */
  repasCompris: Repas[];
  /** REPAS : le détail par repas. */
  repas: RepasDeLaCase | null;
  /** Les pièces qui couvrent la case (vide en regard sans montants). */
  piecesIds: string[];
  bc: { id: string; numero: number } | null;
  /** Le brouillon de BC qui la retient (recette du 20/12/2026, PN12) — elle n'est plus « à mettre en BC » : sa suite est de
   *  confirmer ce brouillon. Absent ou null : aucun. */
  brouillonBc?: { id: string } | null;
  /** L'étape de son BC (signature de la Direction Marketing, centre, Finances, achat, paiement) — sans montant ni fournisseur :
   *  le délégué la lit aussi, la prochaine étape de la case la nomme (`prochaine-etape.ts`). Absente sans BC. */
  etapeBc?: EtapeCircuitBc | null;
  billetDepose: boolean;
  peut: { modifier: boolean; retirer: boolean };
  /** Qui l'a cochée (son nom) — la fenêtre d'une case « À valider » le dit (08/12/2026). */
  cocheePar?: string | null;
}

export interface LigneVue {
  beneficiaireId: string;
  nom: string;
  qualite: string | null;
  statut: CareBeneficiaryStatus;
  estGroupe: boolean;
  /** Motif d'un refus. */
  motif: string | null;
  /** Total engagé de la ligne ; null en regard sans montants, et pour le groupe (hors avantages). */
  totalDzd: number | null;
  peut: { accepter: boolean; refuser: boolean; retirer: boolean; cocher: boolean };
  /** Les pièces du professionnel (`PIECES_PROFESSIONNEL`, toutes, « à joindre » comprises) ; absentes pour le groupe. */
  pieces?: PieceProfessionnelVue[];
}

export interface PieceVue {
  id: string;
  type: TypePiece;
  fournisseur: string;
  /** Sa fiche d'annuaire (20/12/2026) — null : un nom tapé. */
  fournisseurId?: string | null;
  reference: string | null;
  montantDzd: number | null;
  etat: EtatPiece;
  casesIds: string[];
  fichier: { documentId: string; nom: string; url: string } | null;
  /** Jointe par la Direction Marketing ou le Super Admin : acceptée d'office. */
  deposeeParLaDirection: boolean;
  peut: { accepter: boolean; refuser: boolean; demanderPaiement: boolean };
}

export interface BcVue {
  id: string;
  numero: number;
  fournisseur: string;
  montantDzd: number | null;
  /** La phrase de son étape : « À signer par les Finances », « Signé → à acheter »… */
  etat: string;
  casesIds: string[];
  pdfUrl: string | null;
}

/** Un poste (`AdProItem`) d'avant le tableau, rangé dans la ligne du groupe sous sa colonne. */
export interface PosteHistorique {
  id: string;
  libelle: string;
  colonne: ColonnePec;
  montantDzd: number | null;
  etat: string;
  /** Ouvre la carte du poste (son ancre dans la fiche). */
  ancre: string;
}

/** Le budget de la prise en charge tel que l'écran le lit (décision 12). */
export interface BudgetDuTableau {
  /** La catégorie choisie — null tant qu'aucune. */
  categoryId: string | null;
  /** Son chemin (« Ad & Pro 2026 › Prise en charge internationale ») — null sans catégorie, ou si elle n'existe plus. */
  libelle: string | null;
  options: { id: string; libelle: string }[];
}

/** DIRECTION : Direction Marketing, Super Admin · ASSISTANTE : l'assistante de direction · DEMANDEUR : le délégué (sans
 *  montants) · LECTURE : les autres lecteurs autorisés (montants visibles ; ceux qui peuvent modifier la demande cochent et
 *  complètent comme l'assistante — décision 11 —, les autres ne font aucun geste). */
export type RegardTableau = "DIRECTION" | "ASSISTANTE" | "DEMANDEUR" | "LECTURE";

/** LES PERSONNES DE LA DEMANDE, nommées quand on les connaît : la prochaine étape de chaque case dit QUI agit (13/12/2026). */
export interface ActeursDeLaPec {
  /** La Direction Marketing référente de la demande — null : « la Direction Marketing ». */
  direction: string | null;
  /** L'assistante de direction responsable du sujet de la prise en charge — null : « l'assistante de direction ». */
  assistante: string | null;
  /** L'assistante est déjà sollicitée pour cette prise en charge (son sujet existe) : les devis lui reviennent. */
  assistanteSollicitee: boolean;
}

export interface TableauPec {
  entite: { type: "CONGRESS_NATIONAL" | "CONGRESS_INTERNATIONAL"; id: string };
  internationale: boolean;
  regard: RegardTableau;
  colonnes: DefinitionColonne[];
  /** Les professionnels (ordre de la liste), puis « Pour le groupe » en dernier s'il existe. */
  lignes: LigneVue[];
  cases: CaseVue[];
  pieces: PieceVue[];
  bcs: BcVue[];
  postesHistoriques: PosteHistorique[];
  /** null en regard sans montants. */
  totaux: { parColonne: Partial<Record<ColonnePec, number>>; total: number } | null;
  /** LE BUDGET DE LA PRISE EN CHARGE (décision 12) — null pour le délégué (rien sur les budgets). `options` : les catégories
   *  que la règle accepte pour la demande, pour la Direction qui choisit (vide pour les autres regards). */
  budget?: BudgetDuTableau | null;
  peut: {
    ajouterProfessionnel: boolean;
    cocher: boolean;
    validerCases: boolean;
    joindrePiece: boolean;
    demanderDevis: boolean;
    preparerBc: boolean;
    demanderPaiement: boolean;
    /** Choisir (ou changer) le budget de la prise en charge — la Direction Marketing, demande ouverte (décision 12). */
    choisirBudget?: boolean;
  };
  /** Cases cochées pas encore validées (le bouton « Valider les cases cochées (N) »). */
  aValider: number;
  /** Qui agit dans cette prise en charge — absent : la Direction Marketing et l'assistante, sans leur nom. */
  acteurs?: ActeursDeLaPec;
  /** La demande est prévalidée (N+1 → Directeur des opérations → Direction Marketing) : avant, rien ne s'engage et la prochaine
   *  étape des cases cochées est le circuit. Absent : prévalidée (lecture d'avant). */
  prevalidee?: boolean;
  /** LES ÉCRANS DES SERVICES que la personne qui regarde peut ouvrir — le visa du centre Ad & Pro, la signature des Finances,
   *  le règlement : la prochaine étape d'une case y renvoie (13/12/2026). Absent ou vide : aucun lien. */
  ecrans?: Partial<Record<EcranDeService, { href: string; libelle: string }>>;
}

/** Les étapes qui se font depuis l'écran d'un service, pas depuis la fiche. */
export type EcranDeService = "VISER_BC" | "SIGNER_BC_FINANCES" | "REGLER";

// ───────────────────────────────────────── La sélection ─────────────────────────────────────────

export interface RegroupementSelection {
  /** Un BC par fournisseur : cases BC acceptées, pas encore engagées. `cle` : la fiche d'annuaire (« fiche:<id> »), sinon le
   *  nom (« nom:<nom> ») — deux pièces de la même agence font UN BC. */
  bc: { cle: string; fournisseur: string; fournisseurId: string | null; casesIds: string[]; totalDzd: number }[];
  /** Un paiement par pièce : cases directes acceptées, pas encore payées. */
  direct: { pieceId: string | null; fournisseur: string | null; casesIds: string[]; totalDzd: number }[];
  /** Les cases sélectionnées qui ne partent pas, avec la raison. */
  ecartees: { caseId: string; raison: string }[];
}

/** Ce que « Préparer le BC et les paiements » ferait de la sélection — fonction PURE, l'écran l'affiche avant d'agir et
 *  l'action applique la même règle. */
/** Pourquoi une case retenue par un brouillon de BC est laissée de côté par « Préparer le BC et les paiements ». */
export const RAISON_DANS_UN_BROUILLON = "dans un brouillon de BC — à confirmer";

export function regrouperSelection(t: Pick<TableauPec, "cases" | "pieces">, casesIds: readonly string[]): RegroupementSelection {
  const out: RegroupementSelection = { bc: [], direct: [], ecartees: [] };
  // PAR FICHE D'ANNUAIRE, SINON PAR NOM (recette du 20/12/2026, PN9). Une pièce au nom seulement TAPÉ ne rejoint jamais la
  // fiche choisie pour une autre pièce, même à lettres égales : son BC imprimerait le RIB, le NIF et le RC d'une fiche que
  // personne n'a choisie pour elle. Deux noms identiques sans fiche font un BC.
  const parFournisseur = new Map<string, { fournisseur: string; fournisseurId: string | null; casesIds: string[]; totalDzd: number }>();
  const plie = (n: string) => n.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const parPiece = new Map<string, { pieceId: string | null; fournisseur: string | null; casesIds: string[]; totalDzd: number }>();
  for (const id of casesIds) {
    const c = t.cases.find((x) => x.id === id);
    if (!c) continue;
    if (c.etat !== "ACCEPTEE") {
      out.ecartees.push({ caseId: id, raison: LIBELLE_ETAT_CASE[c.etat].toLowerCase() });
      continue;
    }
    // RETENUE PAR UN BROUILLON DE BC (recette du 20/12/2026, PN12) : ni un autre brouillon, ni un autre BC.
    if (c.voie === "BC" && c.brouillonBc) {
      out.ecartees.push({ caseId: id, raison: RAISON_DANS_UN_BROUILLON });
      continue;
    }
    if (c.voie === "BC") {
      const f = c.fournisseur ?? "Fournisseur à préciser";
      const fiche = c.fournisseurId ?? null;
      const cle = fiche ? `fiche:${fiche}` : `nom:${plie(f)}`;
      const g = parFournisseur.get(cle) ?? { fournisseur: f, fournisseurId: fiche, casesIds: [], totalDzd: 0 };
      g.casesIds.push(id);
      g.totalDzd += c.montantDzd ?? 0;
      parFournisseur.set(cle, g);
    } else {
      const pieceId = c.piecesIds.find((p) => t.pieces.find((x) => x.id === p && x.etat === "ACCEPTEE")) ?? null;
      const cle = pieceId ?? `sans-piece:${id}`;
      const g = parPiece.get(cle) ?? { pieceId, fournisseur: c.fournisseur, casesIds: [], totalDzd: 0 };
      g.casesIds.push(id);
      g.totalDzd += c.montantDzd ?? 0;
      parPiece.set(cle, g);
    }
  }
  for (const [cle, g] of parFournisseur) out.bc.push({ cle, ...g });
  for (const g of parPiece.values()) out.direct.push(g);
  return out;
}
