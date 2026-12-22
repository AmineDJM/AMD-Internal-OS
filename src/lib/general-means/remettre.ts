/**
 * L'ORDRE D'UNE REMISE DE CAISSE D'AVANCE — une seule rédaction (§118.176, §118.202).
 *
 * La remise mensuelle ET la rallonge accordée quittent la banque de la même façon : elles naissent
 * avec leur ORDRE DE DÉPENSE. LA VOIE DIRECTE (Finances, 22/12/2026) : ni centre de paiement, ni bon de
 * remise exigé — l'ordre naît payable (`voieDirecte`) ; saisi par les Finances, il est versé dans le même
 * geste, sinon il attend dans leurs « Paiements à faire ». La remise rejoint le fond une fois versée et
 * reçue ; la rallonge, dès son accord (Direction, 06/12/2026 — `remise-centre.ts`). Ce module ne porte que
 * la RÉDACTION de l'ordre (libellé, bénéficiaire, entité, notes) ; les écritures restent dans le corps de
 * chaque action, où la dérivation des contrats les lit (§118.137 : partager la rédaction, jamais
 * l'écriture). Module PUR.
 */
export interface DemandeRemise {
  departement: { name: string; companyId: string | null };
  periode: string;
  amount: number;
  holderName: string | null;
  createdById: string;
  nature: "REMISE" | "RALLONGE";
  /**
   * LE BON DE REMISE — FACULTATIF depuis la voie directe (Finances, 22/12/2026). Joint au geste, il est rangé sur l'ordre
   * comme pièce de son dossier ; absent, rien n'attend : l'ordre est payable dès sa naissance.
   */
  bonDeRemise?: File | null;
  /**
   * LES FINANCES LA VERSENT DANS LE MÊME GESTE — la personne qui saisit tient « Payer » (Banque & paiements) : il n'y a
   * rien à leur annoncer. Faux : l'ordre arrive dans leurs « Paiements à faire », et elles en sont prévenues.
   */
  verseeAussitot?: boolean;
}

/**
 * LE LIBELLÉ QUI DIT « RALLONGE » — écrit ici, relu par `estUneRallonge`. La règle de la rallonge (comptée dans la caisse
 * dès son accord, Direction 06/12/2026, `remise-centre.ts`) se lit sur l'ordre de la remise : c'est ce qui est en base,
 * pour les rallonges d'hier comme pour celles de demain, sans migration.
 */
export const LIBELLE_ORDRE_RALLONGE = "Rallonge de caisse d'avance";

export function ordreDeRemise(d: DemandeRemise) {
  const libelle = d.nature === "RALLONGE" ? LIBELLE_ORDRE_RALLONGE : "Caisse d'avance";
  return {
    label: `${libelle} — ${d.departement.name} (${d.periode})`,
    amount: d.amount,
    category: "AUTRE" as const,
    beneficiary: d.holderName ?? "Caisse d'avance",
    requestedById: d.createdById,
    companyId: d.departement.companyId,
    justificatif: d.bonDeRemise && d.bonDeRemise.size > 0 ? { fichier: d.bonDeRemise, nature: "CASH_VOUCHER" as const } : undefined,
    voieDirecte: { annoncerAuxFinances: !d.verseeAussitot },
    notes: `${d.nature === "RALLONGE" ? "Rallonge" : "Remise"} en caisse d'avance${d.holderName ? ` à ${d.holderName}` : ""} — ${d.departement.name}, ${d.periode}. Un achat payé sur la caisse s'impute ensuite à son budget : la remise elle-même ne se classe pas.`,
  };
}

/**
 * CETTE REMISE EST-ELLE UNE RALLONGE ? — lu sur l'ordre qu'elle porte (`PettyCashAllotment.expenseOrder`).
 *
 * LE LIEN D'ABORD, LE LIBELLÉ ENSUITE : c'est le lien `expenseOrderId` qui fait de l'ordre celui d'une remise ; son libellé
 * ne fait que dire laquelle des deux natures `ordreDeRemise` a rédigée. Ce libellé n'est tapé par personne et ne se
 * retouche pas — le dossier compagnon de l'ordre ne se corrige pas (`refusDeCorrection`), seul chemin qui réécrit un
 * libellé d'ordre. Sans ordre (remise d'avant le centre, ordre effacé) : pas de rallonge reconnue, la règle de la remise
 * s'applique.
 */
export function estUneRallonge(ordre: { label: string } | null | undefined): boolean {
  return Boolean(ordre?.label.startsWith(LIBELLE_ORDRE_RALLONGE));
}

/**
 * LA DÉTENTRICE DÉMARRE SA CAISSE (Super Admin, 07/12/2026 : « Radia ne peut pas solder la caisse et en démarrer une
 * nouvelle »). La personne que le réglage mensuel désigne, et elle seule, démarre la caisse suivante POUR ELLE-MÊME, une fois
 * l'ancienne soldée — au plus le montant mensuel (au-delà, c'est une rallonge). Sa remise suit la voie directe (Finances,
 * 22/12/2026) : sans bon exigé ni centre, elle arrive aux Finances, qui la paient, et elle en confirme la réception.
 * Rend le refus à dire, ou `null`. Les RH et l'administration remettent comme avant (`canAllot`).
 */
export function refusDemarrageParLaDetentrice(f: {
  userId: string;
  plan: { holderId: string | null; isActive: boolean; monthlyAmount: number } | null;
  /** Les remises encore ouvertes du département (en main, à confirmer, ou en route vers le centre). */
  remisesOuvertes: number;
  montant: number;
}): string | null {
  if (!f.plan || f.plan.holderId !== f.userId) return REFUS_REMISE_RESERVEE;
  if (!f.plan.isActive) return "Le réglage mensuel de la caisse est suspendu : les RH le réactivent, ou remettent la somme.";
  if (f.plan.monthlyAmount <= 0) return "Le réglage mensuel n'a pas de montant : les RH le fixent, ou remettent la somme.";
  if (f.remisesOuvertes > 0) return "Soldez d'abord la caisse en cours : la nouvelle démarre quand l'ancienne est arrêtée — ou une remise est déjà en route.";
  if (!(f.montant > 0)) return "Indiquez la somme de la nouvelle caisse.";
  if (f.montant > f.plan.monthlyAmount) {
    return `Au plus ${f.plan.monthlyAmount.toLocaleString("fr-FR")} DZD, le montant mensuel — au-delà, demandez une rallonge.`;
  }
  return null;
}

/** Le refus de toujours, quand la personne n'est ni de l'administration ni la détentrice désignée. */
export const REFUS_REMISE_RESERVEE = "Remettre une caisse d'avance est réservé à l'administration — ou à la personne que le réglage mensuel désigne, pour démarrer sa caisse.";
