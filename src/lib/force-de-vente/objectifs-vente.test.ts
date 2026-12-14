import { describe, expect, it } from "vitest";
import { atteinte, cleMois, lireCibleDzd, lireMoisObjectif, moisVoisin, phraseFraicheurVentes, realiseParDelegue } from "./objectifs-vente";

describe("objectifs de vente — lot 8 du plan CRM & délégués", () => {
  it("la vente d'un établissement partagé se divise à parts égales ; le total ne dépasse jamais la vente réelle", () => {
    const couverture = new Map([["chu", ["a", "b"]], ["clinique", ["a"]], ["orphelin", []]]);
    const r = realiseParDelegue([
      { institutionId: "chu", valeur: 1000 },
      { institutionId: "clinique", valeur: 300 },
      { institutionId: "orphelin", valeur: 999 },
      { institutionId: "inconnu", valeur: 50 },
    ], couverture);
    expect(r.get("a")).toBe(800);
    expect(r.get("b")).toBe(500);
    expect([...r.values()].reduce((s, n) => s + n, 0)).toBe(1300);
  });

  it("un délégué cité deux fois sur un même établissement ne compte qu'une fois", () => {
    expect(realiseParDelegue([{ institutionId: "e", valeur: 90 }], new Map([["e", ["a", "a", "b"]]])).get("a")).toBe(45);
  });

  it("une cible se saisit comme on l'écrit ; ce qui n'est pas un montant est refusé", () => {
    expect(lireCibleDzd("1 200 000")).toBe(1_200_000);
    expect(lireCibleDzd("1 200 000 DZD")).toBe(1_200_000);
    expect(lireCibleDzd("1.200.000")).toBe(1_200_000);
    expect(lireCibleDzd("1 200 000,50")).toBe(1_200_000.5);
    expect(lireCibleDzd("0")).toBe(0);
    expect(lireCibleDzd("")).toBeNull();
    expect(lireCibleDzd("-5")).toBeNull();
    expect(lireCibleDzd("deux millions")).toBeNull();
    expect(lireCibleDzd("1".repeat(14))).toBeNull();
  });

  it("le mois lu dans l'adresse ; à défaut, le mois courant ; les voisins passent l'année", () => {
    const now = new Date(2026, 11, 14);
    expect(lireMoisObjectif("2026-11", now)).toEqual({ annee: 2026, mois: 11 });
    expect(lireMoisObjectif("2026-13", now)).toEqual({ annee: 2026, mois: 12 });
    expect(lireMoisObjectif(undefined, now)).toEqual({ annee: 2026, mois: 12 });
    expect(cleMois(moisVoisin({ annee: 2026, mois: 12 }, 1))).toBe("2027-01");
    expect(cleMois(moisVoisin({ annee: 2026, mois: 1 }, -1))).toBe("2025-12");
  });

  it("l'atteinte : un pourcentage seulement s'il y a une cible", () => {
    expect(atteinte(750, 1000)).toEqual({ pct: 75, atteint: false });
    expect(atteinte(1200, 1000)).toEqual({ pct: 120, atteint: true });
    expect(atteinte(500, null)).toEqual({ pct: null, atteint: false });
    expect(atteinte(500, 0)).toEqual({ pct: null, atteint: false });
  });

  it("la fraîcheur des ventes dit pourquoi le réalisé peut être à zéro", () => {
    const dec = { annee: 2026, mois: 12 };
    expect(phraseFraicheurVentes(null, dec)).toMatch(/^Aucune vente PCH importée/);
    expect(phraseFraicheurVentes("2026-11", dec)).toBe("Ventes importées jusqu'à novembre 2026 : ce mois-ci n'est pas encore importé.");
    expect(phraseFraicheurVentes("2026-12", dec)).toBe("Ventes importées jusqu'à décembre 2026.");
  });
});
