import { describe, expect, it } from "vitest";
import { budgetDesPostesAccordes, noteBudgetDesPostes } from "./budget-demande";

describe("le budget d'une demande = la somme des postes accordés (Direction, 06/12/2026)", () => {
  it("seuls les postes ACCORDÉS comptent, à leur montant accordé — chaque accord s'ajoute", () => {
    const postes = [
      { status: "APPROVED", amountGranted: 400_000 },
      { status: "APPROVED", amountGranted: 150_000 },
      { status: "PENDING", amountGranted: null },
      { status: "DRAFT", amountGranted: null },
      { status: "REJECTED", amountGranted: 90_000 },
      { status: "REVISION", amountGranted: 70_000 },
      // Le matériel du stock : accordé, sans montant — il ne pèse rien.
      { status: "APPROVED", amountGranted: null },
    ];
    expect(budgetDesPostesAccordes(postes)).toEqual({ total: 550_000, postes: 2 });
    expect(budgetDesPostesAccordes([...postes, { status: "APPROVED", amountGranted: 50_000 }])).toEqual({ total: 600_000, postes: 3 });
    expect(budgetDesPostesAccordes([])).toEqual({ total: 0, postes: 0 });
  });

  it("la note dit ce qui fait le chiffre", () => {
    expect(noteBudgetDesPostes(0)).toBe("aucun poste accordé pour l'instant");
    expect(noteBudgetDesPostes(1)).toBe("somme de 1 poste accordé");
    expect(noteBudgetDesPostes(3)).toBe("somme de 3 postes accordés");
  });
});
