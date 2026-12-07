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
 *
 * CE FICHIER EST LE CONTRAT entre le serveur (`infra/requetes/tableau-pec.ts`, `actions-prise-en-charge-tableau.ts`) et
 * l'écran (`ecrans/prise-en-charge/tableau/`). Ajouter un champ FACULTATIF est permis ; renommer ou retirer, non.
 *
 * LES ACTIONS (« use server », `actions-prise-en-charge-tableau.ts`, toutes `(prev, formData) => Promise<ActionResult>`) :
 *   cocherCasePec       entityType, entityId, beneficiaireId (ou "GROUPE" : la ligne du groupe, créée au besoin),
 *                       colonne (ColonnePec), [libelle, dateDebut, dateFin, villeDepart, villeArrivee, transport, trajet,
 *                       hotel, ville, chambre, notes, repasCompris (JSON Repas[]), repas (JSON RepasDeLaCase)]
 *                       → `id` de la case créée.
 *   modifierCasePec     id, mêmes champs facultatifs.
 *   retirerCasePec      id.
 *   validerCasesPec     entityType, entityId — valide d'un clic toutes les cases cochées pas encore validées des lignes
 *                       acceptées (et du groupe) ; prévient l'assistante.
 *   joindrePiecePec     entityType, entityId, type (TypePiece), fournisseur, [reference], fichier (File),
 *                       cases (JSON { id: string; montantDzd: number | null }[]) → `id` de la pièce.
 *   deciderPiecePec     id, decision ("ACCEPTER" | "REFUSER"), [motif — exigé pour refuser].
 *   demanderDevisPec    entityType, entityId, cases (JSON string[]), [note] — une demande à l'assistante.
 *   preparerBcPec       entityType, entityId, cases (JSON string[]) — un BC par fournisseur, cases BC acceptées seulement.
 *   demanderPaiementPiecePec  id — le paiement direct d'une pièce acceptée (pro forma, reçu), sans BC.
 * Réutilisées telles quelles : addCareBeneficiary, decideCareBeneficiary, removeCareBeneficiary (actions-prise-en-charge.ts).
 *
 * LA LECTURE : `chargerTableauPec(user, entityType, entityId): Promise<TableauPec | null>` (infra/requetes/tableau-pec.ts,
 * exportée par `api.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
import type { CareBeneficiaryStatus, CareServiceKind } from "@prisma/client";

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

export type TypePiece = "DEVIS" | "PRO_FORMA" | "RECU" | "FACTURE";
export const LIBELLE_TYPE_PIECE: Record<TypePiece, string> = { DEVIS: "Devis", PRO_FORMA: "Pro forma", RECU: "Reçu", FACTURE: "Facture" };
export type EtatPiece = "A_ACCEPTER" | "ACCEPTEE" | "REFUSEE" | "PAIEMENT_DEMANDE" | "PAYEE";
export const LIBELLE_ETAT_PIECE: Record<EtatPiece, string> = {
  A_ACCEPTER: "À accepter", ACCEPTEE: "Acceptée", REFUSEE: "Refusée", PAIEMENT_DEMANDE: "Paiement demandé", PAYEE: "Payée",
};

// ───────────────────────────────────────── La vue ─────────────────────────────────────────

/** Les valeurs brutes d'une case, éditables dans sa fenêtre (dates au format AAAA-MM-JJ). */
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
  billetDepose: boolean;
  peut: { modifier: boolean; retirer: boolean };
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
}

export interface PieceVue {
  id: string;
  type: TypePiece;
  fournisseur: string;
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

/** DIRECTION : Direction Marketing, Super Admin · ASSISTANTE : l'assistante de direction · DEMANDEUR : le délégué (sans
 *  montants) · LECTURE : les autres lecteurs autorisés (montants visibles, aucun geste). */
export type RegardTableau = "DIRECTION" | "ASSISTANTE" | "DEMANDEUR" | "LECTURE";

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
  peut: {
    ajouterProfessionnel: boolean;
    cocher: boolean;
    validerCases: boolean;
    joindrePiece: boolean;
    demanderDevis: boolean;
    preparerBc: boolean;
    demanderPaiement: boolean;
  };
  /** Cases cochées pas encore validées (le bouton « Valider les cases cochées (N) »). */
  aValider: number;
}

// ───────────────────────────────────────── La sélection ─────────────────────────────────────────

export interface RegroupementSelection {
  /** Un BC par fournisseur : cases BC acceptées, pas encore engagées. */
  bc: { fournisseur: string; casesIds: string[]; totalDzd: number }[];
  /** Un paiement par pièce : cases directes acceptées, pas encore payées. */
  direct: { pieceId: string | null; fournisseur: string | null; casesIds: string[]; totalDzd: number }[];
  /** Les cases sélectionnées qui ne partent pas, avec la raison. */
  ecartees: { caseId: string; raison: string }[];
}

/** Ce que « Préparer le BC et les paiements » ferait de la sélection — fonction PURE, l'écran l'affiche avant d'agir et
 *  l'action applique la même règle. */
export function regrouperSelection(t: Pick<TableauPec, "cases" | "pieces">, casesIds: readonly string[]): RegroupementSelection {
  const out: RegroupementSelection = { bc: [], direct: [], ecartees: [] };
  const parFournisseur = new Map<string, { casesIds: string[]; totalDzd: number }>();
  const parPiece = new Map<string, { pieceId: string | null; fournisseur: string | null; casesIds: string[]; totalDzd: number }>();
  for (const id of casesIds) {
    const c = t.cases.find((x) => x.id === id);
    if (!c) continue;
    if (c.etat !== "ACCEPTEE") {
      out.ecartees.push({ caseId: id, raison: LIBELLE_ETAT_CASE[c.etat].toLowerCase() });
      continue;
    }
    if (c.voie === "BC") {
      const f = c.fournisseur ?? "Fournisseur à préciser";
      const g = parFournisseur.get(f) ?? { casesIds: [], totalDzd: 0 };
      g.casesIds.push(id);
      g.totalDzd += c.montantDzd ?? 0;
      parFournisseur.set(f, g);
    } else {
      const pieceId = c.piecesIds.find((p) => t.pieces.find((x) => x.id === p && x.etat === "ACCEPTEE")) ?? null;
      const cle = pieceId ?? `sans-piece:${id}`;
      const g = parPiece.get(cle) ?? { pieceId, fournisseur: c.fournisseur, casesIds: [], totalDzd: 0 };
      g.casesIds.push(id);
      g.totalDzd += c.montantDzd ?? 0;
      parPiece.set(cle, g);
    }
  }
  for (const [fournisseur, g] of parFournisseur) out.bc.push({ fournisseur, ...g });
  for (const g of parPiece.values()) out.direct.push(g);
  return out;
}
