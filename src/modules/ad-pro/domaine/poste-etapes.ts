import type { AdProItemKind, AdProItemOrderStage, AdProItemStatus } from "@prisma/client";
import type { EtapeBC } from "@/lib/bons-de-commande/regle";
import { AUTRE_DIRECTION_MARKETING, type DroitsValidation } from "./validation-poste";
// Imports de valeur : des modules PURS, sûrs pour le navigateur — la règle des fiches par personne
// tient en un endroit, lu par l'action et par la carte (Direction, 06/10).
import { refusFichesPersonnes } from "./hebergements";
import type { EtatPorteDg } from "@/lib/seuils/porte-dg-total";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * OÙ EN EST UN POSTE, ET QUEL EST LE GESTE SUIVANT (§118.175) — lu en UNE fois, pour l'écran.
 *
 * « Ici c'est trop complexe : plus simple, plus séparé, plus lisible, moins de boutons et de CTA
 * partout » (Direction, 01/10). Un poste affichait jusqu'à neuf commandes à la fois — deux
 * demandes au secrétariat, une pièce, une validation, les pièces jointes, soumettre, émettre,
 * retirer, modifier —, dont plusieurs DÉSACTIVÉES avec leur raison collée à côté (« L'opération
 * n'a pas encore été accordée » sous un poste encore en brouillon). La personne lisait tout pour
 * trouver la seule chose qu'elle pouvait faire.
 *
 * La règle tient ici, PURE (seul import de valeur : la règle pure des fiches par personne) : la frise d'un poste — chiffré → Direction →
 * budget → bon de commande → paiement — et, pour la personne qui regarde, LE geste suivant, ou ce
 * qu'on attend et de qui. L'écran n'invente rien : il affiche ce que cette fonction rend. Les
 * gestes secondaires (modifier, pièces, demandes au secrétariat, historique, retirer) vivent dans
 * un menu : ils ne disparaissent pas, ils cessent de crier.
 *
 * ── L'ORDRE DES QUESTIONS EST LE CYCLE ──────────────────────────────────────────────────────
 *
 * On ne propose pas de choisir un budget avant l'accord, ni de demander le paiement sans budget
 * (le BC, lui, n'attend plus le budget : il se choisit en parallèle — recette 24/11/2026, `pasBudget`),
 * ni d'émettre un ordre de dépense sur une opération que personne n'a accordée. Chaque
 * « geste » rendu ici est un geste que l'action serveur ACCEPTERA dans cet état : un bouton
 * qu'une action refuse n'est pas un bouton (§118.83). Les gardes restent dans les actions ; ce
 * module ne dit que ce qui a un sens à proposer — un banc rejoue chaque geste rendu par la VRAIE
 * action et exige qu'elle l'accepte.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type CleEtape = "CHIFFRE" | "OPERATIONS" | "MARKETING" | "DG" | "BC" | "FACTURE" | "PAIEMENT";
export type EtatEtape = "FAIT" | "EN_COURS" | "A_VENIR" | "REFUSE";

export interface Etape {
  cle: CleEtape;
  libelle: string;
  etat: EtatEtape;
}

/**
 * OÙ EN EST LA DEMANDE DE BC CHEZ L'ASSISTANTE (§118.204) — la demande de pièce qu'elle a reçue.
 * `CHEZ_ASSISTANTE` : elle l'établit ; `DEPOSE` : elle l'a déposé, le demandeur le vérifie.
 */
export type EtatDemandeBC = "AUCUNE" | "CHEZ_ASSISTANTE" | "DEPOSE";

/** Ce qu'un poste porte — les colonnes qui décident de son étape. */
export interface FaitsPoste {
  kind: AdProItemKind;
  /** La voie de paiement choisie (parcours agence, 15/11/2026) — absente : la règle d'avant. */
  voie?: "AGENCE" | "DIRECT" | null;
  status: AdProItemStatus;
  amountEstimated: number | null;
  amountGranted: number | null;
  budgetCategoryId: string | null;
  orderStage: AdProItemOrderStage;
  expenseOrderId: string | null;
  /** Le statut de l'ordre de dépense (« PAID » = réglé). */
  expenseOrderStatus: string | null;
  /** La décision du centre de paiement sur l'ordre (« REFUSED » = refusé) — absente : non lue. */
  expenseOrderCentral?: string | null;
  /** Combien d'articles du magasin un poste « Matériel du stock » liste (§118.167). */
  lignesStock: number;
  /**
   * Le BC est passé SOUS le seuil, sans visa d'aucun centre (§118.149). Il porte le même
   * `DIRECTION_OK` qu'un BC visé — et la phrase ne doit pas dire « validé » à sa place.
   */
  orderSansCentre?: boolean;
  /** Le premier temps de la validation (Direction des opérations), §118.204 — n'est plus attendu depuis le 27/10/2026. */
  opsDecidedAt?: string | null;
  /**
   * LA PORTE DU DG SUR LE TOTAL DE LA DEMANDE (27/10/2026) — la même pour tous les postes d'une demande.
   * `EN_ATTENTE` / `A_REVOIR` : aucun bon de commande ni paiement. Absent : non lue (aucun blocage dit ici,
   * l'action serveur garde la porte de toute façon).
   */
  porteDg?: EtatPorteDg;
  /** La phrase de la porte quand elle bloque (« total 1 100 000 DZD au-dessus du seuil de 1 000 000 DZD »). */
  porteDgPhrase?: string | null;
  /** La demande de pièce « bon de commande » envoyée à l'assistante, §118.204. */
  demandeBC?: EtatDemandeBC;
  /** L'étape du bon de commande du poste au registre Legal (signature des Finances), ou `null`. */
  bc?: EtapeBC | null;
  /** Combien de factures (non annulées) le poste porte. */
  factures?: number;
  /**
   * TOUT CE QUI EST COMMANDÉ A SA FACTURE (`toutEstFacture`) : le geste n'est plus de la déposer, mais de demander le
   * paiement. Absent : non lu — le geste d'avant.
   */
  toutFacture?: boolean;
  /** Combien de devis / pro forma / lettres de demande (non annulés) le poste porte. */
  devis?: number;
  /**
   * Combien de devis du poste ont des lignes VALIDÉES et pas encore de bon de commande (§118.206) : le BC se GÉNÈRE
   * alors d'après elles, au lieu de se demander à l'assistante. Absent ou nul : aucune ligne validée — le geste
   * reste celui d'avant.
   */
  devisAGenerer?: number;
  /**
   * Combien de FICHES PERSONNES le poste porte — voyageurs (billetterie) et fiches hôtellerie
   * (hôtellerie), Direction 06/10. Absent : non compté — aucune attente n'en naît.
   */
  fichesPersonnes?: number;
  /** Le poste vit dans un sponsoring INDIRECT : ses fiches par personne sont facultatives. */
  priseEnChargeIndirecte?: boolean;
  /**
   * La création du poste validée par la Direction Marketing (Direction, 06/12/2026) — `false` : pas encore, le brouillon
   * attend sa validation ; absente : non lue (aucune attente n'en naît ; l'action garde la règle de toute façon).
   */
  creationValidee?: boolean;
}

/** Ce que la personne qui regarde peut faire — calculé au serveur, jamais deviné ici. */
export interface RegardPoste {
  /** Décrire, chiffrer, soumettre, répartir, demander le BC, déposer la facture. */
  canEdit: boolean;
  /**
   * Arbitrer un poste « Matériel du stock » (sa décision unique), affecter un montant hors du
   * circuit, revoir une décision. Les postes d'ARGENT, eux, se valident en deux temps (`validation`).
   */
  canAllocate: boolean;
  /** Viser un bon de commande (siège au centre de validation Ad & Pro). */
  canViserBC: boolean;
  /** Annuler un ordre émis non réglé (les Finances, ou qui arbitre). */
  canEmettre: boolean;
  /** Demande clôturée : on n'arbitre plus, on exécute encore (§118.151). */
  fige: boolean;
  /** L'opération est accordée — sans quoi aucun ordre de dépense ne part (`canEmitOrder`). */
  operationDecidee: boolean;
  /** Les deux temps de la validation d'un poste d'argent (§118.204). */
  validation?: DroitsValidation;
  /** La demande a été déposée par la Direction Marketing : son second temps revient à la Direction des opérations. */
  secondTempsParOperations?: boolean;
  /** La personne qui regarde a demandé le BC : c'est elle qui vérifie la pièce déposée. */
  verifieLeBC?: boolean;
  /** Qui regarde — le BC d'un devis se vérifie, se modifie et se valide par la personne qui a ajouté le devis. */
  moiId?: string;
  /** La personne qui regarde est Super Admin : elle lit l'historique des modifications des BC. */
  superAdmin?: boolean;
}

export type CleGeste =
  | "REPARTIR" | "CHIFFRER" | "VALIDER_CREATION" | "SOUMETTRE" | "VALIDER_OPS" | "DECIDER" | "MONTANT" | "BUDGET"
  | "DEMANDER_BC" | "GENERER_BC" | "VISER_BC" | "VERIFIER_BC" | "DEMANDER_PAIEMENT"
  /** La facture est déjà là : le geste ouvre la case « Paiement », qui demande le paiement (`toutEstFacture`). */
  | "PAIEMENT_A_DEMANDER";

export interface Geste {
  cle: CleGeste;
  libelle: string;
}

export interface ProchainPas {
  /** Le geste que CETTE personne peut faire maintenant — un seul. */
  geste: Geste | null;
  /** Sinon : ce qu'on attend, et de qui. `null` quand le poste est arrivé au bout. */
  attente: string | null;
}

/**
 * OÙ EN EST LE PAIEMENT D'UN POSTE (audit Ad & Pro, 14/10) — lu sur l'ordre de dépense ET sur la décision du centre.
 * La carte disait « Paiement en cours — chez le centre de paiement » pour un ordre que le centre avait REFUSÉ, ou que
 * l'annulation de sa facture dans Legal avait ANNULÉ : le demandeur attendait un paiement qui ne viendrait jamais, et le
 * geste qui libère le poste (« Annuler la demande de paiement ») n'était même pas proposé.
 *
 *   • PAYE — l'ordre est réglé ;
 *   • REFUSE — le centre de paiement l'a refusé : on libère le poste, puis on redemande avec la pièce corrigée ;
 *   • ANNULE — l'ordre est annulé ailleurs (facture annulée dans Legal…) : on libère le poste ;
 *   • EN_COURS — au centre, ou chez la comptabilité ;
 *   • AUCUN — pas d'ordre.
 */
export type EtatPaiementPoste = "AUCUN" | "EN_COURS" | "REFUSE" | "ANNULE" | "PAYE";

export function etatDuPaiement(p: { expenseOrderId: string | null; expenseOrderStatus: string | null; expenseOrderCentral?: string | null }): EtatPaiementPoste {
  if (!p.expenseOrderId) return "AUCUN";
  if (p.expenseOrderStatus === "PAID") return "PAYE";
  if (p.expenseOrderStatus === "CANCELLED") return "ANNULE";
  if (p.expenseOrderCentral === "REFUSED") return "REFUSE";
  return "EN_COURS";
}

/** La phrase d'un paiement qui n'aboutira pas — avec le geste qui libère le poste (§118.30). */
export function phrasePaiementBloque(etat: EtatPaiementPoste, reference: string | null = null): string | null {
  const ordre = reference ? `L'ordre ${reference}` : "L'ordre de dépense";
  if (etat === "REFUSE") return `${ordre} a été refusé par le centre de paiement : « Annuler la demande de paiement » libère le poste, puis redemandez le paiement avec la pièce corrigée.`;
  if (etat === "ANNULE") return `${ordre} a été annulé (sa facture a pu être annulée dans Legal) : « Annuler la demande de paiement » libère le poste pour redemander le paiement.`;
  return null;
}

/** Les BC vivants et les factures d'un poste (`PiecesDuPoste`), réduits à ce qui dit si tout est facturé. */
export interface PiecesAFacturer {
  bcs: readonly { id: string; etape: EtapeBC | null }[];
  factures: readonly { annulee?: boolean; controle?: { bcIds: readonly string[] } | null }[];
}

/**
 * TOUT CE QUI EST COMMANDÉ A SA FACTURE (recette du 23/11/2026) — chaque BC vivant du poste est signé et couvert par une
 * facture non annulée : la lecture de `refusDemandePaiementBC`, moins l'argumentation d'un écart (elle se donne dans la case
 * « Paiement »). Vrai, le geste du poste devient « Demander le paiement » : « Déposer la facture et demander le paiement »
 * restait affiché une fois la facture déposée, ne rouvrait que la case « Facture », et le vrai bouton restait caché sous
 * l'onglet « Paiement ». Pur — lu par la carte, par la file des agences et par les bancs.
 */
export function toutEstFacture(p: PiecesAFacturer): boolean {
  if (p.bcs.length === 0 || p.bcs.some((b) => b.etape !== "SIGNE")) return false;
  const couverts = new Set(p.factures.filter((f) => !f.annulee).flatMap((f) => f.controle?.bcIds ?? []));
  return p.bcs.every((b) => couverts.has(b.id));
}

/**
 * LES FAITS D'UN POSTE TELS QUE LE CHARGEUR LES REND — une seule traduction, lue par l'écran ET par
 * le banc qui rejoue chaque geste proposé (§118.5). Recopiée dans le banc, elle aurait pu diverger
 * de celle de l'écran, et le banc aurait vérifié un geste que l'écran ne propose pas (§118.120).
 */
export function faitsDuPoste(r: {
  kind: AdProItemKind;
  voie?: "AGENCE" | "DIRECT" | null;
  status: AdProItemStatus;
  amountEstimated: number | null;
  amountGranted: number | null;
  budgetCategoryId: string | null;
  orderStage: AdProItemOrderStage;
  expenseOrderId: string | null;
  expenseOrder: { status: string; centralStatus?: string | null } | null;
  lignesStock: readonly unknown[];
  orderSansCentre?: boolean;
  opsDecidedAt?: string | null;
  /** La demande de BC ouverte chez l'assistante (`DemandeBCDuPoste`), s'il y en a une. */
  demandeBC?: { etat: EtatDemandeBC } | null;
  /** La chaîne d'achat du poste (`PiecesDuPoste`) — `bcs` absent : la couverture des factures n'est pas lue. */
  pieces?: {
    bc: { etape: EtapeBC | null } | null; bcs?: PiecesAFacturer["bcs"]; factures: PiecesAFacturer["factures"]; devis?: readonly { annulee?: boolean }[];
  };
  /** Les devis du poste, lus avec leurs lignes (`DevisDePosteVue`) — seul l'état de leur BC compte ici. */
  devisLignes?: readonly { etat: string }[];
  /** Les voyageurs (billetterie) et fiches hôtellerie (hôtellerie) du poste — seul leur nombre compte ici. */
  voyageurs?: readonly unknown[];
  hebergements?: readonly unknown[];
  priseEnChargeIndirecte?: boolean;
  /** La création validée par la Direction Marketing (ISO) — `null` : pas encore ; absente : non lue. */
  creationValideeLe?: string | null;
}): FaitsPoste {
  return {
    kind: r.kind, voie: r.voie ?? null, status: r.status, amountEstimated: r.amountEstimated, amountGranted: r.amountGranted,
    budgetCategoryId: r.budgetCategoryId, orderStage: r.orderStage, expenseOrderId: r.expenseOrderId,
    expenseOrderStatus: r.expenseOrder?.status ?? null, expenseOrderCentral: r.expenseOrder?.centralStatus ?? null,
    lignesStock: r.lignesStock.length, orderSansCentre: r.orderSansCentre,
    opsDecidedAt: r.opsDecidedAt ?? null, demandeBC: r.demandeBC?.etat ?? "AUCUNE",
    creationValidee: r.creationValideeLe === undefined ? undefined : r.creationValideeLe !== null,
    bc: r.pieces?.bc ? (r.pieces.bc.etape ?? "HORS_CIRCUIT") : null, factures: r.pieces?.factures.length ?? 0,
    toutFacture: r.pieces?.bcs ? toutEstFacture({ bcs: r.pieces.bcs, factures: r.pieces.factures }) : undefined,
    devis: (r.pieces?.devis ?? []).filter((d) => !d.annulee).length,
    devisAGenerer: (r.devisLignes ?? []).filter((d) => d.etat === "A_GENERER").length,
    // Un poste ne porte que l'une des deux listes (la nature le décide) : la somme est son compte.
    fichesPersonnes: r.voyageurs || r.hebergements ? (r.voyageurs?.length ?? 0) + (r.hebergements?.length ?? 0) : undefined,
    priseEnChargeIndirecte: r.priseEnChargeIndirecte,
  };
}

/** Les statuts où le demandeur reprend la main : décrire, chiffrer, (re)soumettre. */
export const STATUTS_EDITABLES: readonly AdProItemStatus[] = ["DRAFT", "REVISION", "REJECTED"];

const positif = (m: number | null | undefined): boolean => typeof m === "number" && Number.isFinite(m) && m > 0;
const chiffre = (p: FaitsPoste) => positif(p.amountGranted ?? p.amountEstimated);

/**
 * Un poste dont l'argent part SANS bon de commande : le versement à l'association d'un
 * sponsoring direct (§118.151). « Si c'est un sponsoring direct, on n'a pas besoin d'émettre un bon
 * de commande : facture pro forma facultative, facture obligatoire » (Direction, 04/10, §118.204).
 */
export const VERSEMENT_SANS_BC: readonly AdProItemKind[] = ["ASSOCIATION_SUPPORT"];

/**
 * CE QUE LE PAIEMENT D'UN VERSEMENT À L'ASSOCIATION EXIGE (Direction, 05/10) : « quand c'est un
 * sponsoring direct (à l'association), ça demande « Proforma / lettre de demande de sponsoring » ;
 * la facture n'est pas obligatoire ». Le paiement d'un sponsoring DIRECT part donc de la pro forma
 * ou de la lettre de demande (qui est un DEVIS au registre : une pro forma l'a toujours été), et la
 * facture reste possible, jamais exigée. Un sponsoring INDIRECT (prise en charge : devis → BC →
 * facture) garde la règle d'avant. Une seule fonction, lue par la frise, le geste, les phrases,
 * l'action et l'ordre de dépense — deux lectures de « qu'exige-t-on pour payer ? » finiraient par
 * diverger (§118.5).
 */
export const LIBELLE_JUSTIFICATIF_DIRECT = "Proforma / lettre de demande de sponsoring";

/**
 * LE JUSTIFICATIF D'UN PAIEMENT DIRECT, NOMMÉ SELON LA NATURE DU POSTE (recette 01/12/2026). Seul le versement à l'association
 * (le sponsoring direct) a une « lettre de demande de sponsoring ». Un poste que sa VOIE fait payer en direct — l'abonnement
 * d'une autre demande, réglé sur la pro forma du prestataire — n'en a pas : « Joindre la proforma / lettre de demande de
 * sponsoring » lui demandait une pièce qui n'existe pas. La pièce, l'action et l'ordre de dépense lisent tous ce libellé.
 */
export const justificatifDirect = (p: { kind: AdProItemKind }): string =>
  VERSEMENT_SANS_BC.includes(p.kind) ? LIBELLE_JUSTIFICATIF_DIRECT : "Proforma";

/** Le justificatif dans une phrase : « la proforma / lettre de demande de sponsoring », « la proforma ». */
export const justificatifDirectMinuscule = (p: { kind: AdProItemKind }): string => justificatifDirect(p).toLocaleLowerCase("fr");

/**
 * CE POSTE SE PAIE-T-IL SANS BON DE COMMANDE ? (parcours agence, 15/11/2026) — la VOIE choisie sur le poste décide
 * (« le principal se paie directement ou par BC, selon le cas ») ; un poste sans voie garde la règle d'avant : le seul
 * versement à l'association. UNE fonction, lue par la frise, le geste, les actions et l'ordre de dépense.
 */
export const sansBonDeCommande = (p: { kind: AdProItemKind; voie?: "AGENCE" | "DIRECT" | null }): boolean =>
  p.voie ? p.voie === "DIRECT" : VERSEMENT_SANS_BC.includes(p.kind);
export const facturePourPayer = (p: AdProItemKind | { kind: AdProItemKind; voie?: "AGENCE" | "DIRECT" | null }): boolean =>
  !sansBonDeCommande(typeof p === "string" ? { kind: p } : p);

/** Le BC du poste est-il signé — la condition pour déposer la facture d'un poste qui en a un (§118.204) ? */
export const bcSigne = (p: FaitsPoste) => p.bc === "SIGNE";

/**
 * LA FRISE D'UN POSTE D'ARGENT — chiffré → Direction des opérations → Direction Marketing (budget) →
 * bon de commande → facture → paiement. Un poste « Matériel du stock » n'en a pas : il a son bloc.
 */
export function etapesDuPoste(p: FaitsPoste): Etape[] {
  if (p.kind === "STOCK_MATERIAL") return [];
  const accorde = p.status === "APPROVED";
  const paye = p.expenseOrderStatus === "PAID";
  const sansBC = sansBonDeCommande(p);
  const factures = p.factures ?? 0;
  const justificatifPose = (p.devis ?? 0) > 0 || factures > 0;
  const etapes: Etape[] = [
    // SOUMIS, PLUS « CHIFFRÉ » (Direction, 23/11/2026) : le montant vient des pièces et la Direction Marketing le fixe en
    // acceptant — un poste soumis sans chiffre n'a pas une première étape « en cours » sous une seconde qui l'est aussi.
    { cle: "CHIFFRE", libelle: "Soumis", etat: chiffre(p) || !["DRAFT", "REVISION"].includes(p.status) ? "FAIT" : "EN_COURS" },
    // UN SEUL ACCORD, celui de la Direction Marketing (27/10/2026) : le Directeur des opérations a déjà
    // validé la DEMANDE en amont ; il ne revalide plus chaque poste.
    {
      cle: "MARKETING", libelle: "Direction Marketing · budget",
      etat: accorde && p.budgetCategoryId ? "FAIT"
        : p.status === "REJECTED" ? "REFUSE"
        : p.status === "PENDING" || accorde ? "EN_COURS"
        : "A_VENIR",
    },
  ];
  // LA PORTE DU DG SUR LE TOTAL DE LA DEMANDE (27/10/2026) — dans la frise dès qu'elle est requise.
  if (p.porteDg && p.porteDg !== "NON_REQUISE") {
    etapes.push({
      cle: "DG", libelle: "Directeur Général · total",
      etat: p.porteDg === "VALIDEE" ? "FAIT" : p.porteDg === "A_REVOIR" ? "REFUSE" : accorde ? "EN_COURS" : "A_VENIR",
    });
  }
  // Un versement sans BC qui en a quand même un (poste d'avant cette règle) MONTRE son BC : taire une
  // étape qui a eu lieu ferait mentir la frise. Mais `orderStage = ISSUED` sans pièce BC, sur un poste sans BC, c'est
  // le verrou du PAIEMENT direct (l'ordre est né) — pas un bon de commande (recette, 21/11/2026).
  if (!sansBC || p.bc || (p.orderStage !== "NONE" && p.orderStage !== "ISSUED")) {
    etapes.push({
      cle: "BC", libelle: "Bon de commande",
      etat: bcSigne(p) || (p.expenseOrderId && !p.bc) ? "FAIT"
        : p.orderStage === "REFUSED" || p.bc === "REFUSE" ? "REFUSE"
        : p.bc || p.orderStage === "REQUESTED" || p.orderStage === "DIRECTION_OK" ? "EN_COURS"
        // Le BC n'attend pas le budget (recette 24/11/2026) : dès l'accord, il est en cours.
        : accorde ? "EN_COURS" : "A_VENIR",
    });
  }
  const factureOuverte = accorde && p.budgetCategoryId && (sansBC ? true : bcSigne(p));
  // UN VERSEMENT À L'ASSOCIATION se justifie par la pro forma ou la lettre de demande, pas par une
  // facture : la frise nomme ce qui est exigé, et le dit FAIT dès qu'il est là.
  etapes.push(sansBC
    ? {
        // La « lettre » n'est que celle d'un sponsoring (`justificatifDirect`, recette 01/12/2026).
        cle: "FACTURE", libelle: VERSEMENT_SANS_BC.includes(p.kind) ? "Pro forma / lettre" : "Pro forma",
        etat: justificatifPose ? "FAIT" : factureOuverte || p.expenseOrderId ? "EN_COURS" : "A_VENIR",
      }
    : {
        cle: "FACTURE", libelle: "Facture",
        etat: factures > 0 ? "FAIT" : factureOuverte || p.expenseOrderId ? "EN_COURS" : "A_VENIR",
      });
  const paiement = etatDuPaiement(p);
  // La facture de tout ce qui est commandé est là : le paiement est l'étape EN COURS (à demander) — la case « Paiement »
  // s'ouvre d'elle-même au lieu de la case « Facture », déjà faite.
  etapes.push({
    cle: "PAIEMENT", libelle: "Paiement",
    etat: paye ? "FAIT" : paiement === "REFUSE" || paiement === "ANNULE" ? "REFUSE" : p.expenseOrderId || (p.toutFacture && !sansBC) ? "EN_COURS" : "A_VENIR",
  });
  return etapes;
}

/** Ce que la carte dit d'un BC au registre qui n'est pas encore signé. */
const ATTENTE_BC: Partial<Record<EtapeBC, string>> = {
  A_VALIDER: "BC en validation — chez le centre Ad & Pro.",
  A_REVOIR: "BC à revoir — demandé par le centre Ad & Pro.",
  A_SIGNER: "En attente de signature — chez les Finances.",
  A_CORRIGER: "BC renvoyé par les Finances — à corriger.",
  REFUSE: "BC refusé — à redemander.",
  SANS_PORTE: "BC à adresser au centre de validation.",
};

/**
 * LE PROCHAIN GESTE — un seul, celui de la personne qui regarde ; sinon ce qu'on attend.
 *
 * Fonction PURE — testée. Chaque branche rend soit un geste que l'action acceptera, soit une
 * phrase qui nomme QUI on attend : « en attente » sans sujet fait chercher.
 */
export function prochainPas(p: FaitsPoste, r: RegardPoste): ProchainPas {
  const editer = r.canEdit && !r.fige;
  const arbitrer = r.canAllocate && !r.fige;
  const droits: DroitsValidation = r.validation ?? { operations: false, marketing: false };
  // SA PROPRE DEMANDE (recette 03/12/2026) : la Direction Marketing qui l'a déposée n'en accepte pas les postes — on lui dit
  // qui le fait à sa place, au lieu de « chez la Direction Marketing », elle-même.
  const qui2 = droits.marketingSurSaDemande ? AUTRE_DIRECTION_MARKETING : "la Direction Marketing";

  // LE MATÉRIEL DU STOCK (§118.167) suit un ACCORD unique — soumettre, décider —, mais pas la suite
  // de l'argent : ni budget, ni bon de commande, ni paiement. Une fois accordé, son bloc le confirme.
  if (p.kind === "STOCK_MATERIAL") {
    if (STATUTS_EDITABLES.includes(p.status)) {
      if (!editer) return { geste: null, attente: "Le demandeur liste le matériel du magasin et le soumet à la Direction." };
      return p.lignesStock > 0
        ? { geste: { cle: "SOUMETTRE", libelle: p.status === "DRAFT" ? "Soumettre à la Direction" : "Resoumettre à la Direction" }, attente: null }
        : { geste: null, attente: "Ajoutez au moins un article du magasin pour soumettre ce poste." };
    }
    if (p.status === "PENDING") {
      return arbitrer
        ? { geste: { cle: "DECIDER", libelle: "Décider de ce poste" }, attente: null }
        : { geste: null, attente: "En attente de la décision de la Direction." };
    }
    return { geste: null, attente: null };
  }

  // UN SPONSORING INDIRECT NON RÉPARTI : sa ou ses natures ne sont pas dites (§118.175). Tant
  // qu'il ne l'est pas, il ne se soumet pas (`canSubmitItem`) — le seul geste utile est celui-là.
  if (p.kind === "INDIRECT_SUPPORT" && STATUTS_EDITABLES.includes(p.status)) {
    return editer
      ? { geste: { cle: "REPARTIR", libelle: "Répartir par nature" }, attente: null }
      : { geste: null, attente: "Le demandeur doit répartir ce sponsoring indirect par nature (imprimerie, hôtellerie…)." };
  }
  // NÉ À LA PRÉVALIDATION, EN ATTENTE (recette 24/11/2026) : il ne s'accorde pas d'un seul tenant — celle qui le décide le
  // répartit, et ses natures l'attendent avec lui (`repartirPoste`).
  if (p.kind === "INDIRECT_SUPPORT" && p.status === "PENDING") {
    return editer && droits.marketing
      ? { geste: { cle: "REPARTIR", libelle: "Répartir par nature" }, attente: null }
      : { geste: null, attente: `En attente — ${qui2} répartit ce sponsoring indirect par nature, puis accorde chaque poste.` };
  }

  if (STATUTS_EDITABLES.includes(p.status)) {
    // LA CRÉATION ATTEND LA DIRECTION MARKETING (Direction, 06/12/2026) : ni « Soumettre » ni l'assistante avant qu'elle l'ait
    // validée — c'est SON geste ; les autres lisent qui on attend (`creationAValider`, la règle de l'action).
    if (p.status === "DRAFT" && p.creationValidee === false) {
      return (droits.marketing || droits.marketingSurSaDemande) && !r.fige
        ? { geste: { cle: "VALIDER_CREATION", libelle: "Valider la création du poste" }, attente: null }
        : { geste: null, attente: `En attente — ${qui2} valide la création de ce poste ; il pourra ensuite être soumis et envoyé à l'assistante.` };
    }
    if (!editer) {
      return {
        geste: null,
        attente: p.status === "REVISION" ? "À revoir par le demandeur."
          : p.status === "REJECTED" ? "Refusé — le demandeur peut le corriger et le resoumettre."
          : "Brouillon — le demandeur le soumet pour validation.",
      };
    }
    // PLUS DE « CHIFFRER » AVANT DE SOUMETTRE (Direction, 23/11/2026) : le montant vient des pièces — devis retenus, pro
    // forma ou facture — et la Direction Marketing le fixe en acceptant le poste (`canSubmitItem` ne l'exige plus).
    // UNE FICHE PAR PERSONNE (Direction, 06/10) — la même règle que `canSubmitItem` : jamais
    // « Soumettre » quand l'action refuserait (§118.83).
    const fiches = refusFichesPersonnes({ kind: p.kind, fichesPersonnes: p.fichesPersonnes, priseEnChargeIndirecte: p.priseEnChargeIndirecte });
    if (fiches) return { geste: null, attente: fiches };
    return { geste: { cle: "SOUMETTRE", libelle: p.status === "DRAFT" ? "Soumettre pour validation" : "Resoumettre pour validation" }, attente: null };
  }

  // ── L'ACCORD DE LA DIRECTION MARKETING (27/10/2026 : un seul temps) ─────────────────────
  // VALIDER, PUIS CHOISIR LE BUDGET (recette 24/11/2026) : le geste ne demande plus que le montant — le budget se choisit
  // ensuite, en parallèle du BC (`pasBudget`).
  if (p.status === "PENDING") {
    return droits.marketing && !r.fige
      ? { geste: { cle: "DECIDER", libelle: "Valider le poste (montant)" }, attente: null }
      : { geste: null, attente: `En attente — chez ${qui2} (montant et budget)${droits.marketingSurSaDemande ? " : on n'accepte pas les postes de sa propre demande" : ""}.` };
  }

  // ── ACCORDÉ ────────────────────────────────────────────────────────────────────────────
  if (p.expenseOrderId) {
    const paiement = etatDuPaiement(p);
    return { geste: null, attente: paiement === "PAYE" ? null : phrasePaiementBloque(paiement) ?? "Paiement en cours — chez le centre de paiement." };
  }
  if (p.orderStage === "ISSUED") return { geste: null, attente: null };
  // Un poste accordé d'AVANT la validation en deux temps peut n'avoir ni montant ni budget.
  if (!positif(p.amountGranted)) {
    return droits.marketing && !r.fige
      ? { geste: { cle: "MONTANT", libelle: "Affecter le montant accordé" }, attente: null }
      : { geste: null, attente: `${capitale(qui2)} affecte le montant accordé à ce poste.` };
  }
  // LE BUDGET NE RETIENT PLUS LE BC (recette 24/11/2026) : il se choisit EN PARALLÈLE (`pasBudget`, que la carte montre à
  // côté) ; seul le PAIEMENT l'attend — plus bas, là où il se demande.
  const budget = pasBudget(p, r);
  // ── LA PORTE DU DG : le total de la demande dépasse le seuil et n'est pas (ou plus) validé ──
  // Ni bon de commande, ni paiement, ni engagement tant qu'elle est fermée (27/10/2026).
  if (p.porteDg === "EN_ATTENTE" || p.porteDg === "A_REVOIR") {
    return {
      geste: null,
      attente: p.porteDg === "A_REVOIR"
        ? `Renvoyée par le Directeur Général : les postes de la demande sont à revoir${p.porteDgPhrase ? ` (${p.porteDgPhrase})` : ""}.`
        : `En attente — le Directeur Général valide le total de la demande${p.porteDgPhrase ? ` (${p.porteDgPhrase})` : ""}.`,
    };
  }
  const direct = sansBonDeCommande(p);
  // La lettre de demande n'est nommée que pour un sponsoring direct (`justificatifDirect`, recette 01/12/2026).
  const lettre = VERSEMENT_SANS_BC.includes(p.kind);
  const payer: ProchainPas = r.canEdit
    ? { geste: { cle: "DEMANDER_PAIEMENT", libelle: direct ? `Joindre la proforma${lettre ? " / lettre de demande" : ""} et demander le paiement` : "Déposer la facture et demander le paiement" }, attente: null }
    : { geste: null, attente: direct ? `Le demandeur joint la proforma${lettre ? " ou la lettre de demande de sponsoring" : ""} pour demander le paiement.` : "Le demandeur dépose la facture pour demander le paiement." };

  // SPONSORING DIRECT : pas de bon de commande, et pas de facture exigée — la pro forma ou la lettre
  // de demande de sponsoring suffit à demander le paiement (Direction, 05/10).
  if (direct && p.orderStage === "NONE" && !p.bc) {
    if (!r.operationDecidee) return { geste: null, attente: `La proforma${lettre ? " ou la lettre de demande" : ""} se joindra quand l'opération sera accordée.` };
    return budget ?? payer;
  }

  // ── LE BON DE COMMANDE : demande → (centre) → assistante → vérification → signature Finances ──
  // LA FACTURE DÉPOSÉE (recette du 23/11/2026), le geste n'est plus de la déposer : il ouvre la case « Paiement », qui porte
  // la demande et, si la facture s'écarte du BC, l'argumentation exigée.
  if (p.bc === "SIGNE" && p.toutFacture && !direct) {
    if (budget) return budget;
    return r.canEdit
      ? { geste: { cle: "PAIEMENT_A_DEMANDER", libelle: "Demander le paiement" }, attente: null }
      : { geste: null, attente: "Facture déposée — le demandeur demande le paiement." };
  }
  if (p.bc === "SIGNE") return budget ?? payer;
  if (p.bc) return { geste: null, attente: ATTENTE_BC[p.bc] ?? "Bon de commande en cours au registre." };
  // DEMANDÉ : l'assistante l'établit pendant que, au-dessus du seuil, le centre le vise en parallèle.
  if (p.orderStage === "REQUESTED" || p.orderStage === "DIRECTION_OK") {
    if (p.orderStage === "REQUESTED" && r.canViserBC) return { geste: { cle: "VISER_BC", libelle: "Valider le bon de commande" }, attente: null };
    if (p.demandeBC === "DEPOSE") {
      return r.verifieLeBC
        ? { geste: { cle: "VERIFIER_BC", libelle: "Vérifier le bon de commande déposé" }, attente: null }
        : { geste: null, attente: "BC déposé — à vérifier par le demandeur." };
    }
    // UNE DEMANDE D'AVANT LA RÈGLE (§118.204) : demandée au secrétariat, elle ne reviendrait jamais sur
    // le poste. L'action accepte de l'envoyer à l'assistante ; la carte doit le proposer. Des lignes de devis
    // validées passent avant : le BC se GÉNÈRE d'après elles (§118.206).
    if (p.demandeBC === "AUCUNE") {
      if (r.canEdit && (p.devisAGenerer ?? 0) > 0) return { geste: gesteGenerer(p.devisAGenerer as number), attente: null };
      return r.canEdit
        ? { geste: { cle: "DEMANDER_BC", libelle: "Envoyer la demande de BC à l'assistante" }, attente: null }
        : { geste: null, attente: "Le demandeur envoie la demande de bon de commande à l'assistante de direction." };
    }
    return {
      geste: null,
      attente: p.orderStage === "REQUESTED"
        ? "BC en préparation — chez l'assistante de direction (visé en parallèle par le centre Ad & Pro)."
        : "BC en préparation — chez l'assistante de direction.",
    };
  }
  // Bon de commande à demander (ou à redemander après un refus du centre). Cette demande reste un
  // geste d'EXÉCUTION : elle s'offre encore sur une demande clôturée (§118.151). Quand des lignes de devis sont
  // VALIDÉES, c'est la génération qui est proposée : un BC par devis, avec ses seules lignes validées (§118.206).
  if (r.canEdit && (p.devisAGenerer ?? 0) > 0) return { geste: gesteGenerer(p.devisAGenerer as number), attente: null };
  return r.canEdit
    ? { geste: { cle: "DEMANDER_BC", libelle: p.orderStage === "REFUSED" ? "Redemander l'émission du BC" : "Demander l'émission du BC" }, attente: null }
    : { geste: null, attente: "Le demandeur demande l'émission du bon de commande." };
}

const capitale = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ce que les autres lisent tant que le budget n'est pas choisi (recette 24/11/2026). */
export const ATTENTE_BUDGET = "En attente — la Direction Marketing choisit le budget.";
/** … et la Direction Marketing sur SA demande, dont elle ne choisit pas le budget (recette 03/12/2026). */
export const ATTENTE_BUDGET_SA_DEMANDE = `En attente — ${AUTRE_DIRECTION_MARKETING} choisit le budget.`;

/**
 * LE BUDGET, EN PARALLÈLE DU BC (recette 24/11/2026) — la Direction Marketing valide le poste (le montant), puis choisit son
 * budget : un geste à part, qui ne retient pas le bon de commande (il suit son chemin, `prochainPas` / `pasAgence`) mais que
 * le PAIEMENT et l'INFORMATION MÉDICALE attendent. Fonction PURE : « Choisir le budget » pour qui tient la Direction
 * Marketing (l'action `setAdProItemBudget` l'accepte d'elle et du Super Admin), la phrase d'attente pour les autres — `null`
 * quand il n'y a rien à choisir (pas un poste d'argent, pas accordé, budget déjà posé, paiement déjà parti).
 */
export function pasBudget(p: Pick<FaitsPoste, "kind" | "status" | "budgetCategoryId" | "expenseOrderId">, r: RegardPoste): ProchainPas | null {
  if (p.kind === "STOCK_MATERIAL" || p.status !== "APPROVED" || p.budgetCategoryId || p.expenseOrderId) return null;
  const droits: DroitsValidation = r.validation ?? { operations: false, marketing: false };
  return droits.marketing && !r.fige
    ? { geste: { cle: "BUDGET", libelle: "Choisir le budget" }, attente: null }
    : { geste: null, attente: droits.marketingSurSaDemande ? ATTENTE_BUDGET_SA_DEMANDE : ATTENTE_BUDGET };
}

/**
 * LE BUDGET À CÔTÉ DU PAS PRINCIPAL (recette du 01/12/2026) — ce que la carte montre de `pasBudget` près du pas qu'elle affiche
 * (`prochainPas`, ou celui du parcours agence). Il ne se tait que pour ne pas se redire : le pas principal EST « Choisir le
 * budget » (le paiement l'attend), ou l'attente du budget y est déjà dite — même phrase, ou autrement (`attenteDejaDite` : le
 * parcours agence, à la facture). UN GESTE NE SE CACHE JAMAIS DERRIÈRE UN AUTRE : la règle d'avant comparait les deux attentes,
 * `null` toutes deux quand chacun porte un geste — « Demander l'émission du BC » seul, et le budget du poste jamais choisi.
 */
export function budgetAffiche(
  pas: { geste: { cle: string } | null; attente: string | null },
  budget: ProchainPas | null,
  attenteDejaDite = false,
): ProchainPas | null {
  if (!budget || pas.geste?.cle === "BUDGET") return null;
  if (budget.geste) return budget;
  return attenteDejaDite || budget.attente === pas.attente ? null : budget;
}

/**
 * Le geste qui suit la validation des lignes (Direction, 11/2026) : le BC de chaque devis validé est né avec elle — la personne
 * qui a ajouté le devis le vérifie, le modifie au besoin dans la plateforme, et le valide. « Vérifier et valider le BC » pour un
 * devis, « Vérifier et valider les BC (N) » pour plusieurs.
 */
const gesteGenerer = (n: number): Geste => ({ cle: "GENERER_BC", libelle: n > 1 ? `Vérifier et valider les BC (${n})` : "Vérifier et valider le BC" });

/** Les cases de la chaîne des pièces où un geste se fait (« Pièces du poste »). */
export type CaseDeGeste = "bc" | "paiement";

/**
 * LA CASE OÙ VIT UN GESTE — « Vérifier et valider le BC » dans la case « Bon de commande », « Demander le paiement » (facture
 * déjà là) dans la case « Paiement » : ces gestes n'ont pas de bouton en tête de carte, ils mènent à leur case. `null` : le
 * geste a son bouton (ou il n'y a pas de geste).
 */
export function caseDuGeste(cle: CleGeste | null | undefined): CaseDeGeste | null {
  return cle === "GENERER_BC" ? "bc" : cle === "PAIEMENT_A_DEMANDER" ? "paiement" : null;
}

/**
 * LE GESTE QUI NAÎT D'UN AUTRE Y CONDUIT (recette 01/12/2026) — la case à ouvrir quand le prochain geste CHANGE : « Tout valider
 * (2) » fait naître « Vérifier et valider le BC », et la chaîne des pièces restait sur l'onglet ouvert à la main pour valider
 * les lignes (« Devis ») ; le nouveau geste ne se voyait qu'après F5, qui rouvre la chaîne sur l'étape en cours. Rien quand le
 * geste ne change pas (un simple rafraîchissement ne déplace pas la carte), ni pour un geste qui a son bouton.
 */
export function caseAOuvrir(avant: CleGeste | null, apres: CleGeste | null): CaseDeGeste | null {
  return avant === apres ? null : caseDuGeste(apres);
}

/**
 * LES POSTES REGROUPÉS PAR RÉPARTITION — dans l'ordre où ils apparaissent. Un poste né d'une
 * répartition rejoint le groupe de ses frères, même si d'autres postes ont été ajoutés entre eux :
 * l'écran montre « Sponsoring indirect — total — n natures » d'un seul tenant.
 */
export function grouperParRepartition<T extends { id: string; repartitionId: string | null }>(
  items: readonly T[],
): { cle: string; repartitionId: string | null; items: T[] }[] {
  const groupes: { cle: string; repartitionId: string | null; items: T[] }[] = [];
  const parRepartition = new Map<string, { cle: string; repartitionId: string | null; items: T[] }>();
  for (const it of items) {
    if (!it.repartitionId) {
      groupes.push({ cle: it.id, repartitionId: null, items: [it] });
      continue;
    }
    const g = parRepartition.get(it.repartitionId);
    if (g) {
      g.items.push(it);
      continue;
    }
    const neuf = { cle: `rep:${it.repartitionId}`, repartitionId: it.repartitionId, items: [it] };
    parRepartition.set(it.repartitionId, neuf);
    groupes.push(neuf);
  }
  return groupes;
}

/**
 * L'EN-TÊTE D'UN GROUPE « Sponsoring indirect » — son total et ce qu'il compte (recette du 23/11/2026). Le total suit la règle
 * que l'écran tenait déjà : l'accordé du poste, sinon son estimé. Un poste SCINDÉ par agence (deux agences retenues sur un
 * stand, `retenirLignesDesAgences`) est un poste de plus, pas une nature de plus : « 2 natures · 3 postes », jamais
 * « 3 natures ».
 */
export function resumeRepartition(
  items: readonly { kind: AdProItemKind; amountGranted: number | null; amountEstimated: number | null }[],
): { total: number; natures: number; postes: number } {
  return {
    total: items.reduce((s, it) => s + (it.amountGranted ?? it.amountEstimated ?? 0), 0),
    natures: new Set(items.map((it) => it.kind)).size,
    postes: items.length,
  };
}
