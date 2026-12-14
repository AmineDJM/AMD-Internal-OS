import { describe, expect, it } from "vitest";
import { coordonneesUtilisables, itineraireVers, lireJourCarte, phraseSansPosition, regrouperParEtablissement, tonDuGroupe, tonDuStatut, TUILES_CARTE, type EntreeCarte } from "./carte";

const e = (o: Partial<EntreeCarte>): EntreeCarte => ({ etablissementId: "e1", etablissement: "CHU Mustapha", lat: 36.76, lng: 3.05, numero: null, ligne: "Dr A", ton: "A_FAIRE", ...o });

describe("carte — lot 7 du plan CRM & délégués", () => {
  it("les fonds de carte sont ceux d'OpenStreetMap, avec la mention visible", () => {
    expect(TUILES_CARTE.url).toBe("https://tile.openstreetmap.org/{z}/{x}/{y}.png");
    expect(TUILES_CARTE.attribution).toContain("OpenStreetMap");
  });

  it("des coordonnées inutilisables ne font pas d'épingle : absentes, hors du globe, ou (0, 0)", () => {
    expect(coordonneesUtilisables(36.7, 3.0)).toBe(true);
    expect(coordonneesUtilisables(null, 3)).toBe(false);
    expect(coordonneesUtilisables(91, 3)).toBe(false);
    expect(coordonneesUtilisables(0, 0)).toBe(false);
    expect(coordonneesUtilisables(Number.NaN, 3)).toBe(false);
  });

  it("un établissement = une épingle, qui liste ses visites et garde le plus petit numéro", () => {
    const { points, sansPosition } = regrouperParEtablissement([
      e({ numero: 3, ligne: "3. Dr C", ton: "FAITE" }),
      e({ numero: 1, ligne: "1. Dr A", ton: "A_FAIRE" }),
      e({ etablissementId: "e2", etablissement: "Clinique El Biar", lat: 36.77, lng: 3.03, numero: 2, ligne: "2. Dr B", ton: "FAITE" }),
    ]);
    expect(sansPosition).toBe(0);
    expect(points.map((p) => p.numero)).toEqual([1, 2]);
    expect(points[0]).toMatchObject({ id: "e1", titre: "CHU Mustapha", lignes: ["3. Dr C", "1. Dr A"], ton: "A_FAIRE" });
    expect(points[0]!.itineraire).toBe(itineraireVers(36.76, 3.05));
  });

  it("un établissement sans position est compté, pas perdu", () => {
    const { points, sansPosition } = regrouperParEtablissement([e({}), e({ etablissementId: "e3", lat: null, lng: null }), e({ etablissementId: null })]);
    expect(points).toHaveLength(1);
    expect(sansPosition).toBe(2);
  });

  it("le ton d'un établissement : à faire s'il reste une visite, sinon faite, sinon pas eu lieu", () => {
    expect(tonDuGroupe(["FAITE", "A_FAIRE"])).toBe("A_FAIRE");
    expect(tonDuGroupe(["NON_TENUE", "FAITE"])).toBe("FAITE");
    expect(tonDuGroupe(["NON_TENUE"])).toBe("NON_TENUE");
    expect(tonDuGroupe(["PANEL"])).toBe("PANEL");
    expect(tonDuStatut("COMPLETED")).toBe("FAITE");
    expect(tonDuStatut("PLANNED")).toBe("A_FAIRE");
    expect(tonDuStatut("POSTPONED")).toBe("NON_TENUE");
  });

  it("la phrase de ce qui manque dit la raison et le remède ; rien quand tout y est", () => {
    expect(phraseSansPosition(0, "visite")).toBeNull();
    expect(phraseSansPosition(1, "visite")).toMatch(/^1 visite n'est pas sur la carte : l'établissement n'a pas encore de position/);
    expect(phraseSansPosition(3, "medecin")).toMatch(/^3 médecins ne sont pas sur la carte/);
  });

  it("le jour lu dans l'adresse ; à défaut, aujourd'hui", () => {
    const auj = new Date(2026, 11, 14, 15, 30);
    expect(lireJourCarte("2026-12-10", auj)).toEqual(new Date(2026, 11, 10));
    expect(lireJourCarte("2026-02-31", auj)).toEqual(new Date(2026, 11, 14));
    expect(lireJourCarte("n'importe", auj)).toEqual(new Date(2026, 11, 14));
    expect(lireJourCarte(undefined, auj)).toEqual(new Date(2026, 11, 14));
  });
});
