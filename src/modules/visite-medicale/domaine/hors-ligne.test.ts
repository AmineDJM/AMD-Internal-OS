import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CACHE_JOURNEE_HORS_LIGNE, COPIE_HORS_LIGNE_MAX_JOURS, copieEncoreValable, phraseCopieHorsLigne } from "./hors-ligne";

/** « MA JOURNÉE » HORS LIGNE (lot 5) — la copie vit 7 jours au plus, et le bandeau dit de quand elle date. */
const JOUR = 86_400_000;
const MAINTENANT = new Date(2026, 11, 14, 10, 0).getTime();

describe("copieEncoreValable", () => {
  it("7 jours au plus — décision du Super Admin du 14/12/2026", () => {
    expect(COPIE_HORS_LIGNE_MAX_JOURS).toBe(7);
    expect(copieEncoreValable(MAINTENANT - 60_000, MAINTENANT)).toBe(true);
    expect(copieEncoreValable(MAINTENANT - 7 * JOUR, MAINTENANT)).toBe(true);
    expect(copieEncoreValable(MAINTENANT - 7 * JOUR - 1, MAINTENANT)).toBe(false);
  });

  it("une date future ou illisible n'est pas une copie valable", () => {
    expect(copieEncoreValable(MAINTENANT + 60_000, MAINTENANT)).toBe(false);
    expect(copieEncoreValable(Number.NaN, MAINTENANT)).toBe(false);
  });
});

describe("phraseCopieHorsLigne", () => {
  it("dit le jour et l'heure de la copie, à l'heure du téléphone", () => {
    expect(phraseCopieHorsLigne(new Date(2026, 11, 3, 9, 5))).toBe("Hors ligne — données du 03/12 à 09:05");
  });
});

describe("le service worker recopie les mêmes règles", () => {
  // `public/sw.js` est du JavaScript servi tel quel : il ne peut pas importer ce module. Il recopie donc le nom du cache
  // et l'âge maximal — ce test refuse qu'ils divergent.
  const sw = readFileSync("public/sw.js", "utf8");
  it("même nom de cache, même âge maximal", () => {
    expect(sw).toContain(`const CACHE_JOURNEE = "${CACHE_JOURNEE_HORS_LIGNE}";`);
    expect(sw).toMatch(new RegExp(`const COPIE_MAX_JOURS = ${COPIE_HORS_LIGNE_MAX_JOURS};`));
  });
  it("la copie s'efface en passant par /login (déconnexion, session expirée, autre personne)", () => {
    expect(sw).toMatch(/url\.pathname === "\/login"[\s\S]{0,200}caches\.delete\(CACHE_JOURNEE\)/);
  });
});
