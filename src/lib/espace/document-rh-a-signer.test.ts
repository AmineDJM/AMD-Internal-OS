import { describe, expect, it } from "vitest";
import { natureDe, regrouperFile, type ElementFile } from "./aujourdhui";
import { grouperAFaire } from "./a-faire";

/**
 * « AUJOURD'HUI » — LES DOCUMENTS RH À SIGNER ONT LEUR LOT (26/12/2026).
 *
 * Un document RH à signer et un ordre de mission portent le même objet (`HR_REQUEST:`). Lus sur l'objet seul, deux
 * attestations à signer s'annonçaient « 2 ordres de mission à valider — Vous êtes N+1 ». La clé (`rh-signer-…`,
 * `queries/action-center-circuits.ts`) les distingue ; les ordres de mission ne bougent pas.
 */
const NOW = new Date("2026-12-26T10:00:00.000Z");
const ligne = (key: string, id: string, title: string, href: string): ElementFile => ({
  key, objet: `HR_REQUEST:${id}`, title, subtitle: "", module: "Ressources humaines", href, kind: "validation",
  deadline: null, depuis: "2026-12-24T10:00:00.000Z", owner: "", statusLabel: "À signer et cacheter",
});
const doc = (id: string) => ligne(`rh-signer-${id}`, id, `Signer — Attestation de travail de Salarié ${id}`, `/rh/demandes/${id}#signature`);
const mission = (id: string) => ligne(`om-n1-${id}`, id, `Ordre de mission — Salarié ${id}`, "/mon-espace");

describe("les documents RH à signer, à part des ordres de mission", () => {
  it("la clé décide de la nature", () => {
    expect(natureDe(doc("a"))).toBe("document-rh");
    expect(natureDe(mission("m"))).toBe("mission");
  });
  it("plusieurs documents et plusieurs missions : deux lots, chacun sous son nom, les deux dans « Aujourd'hui »", () => {
    const lots = regrouperFile([doc("a"), doc("b"), mission("m"), mission("n")], NOW);
    const rh = lots.find((l) => l.nature === "document-rh")!;
    expect(rh.titre).toBe("2 documents RH à signer");
    expect(rh.chapeau).toBe("Ressources humaines");
    expect(rh.geste.href).toMatch(/^\/rh\/demandes\/[ab]#signature$/);
    expect(lots.find((l) => l.nature === "mission")!.titre).toBe("2 ordres de mission à valider");
    const titres = grouperAFaire(lots).groupes.find((g) => g.cle === "aujourdhui")!.lignes.map((l) => l.titre);
    expect(titres).toContain("2 documents RH à signer");
  });
  it("un seul document garde le titre de sa ligne", () => {
    const [lot] = regrouperFile([doc("a")], NOW);
    expect(lot.titre).toBe("Signer — Attestation de travail de Salarié a");
    expect(lot.geste).toEqual({ libelle: "Signer", href: "/rh/demandes/a#signature" });
  });
});
