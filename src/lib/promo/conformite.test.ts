import { describe, expect, it } from "vitest";
import { conformiteAttendue, etatConformite, peutTransmettreBat, REFUS_CONFORMITE, validerDecisionConformite } from "./conformite";

const le = (iso: string) => new Date(iso);

describe("La conformité d'un support : visa et BAT (Direction, 13/12/2026)", () => {
  it("jamais soumis, en contrôle, non conforme : se lisent tels quels ; une valeur inconnue vaut « jamais soumis »", () => {
    const m = le("2026-12-13T10:00:00Z");
    expect(etatConformite({ statut: null, valableJusquau: null }, m)).toBe("NON_SOUMIS");
    expect(etatConformite({ statut: "BIDON", valableJusquau: null }, m)).toBe("NON_SOUMIS");
    expect(etatConformite({ statut: "EN_CONTROLE", valableJusquau: null }, m)).toBe("EN_CONTROLE");
    expect(etatConformite({ statut: "NON_CONFORME", valableJusquau: null }, m)).toBe("NON_CONFORME");
  });

  it("un visa valable « jusqu'au 31 » l'est toute la journée du 31 à Alger, expiré le 1er", () => {
    const fin = "2026-12-31T12:00:00Z";
    expect(etatConformite({ statut: "CONFORME", valableJusquau: fin }, le("2026-12-31T22:30:00Z"))).toBe("CONFORME");
    expect(etatConformite({ statut: "CONFORME", valableJusquau: fin }, le("2026-12-31T23:30:00Z"))).toBe("EXPIREE");
    expect(etatConformite({ statut: "CONFORME", valableJusquau: null }, le("2099-01-01T00:00:00Z"))).toBe("CONFORME");
  });

  it("un BAT se transmet quand rien n'est en cours et qu'aucun visa valable ne couvre le support", () => {
    expect(peutTransmettreBat("NON_SOUMIS")).toBe(true);
    expect(peutTransmettreBat("NON_CONFORME")).toBe(true);
    expect(peutTransmettreBat("EXPIREE")).toBe(true);
    expect(peutTransmettreBat("EN_CONTROLE")).toBe(false);
    expect(peutTransmettreBat("CONFORME")).toBe(false);
  });

  it("un visa est attendu des supports d'un produit et des supports numériques, pas des stylos", () => {
    expect(conformiteAttendue({ famille: "CONSOMMABLE", nbProduits: 1 })).toBe(true);
    expect(conformiteAttendue({ famille: "NUMERIQUE", nbProduits: 0 })).toBe(true);
    expect(conformiteAttendue({ famille: "DURABLE", nbProduits: 0 })).toBe(false);
  });

  it("conforme exige le visa ; la fin de validité est facultative, et une date impossible est refusée", () => {
    expect(validerDecisionConformite({ decision: "CONFORME", visa: " ", valableJusquau: "", note: "" })).toEqual({ ok: false, erreur: REFUS_CONFORMITE.visa });
    const ok = validerDecisionConformite({ decision: "CONFORME", visa: " VP-2026-114 ", valableJusquau: "2027-06-30", note: "" });
    expect(ok).toEqual({ ok: true, statut: "CONFORME", visa: "VP-2026-114", valableJusquau: new Date("2027-06-30T12:00:00Z"), note: null });
    expect(validerDecisionConformite({ decision: "CONFORME", visa: "VP", valableJusquau: "2027-02-30", note: "" })).toEqual({ ok: false, erreur: REFUS_CONFORMITE.date });
    expect(validerDecisionConformite({ decision: "CONFORME", visa: "VP", valableJusquau: "30/06/2027", note: "" })).toEqual({ ok: false, erreur: REFUS_CONFORMITE.date });
  });

  it("non conforme exige le motif et n'écrit ni visa ni date ; une autre décision est refusée", () => {
    expect(validerDecisionConformite({ decision: "NON_CONFORME", visa: "VP", valableJusquau: "2027-01-01", note: "" })).toEqual({ ok: false, erreur: REFUS_CONFORMITE.motif });
    expect(validerDecisionConformite({ decision: "NON_CONFORME", visa: "VP", valableJusquau: "2027-01-01", note: "Mentions légales absentes" }))
      .toEqual({ ok: true, statut: "NON_CONFORME", visa: null, valableJusquau: null, note: "Mentions légales absentes" });
    expect(validerDecisionConformite({ decision: "PEUT-ETRE", visa: "", valableJusquau: "", note: "" })).toEqual({ ok: false, erreur: REFUS_CONFORMITE.decision });
  });
});

describe("Le matériel non conforme ne sort plus (lot 4, 13/12/2026)", () => {
  it("non conforme et visa expiré bloquent ; jamais soumis, en contrôle et conforme laissent sortir", async () => {
    const { refusSortieConformite } = await import("./conformite");
    expect(refusSortieConformite("NON_CONFORME")).toMatch(/non conforme/);
    expect(refusSortieConformite("EXPIREE")).toMatch(/visa publicitaire de ce support a expiré/);
    for (const e of ["NON_SOUMIS", "EN_CONTROLE", "CONFORME"] as const) expect(refusSortieConformite(e)).toBeNull();
  });
});
