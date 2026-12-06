import type { AdProItemKind, AdProItemStatus, AdProItemBudgetKind, AdProItemOrderStage } from "@prisma/client";
import type { AdProParent } from "@/lib/chemins/ad-pro";
import { refusFichesPersonnes } from "./hebergements";
import { voieAgencePossible, voieParDefaut } from "./parcours-agence";
import { arrondirAuCentime } from "@/lib/utils";

/**
 * POSTES D'UNE OPÉRATION AD & PRO — la ventilation de l'enveloppe.
 *
 * Sert le **sponsoring** et les **prises en charge nationales** : la question posée est la même (de quoi
 * est fait le montant, et à qui va l'argent), la réponse doit donc l'être aussi. Deux
 * implémentations parallèles finiraient par diverger sur un détail qui compte — un garde-fou
 * financier corrigé d'un côté et pas de l'autre.
 *
 * Ce fichier ne contient QUE des fonctions pures : il est importé par des composants client
 * (l'écran de ventilation) autant que par le serveur. Rien qui lise un fichier ou la base —
 * sans quoi la compilation de production échouerait sur un `fs` introuvable.
 */

// Les parents d'un poste (`AD_PRO_PARENTS`, `PARENT_COLONNE`, `PARENT_ENTITE`, `parentDuPoste`) vivent au
// socle des adresses (`@/lib/chemins/ad-pro`) : le référentiel des personnes les lit pour relier une
// fiche à la demande d'un poste, et un référentiel ne lit pas un métier. Réexportés ici pour le module.
export {
  AD_PRO_PARENTS, PARENT_COLONNE, PARENT_ENTITE, parentDuPoste, type AdProParent,
} from "@/lib/chemins/ad-pro";

/** Libellés métier. `PROMO_MATERIAL` est distingué : il renvoie vers un autre circuit. */
export const ITEM_KIND_LABELS: Record<AdProItemKind, string> = {
  STAND: "Stand",
  SYMPOSIUM: "Symposium",
  PROMO_MATERIAL: "Matériel promotionnel",
  // LE SPONSORING, DIRECT OU INDIRECT (§118.151) — la nature que la Direction fait préciser à la
  // création, et que le poste né à la prévalidation porte. Direct : l'argent va à l'association.
  // Indirect : la société prend en charge des prestations ou des médecins.
  ASSOCIATION_SUPPORT: "Sponsoring direct (association)",
  INDIRECT_SUPPORT: "Sponsoring indirect (prise en charge)",
  SERVICE: "Prestation",
  // L'IMPRIMERIE (§118.175) : l'impression payée à un imprimeur — l'une des natures d'un
  // sponsoring indirect. Le matériel promotionnel, lui, a son propre circuit (visa, BAT).
  PRINTING: "Imprimerie",
  CONSULTING: "Consulting",
  CATERING: "Traiteur",
  DINNER: "Prise en charge des dîners",
  VENUE: "Location de salle",
  ACCOMMODATION: "Prise en charge de l'hôtellerie",
  TICKETING: "Prise en charge de la billetterie",
  // « Déplacement / hébergement » jusqu'ici : l'hôtellerie ayant sa propre nature, ce libellé
  // annonçait une chose que la nature d'à côté fait désormais — une prose qui contredit le code
  // est pire que pas de prose (§118.112b).
  TRAVEL: "Déplacement",
  // LE MATÉRIEL DU STOCK (§118.167) — pris au magasin central, réservé à l'accord, confirmé après.
  STOCK_MATERIAL: "Matériel du stock",
  OTHER: "Autre",
};

/**
 * ORDRE D'AFFICHAGE — ce qui coûte le plus cher et se décide en premier, en tête.
 *
 * CETTE LISTE EST ÉCRITE À LA MAIN, et c'est pour cela qu'un cliquet la garde
 * (`ad-pro-items.test.ts`) : `ITEM_KIND_LABELS` est un `Record<AdProItemKind, …>`, donc une
 * nature ajoutée à l'énumération sans libellé NE COMPILE PAS. L'ordre, lui, est un simple
 * tableau : une nature ajoutée sans y figurer compile parfaitement et devient INVISIBLE dans le
 * menu de saisie, en silence. Le test exige donc que les deux portent exactement le même
 * ensemble (§118.130).
 */
export const ITEM_KINDS: AdProItemKind[] = [
  "STAND", "SYMPOSIUM", "PROMO_MATERIAL", "PRINTING", "ASSOCIATION_SUPPORT", "INDIRECT_SUPPORT", "VENUE", "CATERING", "DINNER",
  "ACCOMMODATION", "TICKETING", "CONSULTING", "SERVICE", "TRAVEL", "STOCK_MATERIAL", "OTHER",
];

export const ITEM_STATUS_LABELS: Record<AdProItemStatus, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  DRAFT: { label: "Brouillon", tone: "neutral" },
  PENDING: { label: "En attente de la Direction", tone: "info" },
  REVISION: { label: "Budget à revoir", tone: "warning" },
  APPROVED: { label: "Accordé", tone: "success" },
  REJECTED: { label: "Refusé", tone: "danger" },
};

export const ITEM_BUDGET_KIND_LABELS: Record<AdProItemBudgetKind, string> = {
  INCLUDED: "Inclus dans le budget accordé",
  ADDITIONAL: "Budget supplémentaire",
};

/** Le libellé de l'étape `ISSUED` d'un poste — partout le même (badge, colonne « BC » de la carte). */
export const LIBELLE_ORDRE_EMIS = "Paiement demandé (ordre émis)";

export const ITEM_ORDER_STAGE_LABELS: Record<AdProItemOrderStage, { label: string; tone: "neutral" | "info" | "warning" | "success" | "danger" }> = {
  NONE: { label: "Aucun bon de commande", tone: "neutral" },
  // `DIRECTION_OK` garde son nom de colonne ; depuis §118.148 c'est le CENTRE qui le pose.
  REQUESTED: { label: "BC demandé — au centre de validation Ad & Pro", tone: "info" },
  DIRECTION_OK: { label: "BC validé par le centre — en attente des Finances", tone: "warning" },
  // ISSUED est posé à la DEMANDE DE PAIEMENT (l'ordre de dépense naît), pas à l'émission du BC (point 10, 27/10) :
  // l'émission du BC se lit sur la pièce elle-même, par son numéro et sa signature.
  ISSUED: { label: LIBELLE_ORDRE_EMIS, tone: "success" },
  REFUSED: { label: "BC refusé par le centre", tone: "danger" },
};

/**
 * Un poste passé aux Finances SOUS le seuil des bons de commande (§118.149) porte le même
 * `DIRECTION_OK` qu'un poste visé — mais aucun centre ne l'a vu, et le badge ne doit pas le dire.
 */
export const LIBELLE_BC_SOUS_LE_SEUIL = "BC sous le seuil — en attente des Finances";

export interface ItemAmounts {
  amountEstimated?: number | null;
  amountGranted?: number | null;
  addedAfterDecision?: boolean;
  /** Un poste REFUSÉ ne pèse plus rien ; un poste supplémentaire ne pèse pas sur l'enveloppe. */
  status?: AdProItemStatus;
  budgetKind?: AdProItemBudgetKind;
}

export interface Breakdown {
  /** Ce que la Direction a accordé. `null` tant qu'elle n'a pas tranché. */
  envelopeDzd: number | null;
  /** Somme des estimations du demandeur — sert avant décision. */
  estimatedDzd: number;
  /** Somme des montants affectés aux postes. */
  allocatedDzd: number;
  /** Reste à affecter (0 si l'enveloppe est entièrement ventilée ou dépassée). */
  unallocatedDzd: number;
  /** Ce qui dépasse l'enveloppe accordée. C'est CE chiffre qu'il faut montrer, pas cacher. */
  overrunDzd: number;
  /** La ventilation tombe juste : ni reste, ni dépassement. */
  balanced: boolean;
  /** Au moins un poste a été ajouté après la décision — explique un éventuel dépassement. */
  hasLateAdditions: boolean;
  itemCount: number;
  /**
   * Postes demandés EN PLUS de l'enveloppe (rallonge). Comptés à part : les mêler au reste
   * ferait passer une rallonge assumée pour un dépassement subi — deux situations qui
   * n'appellent pas la même décision.
   */
  additionalDzd: number;
  /** Postes encore soumis à la Direction (ni accordés ni refusés) — l'argent n'est pas arbitré. */
  pendingDzd: number;
  /** Total engagé si tout était accordé : enveloppe ventilée + rallonges demandées. */
  totalRequestedDzd: number;
}

const sum = (xs: (number | null | undefined)[]): number =>
  xs.reduce<number>((a, x) => a + (typeof x === "number" && Number.isFinite(x) ? x : 0), 0);

/** Arrondi au centime — les décimaux flottants ne doivent pas faire apparaître un écart fantôme. */

/**
 * L'état de la ventilation, tel qu'il sera affiché.
 *
 * La règle métier retenue : la Direction accorde **un montant global**, les postes se le
 * répartissent. Mais un poste peut être ajouté **après** la décision (on découvre qu'il faut un
 * stand) — c'est autorisé et simplement tracé. La ventilation peut donc légitimement dépasser
 * l'enveloppe : on ne bloque pas, on **affiche le dépassement**. Un dépassement caché est un
 * dépassement qu'on découvre à la facture.
 *
 * Fonction PURE — testée.
 */
export function breakdown(items: ItemAmounts[], amountGranted: number | null | undefined): Breakdown {
  const envelopeDzd = typeof amountGranted === "number" && Number.isFinite(amountGranted) ? amountGranted : null;

  // Un poste REFUSÉ ne pèse plus sur rien : le garder dans les totaux ferait porter à l'opération
  // le poids d'une dépense que la Direction a précisément écartée.
  const live = items.filter((i) => i.status !== "REJECTED");
  const additional = live.filter((i) => i.budgetKind === "ADDITIONAL");
  const included = live.filter((i) => i.budgetKind !== "ADDITIONAL");

  const estimatedDzd = arrondirAuCentime(sum(live.map((i) => i.amountEstimated)));
  // La ventilation de l'ENVELOPPE ne compte que les postes qui s'y imputent : un poste
  // « supplémentaire » est une RALLONGE demandée, pas une part du montant déjà accordé.
  const allocatedDzd = arrondirAuCentime(sum(included.map((i) => i.amountGranted)));
  const additionalDzd = arrondirAuCentime(sum(additional.map((i) => i.amountGranted ?? i.amountEstimated)));
  const pendingDzd = arrondirAuCentime(sum(live.filter((i) => i.status === "PENDING" || i.status === "REVISION").map((i) => i.amountGranted ?? i.amountEstimated)));

  const diff = envelopeDzd == null ? 0 : arrondirAuCentime(envelopeDzd - allocatedDzd);
  const unallocatedDzd = diff > 0 ? diff : 0;
  const overrunDzd = diff < 0 ? -diff : 0;

  return {
    envelopeDzd,
    estimatedDzd,
    allocatedDzd,
    unallocatedDzd,
    overrunDzd,
    // Sans enveloppe, rien n'est « équilibré » : il n'y a pas encore de cible.
    balanced: envelopeDzd != null && unallocatedDzd === 0 && overrunDzd === 0 && live.length > 0,
    hasLateAdditions: live.some((i) => i.addedAfterDecision === true),
    itemCount: live.length,
    additionalDzd,
    pendingDzd,
    totalRequestedDzd: arrondirAuCentime(allocatedDzd + additionalDzd),
  };
}

// ───────────────────────────── Cycle de validation d'un poste ─────────────────────────────

/**
 * Un poste peut-il PARTIR EN VALIDATION ? On ne soumet pas un poste déjà tranché. Un poste en RÉVISION se resoumet —
 * c'est tout l'intérêt de l'aller-retour. LE MONTANT N'EST PLUS EXIGÉ (Direction, 23/11/2026) : il vient des PIÈCES — les
 * lignes retenues des devis d'agence, la pro forma ou la facture d'un paiement direct —, et la Direction Marketing le fixe
 * en acceptant le poste (`decideAdProItem` l'exige, lui). Fonction PURE — testée.
 */
export function canSubmitItem(item: {
  status: AdProItemStatus;
  amountEstimated?: number | null;
  amountGranted?: number | null;
  /** La nature : un poste « Matériel du stock » n'engage pas d'argent (§118.167). */
  kind?: AdProItemKind;
  /** Combien d'articles du stock il liste — c'est eux, pas un montant, qui se décident. */
  lignesStock?: number;
  /**
   * Combien de FICHES PERSONNES le poste porte — voyageurs d'une billetterie, fiches hôtellerie
   * d'une hôtellerie (Direction, 06/10). `undefined` = non compté par l'appelant : pas de refus.
   */
  fichesPersonnes?: number;
  /** Le poste vit dans un sponsoring INDIRECT : les fiches par personne y sont facultatives. */
  priseEnChargeIndirecte?: boolean;
  /**
   * La création validée par la Direction Marketing (Direction, 06/12/2026) — `null` : pas encore, refus ; absente : non
   * lue par l'appelant, pas de refus (l'action de soumission, elle, la lit toujours).
   */
  creationValideeLe?: Date | string | null;
}): { ok: boolean; reason?: string } {
  if (item.status === "PENDING") return { ok: false, reason: "Ce poste est déjà en attente de la Direction." };
  if (item.status === "APPROVED") return { ok: false, reason: "Ce poste est déjà accordé." };
  if (creationAValider(item)) return { ok: false, reason: REFUS_CREATION_NON_VALIDEE };
  if (item.kind === "STOCK_MATERIAL") {
    return (item.lignesStock ?? 0) > 0
      ? { ok: true }
      : { ok: false, reason: "Ajoutez au moins un article du stock (et sa quantité) avant de soumettre ce poste." };
  }
  // UN SPONSORING INDIRECT SE RÉPARTIT D'ABORD PAR NATURE (§118.175) : « 1 000 000 DZD répartis en
  // 400 000 d'imprimerie et 600 000 d'hôtellerie ». L'imprimeur et l'hôtel sont deux fournisseurs,
  // deux BC, deux paiements — un poste « sponsoring indirect » d'un seul tenant ne pourrait en payer
  // qu'un. Le refus NOMME le geste qui le lève, parce qu'un refus sans remède fait chercher.
  if (item.kind === "INDIRECT_SUPPORT") {
    return { ok: false, reason: REFUS_INDIRECT_NON_REPARTI };
  }
  // UNE FICHE PAR PERSONNE (Direction, 06/10) : une billetterie sans voyageur, une hôtellerie sans
  // fiche hôtellerie ne se soumettent pas — sauf en sponsoring indirect, où elles restent facultatives.
  if (item.kind) {
    const fiches = refusFichesPersonnes({ kind: item.kind, fichesPersonnes: item.fichesPersonnes, priseEnChargeIndirecte: item.priseEnChargeIndirecte });
    if (fiches) return { ok: false, reason: fiches };
  }
  return { ok: true };
}

/** La phrase du refus — lue par l'action, l'écran et leurs bancs : une seule rédaction. */
export const REFUS_INDIRECT_NON_REPARTI =
  "Répartissez d'abord ce sponsoring indirect par nature (« Répartir par nature » : imprimerie, hôtellerie, billetterie…) — "
  + "chaque nature devient un poste qui se valide, se commande et se paie à part.";

/**
 * Une demande d'ÉMISSION DE BON DE COMMANDE ne se fait que sur un poste ACCORDÉ, CHIFFRÉ, et une
 * seule fois — sauf refus, qui rouvre le droit de redemander. LE BUDGET N'EST PLUS EXIGÉ ICI (recette
 * 24/11/2026) : il se choisit en parallèle du BC, et le paiement l'exige. Fonction PURE — testée.
 */
export function canRequestPurchaseOrder(item: {
  status: AdProItemStatus;
  amountGranted?: number | null;
  /** Lu, plus exigé (recette 24/11/2026). */
  budgetCategoryId?: string | null;
  orderStage: AdProItemOrderStage;
}): { ok: boolean; reason?: string } {
  if (item.status !== "APPROVED") return { ok: false, reason: "Le poste doit d'abord être accordé par la Direction." };
  const amount = item.amountGranted;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: "Affectez d'abord un montant à ce poste." };
  }
  if (item.orderStage === "REQUESTED" || item.orderStage === "DIRECTION_OK") {
    return { ok: false, reason: "Une demande d'émission est déjà en cours." };
  }
  if (item.orderStage === "ISSUED") return { ok: false, reason: "Le bon de commande de ce poste a déjà été émis." };
  return { ok: true };
}

/**
 * CE QUI EST ANNONCÉ MAIS QUE PERSONNE N'A CHIFFRÉ.
 *
 * Un congrès déclare `hasBooth` / `hasSymposium` : on sait donc qu'il y aura un stand ou un
 * symposium. Ces intentions n'ont jamais porté d'argent — on annonçait un stand et le budget
 * n'en disait pas un mot. Le rapprochement est le seul endroit où l'écart devient visible avant
 * la facture.
 *
 * Ce n'est pas un blocage : un stand peut être offert par l'organisateur. C'est une question
 * posée à la bonne personne au bon moment. Fonction PURE — testée.
 */
export interface PlannedGaps {
  boothUnbudgeted: boolean;
  symposiumUnbudgeted: boolean;
  any: boolean;
}

export function plannedGaps(
  items: { kind: AdProItemKind }[],
  plan: { hasBooth?: boolean | null; hasSymposium?: boolean | null },
): PlannedGaps {
  const has = (k: AdProItemKind) => items.some((i) => i.kind === k);
  const boothUnbudgeted = plan.hasBooth === true && !has("STAND");
  const symposiumUnbudgeted = plan.hasSymposium === true && !has("SYMPOSIUM");
  return { boothUnbudgeted, symposiumUnbudgeted, any: boothUnbudgeted || symposiumUnbudgeted };
}

/**
 * Un poste peut-il émettre son ordre de dépense ?
 *
 * Trois conditions, et elles sont toutes des garde-fous financiers : le sponsoring doit être
 * **accordé** (on ne paie pas ce qui n'est pas décidé), le poste doit porter un **montant**
 * (on ne paie pas un chiffre vide), et il ne doit pas **déjà** avoir sa pièce (on ne paie pas
 * deux fois). Fonction PURE — testée.
 */
export function canEmitOrder(
  item: { amountGranted?: number | null; expenseOrderId?: string | null; status?: AdProItemStatus },
  sponsoringDecided: boolean,
): { ok: boolean; reason?: string } {
  if (item.expenseOrderId) return { ok: false, reason: "Un ordre de dépense a déjà été émis pour ce poste." };
  if (!sponsoringDecided) return { ok: false, reason: "L'opération n'a pas encore été accordée." };
  // Depuis que chaque poste se valide à part, un poste refusé ou encore en attente ne se paie
  // pas — même si l'opération, elle, est accordée.
  if (item.status && item.status !== "APPROVED") {
    return { ok: false, reason: "Ce poste n'a pas été accordé par la Direction." };
  }
  const amount = item.amountGranted;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, reason: "Affectez d'abord un montant à ce poste." };
  }
  return { ok: true };
}

/**
 * RETIRER UN POSTE — trois situations, trois réponses différentes.
 *
 * Refuser purement et simplement dès qu'un ordre de dépense existait créait une impasse : un
 * poste émis par erreur (mauvais fournisseur, doublon) restait à l'écran pour toujours. Mais
 * l'effacer en silence laisserait une pièce comptable pointant vers rien.
 *
 *   • aucun ordre parti → on retire, sans cérémonie ;
 *   • un ordre émis, non réglé → seule la DIRECTION retire, et l'ordre est ANNULÉ avec ;
 *   • un ordre RÉGLÉ → jamais : le poste justifie un paiement réellement sorti.
 *
 * Fonction PURE — testée, et partagée par le bouton et l'action serveur pour que l'écran ne
 * propose jamais ce que le serveur refusera.
 */
export function canRemoveItem(
  item: { expenseOrderId?: string | null; expenseOrderStatus?: string | null },
  viewer: { canAllocate: boolean },
): { ok: boolean; reason?: string } {
  if (!item.expenseOrderId) return { ok: true };
  if (item.expenseOrderStatus === "PAID") {
    return { ok: false, reason: "L'ordre de dépense est déjà réglé : le poste justifie un paiement, il ne peut plus être retiré." };
  }
  if (!viewer.canAllocate) {
    return { ok: false, reason: "Un ordre de dépense a été émis : seule la Direction peut retirer ce poste (l'ordre sera annulé)." };
  }
  return { ok: true };
}

/**
 * La NATURE DE BUDGET (inclus / rallonge) est-elle encore modifiable ?
 *
 * C'est ce sur quoi la Direction s'est prononcée : la changer après coup réécrirait sa
 * décision. Tout le reste du poste — libellé, fournisseur, précisions, estimation — se corrige
 * à tout moment, parce que ces champs DÉCRIVENT la dépense sans l'engager.
 */
export function budgetKindLocked(item: { status: AdProItemStatus }): boolean {
  return item.status === "APPROVED" || item.status === "REJECTED";
}

/**
 * LA CRÉATION D'UN POSTE ATTEND LA DIRECTION MARKETING (Direction, 06/12/2026) — « si quelqu'un crée un poste, il ne peut
 * ni le soumettre ni l'envoyer à l'assistante tant que la Direction Marketing ne l'a pas validé ». Un brouillon dont la
 * création n'est pas validée (`creationValideeLe` nul — LU, pas absent) : ni « Soumettre », ni devis demandé à
 * l'assistante, ni fiche de voyage ou d'hôtel envoyée. Le matériel du stock n'est pas concerné : il n'engage pas d'argent
 * et ne passe pas par l'assistante (§118.167). Un poste qui a quitté le brouillon l'a passée. Fonction PURE — testée.
 */
export function creationAValider(p: {
  status: AdProItemStatus | string;
  kind?: AdProItemKind | string | null;
  creationValideeLe?: Date | string | null;
}): boolean {
  return p.creationValideeLe === null && p.status === "DRAFT" && p.kind !== "STOCK_MATERIAL";
}

/** Le refus, dit une fois : la soumission, la demande de devis et l'envoi des fiches à l'assistante le partagent. */
export const REFUS_CREATION_NON_VALIDEE =
  "La Direction Marketing doit d'abord valider la création de ce poste — vous pourrez ensuite le soumettre et l'envoyer à l'assistante.";

// ───────────────────────────── Les natures d'une prise en charge (Direction, 06/12/2026) ─────────────────────────────

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES POSTES D'UNE PRISE EN CHARGE, PAR NATURE (Direction, 06/12/2026) — « on a la prise en charge de la billetterie, de
 * l'hôtellerie, mais également du déplacement, de l'alimentation, mais également le paiement de l'événement / du congrès… et
 * voir d'autres postes auxquels on n'a pas pensé ou qui sont présents exceptionnellement ».
 *
 * Une prise en charge nationale ou internationale se ventile en postes comme un sponsoring : la Direction Marketing valide
 * chaque poste, puis devis → BC → facture → paiement. Son menu « Nature » s'ouvre sur ce qu'on y prend en charge
 * (billetterie, hôtellerie, déplacement sur place, repas), puis trois PRÉRÉGLAGES, puis les natures des besoins ponctuels.
 * Pour tout autre parent (sponsoring, événement, autre demande), l'ordre et les libellés restent EXACTEMENT ceux d'avant
 * (`ITEM_KINDS`, `ITEM_KIND_LABELS`) — un banc le tient.
 *
 * LES PRÉRÉGLAGES NE SONT PAS (ENCORE) DES VALEURS DE L'ÉNUMÉRATION — aucun changement de schéma dans cette phase.
 * « Inscription au congrès », « Frais de visa » (internationale seulement) et « Per diem » sont des postes « Autre » dont le
 * LIBELLÉ est proposé, modifiable. `AdProItem` n'a aucun champ libre où poser un marqueur (ni `metadata`, ni `category` ;
 * `notes` est la saisie de la personne) : le préréglage se RECONNAÎT À SON LIBELLÉ — nature « Autre », libellé qui commence
 * par celui du préréglage, casse et accents ignorés (`presetDuPoste`). C'est aussi la clé de la migration qui leur donnera
 * de vraies valeurs.
 *
 * L'INSCRIPTION SE RÈGLE DIRECTEMENT : les droits d'inscription sont payés à l'organisateur sur sa facture pro forma, SANS
 * bon de commande — la voie « DIRECT » du poste (`sansBonDeCommande`), proposée d'office (`voieDuNouveauPoste`). Les
 * montants d'une prise en charge internationale se saisissent en DZD pour l'instant.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le parent est-il une PRISE EN CHARGE de professionnels de santé (congrès national, international) ? */
export const estParentPriseEnCharge = (parent: string | null | undefined): boolean =>
  parent === "CONGRESS_NATIONAL" || parent === "CONGRESS_INTERNATIONAL";

export type PresetPoste = "INSCRIPTION" | "VISA" | "PER_DIEM";

/** Un préréglage : la nature qu'il porte, le libellé qu'il propose, ce qu'il couvre. */
interface DefinitionPreset {
  kind: AdProItemKind;
  libelle: string;
  aide: string;
  /** La voie proposée d'office quand ce n'est pas celle de la nature (`voieParDefaut`). */
  voie?: "AGENCE" | "DIRECT";
  /** Proposé sur une prise en charge INTERNATIONALE seulement. */
  internationale?: boolean;
}

/** La phrase de la voie directe de l'inscription — dite sous le menu, et lue par les bancs. */
export const AIDE_INSCRIPTION_DIRECTE = "réglée directement à l'organisateur sur sa facture pro forma";

export const PRESETS_POSTE: Readonly<Record<PresetPoste, DefinitionPreset>> = {
  INSCRIPTION: {
    kind: "OTHER", libelle: "Inscription au congrès", voie: "DIRECT",
    aide: `Droits d'inscription, badge, ateliers, adhésion à la société savante — ${AIDE_INSCRIPTION_DIRECTE}, sans bon de commande.`,
  },
  VISA: { kind: "OTHER", libelle: "Frais de visa", internationale: true, aide: "Frais du consulat ou de VFS, légalisations." },
  PER_DIEM: { kind: "OTHER", libelle: "Per diem", aide: "L'argent de séjour remis au professionnel." },
};

/** Les préréglages, dans l'ordre du menu. */
const ORDRE_PRESETS: readonly PresetPoste[] = ["INSCRIPTION", "VISA", "PER_DIEM"];

/** Une nature dans une prise en charge : son nom (celui du tableau), ses exemples (dans le menu), ce qu'elle couvre. */
interface NatureDePriseEnCharge { libelle: string; exemples?: string; aide: string }

/** Ce qu'une prise en charge couvre d'abord — dans cet ordre. */
const NATURES_PEC_COURANTES: readonly (readonly [AdProItemKind, NatureDePriseEnCharge])[] = [
  ["TICKETING", { libelle: "Billetterie", aide: "Billets d'avion, de train ou de bus — l'excédent de bagages et les pénalités de changement en font partie." }],
  ["ACCOMMODATION", { libelle: "Hôtellerie", aide: "Les nuitées, taxe de séjour comprise." }],
  ["TRAVEL", { libelle: "Déplacement sur place", aide: "Transferts, taxi, navette, location de voiture, train." }],
  ["DINNER", { libelle: "Prise en charge des repas", aide: "Les repas pris en charge sur place — déjeuners, dîners." }],
];

/** Les besoins ponctuels — « d'autres postes auxquels on n'a pas pensé ou qui sont présents exceptionnellement ». */
const NATURES_PEC_PONCTUELLES: readonly (readonly [AdProItemKind, NatureDePriseEnCharge])[] = [
  ["PRINTING", { libelle: "Impression de poster", aide: "Le poster scientifique, ou un autre support imprimé pour le congrès." }],
  ["SERVICE", { libelle: "Prestation", exemples: "interprète, guide, photographe", aide: "Une prestation sur place : interprète, guide, photographe…" }],
  ["VENUE", { libelle: "Location de salle", exemples: "salle, vidéo", aide: "Une salle, le matériel vidéo." }],
  ["STAND", { libelle: "Stand", aide: "Un stand sur le congrès." }],
  ["SYMPOSIUM", { libelle: "Symposium", aide: "Un symposium sur le congrès." }],
  ["PROMO_MATERIAL", { libelle: "Matériel promotionnel", exemples: "supports", aide: "Des supports promotionnels — leur propre circuit (visa, BAT)." }],
  ["STOCK_MATERIAL", { libelle: "Matériel du stock", exemples: "supports", aide: "Des supports pris au magasin central, rendus après le congrès." }],
  ["OTHER", { libelle: "Autre poste", aide: "Tout besoin exceptionnel — une assurance voyage, par exemple." }],
];

/** Le nom d'une nature dans une prise en charge — une nature qu'elle ne propose pas garde son libellé de toujours. */
const LIBELLE_PRISE_EN_CHARGE: Partial<Record<AdProItemKind, string>> = Object.fromEntries(
  [...NATURES_PEC_COURANTES, ...NATURES_PEC_PONCTUELLES].map(([k, n]) => [k, n.libelle]),
);

/** Une entrée du menu « Nature » du formulaire d'ajout d'un poste. */
export interface NatureProposee {
  /** La valeur de l'entrée : la nature (`TICKETING`), ou `preset:<PRÉRÉGLAGE>` — unique dans le menu. */
  cle: string;
  /** La nature que le poste portera (un préréglage porte celle de son préréglage, « Autre »). */
  kind: AdProItemKind;
  /** Le nom de la nature — celui que le tableau des postes affiche. */
  libelle: string;
  /** Le texte de l'entrée du menu : le nom, et ses exemples pour un besoin ponctuel. */
  option: string;
  /** Ce que la nature couvre, dit sous le menu — `null` hors prise en charge (le formulaire d'avant). */
  aide: string | null;
  preset: PresetPoste | null;
  /** Le libellé que l'entrée propose au poste (un préréglage le remplit) — `null` : à saisir. */
  libellePoste: string | null;
  /** La voie proposée d'office : celle de la nature (`voieParDefaut`), ou celle du préréglage (l'inscription : directe). */
  voie: "AGENCE" | "DIRECT" | null;
  /** Un besoin ponctuel — rangé à part dans le menu d'une prise en charge. */
  ponctuelle: boolean;
}

/** La clé de menu d'un préréglage. */
export const clePreset = (p: PresetPoste): string => `preset:${p}`;

/**
 * LES NATURES QUE LE FORMULAIRE D'AJOUT PROPOSE, DANS L'ORDRE — celles d'une prise en charge (billetterie, hôtellerie,
 * déplacement sur place, repas ; inscription, frais de visa à l'international, per diem ; puis les besoins ponctuels), ou,
 * pour tout autre parent, EXACTEMENT la liste d'avant. Une prise en charge ne propose ni le sponsoring (direct, indirect), ni
 * le consulting, ni le traiteur (les repas sont sa nature) ; une nature d'un poste existant reste lisible (`libelleNature`).
 * `avec` : la nature d'un poste PROPOSÉ (par l'IA, depuis un cahier des charges) que le menu ne propose pas — ajoutée en fin,
 * parmi les besoins ponctuels, pour que le formulaire la montre au lieu d'en choisir une autre en silence. Fonction PURE — testée.
 */
export function naturesProposees(parent: AdProParent, avec?: AdProItemKind | null): NatureProposee[] {
  const liste = naturesDuParent(parent);
  if (!avec || liste.some((n) => n.kind === avec)) return liste;
  return [...liste, {
    cle: avec, kind: avec, libelle: ITEM_KIND_LABELS[avec], option: ITEM_KIND_LABELS[avec], aide: null, preset: null, libellePoste: null,
    voie: voieParDefaut(avec), ponctuelle: true,
  }];
}

function naturesDuParent(parent: AdProParent): NatureProposee[] {
  if (!estParentPriseEnCharge(parent)) {
    return ITEM_KINDS.map((k) => ({
      cle: k, kind: k, libelle: ITEM_KIND_LABELS[k], option: ITEM_KIND_LABELS[k], aide: null, preset: null, libellePoste: null,
      voie: voieParDefaut(k), ponctuelle: false,
    }));
  }
  const nature = ([k, n]: readonly [AdProItemKind, NatureDePriseEnCharge], ponctuelle: boolean): NatureProposee => ({
    cle: k, kind: k, libelle: n.libelle, option: n.exemples ? `${n.libelle} (${n.exemples})` : n.libelle, aide: n.aide,
    preset: null, libellePoste: null, voie: voieParDefaut(k), ponctuelle,
  });
  const presets = ORDRE_PRESETS
    .filter((p) => !PRESETS_POSTE[p].internationale || parent === "CONGRESS_INTERNATIONAL")
    .map((p): NatureProposee => {
      const d = PRESETS_POSTE[p];
      return {
        cle: clePreset(p), kind: d.kind, libelle: d.libelle, option: d.libelle, aide: d.aide, preset: p, libellePoste: d.libelle,
        voie: d.voie ?? voieParDefaut(d.kind), ponctuelle: false,
      };
    });
  return [...NATURES_PEC_COURANTES.map((n) => nature(n, false)), ...presets, ...NATURES_PEC_PONCTUELLES.map((n) => nature(n, true))];
}

/** La nature d'un poste qu'on ajoute : la billetterie sur une prise en charge, le stand ailleurs (le formulaire d'avant). */
export const natureParDefaut = (parent: AdProParent): AdProItemKind => (estParentPriseEnCharge(parent) ? "TICKETING" : "STAND");

/** Un libellé plié pour être comparé : minuscules, sans accents, espaces resserrés. */
const plier = (s: string): string =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("fr").replace(/\s+/g, " ").trim();

/**
 * LE PRÉRÉGLAGE D'UN POSTE, RECONNU À SON LIBELLÉ — un poste de la nature du préréglage (« Autre ») dont le libellé commence
 * par celui du préréglage, mot entier (« Inscription au congrès SAHO 2026 », « Frais de visa — Schengen »), casse et accents
 * ignorés ; `null` sinon. Le libellé est la seule trace : `AdProItem` n'a pas de champ libre pour un marqueur. Fonction PURE.
 */
export function presetDuPoste(p: { kind: AdProItemKind | string; label: string | null | undefined }): PresetPoste | null {
  if (!p.label) return null;
  const l = plier(p.label);
  for (const cle of ORDRE_PRESETS) {
    const d = PRESETS_POSTE[cle];
    if (p.kind !== d.kind) continue;
    const debut = plier(d.libelle);
    if (l.startsWith(debut) && !/[a-z0-9]/.test(l.charAt(debut.length))) return cle;
  }
  return null;
}

/**
 * LE NOM D'UNE NATURE, DIT COMME LA DEMANDE LE DIT — sur une prise en charge, « Billetterie », « Hôtellerie », ou le
 * préréglage reconnu au libellé du poste (« Inscription au congrès ») ; ailleurs, le libellé de toujours (`ITEM_KIND_LABELS`).
 */
export function libelleNature(kind: AdProItemKind, parent?: AdProParent | null, libellePoste?: string | null): string {
  if (!estParentPriseEnCharge(parent)) return ITEM_KIND_LABELS[kind];
  const preset = presetDuPoste({ kind, label: libellePoste });
  return preset ? PRESETS_POSTE[preset].libelle : LIBELLE_PRISE_EN_CHARGE[kind] ?? ITEM_KIND_LABELS[kind];
}

/** L'entrée du menu qui correspond à un poste — son préréglage reconnu, sinon sa nature ; `null` si le menu ne la propose pas. */
export function natureProposeeDe(liste: readonly NatureProposee[], p: { kind: AdProItemKind; label?: string | null }): NatureProposee | null {
  const preset = presetDuPoste({ kind: p.kind, label: p.label });
  return (preset ? liste.find((n) => n.preset === preset) : undefined) ?? liste.find((n) => n.kind === p.kind && n.preset === null) ?? null;
}

/**
 * LA VOIE D'UN POSTE QU'ON AJOUTE — celle que le formulaire envoie (« par une agence » seulement pour une nature qui peut y
 * passer) ; ABSENTE, celle du préréglage reconnu sur une prise en charge (l'inscription au congrès : directe, sans BC), sinon
 * `null` — la règle d'avant. Lue par `addAdProItem` : un chemin qui n'envoie pas de voie (l'assistant, un fichier) garde la
 * règle du préréglage. Fonction PURE — testée.
 */
export function voieDuNouveauPoste(p: { saisie: string | null | undefined; kind: AdProItemKind; parent: string; label: string }): "AGENCE" | "DIRECT" | null {
  if (p.saisie === "AGENCE") return voieAgencePossible(p.kind) ? "AGENCE" : null;
  if (p.saisie === "DIRECT") return "DIRECT";
  if (p.saisie || !estParentPriseEnCharge(p.parent)) return null;
  const preset = presetDuPoste(p);
  return preset ? PRESETS_POSTE[preset].voie ?? null : null;
}

/**
 * LES TRACES DE L'ANCIEN DOSSIER DÉTAILLÉ d'une prise en charge (le circuit `CarePanel`) — devis, BC de prise en charge,
 * demande de chiffrage ouverte, postes de groupe, prestations chiffrées (montant, prix validé ou ligne de BC).
 */
export interface TracesDossierDetaille {
  devis: number;
  bc: number;
  chiffrageOuvert: boolean;
  postesDeGroupe: number;
  prestationsChiffrees: number;
}

const compte = (n: number, un: string, plusieurs: string): string => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * UNE RÉSERVATION FAITE DEUX FOIS (Direction, 06/12/2026) — l'ancien dossier détaillé encore actif peut déjà porter le billet
 * ou la chambre qu'un nouveau poste « Billetterie » ou « Hôtellerie » va réserver. L'ajout n'est pas refusé — il est DIT,
 * en nommant ce que le dossier porte encore. `null` : rien à dire. Fonction PURE — testée.
 */
export function avertissementDoubleReservation(kind: AdProItemKind, traces: TracesDossierDetaille | null): string | null {
  if (!traces || (kind !== "TICKETING" && kind !== "ACCOMMODATION")) return null;
  const actif = [
    traces.devis > 0 ? compte(traces.devis, "devis", "devis") : null,
    traces.bc > 0 ? compte(traces.bc, "BC de prise en charge", "BC de prise en charge") : null,
    traces.chiffrageOuvert ? "une demande de chiffrage ouverte" : null,
    traces.postesDeGroupe > 0 ? compte(traces.postesDeGroupe, "poste de groupe", "postes de groupe") : null,
    traces.prestationsChiffrees > 0 ? compte(traces.prestationsChiffrees, "prestation chiffrée", "prestations chiffrées") : null,
  ].filter((x): x is string => x !== null);
  if (actif.length === 0) return null;
  const quoi = kind === "TICKETING"
    ? "des billets y sont peut-être déjà commandés. Vérifiez-le avant de réserver par ce poste : un même billet ne doit pas être acheté deux fois."
    : "des nuitées y sont peut-être déjà commandées. Vérifiez-le avant de réserver par ce poste : une même chambre ne doit pas être réservée deux fois.";
  return `Attention — le dossier détaillé de cette prise en charge est encore actif (${actif.join(", ")}) : ${quoi}`;
}
