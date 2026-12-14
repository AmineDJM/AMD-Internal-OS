import { describe, expect, it } from "vitest";
import {
  POSITION_CONSERVATION_MOIS, distanceMetres, limiteConservation, lirePointage, lirePosition, phrasePointage, proposeCoordonnees,
} from "./pointage";

/** LE POINTAGE À LA VISITE (lot 6) — distance, phrase du superviseur, proposition de coordonnées, conservation. */
const MAINTENANT = new Date("2026-12-14T10:00:00Z");
const CHU_MUSTAPHA = { lat: 36.7601, lng: 3.0525 };

describe("lirePosition", () => {
  it("lit une position valide, avec sa précision et son heure", () => {
    expect(lirePosition({ lat: "36.76", lng: "3.05", precision: "25", le: "2026-12-14T09:58:00Z" }, MAINTENANT))
      .toEqual({ lat: 36.76, lng: 3.05, precisionM: 25, le: new Date("2026-12-14T09:58:00Z") });
  });
  it("sans position, ou une position absurde : null — jamais une erreur pour le délégué", () => {
    expect(lirePosition({}, MAINTENANT)).toBeNull();
    expect(lirePosition({ lat: "abc", lng: "3" }, MAINTENANT)).toBeNull();
    expect(lirePosition({ lat: "95", lng: "3" }, MAINTENANT)).toBeNull();
    expect(lirePosition({ lat: "0", lng: "0" }, MAINTENANT)).toBeNull();
  });
  it("une heure future ou illisible devient l'heure de réception ; une heure passée (saisie hors ligne) est gardée", () => {
    expect(lirePosition({ lat: "36.7", lng: "3.0", le: "2027-01-01T00:00:00Z" }, MAINTENANT)?.le).toEqual(MAINTENANT);
    expect(lirePosition({ lat: "36.7", lng: "3.0", le: "pas une date" }, MAINTENANT)?.le).toEqual(MAINTENANT);
    expect(lirePosition({ lat: "36.7", lng: "3.0", le: "2026-12-13T16:00:00Z" }, MAINTENANT)?.le).toEqual(new Date("2026-12-13T16:00:00Z"));
  });
});

describe("distanceMetres", () => {
  it("Alger → Oran, environ 350 km à vol d'oiseau", () => {
    const d = distanceMetres({ lat: 36.7538, lng: 3.0588 }, { lat: 35.6971, lng: -0.6308 });
    expect(d).toBeGreaterThan(340_000);
    expect(d).toBeLessThan(360_000);
  });
  it("le même point : 0", () => {
    expect(distanceMetres(CHU_MUSTAPHA, CHU_MUSTAPHA)).toBe(0);
  });
});

describe("lirePointage / phrasePointage — ce que voit le superviseur", () => {
  it("sur place : quelques dizaines de mètres", () => {
    const l = lirePointage({ lat: 36.7605, lng: 3.0525 }, CHU_MUSTAPHA);
    expect(l.sorte).toBe("DISTANCE");
    expect(phrasePointage(l)).toBe("à 40 m de l'établissement");
  });
  it("loin : en kilomètres", () => {
    expect(phrasePointage({ sorte: "DISTANCE", metres: 2_340 })).toBe("à 2,3 km de l'établissement");
    expect(phrasePointage({ sorte: "DISTANCE", metres: 14_200 })).toBe("à 14 km de l'établissement");
    expect(phrasePointage({ sorte: "DISTANCE", metres: 3 })).toBe("à 10 m de l'établissement");
  });
  it("sans position, ou un établissement sans coordonnées : dit tel quel", () => {
    expect(phrasePointage(lirePointage({ lat: null, lng: null }, CHU_MUSTAPHA))).toBe("sans position");
    expect(phrasePointage(lirePointage({ lat: 36.7, lng: 3.0 }, { lat: null, lng: null }))).toBe("position prise — l'établissement n'a pas encore de coordonnées");
    expect(phrasePointage(lirePointage({ lat: 36.7, lng: 3.0 }, null))).toBe("position prise — l'établissement n'a pas encore de coordonnées");
  });
});

describe("proposeCoordonnees — le premier pointage propose, le superviseur valide", () => {
  const precise = { lat: 36.76, lng: 3.05, precisionM: 30, le: MAINTENANT };
  const sansCoord = { lat: null, lng: null, propositionLat: null };
  it("un établissement sans coordonnées ni proposition, un pointage précis : propose", () => {
    expect(proposeCoordonnees(precise, sansCoord)).toBe(true);
  });
  it("ne propose pas : déjà des coordonnées, une proposition qui attend, un pointage imprécis ou absent", () => {
    expect(proposeCoordonnees(precise, { lat: 36.7, lng: 3.0, propositionLat: null })).toBe(false);
    expect(proposeCoordonnees(precise, { ...sansCoord, propositionLat: 36.7 })).toBe(false);
    expect(proposeCoordonnees({ ...precise, precisionM: 900 }, sansCoord)).toBe(false);
    expect(proposeCoordonnees({ ...precise, precisionM: null }, sansCoord)).toBe(false);
    expect(proposeCoordonnees(null, sansCoord)).toBe(false);
    expect(proposeCoordonnees(precise, null)).toBe(false);
  });
});

describe("limiteConservation — 12 mois", () => {
  it("décision du Super Admin du 14/12/2026", () => {
    expect(POSITION_CONSERVATION_MOIS).toBe(12);
    expect(limiteConservation(MAINTENANT).toISOString().slice(0, 10)).toBe("2025-12-14");
  });
});
