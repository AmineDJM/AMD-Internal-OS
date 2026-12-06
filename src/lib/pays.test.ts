import { describe, expect, it } from "vitest";
import { PAYS, optionsPays, paysCanonique } from "./pays";

describe("pays — le menu déroulant des pays", () => {
  it("une liste complète, sans doublon, triée à la française", () => {
    expect(PAYS.length).toBeGreaterThanOrEqual(195);
    expect(new Set(PAYS).size).toBe(PAYS.length);
    for (const p of ["Algérie", "France", "Tunisie", "Maroc", "Espagne", "États-Unis", "Émirats arabes unis", "Turquie", "Inde", "Chine"]) {
      expect(PAYS).toContain(p);
    }
    // « Égypte » se range avec les E, pas après « Zimbabwe ».
    expect(PAYS.indexOf("Égypte")).toBeLessThan(PAYS.indexOf("Espagne"));
    expect(PAYS[PAYS.length - 1]).toBe("Zimbabwe");
  });

  it("une saisie retrouve sa forme officielle, sans accents ni casse", () => {
    expect(paysCanonique("france")).toBe("France");
    expect(paysCanonique("  algerie ")).toBe("Algérie");
    expect(paysCanonique("etats unis")).toBe("États-Unis");
    expect(paysCanonique("")).toBeNull();
    expect(paysCanonique(null)).toBeNull();
    // Inconnue : rendue telle quelle, jamais effacée.
    expect(paysCanonique("USA")).toBe("USA");
  });

  it("une valeur déjà enregistrée hors liste reste un choix du menu — sinon l'enregistrement suivant l'effacerait", () => {
    const sans = optionsPays();
    expect(sans.map((o) => o.value)).toEqual([...PAYS]);
    const avecInconnue = optionsPays("USA");
    expect(avecInconnue[0]).toEqual({ value: "USA", label: "USA" });
    expect(avecInconnue).toHaveLength(PAYS.length + 1);
    // Connue (même mal écrite) : pas de doublon, la forme officielle est déjà dans la liste.
    expect(optionsPays("france")).toHaveLength(PAYS.length);
  });
});
