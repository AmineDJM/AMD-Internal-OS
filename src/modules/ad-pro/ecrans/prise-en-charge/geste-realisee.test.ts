import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Le bouton est un composant client branché sur l'action : ici, une marque suffit — on lit s'il est monté, ou non.
vi.mock("./marquer-realisee", () => ({
  BoutonMarquerRealisee: ({ requestId }: { requestId: string }) => React.createElement("button", { "data-bouton-realisee": requestId }, "Marquer réalisée"),
}));

import { lireSource } from "@/platform/source";
import { peutMarquerRealisee } from "../../domaine/prise-en-charge/fiches";
import { realisationSurLaFiche, refusRealisationPec, type CaseARegler } from "../../domaine/prise-en-charge/dossier-detaille";
import { gesteRealisee } from "./geste-realisee";

/**
 * « MARQUER RÉALISÉE » SUR LA FICHE (recette nationale du 20/12/2026, PN21) — la Direction Marketing cherchait le bouton
 * sur une prise en charge dont les ordres étaient autorisés mais pas encore réglés : la fiche ne disait RIEN (le geste
 * n'était monté que quand l'action l'accepterait), et sa phrase parlait d'« une fois l'événement passé », une règle de
 * date que l'action n'a jamais eue. Décision (20/12/2026) : aucune règle de date ; refusé alors que le geste revient à la
 * personne qui regarde, « À vous » dit POURQUOI — le motif même du serveur (`refusRealisationPec`), grisé, sans bouton.
 */

const CIBLE = { scope: "NATIONAL" as const, requestId: "pec-1" };
const rendu = (g: ReturnType<typeof gesteRealisee>) => renderToStaticMarkup(React.createElement(React.Fragment, null, g?.contenu));
const billet: CaseARegler = { libelle: "Billet", etat: "PAYEE", ligne: "Dr Bensalem" };
const inscription: CaseARegler = { libelle: "Inscription", etat: "PAIEMENT_DEMANDE", ligne: "Dr Bensalem" };
const regard = (roles: string[], id = "u-regard") => peutMarquerRealisee({ id, roles }, { requesterId: "u-demandeur" });
const sur = (o: { roles: string[]; cases: CaseARegler[]; requestStatus?: string; envoi?: boolean }) => realisationSurLaFiche({
  tableau: true, dossierActif: true, requestStatus: o.requestStatus ?? "APPROVED", peutMarquer: regard(o.roles),
  envoyeeAuxFinances: o.envoi ?? false, postes: [], cases: o.cases,
});

describe("« À vous » — marquer réalisée, ou pourquoi pas encore", () => {
  it("la Direction Marketing, une case en paiement demandé : pas de bouton, le motif du serveur — « paiement demandé »", () => {
    const r = sur({ roles: ["PRODUCT_MANAGER"], cases: [billet, inscription] });
    const motif = refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: true, postes: [], tableau: [billet, inscription] });
    expect(r).toEqual({ peut: false, motif });
    expect(motif).toContain("paiement demandé");
    const g = gesteRealisee(r, CIBLE)!;
    expect(g.cle).toBe("realisee");
    const html = rendu(g);
    expect(html).not.toContain("data-bouton-realisee");
    expect(html).not.toContain("<button");
    expect(html).toContain("text-muted-foreground");
    expect(html).toContain("paiement demandé");
  });

  it("la Direction (vue globale, ni demandeur ni Direction Marketing) : rien — ni bouton, ni motif", () => {
    expect(sur({ roles: ["DIRECTION"], cases: [billet, inscription] })).toBeNull();
    expect(sur({ roles: ["DIRECTION"], cases: [billet] })).toBeNull();
    expect(gesteRealisee(null, CIBLE)).toBeNull();
  });

  it("chaque case payée : le bouton, et une phrase sans règle de date", () => {
    const r = sur({ roles: ["PRODUCT_MANAGER"], cases: [billet, { ...inscription, etat: "PAYEE" }] });
    expect(r).toEqual({ peut: true, phrase: "Chaque case du tableau est payée ou refusée : la prise en charge peut se clore." });
    expect(rendu(gesteRealisee(r, CIBLE))).toContain('data-bouton-realisee="pec-1"');
  });

  it("le demandeur lit la même règle ; une demande non validée, ou un dossier d'avant sans tableau, ne dit rien ici", () => {
    expect(peutMarquerRealisee({ id: "u-demandeur", roles: ["MEDICAL_DELEGATE"] }, { requesterId: "u-demandeur" })).toBe(true);
    expect(sur({ roles: ["PRODUCT_MANAGER"], cases: [inscription], requestStatus: "PENDING" })).toBeNull();
    expect(realisationSurLaFiche({ tableau: false, dossierActif: true, requestStatus: "APPROVED", peutMarquer: true, envoyeeAuxFinances: false, postes: [], cases: null })).toBeNull();
  });

  it("aucune phrase de la fiche ne parle plus d'« une fois l'événement passé »", () => {
    for (const f of ["src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx", "src/modules/ad-pro/domaine/prise-en-charge/dossier-detaille.ts"]) {
      const code = lireSource(f).split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
      expect(code, f).not.toMatch(/une fois l'événement passé/i);
    }
  });
});
