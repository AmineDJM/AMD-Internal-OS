import { describe, expect, it } from "vitest";
import {
  STATUTS_EN_CIRCUIT, bcsASigner, compterParFiltre, depenseDuPoste, gesteImputation, libelleEtat, montantEngageDuPoste, posteEngage,
  refusAnnulation, refusConsommation, refusImputation, tuilesDepenses, type FaitsDepensePoste,
} from "./depense-poste";
import { STATUTS_ORDRE_ENGAGES } from "./engage";
import { disponible } from "./marketing-vue";

const bc = (id: string, montant: number | null, signe = true, annule = false) => ({ id, montant, signe, annule });
const faits = (over: Partial<FaitsDepensePoste> = {}): FaitsDepensePoste => ({
  accorde: true,
  budgetChoisi: false,
  bcs: [bc("a", 4_200_000), bc("b", 180_000)],
  montantAccorde: 5_000_000,
  imputeeLe: null,
  annuleeLe: null,
  ordres: [],
  ...over,
});
const ordre = (statut: string, montant: number, centralStatus: string | null = "AWAITING") => ({ id: `${statut}-${montant}`, montant, statut, centralStatus });

describe("l'état de la dépense d'un poste", () => {
  it("BC pas tous signés → hors écran ; tous signés, non imputé → À imputer, sans peser sur le budget", () => {
    expect(depenseDuPoste(faits({ bcs: [bc("a", 100), bc("b", 50, false)] })).etat).toBeNull();
    const d = depenseDuPoste(faits());
    expect(d.etat).toBe("A_IMPUTER");
    expect(d.engage).toBe(0);
    expect(d.montantEngage).toBe(4_380_000);
  });

  it("un BC annulé ne compte plus ; un poste non accordé ne s'impute pas", () => {
    expect(depenseDuPoste(faits({ bcs: [bc("a", 100), bc("b", 50, false, true)] })).etat).toBe("A_IMPUTER");
    expect(depenseDuPoste(faits({ accorde: false })).etat).toBeNull();
  });

  it("imputé (« Imputer » range le poste) → Engagée : engagé = somme des BC signés", () => {
    const d = depenseDuPoste(faits({ imputeeLe: "2026-10-10", budgetChoisi: true }));
    expect(d.etat).toBe("ENGAGEE");
    expect(d.engage).toBe(4_380_000);
    expect(d.consomme).toBe(0);
    expect(d.budgetDeLaFiche).toBe(false);
    expect(libelleEtat(d.etat!, d.lieu, d.budgetDeLaFiche)).toBe("Engagée");
  });

  describe("ENGAGÉE D'OFFICE (08/12/2026) : accordé + budget choisi, dans n'importe quel ordre, sans clic", () => {
    it("le prédicat : accordé ET budget choisi — ni l'un sans l'autre", () => {
      expect(posteEngage({ accorde: true, budgetChoisi: true })).toBe(true);
      expect(posteEngage({ accorde: true, budgetChoisi: false })).toBe(false);
      expect(posteEngage({ accorde: false, budgetChoisi: true })).toBe(false);
      // « Historique 2026 » : déjà payé par le fichier, il n'engage jamais (il ne s'imputait pas non plus).
      expect(posteEngage({ accorde: true, budgetChoisi: true, historique: true })).toBe(false);
      expect(depenseDuPoste(faits({ budgetChoisi: true, historique: true, bcs: [] })).etat).toBeNull();
    });

    it("budget choisi sur la fiche, BC tous signés, sans imputation → Engagée (budget choisi sur la fiche), somme des BC", () => {
      const d = depenseDuPoste(faits({ budgetChoisi: true }));
      expect(d).toMatchObject({ etat: "ENGAGEE", engage: 4_380_000, budgetDeLaFiche: true });
      expect(libelleEtat(d.etat!, d.lieu, d.budgetDeLaFiche)).toBe("Engagée (budget choisi sur la fiche)");
    });

    it("avant la signature de ses BC (ou sans BC), il engage son montant ACCORDÉ — et le suit quand il change", () => {
      expect(depenseDuPoste(faits({ budgetChoisi: true, bcs: [] }))).toMatchObject({ etat: "ENGAGEE", engage: 5_000_000 });
      expect(depenseDuPoste(faits({ budgetChoisi: true, bcs: [bc("a", 4_200_000, false)] }))).toMatchObject({ etat: "ENGAGEE", engage: 5_000_000 });
      expect(depenseDuPoste(faits({ budgetChoisi: true, bcs: [bc("a", 4_200_000), bc("b", 180_000, false)] })).engage).toBe(5_000_000);
      expect(depenseDuPoste(faits({ budgetChoisi: true, bcs: [], montantAccorde: 5_600_000 })).engage).toBe(5_600_000);
      expect(bcsASigner([bc("a", 1), bc("b", 2, false)])).toBe(true);
      expect(bcsASigner([bc("a", 1), bc("b", 2, false, true)])).toBe(false);
      expect(bcsASigner([])).toBe(false);
    });

    it("refusé, rendu pour révision (plus accordé) ou sans budget : il n'engage pas ; une demande morte ou une annulation le libère", () => {
      expect(depenseDuPoste(faits({ budgetChoisi: true, accorde: false })).etat).toBeNull();
      expect(depenseDuPoste(faits({ budgetChoisi: false })).etat).toBe("A_IMPUTER");
      expect(depenseDuPoste(faits({ budgetChoisi: true, demandeAnnulee: true }))).toMatchObject({ etat: "ANNULEE", engage: 0 });
      expect(depenseDuPoste(faits({ budgetChoisi: true, annuleeLe: "x" }))).toMatchObject({ etat: "ANNULEE", engage: 0 });
    });

    it("le paiement demandé, l'ordre prend le relais — l'engagé du poste tombe à zéro : jamais compté deux fois", () => {
      const enCircuit = depenseDuPoste(faits({ budgetChoisi: true, ordres: [ordre("PENDING", 4_380_000)] }));
      expect(enCircuit).toMatchObject({ etat: "CONSOMMEE", engage: 0, enCircuit: 4_380_000 });
      const payee = depenseDuPoste(faits({ budgetChoisi: true, ordres: [ordre("PAID", 4_380_000, "APPROVED")] }));
      expect(payee).toMatchObject({ etat: "PAYEE", engage: 0, enCircuit: 0, paye: 4_380_000 });
    });

    it("consommer attend la signature de tous ses BC", () => {
      expect(refusConsommation({ etat: "ENGAGEE", montant: 10, montantEngage: 100, bcsASigner: true })).toMatch(/pas tous signés/);
      expect(refusConsommation({ etat: "ENGAGEE", montant: 10, montantEngage: 100, bcsASigner: false })).toBeNull();
    });

    it("engagé d'office, le poste n'est plus « à imputer » : « Imputer » le renvoie à « changer de budget »", () => {
      const d = depenseDuPoste(faits({ budgetChoisi: true }));
      expect(gesteImputation(d.etat!)).toBe("CHANGER");
      expect(refusImputation({ etat: d.etat, geste: "IMPUTER", cible: { id: "c1", domaine: "MARKETING" }, actuelleId: "c0" })).toMatch(/déjà imputée/);
    });
  });

  it("consommée : l'état se lit sur l'ordre — centre de paiement, réponse attendue, refus, Finances", () => {
    const base = { imputeeLe: "2026-10-10" };
    expect(depenseDuPoste(faits({ ...base, ordres: [ordre("PENDING", 4_000_000, "AWAITING")] }))).toMatchObject({ etat: "CONSOMMEE", lieu: "CENTRE_PAIEMENT", engage: 0, enCircuit: 4_000_000, consomme: 4_000_000 });
    expect(depenseDuPoste(faits({ ...base, ordres: [ordre("PENDING", 10, "INFO_REQUESTED")] })).lieu).toBe("REPONSE_DEMANDEE");
    expect(depenseDuPoste(faits({ ...base, ordres: [ordre("PENDING", 10, "REFUSED")] })).lieu).toBe("REFUSEE");
    expect(depenseDuPoste(faits({ ...base, ordres: [ordre("PENDING", 10, "APPROVED")] })).lieu).toBe("FINANCES");
    expect(depenseDuPoste(faits({ ...base, ordres: [ordre("PENDING", 10, "NOT_REQUIRED")] })).lieu).toBe("FINANCES");
  });

  it("refusée au centre : la dépense le dit, mais l'ordre ne pèse plus — ni en circuit, ni consommé (ARGENT-07)", () => {
    const d = depenseDuPoste(faits({ imputeeLe: "2026-10-10", ordres: [ordre("PENDING", 300_000, "REFUSED")] }));
    expect(d).toMatchObject({ etat: "CONSOMMEE", lieu: "REFUSEE", engage: 0, enCircuit: 0, consomme: 0 });
    // Un nouvel envoi après le refus : seul le vivant compte.
    const relance = depenseDuPoste(faits({ imputeeLe: "2026-10-10", ordres: [ordre("PENDING", 300_000, "REFUSED"), ordre("PENDING", 250_000, "AWAITING")] }));
    expect(relance).toMatchObject({ etat: "CONSOMMEE", lieu: "CENTRE_PAIEMENT", enCircuit: 250_000 });
  });

  it("le montant consommé remplace l'engagé : la différence est rendue au budget", () => {
    const d = depenseDuPoste(faits({ imputeeLe: "2026-10-10", ordres: [ordre("PENDING", 3_000_000)] }));
    expect(d.engage + d.consomme).toBe(3_000_000);
  });

  it("payée quand tous les ordres vivants sont réglés ; un ordre annulé rend l'état Engagée", () => {
    expect(depenseDuPoste(faits({ imputeeLe: "x", ordres: [ordre("PAID", 3_000_000, "APPROVED")] }))).toMatchObject({ etat: "PAYEE", paye: 3_000_000, consomme: 3_000_000, enCircuit: 0 });
    expect(depenseDuPoste(faits({ imputeeLe: "x", budgetChoisi: true, ordres: [ordre("CANCELLED", 3_000_000, "REFUSED")] })).etat).toBe("ENGAGEE");
  });

  it("un poste payé par sa fiche, sans imputation, reste payé (l'ordre fait foi)", () => {
    expect(depenseDuPoste(faits({ ordres: [ordre("PAID", 10, "APPROVED")] })).etat).toBe("PAYEE");
  });

  it("annulée : rien ne pèse", () => {
    const d = depenseDuPoste(faits({ imputeeLe: "x", annuleeLe: "y" }));
    expect(d).toMatchObject({ etat: "ANNULEE", engage: 0, consomme: 0 });
  });

  it("montant engagé : BC sans montant lisible → l'accordé ; sans BC (versement direct) → l'accordé ; BC pas tous signés → l'accordé", () => {
    expect(montantEngageDuPoste([bc("a", null), bc("b", null)], 900)).toBe(900);
    expect(montantEngageDuPoste([bc("a", null), bc("b", 300)], 900)).toBe(300);
    expect(montantEngageDuPoste([], 900)).toBe(900);
    expect(montantEngageDuPoste([bc("a", 100), bc("b", 50, false)], 900)).toBe(900);
    expect(montantEngageDuPoste([bc("a", 100), bc("b", 50, false, true)], 900)).toBe(100);
  });

  it("les statuts « en circuit » sont ceux de l'engagé de la vue d'ensemble", () => {
    expect([...STATUTS_EN_CIRCUIT]).toEqual([...STATUTS_ORDRE_ENGAGES]);
  });

  it("libellés : l'étape porte le vrai guichet", () => {
    expect(libelleEtat("CONSOMMEE", "CENTRE_PAIEMENT")).toBe("Consommée · au centre de paiement");
    expect(libelleEtat("CONSOMMEE", "FINANCES")).toBe("Consommée · chez les Finances");
    expect(libelleEtat("A_IMPUTER", null)).toBe("À imputer");
  });

  it("les filtres comptent chaque état", () => {
    expect(compterParFiltre(["A_IMPUTER", "ENGAGEE", "ENGAGEE", "CONSOMMEE", "PAYEE"])).toEqual({ TOUT: 5, A_IMPUTER: 1, ENGAGEE: 2, CONSOMMEE: 1, PAYEE: 1, ANNULEE: 0 });
  });
});

describe("les gestes et leurs refus", () => {
  const mk = { id: "c1", domaine: "MARKETING" };
  it("imputer : seulement « À imputer », vers une catégorie du Budget Marketing", () => {
    expect(refusImputation({ etat: "A_IMPUTER", geste: "IMPUTER", cible: mk, actuelleId: null })).toBeNull();
    expect(refusImputation({ etat: "A_IMPUTER", geste: "IMPUTER", cible: { id: "g", domaine: "GENERAL" }, actuelleId: null })).toMatch(/Budget Marketing/);
    expect(refusImputation({ etat: "ENGAGEE", geste: "IMPUTER", cible: mk, actuelleId: "c0" })).toMatch(/déjà imputée/);
    expect(refusImputation({ etat: null, geste: "IMPUTER", cible: mk, actuelleId: null })).toMatch(/signés/);
  });
  it("changer de budget : engagée, consommée ou payée — jamais vers le même budget", () => {
    for (const etat of ["ENGAGEE", "CONSOMMEE", "PAYEE"] as const) {
      expect(gesteImputation(etat)).toBe("CHANGER");
      expect(refusImputation({ etat, geste: "CHANGER", cible: mk, actuelleId: "c0" })).toBeNull();
    }
    expect(refusImputation({ etat: "ENGAGEE", geste: "CHANGER", cible: mk, actuelleId: "c1" })).toMatch(/déjà son budget/);
    expect(refusImputation({ etat: "ANNULEE", geste: "CHANGER", cible: mk, actuelleId: "c0" })).toMatch(/annulée/);
  });
  it("consommer : une dépense engagée, 0 < montant ≤ engagé", () => {
    expect(refusConsommation({ etat: "ENGAGEE", montant: 100, montantEngage: 100 })).toBeNull();
    expect(refusConsommation({ etat: "ENGAGEE", montant: 101, montantEngage: 100 })).toMatch(/ne dépasse pas/);
    expect(refusConsommation({ etat: "ENGAGEE", montant: 0, montantEngage: 100 })).toMatch(/montant/);
    expect(refusConsommation({ etat: "CONSOMMEE", montant: 10, montantEngage: 100 })).toMatch(/déjà consommée/);
    expect(refusConsommation({ etat: "A_IMPUTER", montant: 10, montantEngage: 100 })).toMatch(/imputez/);
  });
  it("annuler : seulement une dépense engagée", () => {
    expect(refusAnnulation("ENGAGEE")).toBeNull();
    expect(refusAnnulation("CONSOMMEE")).toMatch(/ne s'annule plus/);
    expect(refusAnnulation("PAYEE")).toMatch(/ne s'annule plus/);
    expect(refusAnnulation("ANNULEE")).toMatch(/déjà annulée/);
  });
});

describe("les tuiles — les mêmes définitions que la vue d'ensemble", () => {
  it("engagé + consommé = non payé + payé ; le disponible est celui de la vue d'ensemble", () => {
    const t = tuilesDepenses({ total: 48_000_000, paye: 15_900_000, nonPaye: 8_150_000, enCircuit: 1_950_000 });
    expect(t).toEqual({ budget: 48_000_000, engage: 6_200_000, consomme: 17_850_000, paye: 15_900_000, disponible: 23_950_000 });
    expect(t.disponible).toBe(disponible(48_000_000, 15_900_000, 8_150_000));
  });
  it("un « en circuit » plus grand que le non-payé ne rend jamais un engagé négatif", () => {
    const t = tuilesDepenses({ total: 100, paye: 10, nonPaye: 5, enCircuit: 8 });
    expect(t.engage).toBe(0);
    expect(t.consomme).toBe(15);
    expect(t.disponible).toBe(disponible(100, 10, 5));
  });
});
