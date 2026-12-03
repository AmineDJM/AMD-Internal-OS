import { describe, expect, it } from "vitest";
import { etapesDesApprobations, ETAPE_PORTE_DG, type ApprobationEnAmont } from "./approbations-amont";

/**
 * « DÉJÀ VALIDÉ » NOMME CE QUE LA GARDE CONNAÎT (recette 01/12/2026).
 *
 * La prise en charge internationale OD-2026-055 : la garde écartait le DG (« Approbateur = décideur ») pour avoir validé le
 * total, et la fiche disait « Aucune validation en amont connue pour cette origine ». L'autre demande AUT-2026-002 : la
 * fiche nommait « directeur des opérations » la Direction Marketing. La liste se tire désormais de la lecture de la garde.
 */
const le = (j: number) => new Date(Date.UTC(2026, 10, j, 9));
const a = (x: Partial<ApprobationEnAmont> & Pick<ApprobationEnAmont, "acteurId" | "nature" | "etape">): ApprobationEnAmont => ({ nom: null, le: null, montant: null, ...x });
const DG = { acteurId: "dg", nom: "Karim Saïdi" };
const DO = { acteurId: "do", nom: "Youcef Hamdi" };
const DM = { acteurId: "dm", nom: "Amel Bensaïd" };

describe("etapesDesApprobations — la liste « Déjà validé »", () => {
  it("une prise en charge : le circuit de la demande et la validation du total par le DG, nommés et datés, dans l'ordre", () => {
    const etapes = etapesDesApprobations([
      a({ ...DG, nature: "PORTE_DG", etape: ETAPE_PORTE_DG, le: le(28), montant: 1_350_000 }),
      a({ ...DO, nature: "CIRCUIT", etape: "Validation (Directeur des opérations)", le: le(26) }),
    ]);
    expect(etapes.map((e) => e.etape)).toEqual(["Validation (Directeur des opérations)", ETAPE_PORTE_DG]);
    expect(etapes[0]).toMatchObject({ etat: "OK", detail: expect.stringMatching(/^Youcef Hamdi · 26 nov/) });
    expect(etapes[1].detail).toMatch(/^Karim Saïdi · 28 nov\.? · 1\s350\s000 DZD$/);
  });

  it("la porte du DG lue sur sa ligne ET dans le journal du circuit ne se dit qu'une fois — avec le nom et le montant", () => {
    const etapes = etapesDesApprobations([
      a({ acteurId: DG.acteurId, nature: "PORTE_DG", etape: ETAPE_PORTE_DG, le: le(28), montant: 900_000 }),
      a({ ...DG, nature: "PORTE_DG", etape: ETAPE_PORTE_DG, le: le(28) }),
    ]);
    expect(etapes).toHaveLength(1);
    expect(etapes[0].detail).toMatch(/^Karim Saïdi · 28 nov\.? · 900\s000 DZD$/);
  });

  it("une étape réapprouvée après un renvoi ne se compte qu'une fois : la plus récente", () => {
    const etapes = etapesDesApprobations([
      a({ ...DO, nature: "CIRCUIT", etape: "Validation (Directeur des opérations)", le: le(20) }),
      a({ ...DO, nature: "CIRCUIT", etape: "Validation (Directeur des opérations)", le: le(25) }),
    ]);
    expect(etapes).toHaveLength(1);
    expect(etapes[0].detail).toMatch(/25 nov/);
  });

  it("ce qu'une brique dit déjà (le poste accordé, la porte du DG) ne se répète pas ; le circuit de la demande, si", () => {
    const etapes = etapesDesApprobations([
      a({ ...DM, nature: "POSTE_PREMIER_TEMPS", etape: "Poste transmis à la Direction Marketing", le: le(30) }),
      a({ ...DM, nature: "POSTE_ACCORD", etape: "Poste accordé", le: le(30) }),
      a({ ...DG, nature: "PORTE_DG", etape: ETAPE_PORTE_DG, le: le(29) }),
      a({ ...DO, nature: "CIRCUIT", etape: "Validation (Directeur des opérations)", le: le(27) }),
    ], [
      { etape: "Poste accordé", detail: "Amel Bensaïd · 30 nov.", etat: "OK", cle: "POSTE" },
      { etape: "Porte du DG", detail: "validée", etat: "OK", cle: "PORTE_DG" },
    ]);
    expect(etapes.map((e) => `${e.etape} — ${e.detail}`)).toEqual([expect.stringMatching(/^Validation \(Directeur des opérations\) — Youcef Hamdi · 27 nov/)]);
    // La Direction Marketing n'est plus nommée « directeur des opérations ».
    expect(etapes.some((e) => /directeur des opérations/i.test(e.etape) && (e.detail ?? "").includes(DM.nom))).toBe(false);
  });

  it("rien de connu : rien à dire (la fiche garde alors « Aucune validation en amont connue »)", () => {
    expect(etapesDesApprobations([])).toEqual([]);
  });
});
