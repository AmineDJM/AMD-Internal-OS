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

/** La note sous le chiffre : ce qui le fait. */
export function noteBudgetDesPostes(n: number): string {
  return n === 0 ? "aucun poste accordé pour l'instant" : `somme de ${n} poste${n > 1 ? "s" : ""} accordé${n > 1 ? "s" : ""}`;
}
