import { describe, expect, it } from "vitest";
import {
  aDesRemisesSansRapport, cheminRapportSolde, etatDansLeRapport, groupesDeLHistorique, modeleDuRapport, totauxDuSolde,
  type DepenseDuRapport, type DonneesRapportSolde, type RemiseDuRapport,
} from "./rapport-solde";

/**
 * LE MODÈLE DU RAPPORT RÉCAPITULATIF D'UN SOLDE (Super Admin, 07/12/2026) — sans base : les totaux figés au solde, la
 * remise mensuelle et la rallonge, les dates (à l'heure d'Alger), les dépenses et leurs pièces, les totaux par nature,
 * l'ordre des annexes, et l'historique de l'écran groupé par solde.
 */

const remise = (o: Partial<RemiseDuRapport> & { id: string }): RemiseDuRapport => ({
  remittedAt: "2026-11-02T09:00:00.000Z", amount: 20_000, rallonge: false, centre: "VERSEE",
  receivedAt: "2026-11-03T10:00:00.000Z", reference: "OD-2026-101", holder: "Radia Kebir", ...o,
});
const depense = (o: Partial<DepenseDuRapport> & { id: string }): DepenseDuRapport => ({
  date: "2026-11-10T08:00:00.000Z", label: "Ramettes de papier", amount: 2_400, notes: null, nature: "Papeterie",
  parts: [{ nature: "Papeterie", amount: 2_400 }], pieces: [], ...o,
});

function donnees(o: Partial<DonneesRapportSolde> = {}): DonneesRapportSolde {
  const remises = o.remises ?? [
    remise({ id: "r2", remittedAt: "2026-11-20T09:00:00.000Z", amount: 1_510, rallonge: true, centre: "SANS_BON", receivedAt: null, reference: "OD-2026-140" }),
    remise({ id: "r1" }),
  ];
  const depenses = o.depenses ?? [
    depense({ id: "e2", date: "2026-11-15T08:00:00.000Z", label: "Café et eau", amount: 3_000, nature: "Cuisine", parts: [{ nature: "Cuisine", amount: 2_000 }, { nature: "Papeterie", amount: 1_000 }],
      pieces: [{ documentId: "d2", nom: "ticket.pdf", lisible: true }, { documentId: "d3", nom: "photo.heic", lisible: false, motif: "format non pris en charge (ni image ni PDF)" }] }),
    depense({ id: "e1", pieces: [{ documentId: "d1", nom: "ticket.jpg", lisible: true }] }),
    depense({ id: "e3", date: "2026-11-25T08:00:00.000Z", label: "Ampoules", amount: 600, nature: null, parts: [{ nature: null, amount: 600 }], notes: "  Achat — Quincaillerie du Centre, facture n° 12  " }),
  ];
  return {
    societe: "Adventum", departement: "Moyens généraux",
    solde: {
      id: "s1", closedAt: "2026-12-07T13:32:00.000Z", closedBy: "Radia Kebir",
      remitted: 21_510, topUpAmount: 1_510, received: 21_510, spent: 6_000, remaining: 15_510, remittanceCount: 2, expenseCount: 3,
    },
    remises, depenses,
    bons: [{ remiseId: "r1", nature: "bon de remise", piece: { documentId: "b1", nom: "bon-de-remise.pdf", lisible: true } }],
    ...o,
  };
}

describe("totauxDuSolde — le fond lu sous le verrou, figé dans la fiche du solde", () => {
  it("remis, dont rallonges, en main, dépensé, reliquat, et les nombres — la remise mensuelle et la rallonge comptée", () => {
    const t = totauxDuSolde([
      { id: "a", period: "2026-11", remittedAt: "2026-11-02T09:00:00Z", amount: 20_000, status: "RECEIVED", rallonge: false, expenses: [{ id: "x", amount: 3_000 }, { id: "y", amount: 2_400 }] },
      { id: "b", period: "2026-11", remittedAt: "2026-11-20T09:00:00Z", amount: 1_510, status: "RECEIVED", rallonge: true, expenses: [{ id: "z", amount: 600 }] },
    ]);
    expect(t).toEqual({ remitted: 21_510, topUpAmount: 1_510, received: 21_510, spent: 6_000, remaining: 15_510, remittanceCount: 2, expenseCount: 3 });
  });

  it("une remise versée mais pas confirmée est remise sans être en main : le reliquat est l'en-main moins le dépensé", () => {
    const t = totauxDuSolde([
      { id: "a", period: "2026-11", remittedAt: "2026-11-02T09:00:00Z", amount: 10_000, status: "RECEIVED", rallonge: false, expenses: [{ id: "x", amount: 4_000 }] },
      { id: "b", period: "2026-12", remittedAt: "2026-12-01T09:00:00Z", amount: 5_000, status: "ALLOTTED", rallonge: false, expenses: [] },
    ]);
    expect(t.remitted).toBe(15_000);
    expect(t.received).toBe(10_000);
    expect(t.remaining).toBe(6_000);
    expect(t.topUpAmount).toBe(0);
  });

  it("les centimes ne dérivent pas (0,1 + 0,2)", () => {
    const t = totauxDuSolde([
      { id: "a", period: "2026-11", remittedAt: "2026-11-02T09:00:00Z", amount: 0.3, status: "RECEIVED", rallonge: false, expenses: [{ id: "x", amount: 0.1 }, { id: "y", amount: 0.2 }] },
    ]);
    expect(t.spent).toBe(0.3);
    expect(t.remaining).toBe(0);
  });
});

describe("modeleDuRapport — ce que dit le rapport", () => {
  const m = modeleDuRapport(donnees());

  it("l'en-tête : la société, le département, la détentrice, la période (première remise → solde), soldée le … à … par …", () => {
    expect(m.titre).toBe("Caisse d'avance — rapport récapitulatif");
    expect(m.identite).toEqual([
      { libelle: "Société", valeur: "Adventum" },
      { libelle: "Département", valeur: "Moyens généraux" },
      { libelle: "Détenue par", valeur: "Radia Kebir" },
      { libelle: "Période couverte", valeur: "du 02/11/2026 au 07/12/2026" },
      // 13:32 UTC = 14:32 à Alger.
      { libelle: "Soldée", valeur: "le 07/12/2026 à 14:32 par Radia Kebir" },
    ]);
    expect(m.nomDeFichier).toBe("Caisse d'avance — Moyens généraux — soldée le 07-12-2026.pdf");
  });

  it("la date d'un solde fait à 23 h 30 UTC est celle d'Alger : le lendemain", () => {
    const tard = modeleDuRapport(donnees({ solde: { ...donnees().solde, closedAt: "2026-12-07T23:30:00.000Z" } }));
    expect(tard.identite.find((l) => l.libelle === "Soldée")?.valeur).toMatch(/^le 08\/12\/2026 à 00:30/);
  });

  it("la synthèse lit les totaux FIGÉS au solde", () => {
    expect(m.synthese).toEqual({ remis: 21_510, dontRallonges: 1_510, recu: 21_510, depense: 6_000, reliquat: 15_510, horsDeLaMain: 0, nbRemises: 2, nbDepenses: 3 });
    expect(m.ecarts).toEqual([]);
  });

  it("les remises, dans l'ordre des dates : remise mensuelle reçue, rallonge comptée dont le dossier attend son bon", () => {
    expect(m.remises).toEqual([
      { date: "02/11/2026", nature: "Remise mensuelle", montant: 20_000, etat: "Versée, reçue le 03/11/2026", reference: "OD-2026-101", detentrice: "Radia Kebir" },
      { date: "20/11/2026", nature: "Rallonge", montant: 1_510, etat: "Comptée — attend son bon de remise", reference: "OD-2026-140", detentrice: "Radia Kebir" },
    ]);
    expect(m.totalRemises).toBe(21_510);
  });

  it("les dépenses, une par ligne et par date : nature, précision, justificatif lu / illisible / absent, codes d'annexe", () => {
    expect(m.depenses.map((e) => [e.rang, e.date, e.libelle, e.nature, e.montant, e.justificatif, e.annexes.join(",")])).toEqual([
      [1, "10/11/2026", "Ramettes de papier", "Papeterie", 2_400, "OUI", "A1"],
      [2, "15/11/2026", "Café et eau", "Cuisine", 3_000, "OUI", "A2,A3"],
      [3, "25/11/2026", "Ampoules", "Non classé", 600, "NON", ""],
    ]);
    expect(m.depenses[2]!.precision).toBe("Achat — Quincaillerie du Centre, facture n° 12");
    expect(m.totalDepenses).toBe(6_000);
  });

  it("une dépense dont toutes les pièces sont illisibles le dit", () => {
    const seul = modeleDuRapport(donnees({ depenses: [depense({ id: "e9", pieces: [{ documentId: "dx", nom: "scan.heic", lisible: false, motif: "format" }] })] }));
    expect(seul.depenses[0]!.justificatif).toBe("ILLISIBLE");
  });

  it("par nature, article par article : un ticket « café + ramettes » compte dans les deux ; la plus lourde d'abord", () => {
    expect(m.parNature).toEqual([
      { nature: "Papeterie", montant: 3_400, depenses: 2, part: 57 },
      { nature: "Cuisine", montant: 2_000, depenses: 1, part: 33 },
      { nature: "Non classé", montant: 600, depenses: 1, part: 10 },
    ]);
  });

  it("les annexes : les justificatifs dans l'ordre des dépenses, chacun titré de sa ligne, puis les bons de remise", () => {
    // Les montants s'écrivent avec l'espace fine insécable du français : on la lit comme une espace.
    const lisible = (t: string) => t.replace(/[  ]/g, " ");
    expect(m.annexes.map((a) => [a.code, a.genre, lisible(a.titre), a.detail, a.lisible])).toEqual([
      ["A1", "JUSTIFICATIF", "10/11/2026 · Ramettes de papier · 2 400 DZD", "Dépense n° 1 — ticket.jpg", true],
      ["A2", "JUSTIFICATIF", "15/11/2026 · Café et eau · 3 000 DZD", "Dépense n° 2 — ticket.pdf", true],
      ["A3", "JUSTIFICATIF", "15/11/2026 · Café et eau · 3 000 DZD", "Dépense n° 2 — photo.heic", false],
      ["A4", "BON_DE_REMISE", "Bon de remise · remise mensuelle du 02/11/2026 · 20 000 DZD", "OD-2026-101 — bon-de-remise.pdf", true],
    ]);
    expect(m.annexes[2]!.motif).toBe("format non pris en charge (ni image ni PDF)");
  });

  it("une remise versée mais non confirmée au solde : « hors de la main », et l'état le dit", () => {
    const d = donnees({
      remises: [remise({ id: "r1" }), remise({ id: "r3", remittedAt: "2026-12-01T09:00:00.000Z", amount: 5_000, receivedAt: null })],
      solde: { ...donnees().solde, remitted: 25_000, received: 20_000, topUpAmount: 0, remaining: 14_000, remittanceCount: 2 },
    });
    const n = modeleDuRapport(d);
    expect(n.synthese.horsDeLaMain).toBe(5_000);
    expect(n.remises[1]!.etat).toBe("Versée — réception non confirmée");
  });

  it("une dépense corrigée depuis le solde : l'écart est dit, les totaux figés restent", () => {
    const d = donnees();
    const n = modeleDuRapport({ ...d, depenses: d.depenses.map((e) => (e.id === "e3" ? { ...e, amount: 700 } : e)) });
    expect(n.synthese.depense).toBe(6_000);
    expect(n.totalDepenses).toBe(6_100);
    expect(n.ecarts).toHaveLength(1);
    expect(n.ecarts[0]).toMatch(/ne sont plus celles arrêtées au solde/);
  });

  it("sans société connue, rien n'est inventé", () => {
    const n = modeleDuRapport(donnees({ societe: null }));
    expect(n.identite.map((l) => l.libelle)).not.toContain("Société");
    expect(n.pied).toBe("Caisse d'avance soldée le 07/12/2026 — rapport récapitulatif");
  });
});

describe("etatDansLeRapport — l'argent de la remise au solde", () => {
  it("remise d'avant le centre, refusée, rallonge versée", () => {
    expect(etatDansLeRapport({ centre: "VERSEE", rallonge: false, receivedAt: "2026-10-01T10:00:00Z" })).toBe("Versée, reçue le 01/10/2026");
    expect(etatDansLeRapport({ centre: "A_VERSER", rallonge: false, receivedAt: null })).toBe("Autorisée — à payer par les Finances");
    expect(etatDansLeRapport({ centre: "VERSEE", rallonge: true, receivedAt: null })).toBe("Comptée — versée");
    expect(etatDansLeRapport({ centre: "REFUSEE", rallonge: true, receivedAt: null })).toBe("Refusé");
  });
});

describe("l'historique de l'écran, par solde", () => {
  const h = (id: string, soldeId: string | null, centre: RemiseDuRapport["centre"] = "VERSEE") => ({ id, soldeId, centre });

  it("chaque solde avec ses remises, dans l'ordre de l'historique ; les remises sans fiche en dernier", () => {
    const g = groupesDeLHistorique(
      [h("r5", "s2"), h("r4", "s2"), h("r3", null), h("r2", "s1"), h("r1", null, "REFUSEE")],
      [{ id: "s2" }, { id: "s1" }],
    );
    expect(g.map((x) => [x.solde?.id ?? null, x.remises.map((r) => r.id)])).toEqual([
      ["s2", ["r5", "r4"]], ["s1", ["r2"]], [null, ["r3", "r1"]],
    ]);
  });

  it("une remise qui désigne un solde absent rejoint les remises sans fiche : on n'invente pas sa fiche", () => {
    expect(groupesDeLHistorique([h("r1", "inconnu")], []).map((x) => x.solde)).toEqual([null]);
  });

  it("la phrase « sans rapport » pour des remises soldées — pas pour des refus seuls", () => {
    expect(aDesRemisesSansRapport([h("r1", null, "REFUSEE"), h("r2", null, "ANNULEE")])).toBe(false);
    expect(aDesRemisesSansRapport([h("r1", null, "REFUSEE"), h("r2", null)])).toBe(true);
  });

  it("l'adresse du rapport", () => {
    expect(cheminRapportSolde("cabc")).toBe("/api/moyens-generaux/solde/cabc/rapport");
  });
});
