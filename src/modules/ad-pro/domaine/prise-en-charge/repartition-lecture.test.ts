import { describe, expect, it } from "vitest";
import { ecartAuTotal, naturesDeLaLigne, repartirLecture, type CaseARepartir, type LigneLuePec } from "./repartition-lecture";
import { regrouperSelection } from "./tableau";

/**
 * LA PIÈCE LUE, RÉPARTIE PAR NOM ET NATURE (recette du 20/12/2026, PN9). Les lignes sont celles du VRAI devis de la recette
 * (`recette-adpro-14-12/fichiers/PN-09-devis-billets-hotels-El-Bahia-Voyages.pdf`) telles que l'IA les rend : billets
 * d'Amina KACI 26 400 et de Sofiane MANSOURI 22 800, hôtels 36 000 chacun, total 121 200 — les noms suffixés « -TEST »,
 * le titre « Dr » collé.
 */
const LIGNES_EL_BAHIA: LigneLuePec[] = [
  { designation: "Billet avion Constantine - Oran A/R, 21/04 et 23/04/2027 — Dr Amina KACI-TEST", montant: 26400 },
  { designation: "Billet avion Alger - Oran A/R, 21/04 et 23/04/2027 — Dr Sofiane MANSOURI-TEST", montant: 22800 },
  { designation: "Hôtel Médina Oran (fictif), 2 nuits du 21 au 23/04/2027, single, petit-déjeuner — Dr Amina KACI-TEST", montant: 36000 },
  { designation: "Hôtel Médina Oran (fictif), 2 nuits du 21 au 23/04/2027, single, petit-déjeuner — Dr Sofiane MANSOURI-TEST", montant: 36000 },
];

// Les cases DANS UN AUTRE ORDRE que les lignes : la répartition ne suit jamais l'ordre.
const CASES: CaseARepartir[] = [
  { id: "hotel-sofiane", personne: "Sofiane MANSOURI", kind: "HOTEL" },
  { id: "billet-amina", personne: "Amina KACI", kind: "TICKET" },
  { id: "hotel-amina", personne: "Amina KACI", kind: "HOTEL" },
  { id: "billet-sofiane", personne: "Sofiane MANSOURI", kind: "TICKET" },
];

describe("repartirLecture — le devis El Bahia Voyages de la recette", () => {
  it("chaque montant va à la case du professionnel nommé et de sa nature, et le total tombe juste", () => {
    const r = repartirLecture(LIGNES_EL_BAHIA, CASES, 121200);
    expect(r.montants).toEqual({ "billet-amina": 26400, "billet-sofiane": 22800, "hotel-amina": 36000, "hotel-sofiane": 36000 });
    expect(r.totalReparti).toBe(121200);
    expect(r.ecart).toBeNull();
    expect(r.nonAttribuees).toEqual([]);
  });

  it("lignes mélangées : le résultat est le même — jamais par l'ordre", () => {
    const r = repartirLecture([...LIGNES_EL_BAHIA].reverse(), [...CASES].reverse(), 121200);
    expect(r.montants).toEqual({ "billet-amina": 26400, "billet-sofiane": 22800, "hotel-amina": 36000, "hotel-sofiane": 36000 });
  });

  it("le cachet « FICTIF… CACHET » coupe le nom d'une ligne : sa case reste vide, la ligne est dite, l'écart averti", () => {
    const coupees = [
      ...LIGNES_EL_BAHIA.slice(0, 1),
      { designation: "Billet avion Alger - Oran A/R, 21/04 et 23/04/2027 — Dr", montant: 22800 },
      ...LIGNES_EL_BAHIA.slice(2),
    ];
    const r = repartirLecture(coupees, CASES, 121200);
    expect(r.montants["billet-sofiane"]).toBeNull();
    expect(r.raisons["billet-sofiane"]).toMatch(/aucune ligne lue ne la nomme/);
    // Deux billets choisis : la ligne sans nom ne va à AUCUN des deux (elle n'est pas « la suivante »).
    expect(r.montants["billet-amina"]).toBe(26400);
    expect(r.nonAttribuees).toEqual([expect.objectContaining({ montant: 22800, raison: "elle ne nomme aucun des professionnels choisis" })]);
    expect(r.totalReparti).toBe(98400);
    expect(r.ecart).toMatch(/98[\s  ]400 DZD.*121[\s  ]200 DZD/);
  });

  it("un professionnel nommé qui n'est pas dans la sélection : sa ligne n'est donnée à personne d'autre", () => {
    const r = repartirLecture(LIGNES_EL_BAHIA, CASES.filter((c) => c.personne === "Amina KACI"), 62400);
    expect(r.montants).toEqual({ "billet-amina": 26400, "hotel-amina": 36000 });
    expect(r.nonAttribuees).toHaveLength(2);
    expect(r.ecart).toBeNull();
  });
});

describe("repartirLecture — les ambiguïtés laissent la case vide, et le disent", () => {
  it("deux activités du même médecin, une ligne « atelier » : les deux cases restent vides", () => {
    const cases: CaseARepartir[] = [
      { id: "a1", personne: "Karim BELKACEM", kind: "ACTIVITY" },
      { id: "a2", personne: "Karim BELKACEM", kind: "ACTIVITY" },
    ];
    const r = repartirLecture([{ designation: "Atelier pratique échographie — Pr Karim Belkacem", montant: 15000 }], cases);
    expect(r.montants).toEqual({ a1: null, a2: null });
    expect(r.raisons.a1).toMatch(/plusieurs cases possibles/);
    expect(r.nonAttribuees[0]!.raison).toBe("2 cases choisies lui correspondent");
  });

  it("deux professionnels nommés à égalité : la ligne n'est donnée à aucun", () => {
    const cases: CaseARepartir[] = [
      { id: "x", personne: "Nadia SAIDI", kind: "REGISTRATION" },
      { id: "y", personne: "Nadia BENALI", kind: "REGISTRATION" },
    ];
    const r = repartirLecture([{ designation: "Inscription congrès — Nadia", montant: 20000 }], cases);
    expect(r.montants).toEqual({ x: null, y: null });
    expect(r.nonAttribuees[0]!.raison).toMatch(/à égalité/);
  });

  it("une nature non reconnue, un montant illisible : rien n'est deviné", () => {
    const cases: CaseARepartir[] = [{ id: "h", personne: "Amina KACI", kind: "HOTEL" }];
    expect(repartirLecture([{ designation: "Frais de dossier — Dr Amina KACI", montant: 2000 }], cases).montants.h).toBeNull();
    const r = repartirLecture([{ designation: "Hôtel 2 nuits — Dr Amina KACI", montant: null }], cases);
    expect(r.montants.h).toBeNull();
    expect(r.raisons.h).toMatch(/illisible/);
  });

  it("l'aller et le retour lus en deux lignes s'additionnent dans la case, et c'est dit", () => {
    const cases: CaseARepartir[] = [{ id: "b", personne: "Amina KACI", kind: "TICKET" }];
    const r = repartirLecture([
      { designation: "Vol Alger-Oran 21/04 — Dr Amina Kaci", montant: 13200 },
      { designation: "Vol Oran-Alger 23/04 — Dr Amina Kaci", montant: 13200 },
    ], cases, 26400);
    expect(r.montants.b).toBe(26400);
    expect(r.raisons.b).toBe("2 lignes lues additionnées");
  });

  it("une ligne sans nom va à la case « Pour le groupe » de sa nature", () => {
    const cases: CaseARepartir[] = [
      { id: "g", personne: null, kind: "TRANSPORT" },
      { id: "p", personne: "Amina KACI", kind: "TRANSPORT" },
    ];
    const r = repartirLecture([{ designation: "Navette aéroport — hôtel, groupe de 12", montant: 18000 }], cases);
    expect(r.montants).toEqual({ g: 18000, p: null });
  });

  it("la ligne d'hôtel qui cite le petit-déjeuner reste l'hôtel, même quand une case repas est choisie", () => {
    expect([...naturesDeLaLigne(LIGNES_EL_BAHIA[2]!.designation)]).toEqual(["HOTEL"]);
    const cases: CaseARepartir[] = [
      { id: "h", personne: "Amina KACI", kind: "HOTEL" },
      { id: "r", personne: "Amina KACI", kind: "CATERING" },
    ];
    expect(repartirLecture([LIGNES_EL_BAHIA[2]!], cases).montants).toEqual({ h: 36000, r: null });
  });
});

describe("repartirLecture — un nom lu en partie (recette du 20/12/2026)", () => {
  const cases: CaseARepartir[] = [
    { id: "t-mohamed", personne: "Mohamed BEN SALAH", kind: "TRANSPORT" },
    { id: "t-amina", personne: "Amina KACI", kind: "TRANSPORT" },
  ];
  it("« Ben Aknoun » est un lieu : une particule seule ne nomme personne, la ligne n'est donnée à aucun", () => {
    const r = repartirLecture([{ designation: "Navette aéroport — hôtel Ben Aknoun", montant: 9000 }], cases, 9000);
    expect(r.montants).toEqual({ "t-mohamed": null, "t-amina": null });
    expect(r.nonAttribuees).toEqual([expect.objectContaining({ montant: 9000, raison: "elle ne nomme aucun des professionnels choisis" })]);
    expect(r.ecart).not.toBeNull();
    // Un prénom court (« Ali ») ne suffit pas davantage.
    expect(repartirLecture([{ designation: "Taxi — Ali", montant: 500 }], [{ id: "a", personne: "Ali MANSOURI", kind: "TRANSPORT" }]).montants.a).toBeNull();
  });
  it("un mot distinctif du nom suffit, et la case le dit", () => {
    const r = repartirLecture([{ designation: "Navette aéroport — Dr Salah", montant: 9000 }], cases, 9000);
    expect(r.montants).toEqual({ "t-mohamed": 9000, "t-amina": null });
    expect(r.raisons["t-mohamed"]).toMatch(/nom lu en partie \(« salah »\)/);
  });
});

describe("ecartAuTotal", () => {
  it("à un dinar près, sans total imprimé rien n'est dit", () => {
    expect(ecartAuTotal(121200.4, 121200)).toBeNull();
    expect(ecartAuTotal(100, null)).toBeNull();
    expect(ecartAuTotal(100000, 121200)).toMatch(/ne|imprime/);
  });
});

describe("regrouperSelection — un BC par fiche d'annuaire, sinon par nom (20/12/2026)", () => {
  const cas = (id: string, fournisseur: string | null, fournisseurId: string | null, montantDzd: number) => ({
    id, beneficiaireId: "b", colonne: "BILLETTERIE" as const, kind: "TICKET" as const, libelle: "", etat: "ACCEPTEE" as const, validee: true,
    montantDzd, fournisseur, fournisseurId, voie: "BC" as const, details: [], champs: {} as never, repasCompris: [], repas: null, piecesIds: [],
    bc: null, billetDepose: false, peut: { modifier: false, retirer: false },
  });
  it("deux pièces de la même fiche (noms différents) font UN BC ; un nom seulement tapé, même identique, ne prend pas la fiche d'une autre pièce", () => {
    const t = { pieces: [], cases: [
      cas("1", "EL BAHIA VOYAGES", "fiche-1", 26400),
      cas("2", "El Bahia Voyages (Oran)", "fiche-1", 22800),
      cas("3", "el bahia voyages", null, 36000),
      cas("4", "Tassili Voyages", null, 36000),
    ] };
    const r = regrouperSelection(t, ["4", "3", "2", "1"]);
    // Le RIB, le NIF et le RC d'une fiche ne vont qu'aux pièces pour lesquelles elle a été choisie (recette du 20/12/2026).
    expect(r.bc.map((g) => [g.cle, g.fournisseurId, g.casesIds.sort(), g.totalDzd])).toEqual([
      ["nom:tassili voyages", null, ["4"], 36000],
      ["nom:el bahia voyages", null, ["3"], 36000],
      ["fiche:fiche-1", "fiche-1", ["1", "2"], 49200],
    ]);
    // Deux noms tapés identiques (casse, accents) sans fiche font un BC.
    const u = regrouperSelection({ pieces: [], cases: [cas("5", "Hôtel Médina", null, 1000), cas("6", "HOTEL MEDINA", null, 2000)] }, ["5", "6"]);
    expect(u.bc).toEqual([{ cle: "nom:hotel medina", fournisseur: "Hôtel Médina", fournisseurId: null, casesIds: ["5", "6"], totalDzd: 3000 }]);
  });
});
