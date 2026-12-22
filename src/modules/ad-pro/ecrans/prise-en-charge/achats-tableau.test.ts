import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU DES BC D'UNE PRISE EN CHARGE — LE BC EN CRÉATION SE DIT (recette 03/12/2026, BC 058/DG/2026).
 *
 * « Lancer les achats » compose le BC DANS l'action (6,7 s en production le 01/12) ; pendant ce temps, la dernière ligne du
 * tableau annonçait encore « Se créera au prochain « Lancer les achats » », et l'on rechargeait la page pour voir le BC.
 * Les mots sont la règle pure (`ligneDuProchainBc`, `bcEnCreation`, testées dans `domaine/prise-en-charge/achats.test.ts`) ;
 * ce banc tient le POINT D'APPEL, qu'un test de la règle ne voit pas : l'état « en création » est celui du geste « lancer »
 * (tenu par `useKeyedAction` jusqu'à l'arrivée des nouvelles données), et la dernière ligne du tableau lit la règle.
 * Le code est lu commentaires retirés.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const SRC = readFileSync(join(process.cwd(), "src/modules/ad-pro/ecrans/prise-en-charge/achats-tableau.tsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

describe("le tableau des BC d'une prise en charge — le BC en création se dit (recette 03/12/2026)", () => {
  it("l'état « en création » est celui du geste « lancer » — et cesse dès qu'il revient : il rend un BROUILLON, que l'écran ouvre (PN12)", () => {
    expect(SRC).toContain('const creation = busy === "lancer" && !sansBc ? bcEnCreation(prochainNumero) : null;');
    // Recette du 20/12/2026 (PN12) : le lancement ne numérote plus — il prépare le brouillon, ouvert aussitôt ; le BC naît à sa confirmation.
    expect(SRC).toMatch(/setSansBc\(true\);\s+if \(r\.ok && r\.id\) setBrouillon\(r\.id\);/);
    expect(SRC).toContain("<ApercuBrouillonBcPec brouillonId={brouillon}");
  });

  it("la dernière ligne du tableau lit la règle — aucune phrase « Se créera » n'est plus écrite à la main", () => {
    expect(SRC).toContain("ligneDuProchainBc({ postes: vue.prochainBc.postes, total: dzd(vue.prochainBc.total), enCreation: creation !== null })");
    expect(SRC).not.toMatch(/Se créera/);
  });
});
