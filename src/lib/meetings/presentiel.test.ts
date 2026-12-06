import { describe, expect, it } from "vitest";
import { estEnPresentiel, formatAEnregistrer } from "./presentiel";

describe("en ligne ou en présentiel — le lien décide (recette 06/12)", () => {
  it("à l'écriture : « En ligne » SANS lien utilisable s'enregistre en présentiel, jamais en visio sans salle", () => {
    expect(formatAEnregistrer({ presentiel: false, lien: null })).toEqual({ inPerson: true, meetLink: null });
    expect(formatAEnregistrer({ presentiel: false, lien: "https://meet.google.com/abc" })).toEqual({ inPerson: false, meetLink: "https://meet.google.com/abc" });
  });

  it("« Présentiel » déclaré écarte le lien, même fourni (un formulaire se forge)", () => {
    expect(formatAEnregistrer({ presentiel: true, lien: "https://meet.google.com/abc" })).toEqual({ inPerson: true, meetLink: null });
  });

  it("un APPEL reste en ligne, même sans lien : sa salle existe", () => {
    expect(formatAEnregistrer({ presentiel: false, lien: null, kind: "CALL" })).toEqual({ inPerson: false, meetLink: null });
    expect(estEnPresentiel({ inPerson: false, meetLink: null, kind: "CALL" })).toBe(false);
  });

  it("à la lecture : une ligne d'AVANT le correctif (« en ligne » sans lien) se lit en présentiel, sans migration", () => {
    expect(estEnPresentiel({ inPerson: false, meetLink: null, kind: "MEETING" })).toBe(true);
    expect(estEnPresentiel({ inPerson: false, meetLink: "   " })).toBe(true);
    expect(estEnPresentiel({ inPerson: false, meetLink: "https://teams.microsoft.com/l/x" })).toBe(false);
    expect(estEnPresentiel({ inPerson: true, meetLink: null })).toBe(true);
  });
});
