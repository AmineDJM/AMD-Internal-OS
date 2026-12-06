import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { formatDate } from "@/lib/utils";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES DATES SE LISENT À L'HEURE D'ALGER — au serveur comme au navigateur (recette du 06/12/2026, défaut R10).
 *
 * Entre 00 h et 01 h à Alger, le serveur (UTC) écrivait « le 5 déc. » et le navigateur « le 6 déc. » : 39 erreurs React
 * #418 (rendu serveur ≠ rendu navigateur) sur les pages d'achat des prises en charge, du chiffrage, des devis et de
 * l'exécution du matériel promotionnel, du centre. `formatDate` (@/lib/utils) porte le fuseau de la société : ces écrans
 * l'emploient désormais. Ce banc est un cliquet sur les fichiers corrigés — une date réécrite sans fuseau le fait tomber.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const CORRIGES = [
  "src/modules/ad-pro/ecrans/prise-en-charge/achats-tableau.tsx",
  "src/modules/ad-pro/ecrans/prise-en-charge/achats-fil.tsx",
  "src/modules/ad-pro/ecrans/prise-en-charge/page-chiffrer.tsx",
  "src/modules/ad-pro/ecrans/visa-centre-banniere.tsx",
  "src/app/(app)/promo-material/[id]/quotes-card.tsx",
  "src/app/(app)/promo-material/[id]/execution-card.tsx",
  "src/lib/queries/centre-contexte.ts",
  "src/modules/finances/infra/requetes/contexte-decision.ts",
];

describe("les dates à l'heure d'Alger (recette 06/12/2026, R10)", () => {
  it("00 h 40 à Alger le 6 décembre, c'est le 6 — pas le 5 de l'heure UTC du serveur", () => {
    const apresMinuit = new Date("2026-12-05T23:40:00Z");
    expect(formatDate(apresMinuit, { day: "numeric", month: "short" })).toBe("6 déc.");
    expect(formatDate(apresMinuit, { day: "2-digit", month: "2-digit", year: "numeric" })).toBe("06/12/2026");
  });

  it.each(CORRIGES)("%s — aucune date formatée sans le fuseau de la société", (fichier) => {
    const src = readFileSync(fichier, "utf8");
    expect(src, "toLocaleDateString / toLocaleTimeString lisent le fuseau de la machine").not.toMatch(/\.toLocale(Date|Time)String\(/);
    // `toLocaleString` reste permis pour les NOMBRES ; une date (jour, mois, heure) passe par `formatDate`.
    expect(src).not.toMatch(/\.toLocaleString\("fr-FR", \{[^}]*\b(day|month|hour)\b/);
  });
});
