import { describe, expect, it } from "vitest";
import { demandeEnUneLigne } from "./libelle-demande";

describe("demandeEnUneLigne — la demande sur la carte d'un BAT (recette 01/12/2026)", () => {
  it("un événement (son nom tient lieu de référence) : le nom UNE fois, plus « nom — nom »", () => {
    const nom = "RECETTE 01/12 — Journées d'hépatologie de Constantine 2027";
    expect(demandeEnUneLigne(nom, nom)).toBe(nom);
    // À la casse et aux espaces près.
    expect(demandeEnUneLigne(`  ${nom.toUpperCase()} `, nom)).toBe(nom);
  });

  it("un sponsoring ou une demande « autre » : la référence devant le nom", () => {
    expect(demandeEnUneLigne("SPO-2026-041", "Congrès — CHU Mustapha")).toBe("SPO-2026-041 — Congrès — CHU Mustapha");
    expect(demandeEnUneLigne("AUT-2026-002", "Brochure")).toBe("AUT-2026-002 — Brochure");
  });

  it("l'un contient l'autre : le plus complet seul", () => {
    expect(demandeEnUneLigne("Journées 2027", "Événement — Journées 2027")).toBe("Événement — Journées 2027");
    expect(demandeEnUneLigne("Événement — Journées 2027", "Journées 2027")).toBe("Événement — Journées 2027");
  });

  it("une lecture manquée (« — », vide) : ce qu'on sait, sinon « — »", () => {
    expect(demandeEnUneLigne("—", "Brochure")).toBe("Brochure");
    expect(demandeEnUneLigne("SPO-2026-041", "—")).toBe("SPO-2026-041");
    expect(demandeEnUneLigne(null, "  ")).toBe("—");
  });
});
