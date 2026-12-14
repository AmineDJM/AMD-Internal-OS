import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement("a", { href, ...rest }, children),
}));

import { lienLigneCentreAdPro } from "@/lib/chemins/ad-pro";
import { lireSource } from "@/platform/source";
import { gestesDesPostes } from "./fiche-gestes";
import type { DroitsDesPostes } from "./postes/resume-poste";

/**
 * LA PORTE DU DG DANS « À VOUS » (recette Ad & Pro du 14/12/2026) — sur une prise en charge en tableau, « Voir le total à
 * valider » menait à `#porte-dg` : la carte de la porte vit au-dessus des postes, que le tableau remplace — elle n'est pas sur
 * la fiche. Le geste y mène désormais à la ligne de la demande au centre Ad & Pro, où le DG statue (le lien de son avis,
 * `lienLigneCentreAdPro`). Les fiches qui montent la carte (sponsoring, événement, autre demande) gardent l'ancre.
 */

type EtatPorte = "EN_ATTENTE" | "A_REVOIR" | "VALIDEE" | "NON_REQUISE";
const droits = (etat: EtatPorte, peutStatuer = true) => ({
  canEdit: false, canAllocate: false, canViserBC: false, canIssueOrder: false, fige: false, decided: true,
  contexte: {
    validation: null, secondTempsParOperations: false, userId: "dg", superAdmin: false, infoMed: false, suiviSimple: false,
    porteDg: { etat, phrase: "Total de 1 200 000 DZD, au-dessus du seuil : la validation du Directeur Général est requise.", total: 1_200_000, seuil: 1_000_000, note: null, peutStatuer },
  },
}) as unknown as DroitsDesPostes;

const LIGNE = lienLigneCentreAdPro("pec-1");
const porte = (d: DroitsDesPostes, auCentre: string | null = null) => gestesDesPostes([], d, auCentre).gestes.find((g) => g.cle === "porte-dg") ?? null;
const rendu = (g: ReturnType<typeof porte>) => renderToStaticMarkup(React.createElement(React.Fragment, null, g?.contenu));

describe("« À vous » — la porte du DG mène là où il statue", () => {
  it("une fiche qui monte la carte : l'ancre, inchangée", () => {
    const g = porte(droits("EN_ATTENTE"));
    expect(g?.titre).toBe("valider le total de la demande");
    expect(rendu(g)).toContain('href="#porte-dg"');
  });

  it("une prise en charge en tableau : la ligne de la demande au centre Ad & Pro — plus d'ancre absente de la page", () => {
    const g = porte(droits("EN_ATTENTE"), LIGNE);
    expect(g?.titre).toBe("valider le total de la demande");
    const html = rendu(g);
    expect(html).toContain(`href="${LIGNE.replace(/&/g, "&amp;")}"`);
    expect(html).toContain("Ouvrir le centre Ad &amp; Pro");
    expect(html).not.toContain("#porte-dg");
  });

  it("renvoyé en révision : le centre ne le liste pas, rien n'attend le DG — pas de geste vers une ligne absente (la carte, elle, le garde)", () => {
    expect(porte(droits("A_REVOIR"), LIGNE)).toBeNull();
    expect(porte(droits("A_REVOIR")), "la carte sur la fiche : inchangé").not.toBeNull();
  });

  it("validé, non requis, ou qui ne statue pas : aucun geste", () => {
    for (const d of [droits("VALIDEE"), droits("NON_REQUISE"), droits("EN_ATTENTE", false)]) {
      expect(porte(d, LIGNE)).toBeNull();
      expect(porte(d)).toBeNull();
    }
  });

  it("POINT D'APPEL : la fiche d'une prise en charge passe la ligne du centre quand le tableau répond", () => {
    const fiche = lireSource("src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx").replace(/\s+/g, " ");
    expect(fiche).toContain("gestesDesPostes(items, droitsPostes, tableau ? lienLigneCentreAdPro(detail.id) : null)");
  });
});
