/**
 * LE BUDGET D'UNE DEMANDE (Direction, 06/12/2026) — « dans Montants et budget, on ne garde que le budget : c'est la somme
 * des postes ; chaque fois qu'un poste est accordé (validé), il s'ajoute ». Les autres cases (demandé, suggéré, affecté aux
 * postes, accordé, enveloppe, reste à affecter) ne s'affichent plus.
 *
 * Les postes ACCORDÉS seuls, à leur montant accordé ; le matériel du stock n'a pas de montant. Fonction PURE — testée.
 */
export function budgetDesPostesAccordes(
  postes: readonly { status: string; amountGranted: number | null }[],
): { total: number; postes: number } {
  const accordes = postes.filter((p) => p.status === "APPROVED" && p.amountGranted != null);
  return { total: accordes.reduce((s, p) => s + (p.amountGranted ?? 0), 0), postes: accordes.length };
}

/**
 * LE BUDGET D'UN POSTE DONT LE PAIEMENT EST DEMANDÉ NE SE CHANGE PLUS DEPUIS SA FICHE (audit budget Ad & Pro, 08/12/2026) :
 * l'ordre de dépense porte la catégorie lue à sa naissance et l'écriture des Finances la recopie au règlement. Le changement
 * se fait là où l'ordre et son écriture suivent la catégorie — Budget Marketing › Dépenses.
 */
export const REFUS_BUDGET_APRES_PAIEMENT =
  "Le paiement de ce poste est déjà demandé (ordre de dépense émis) : son budget ne se change plus depuis la fiche — "
  + "dans Budget Marketing › Dépenses, « Changer de budget » le change avec l'ordre de dépense et son règlement.";

/** Le poste a changé entre la lecture et l'écriture du budget (paiement demandé, décision revue). */
export const REFUS_BUDGET_POSTE_CHANGE = "Ce poste vient de changer (paiement demandé, ou décision revue) : rouvrez la fiche.";

/** La note sous le chiffre : ce qui le fait. */
export function noteBudgetDesPostes(n: number): string {
  return n === 0 ? "aucun poste accordé pour l'instant" : `somme de ${n} poste${n > 1 ? "s" : ""} accordé${n > 1 ? "s" : ""}`;
}
