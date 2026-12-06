import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement("a", { href, ...rest }, children),
}));

import { CarteAVous, SectionDeclaration } from "./fiche";
import { gesteDeLaDeclaration } from "./fiche-gestes";

/**
 * LA DÉCLARATION SUR LES FICHES AD & PRO — CE QU'ON Y LIT (recette 03/12/2026, prise en charge internationale DIM-2026-039).
 *
 *   • à son tour, la phrase d'état se lisait DEUX fois (« Déclarée à l'ANPP (réf. …) — à valider par … ») : sous le titre de
 *     la carte « À vous », puis dans le panneau de l'étape ;
 *   • pas son tour, la section fermée ne disait plus que « réf. … » : la validation finale chez le Directeur des Opérations
 *     ne se lisait qu'en l'ouvrant.
 *
 * On rend la vraie carte et la vraie section. Le panneau (`EtapeDeclarationAdPro`, composant client) y est représenté par ce
 * qu'il écrit en tête — sa phrase d'état — ; le POINT D'APPEL plus bas vérifie qu'il l'écrit, une fois, et que chaque fiche
 * qui montre la déclaration la passe à la carte et à la section.
 */

const TITRE = "Déclaration (information scientifique)";
/** Ce que `renderToStaticMarkup` écrit d'un texte (apostrophes, guillemets, chevrons). */
const enHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const fois = (html: string, texte: string) => html.split(enHtml(texte)).length - 1;
/** Le panneau tel que la fiche le monte : sa phrase d'état, puis ses gestes. */
const panneau = (phrase: string) =>
  React.createElement("section", null, React.createElement("p", null, phrase), React.createElement("button", { type: "button" }, "Valider et transmettre"));

type Etat = "done" | "current" | "todo";
/** L'étape telle que `etapeDeclaration` la rend (les champs que la carte et la section lisent). */
const etape = (over: { phrase?: string; etat?: Etat; aVous?: boolean } = {}) => ({
  titre: TITRE, detail: "réf. ANPP-TEST-2027-0829", etat: "current" as Etat, aVous: false,
  phrase: "Déclarée à l'ANPP (réf. ANPP-TEST-2027-0829) — validation finale chez le Directeur des Opérations",
  ...over,
});
const resumeDe = (html: string) => /<summary[^>]*>([\s\S]*?)<\/summary>/.exec(html)?.[1] ?? "";
/** La section telle que la page la monte : `<SectionDeclaration etape={…}>{panneau}</SectionDeclaration>`. */
type PropsSection = React.ComponentProps<typeof SectionDeclaration>;
const rendreSection = (e: PropsSection["etape"], contenu: React.ReactNode) =>
  renderToStaticMarkup(React.createElement(SectionDeclaration, { etape: e } as PropsSection, contenu));

describe("la déclaration à son tour — la carte « À vous »", () => {
  it("la phrase d'état se lit UNE fois, dans le panneau (elle s'écrivait aussi sous le titre de la carte)", () => {
    const e = etape({ aVous: true, phrase: "Déclarée à l'ANPP (réf. ANPP-TEST-2027-0829) — à valider par Alla Eddine Atmani" });
    const geste = gesteDeLaDeclaration(e, panneau(e.phrase));
    expect(geste).not.toBeNull();
    const html = renderToStaticMarkup(React.createElement(CarteAVous, { gestes: [geste!] }));
    expect(html).toContain("À vous : déclaration (information scientifique)");
    expect(fois(html, e.phrase)).toBe(1);
  });

  it("pas son tour, pas de geste", () => {
    expect(gesteDeLaDeclaration(etape(), panneau("x"))).toBeNull();
    expect(gesteDeLaDeclaration(null, panneau("x"))).toBeNull();
  });
});

describe("la déclaration quand ce n'est pas son tour — la section, fermée", () => {
  it("elle dit où en est la déclaration : la validation finale chez le Directeur des Opérations, pas seulement « réf. … »", () => {
    const e = etape();
    const resume = resumeDe(rendreSection(e, panneau(e.phrase)));
    expect(resume).toContain(enHtml(TITRE));
    expect(resume).toContain(enHtml(e.phrase));
  });

  it("validée, la ligne fermée le dit", () => {
    const e = etape({ etat: "done", phrase: "Validée — déclarée à l'ANPP (réf. ANPP-TEST-2027-0829)" });
    expect(resumeDe(rendreSection(e, panneau(e.phrase)))).toContain(enHtml(e.phrase));
  });

  it("rien quand c'est à la personne qui regarde (elle est dans « À vous »), ni avant son étape", () => {
    expect(rendreSection(etape({ aVous: true }), panneau("x"))).toBe("");
    expect(rendreSection(etape({ etat: "todo" }), panneau("x"))).toBe("");
    expect(rendreSection(null, panneau("x"))).toBe("");
  });
});

describe("POINTS D'APPEL — chaque fiche qui montre la déclaration la passe à « À vous » et à la section", () => {
  const FICHES = [
    ["src/app/(app)/events/[id]/page.tsx", "EVENT"],
    ["src/app/(app)/congress-national/[id]/page.tsx", "CONGRESS_NATIONAL"],
    ["src/app/(app)/congress-international/[id]/page.tsx", "CONGRESS_INTERNATIONAL"],
    ["src/app/(app)/sponsoring/[id]/page.tsx", "SPONSORING"],
  ] as const;

  // LES PRISES EN CHARGE (Direction, 06/12/2026) : la page lit l'étape et monte le panneau pour SA nature ; la fiche commune
  // (`FichePriseEnCharge`) le range dans « À vous » et dans la section — on lit les deux.
  const FICHE_PEC = "src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx";

  it.each(FICHES)("%s", (fichier, type) => {
    const sources = type.startsWith("CONGRESS_") ? [fichier, FICHE_PEC] : [fichier];
    const page = sources.map((f) => readFileSync(f, "utf8")).join("\n").replace(/\s+/g, " ");
    expect(page).toMatch(new RegExp(`etapeDeclaration\\( ?user, "${type}"`));
    expect(page).toContain(`<EtapeDeclarationAdPro etape={declaration} sourceType="${type}"`);
    expect(page).toContain("gesteDeLaDeclaration(declaration, panneauDeclaration)");
    expect(page).toContain("<CarteAVous gestes={aVous} />");
    expect(page).toContain("<SectionDeclaration etape={declaration}>{panneauDeclaration}</SectionDeclaration>");
  });

  it("le panneau écrit sa phrase d'état une fois, et le bouton du Directeur des Opérations à son tour", () => {
    const source = readFileSync("src/app/(app)/information-medicale/etape-declaration-ad-pro.tsx", "utf8");
    expect(source.split("{etape.phrase}").length - 1).toBe(1);
    expect(source).toContain("{etape.decideur.libelle}");
  });
});
