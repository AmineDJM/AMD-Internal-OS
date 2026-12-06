import { describe, expect, it } from "vitest";
import { motsDuNom } from "@/modules/referentiels/partage";
import {
  adresseRegistre, agregerRegistre, anneeDeLAvantage, attribuerPostePec, CLE_NON_RATTACHES, concentrationDesAvantages, ficheDuProfessionnel, filtrerAvantages,
  FILTRES_AVANTAGES_VIDES, lireFiltresAvantages, natureDuPostePec, NOM_NON_DESIGNE, partPayee, partsEgales, posteEstUnAvantage, resoudreFusions, resteAPayer,
  type Avantage, type FicheNominative, type PersonneDeLaListe, type ProfessionnelAvantages,
} from "./avantages";

/** Le registre des avantages aux professionnels de santé — les règles pures (agrégation, concentration, non-rattachés). */

let seq = 0;
const av = (o: Partial<Avantage>): Avantage => ({
  id: `a${++seq}`, doctorId: "d1", nomLibre: null, date: "2026-03-10T09:00:00.000Z", nature: "PEC_BILLET", objet: "Congrès X — Billet",
  engageDzd: 100_000, payeDzd: 100_000, societeId: "s1", demandeur: null, reference: null, href: null, ...o,
});
const pro = (id: string, o: Partial<ProfessionnelAvantages> = {}): [string, ProfessionnelAvantages] =>
  [id, { doctorId: id, nom: `Dr ${id}`, specialite: "Cardiologie", etablissement: "CHU", wilaya: "Alger", lettre: "A", ...o }];

describe("registre des avantages — règles pures", () => {
  it("l'année se lit à l'heure d'Alger", () => {
    expect(anneeDeLAvantage("2025-12-31T23:30:00.000Z")).toBe(2026);
    expect(anneeDeLAvantage("2025-12-31T22:30:00.000Z")).toBe(2025);
  });

  it("engagé non payé = engagé − payé, jamais négatif ; un montant non attribuable ne reste rien", () => {
    expect(resteAPayer({ engageDzd: 150_000.5, payeDzd: 100_000 })).toBe(50_000.5);
    expect(resteAPayer({ engageDzd: 100, payeDzd: 120 })).toBe(0);
    expect(resteAPayer({ engageDzd: null, payeDzd: null })).toBe(0);
  });

  it("agrège par professionnel et par année ; les noms libres vont dans une seule ligne « non rattachés », en dernier", () => {
    const pros = new Map([pro("d1"), pro("d2", { specialite: "Oncologie", wilaya: "Oran" })]);
    const tous = [
      av({ doctorId: "d1", payeDzd: 60_000, engageDzd: 100_000 }),
      av({ doctorId: "d1", nature: "SPONSORING", payeDzd: 40_000, engageDzd: 40_000, date: "2026-06-01T00:00:00.000Z", objet: "Sponsoring A" }),
      av({ doctorId: "d1", date: "2025-05-01T00:00:00.000Z" }),
      av({ doctorId: "d2", payeDzd: 300_000, engageDzd: 300_000 }),
      av({ doctorId: null, nomLibre: "Pr Benali", payeDzd: 50_000, engageDzd: 50_000 }),
      av({ doctorId: null, nomLibre: "Dr Haddad", payeDzd: 0, engageDzd: 20_000 }),
      av({ doctorId: "d2", engageDzd: null, payeDzd: null, nature: "EVENEMENT" }),
    ];
    const f2026 = filtrerAvantages(tous, { ...FILTRES_AVANTAGES_VIDES, annee: 2026 }, pros);
    const r = agregerRegistre(f2026, pros);
    expect(r.payeDzd).toBe(450_000);
    expect(r.resteDzd).toBe(60_000);
    expect(r.lignes.map((l) => l.cle)).toEqual(["d2", "d1", CLE_NON_RATTACHES]);
    const d1 = r.lignes.find((l) => l.cle === "d1")!;
    expect(d1).toMatchObject({ nombre: 2, payeDzd: 100_000, resteDzd: 40_000, dernierObjet: "Sponsoring A", specialite: "Cardiologie", lettre: "A" });
    expect(d1.part).toBeCloseTo(100_000 / 450_000);
    const d2 = r.lignes.find((l) => l.cle === "d2")!;
    expect(d2.nombre).toBe(2);
    expect(d2.sansMontant).toBe(1);
    const libres = r.lignes.at(-1)!;
    expect(libres).toMatchObject({ doctorId: null, nombre: 2, payeDzd: 50_000, resteDzd: 20_000, noms: ["Dr Haddad", "Pr Benali"] });

    // Spécialité / wilaya : un nom libre n'en a pas, il sort ; la société et la nature filtrent l'avantage.
    expect(filtrerAvantages(tous, { ...FILTRES_AVANTAGES_VIDES, specialite: "Oncologie" }, pros).every((a) => a.doctorId === "d2")).toBe(true);
    expect(filtrerAvantages(tous, { ...FILTRES_AVANTAGES_VIDES, wilaya: "Alger" }, pros).every((a) => a.doctorId === "d1")).toBe(true);
    expect(filtrerAvantages(tous, { ...FILTRES_AVANTAGES_VIDES, nature: "SPONSORING" }, pros)).toHaveLength(1);
    expect(filtrerAvantages([...tous, av({ societeId: "s2" })], { ...FILTRES_AVANTAGES_VIDES, societeId: "s2" }, pros)).toHaveLength(1);
  });

  it("concentration : top 10 et top 20 % des bénéficiaires, sur le payé ; les non-rattachés comptent au total, pas au classement", () => {
    const pros = new Map(Array.from({ length: 12 }, (_, i) => pro(`p${i}`)));
    const tous = Array.from({ length: 12 }, (_, i) => av({ doctorId: `p${i}`, payeDzd: (i + 1) * 10_000, engageDzd: (i + 1) * 10_000 }));
    tous.push(av({ doctorId: null, nomLibre: "Inconnu", payeDzd: 220_000, engageDzd: 220_000 }));
    const c = concentrationDesAvantages(agregerRegistre(tous, pros));
    // Total payé = 780 000 + 220 000 = 1 000 000 ; top 10 = 120 000 + … + 30 000 = 750 000.
    expect(c.beneficiaires).toBe(12);
    expect(c.top10).toMatchObject({ professionnels: 10, payeDzd: 750_000 });
    expect(c.top10.part).toBeCloseTo(0.75);
    // 20 % de 12 = 2,4 → 3 professionnels : 120 000 + 110 000 + 100 000.
    expect(c.top20pct).toMatchObject({ professionnels: 3, payeDzd: 330_000 });
    expect(c.top20pct.part).toBeCloseTo(0.33);
    expect(concentrationDesAvantages(agregerRegistre([], pros))).toMatchObject({ beneficiaires: 0, top10: { part: null }, top20pct: { professionnels: 0, part: null } });
  });

  it("la fiche : chronologie la plus récente d'abord, totaux par année et par nature", () => {
    const f = ficheDuProfessionnel([
      av({ date: "2025-04-01T00:00:00.000Z", nature: "PEC_HOTEL", payeDzd: 30_000, engageDzd: 30_000 }),
      av({ date: "2026-02-01T00:00:00.000Z", nature: "PEC_BILLET", payeDzd: 0, engageDzd: 80_000 }),
      av({ date: "2026-09-01T00:00:00.000Z", nature: "PEC_BILLET", payeDzd: 50_000, engageDzd: 50_000 }),
    ]);
    expect(f.chronologie.map((a) => a.date.slice(0, 7))).toEqual(["2026-09", "2026-02", "2025-04"]);
    expect(f.parAnnee).toEqual([
      { annee: 2026, nombre: 2, payeDzd: 50_000, resteDzd: 80_000 },
      { annee: 2025, nombre: 1, payeDzd: 30_000, resteDzd: 0 },
    ]);
    expect(f.parNature.map((n) => [n.nature, n.nombre, n.payeDzd, n.resteDzd])).toEqual([["PEC_BILLET", 2, 50_000, 80_000], ["PEC_HOTEL", 1, 30_000, 0]]);
    expect(f.total).toEqual({ nombre: 3, payeDzd: 80_000, resteDzd: 80_000 });
  });

  it("les fiches fusionnées remontent à leur survivante (chaîne suivie, boucle coupée)", () => {
    const vers = resoudreFusions([{ absorbeeId: "a", gardeId: "b" }, { absorbeeId: "b", gardeId: "c" }, { absorbeeId: "x", gardeId: "y" }, { absorbeeId: "y", gardeId: "x" }]);
    expect(vers("a")).toBe("c");
    expect(vers("c")).toBe("c");
    expect(vers("z")).toBe("z");
    expect(["x", "y"]).toContain(vers("x"));
  });

  it("la part payée d'un montant attribué suit la proportion réglée de la demande, sans la dépasser", () => {
    expect(partPayee(100_000, 400_000, 200_000)).toBe(50_000);
    expect(partPayee(100_000, 400_000, 500_000)).toBe(100_000);
    expect(partPayee(100_000, 0, 0)).toBe(0);
  });

  it("les filtres de l'adresse : l'année en cours par défaut, « toutes », une nature inconnue ignorée", () => {
    const lire = (q: string) => { const p = new URLSearchParams(q); return lireFiltresAvantages((k) => p.get(k), 2026); };
    expect(lire("")).toEqual({ ...FILTRES_AVANTAGES_VIDES, annee: 2026 });
    expect(lire("annee=toutes&nature=PIRATE&societe=s1")).toEqual({ ...FILTRES_AVANTAGES_VIDES, societeId: "s1" });
    const f = lire("annee=2025&nature=SPONSORING&wilaya=Oran&specialite=Cardiologie");
    expect(f).toEqual({ annee: 2025, societeId: null, nature: "SPONSORING", specialite: "Cardiologie", wilaya: "Oran" });
    const url = adresseRegistre("/admin/avantages", f, "d1");
    expect(url.startsWith("/admin/avantages?")).toBe(true);
    const relu = new URLSearchParams(url.split("?")[1]);
    expect(lireFiltresAvantages((k) => relu.get(k), 2026)).toEqual(f);
    expect(relu.get("pro")).toBe("d1");
  });
});

/**
 * LES POSTES D'UNE PRISE EN CHARGE (Direction, 06/12/2026) — à qui revient chaque poste : ses fiches nominatives, sinon la
 * liste acceptée à parts égales, sinon les non-rattachés sur la demande. Au centime.
 */
describe("registre des avantages — les postes d'une prise en charge", () => {
  // La clé du nom que la lecture serveur fournit : celle du référentiel.
  const cle = (nom: string) => [...motsDuNom(nom)].sort().join(" ");
  const pers = (id: string, o: Partial<PersonneDeLaListe> = {}): PersonneDeLaListe =>
    ({ id, doctorId: `doc-${id}`, nom: `Nom ${id}`, noms: [], personneIds: [], statut: "APPROVED", ...o });
  const fiche = (id: string, nom: string, prenom: string | null = null, personneId: string | null = null): FicheNominative => ({ id, nom, prenom, personneId });
  /** Une somme exacte, au centime (sans l'erreur des flottants). */
  const somme = (xs: number[]) => xs.reduce((s, x) => s + Math.round(x * 100), 0) / 100;

  it("les parts égales tombent au centime : leur somme est le montant, le reste va à la première", () => {
    expect(partsEgales(100_000.01, 3)).toEqual([33_333.35, 33_333.33, 33_333.33]);
    expect(partsEgales(1_000, 3)).toEqual([333.34, 333.33, 333.33]);
    expect(partsEgales(0.02, 3)).toEqual([0.02, 0, 0]);
    expect(partsEgales(500, 0)).toEqual([]);
    for (const [m, k] of [[1, 7], [999_999.99, 13], [123_456.78, 4], [0.05, 9]] as const) expect(somme(partsEgales(m, k))).toBe(m);
  });

  it("la nature d'un poste : billetterie, hôtellerie, sinon « autre poste » ; le stand, la salle, le traiteur… ne sont l'avantage de personne", () => {
    expect(["TICKETING", "ACCOMMODATION", "DINNER", "OTHER"].map((k) => natureDuPostePec(k))).toEqual(["PEC_BILLET", "PEC_HOTEL", "PEC_AUTRE", "PEC_AUTRE"]);
    expect(["TICKETING", "ACCOMMODATION", "TRAVEL", "DINNER", "SERVICE", "OTHER", "CONSULTING", "INDIRECT_SUPPORT"].every((k) => posteEstUnAvantage(k))).toBe(true);
    expect(["STAND", "SYMPOSIUM", "VENUE", "CATERING", "PRINTING", "PROMO_MATERIAL", "STOCK_MATERIAL", "ASSOCIATION_SUPPORT"].some((k) => posteEstUnAvantage(k))).toBe(false);
  });

  it("1 · les fiches nominatives désignent — la Personne du référentiel d'abord, puis le nom (ordre, casse, titres) ; une fiche inconnue garde son nom", () => {
    const liste = [pers("a", { noms: ["Dr Karim Amrani"], personneIds: ["P-a"] }), pers("b", { noms: ["Ahmed Benali"] }), pers("z", { noms: ["Zina Zerrouki"] })];
    const parts = attribuerPostePec({
      accordeDzd: 100_000.01, payeDzd: 50_000,
      fiches: [fiche("f1", "Amrany", "K.", "P-a"), fiche("f2", "BENALI", "ahmed"), fiche("f3", "Inconnu", "Sami")],
    }, liste, cle);
    // a par sa Personne (le nom de la fiche est mal écrit), b par son nom ; z, sans fiche, n'a rien : la fiche fait foi.
    expect(parts.map((x) => [x.cle, x.doctorId, x.nomLibre, x.engageDzd, x.payeDzd, x.mode])).toEqual([
      ["doc-a", "doc-a", null, 33_333.35, 16_666.68, "FICHE"],
      ["doc-b", "doc-b", null, 33_333.33, 16_666.66, "FICHE"],
      ["fiche:inconnu sami", null, "Sami Inconnu", 33_333.33, 16_666.66, "FICHE"],
    ]);
    expect(somme(parts.map((x) => x.engageDzd))).toBe(100_000.01);
    expect(somme(parts.map((x) => x.payeDzd))).toBe(50_000);
    expect(parts[0]!.note).toBe("Part égale : 1 fiche nominative sur 3");
    expect(parts[2]!.note).toContain("Aucune personne de la liste de la demande ne porte ce nom");
  });

  it("1 · deux fiches d'une personne font UNE part ; l'écartée que la fiche nomme la reçoit (note) ; deux homonymes sur la liste : aucun ; un profil libre garde son nom", () => {
    const liste = [
      pers("a", { noms: ["Karim Amrani"] }), pers("r", { noms: ["Nadia Cherif"], statut: "REJECTED" }),
      pers("h1", { noms: ["Ali Haddad"] }), pers("h2", { noms: ["Dr HADDAD Ali"] }),
      pers("l", { doctorId: null, nom: "Pr Yacine Libre", noms: ["Yacine Libre"] }),
    ];
    const parts = attribuerPostePec({
      accordeDzd: 500, payeDzd: 0,
      fiches: [fiche("f1", "Amrani", "Karim"), fiche("f2", "Cherif", "Nadia"), fiche("f3", "Haddad", "Ali"), fiche("f4", "AMRANI", "Karim"), fiche("f5", "Libre", "Yacine")],
    }, liste, cle);
    expect(parts.map((x) => [x.cle, x.doctorId, x.nomLibre, x.engageDzd, x.payeDzd])).toEqual([
      ["doc-a", "doc-a", null, 200, 0], ["doc-r", "doc-r", null, 100, 0], ["fiche:ali haddad", null, "Ali Haddad", 100, 0], ["liste:l", null, "Pr Yacine Libre", 100, 0],
    ]);
    expect(parts[0]!.note).toBe("Part égale : 2 fiches nominatives sur 5");
    expect(parts[1]!.note).toContain("Personne écartée de la liste par la Direction Marketing");
    expect(parts[2]!.note).toContain("Plusieurs personnes de la liste portent ce nom");
  });

  it("2 · sans fiche : à parts égales entre les professionnels ACCEPTÉS — l'écarté, le retiré, le proposé n'ont rien ; un praticien inscrit deux fois, une part", () => {
    const liste = [
      pers("a"), pers("x", { statut: "REJECTED" }), pers("b"), pers("w", { statut: "WITHDRAWN" }), pers("p", { statut: "PROPOSED" }),
      pers("a2", { doctorId: "doc-a" }), pers("l", { doctorId: null, nom: "Pr Libre" }),
    ];
    const parts = attribuerPostePec({ accordeDzd: 1_000, payeDzd: 400, fiches: [] }, liste, cle);
    expect(parts.map((x) => [x.cle, x.doctorId, x.nomLibre, x.engageDzd, x.payeDzd, x.mode])).toEqual([
      ["doc-a", "doc-a", null, 333.34, 133.34, "LISTE"],
      ["doc-b", "doc-b", null, 333.33, 133.33, "LISTE"],
      ["liste:l", null, "Pr Libre", 333.33, 133.33, "LISTE"],
    ]);
    expect(parts[0]!.note).toContain("réparti entre les 3 professionnels acceptés");
    // Un seul accepté : tout le poste lui revient. Quelques centimes entre trois : une part nulle n'est l'avantage de personne.
    expect(attribuerPostePec({ accordeDzd: 1_000, payeDzd: 0, fiches: [] }, [pers("a"), pers("x", { statut: "REJECTED" })], cle))
      .toMatchObject([{ doctorId: "doc-a", engageDzd: 1_000, payeDzd: 0, mode: "LISTE" }]);
    expect(attribuerPostePec({ accordeDzd: 0.02, payeDzd: 0, fiches: [] }, [pers("a"), pers("b"), pers("c")], cle)).toMatchObject([{ doctorId: "doc-a", engageDzd: 0.02 }]);
  });

  it("3 · ni fiche ni professionnel accepté : les non-rattachés, sur la demande — jamais perdu ; rien d'accordé ni de réglé, rien d'attribué", () => {
    expect(attribuerPostePec({ accordeDzd: 30_000, payeDzd: 10_000, fiches: [] }, [pers("p", { statut: "PROPOSED" }), pers("x", { statut: "REJECTED" })], cle)).toEqual([{
      cle: "demande", doctorId: null, nomLibre: NOM_NON_DESIGNE, engageDzd: 30_000, payeDzd: 10_000, mode: "DEMANDE",
      note: expect.stringContaining("à rattacher sur la demande"),
    }]);
    expect(attribuerPostePec({ accordeDzd: 30_000, payeDzd: 0, fiches: [] }, [], cle)).toMatchObject([{ doctorId: null, nomLibre: NOM_NON_DESIGNE, mode: "DEMANDE" }]);
    expect(attribuerPostePec({ accordeDzd: 0, payeDzd: 0, fiches: [fiche("f", "Amrani")] }, [pers("a", { noms: ["Amrani"] })], cle)).toEqual([]);
    // Réglé au-delà de l'accordé : l'engagé suit le réglé — jamais un payé au-delà de l'engagé.
    expect(attribuerPostePec({ accordeDzd: 100, payeDzd: 150, fiches: [] }, [], cle)).toMatchObject([{ engageDzd: 150, payeDzd: 150 }]);
  });

  it("au centime, toujours : Σ engagé = le poste, Σ payé = le réglé, et nul n'a plus de payé que d'engagé", () => {
    const liste = Array.from({ length: 7 }, (_, i) => pers(`p${i}`));
    const cas = [[0.05, 0.04, 3], [0.03, 0.02, 3], [100_000.01, 99_999.99, 7], [1, 0.99, 6], [250_000, 1, 4], [3, 3, 7], [10, 0.07, 5]] as const;
    for (const [accorde, paye, k] of cas) {
      for (const fiches of [[], Array.from({ length: k }, (_, i) => fiche(`f${i}`, `Nom${i}`))]) {
        const parts = attribuerPostePec({ accordeDzd: accorde, payeDzd: paye, fiches }, liste.slice(0, k), cle);
        expect(parts).toHaveLength(k);
        expect(somme(parts.map((x) => x.engageDzd))).toBe(Math.max(accorde, paye));
        expect(somme(parts.map((x) => x.payeDzd))).toBe(paye);
        for (const x of parts) expect(x.payeDzd).toBeLessThanOrEqual(x.engageDzd);
      }
    }
  });
});
