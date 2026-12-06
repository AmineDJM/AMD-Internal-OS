import { describe, expect, it } from "vitest";
import { couvertureDesProfessionnels, type PosteCouvrant, type ProfessionnelCouvert } from "./couverture";

/**
 * CE QUE LA PRISE EN CHARGE COUVRE, PROFESSIONNEL PAR PROFESSIONNEL (Direction, 06/12/2026) — la règle pure des puces.
 */

const pro = (id: string, nom: string, p: Partial<ProfessionnelCouvert> = {}): ProfessionnelCouvert => ({ id, nom, personneId: null, ...p });
const poste = (p: Partial<PosteCouvrant> & { kind: string; label: string }): PosteCouvrant => ({ status: "APPROVED", personnes: [], ...p });
const fiche = (nom: string, prenom: string | null = null, personneId: string | null = null) => ({ nom, prenom, personneId });
const cles = (l: { cle: string }[] | undefined) => (l ?? []).map((x) => x.cle);

const KARIMA = pro("k", "Dr BENSALEM Karima", { personneId: "P-K" });
const YACINE = pro("y", "Pr Yacine Ouali");

describe("couvertureDesProfessionnels — les fiches des postes", () => {
  it("la billetterie et l'hôtellerie : rapprochées par la Personne, sinon par le nom (ordre, casse, accents, titre ignorés)", () => {
    const c = couvertureDesProfessionnels([KARIMA, YACINE], [
      poste({ kind: "TICKETING", label: "Billetterie Alger – Paris", personnes: [fiche("Inconnu", null, "P-K"), fiche("OUALI", "Yacine")] }),
      poste({ kind: "ACCOMMODATION", label: "Hôtel Novotel", status: "PENDING", personnes: [fiche("Bensalem", "Karima")] }),
    ]);
    expect(cles(c.parProfessionnel.k)).toEqual(["BILLET", "HOTEL"]);
    expect(cles(c.parProfessionnel.y)).toEqual(["BILLET"]);
    expect(c.parProfessionnel.k!.find((p) => p.cle === "HOTEL")).toMatchObject({ libelle: "Hôtel", accorde: false, origines: ["Hôtel Novotel"] });
    expect(c.parProfessionnel.y![0]).toMatchObject({ libelle: "Billet", accorde: true });
    expect(c.groupe).toEqual([]);
    expect(c.horsListe).toEqual([]);
  });

  it("une même couverture se dit une fois — accordée si l'un de ses postes l'est, avec tous ses postes au survol", () => {
    const c = couvertureDesProfessionnels([KARIMA], [
      poste({ kind: "TICKETING", label: "Aller", status: "PENDING", personnes: [fiche("Bensalem", "Karima")] }),
      poste({ kind: "TICKETING", label: "Retour", personnes: [fiche("Bensalem", "Karima")] }),
    ]);
    expect(c.parProfessionnel.k).toEqual([{ cle: "BILLET", libelle: "Billet", accorde: true, origines: ["Aller", "Retour"] }]);
  });

  it("une fiche qui nomme quelqu'un d'absent de la liste se dit « hors de la liste »", () => {
    const c = couvertureDesProfessionnels([KARIMA], [poste({ kind: "TICKETING", label: "Billetterie", personnes: [fiche("Haddad", "Amine")] })]);
    expect(c.parProfessionnel.k).toEqual([]);
    expect(c.horsListe).toEqual([{ nom: "Amine Haddad", puces: [expect.objectContaining({ cle: "BILLET" })] }]);
  });

  it("un poste refusé ne couvre personne ; un stand, une salle, du matériel ne sont pas une couverture", () => {
    const c = couvertureDesProfessionnels([KARIMA], [
      poste({ kind: "TICKETING", label: "Billetterie", status: "REJECTED", personnes: [fiche("Bensalem", "Karima")] }),
      poste({ kind: "STAND", label: "Stand — Karima Bensalem" }),
      poste({ kind: "VENUE", label: "Salle" }),
      poste({ kind: "STOCK_MATERIAL", label: "Kakémonos" }),
    ]);
    expect(c.parProfessionnel.k).toEqual([]);
    expect(c.groupe).toEqual([]);
  });
});

describe("couvertureDesProfessionnels — les postes sans fiche", () => {
  it("les natures prêtes reconnues à leur libellé : inscription, frais de visa, per diem — pour le groupe s'ils ne nomment personne", () => {
    const c = couvertureDesProfessionnels([KARIMA, YACINE], [
      poste({ kind: "SERVICE", label: "Inscription au congrès" }),
      poste({ kind: "OTHER", label: "Frais de visa" }),
      poste({ kind: "OTHER", label: "Per diem", status: "DRAFT" }),
      poste({ kind: "DINNER", label: "Dîner de gala" }),
      poste({ kind: "TRAVEL", label: "Transferts aéroport" }),
    ]);
    expect(cles(c.groupe)).toEqual(["DEPLACEMENT", "REPAS", "INSCRIPTION", "VISA", "PER_DIEM"]);
    expect(c.groupe.find((p) => p.cle === "PER_DIEM")).toMatchObject({ libelle: "Per diem", accorde: false });
    expect(c.parProfessionnel.k).toEqual([]);
  });

  it("un poste qui NOMME le professionnel (libellé ou note, tous les mots de son nom) le couvre, lui seul", () => {
    const c = couvertureDesProfessionnels([KARIMA, YACINE], [
      poste({ kind: "OTHER", label: "Frais de visa", notes: "Pour le Pr Ouali Yacine (rendez-vous consulat le 12)" }),
      poste({ kind: "SERVICE", label: "Inscription — Karima" }),
    ]);
    expect(cles(c.parProfessionnel.y)).toEqual(["VISA"]);
    // « Karima » seul ne nomme pas « Karima Bensalem » : l'inscription reste pour le groupe.
    expect(cles(c.parProfessionnel.k)).toEqual([]);
    expect(cles(c.groupe)).toEqual(["INSCRIPTION"]);
  });

  it("un poste « Autre » que rien ne reconnaît garde son libellé — s'il nomme quelqu'un", () => {
    const c = couvertureDesProfessionnels([YACINE], [poste({ kind: "OTHER", label: "Assurance voyage Yacine Ouali" })]);
    expect(c.parProfessionnel.y).toEqual([{ cle: "AUTRE", libelle: "Assurance voyage Yacine Ouali", accorde: true, origines: ["Assurance voyage Yacine Ouali"] }]);
  });

  it("le poster d'un orateur (impression) le couvre quand il le nomme", () => {
    const c = couvertureDesProfessionnels([YACINE, KARIMA], [poste({ kind: "PRINTING", label: "Impression de poster", notes: "Poster du Pr Ouali Yacine" })]);
    expect(c.parProfessionnel.y!.map((p) => p.libelle)).toEqual(["Impression de poster"]);
    expect(c.parProfessionnel.k).toEqual([]);
  });
});

describe("couvertureDesProfessionnels — le dossier détaillé (circuit d'avant)", () => {
  it("les prestations de la fiche voyageur d'avant donnent leurs puces ; « sans objet » ne couvre rien ; réglée = accordée", () => {
    const c = couvertureDesProfessionnels([pro("k", "Karima Bensalem", {
      prestations: [
        { serviceKind: "TICKET", label: "Billet", status: "SETTLED" },
        { serviceKind: "HOTEL", label: "Hôtel", status: "WAIVED" },
        { serviceKind: "REGISTRATION", label: "Inscription", status: "REQUESTED" },
        { serviceKind: "OTHER", label: "Per diem", status: "PROVIDED" },
      ],
    })], []);
    expect(c.parProfessionnel.k!.map((p) => [p.cle, p.accorde])).toEqual([["BILLET", true], ["INSCRIPTION", false], ["PER_DIEM", false]]);
  });
});
