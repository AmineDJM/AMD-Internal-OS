import { describe, expect, it } from "vitest";
import {
  attendLaValidation, colonneDuPosteHistorique, detailsDeLaCase, etatDeLaCase, gestesDeLaCase, libelleDeLaCase, lireRepasCompris, lireRepasDeLaCase,
  nuits, regardDuTableau, totalDeLaLigne, totauxDesCases, type FaitsCase,
} from "./tableau-etats";
import { regrouperSelection, REPAS_VIDE, type CaseVue, type ChampsCase, type PieceVue } from "./tableau";

/**
 * LE TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — les règles pures du serveur : l'état d'une case lu sur ses
 * faits, les repas, le libellé et le détail, la colonne d'un poste d'avant, le regard et les gestes, les totaux, et le
 * regroupement « un BC par fournisseur, un paiement par pièce » que l'écran affiche et que l'action applique.
 */

const base: FaitsCase = {
  statutLigne: "APPROVED", estGroupe: false, retiree: false, validee: false, pieces: [], lignesBc: [], billetDepose: false, ordre: null, prixValide: false,
};
const f = (o: Partial<FaitsCase>): FaitsCase => ({ ...base, ...o });
const VIDE: ChampsCase = { libelle: null, dateDebut: null, dateFin: null, villeDepart: null, villeArrivee: null, transport: null, trajet: null, hotel: null, ville: null, chambre: null, notes: null };

describe("l'état d'une case", () => {
  it("cochée → validée → pièce à accepter → acceptée → dans un BC → émise → paiement demandé → payée", () => {
    expect(etatDeLaCase(f({}))).toBe("A_VALIDER");
    expect(etatDeLaCase(f({ validee: true }))).toBe("A_CHIFFRER");
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "PENDING", paiementDemande: false, payee: false }] }))).toBe("PIECE_A_ACCEPTER");
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "ACCEPTED", paiementDemande: false, payee: false }] }))).toBe("ACCEPTEE");
    const acceptee = [{ statut: "ACCEPTED" as const, paiementDemande: false, payee: false }];
    expect(etatDeLaCase(f({ validee: true, pieces: acceptee, lignesBc: [{ statut: "ACTIVE", paiementDemande: false, payee: false }] }))).toBe("DANS_UN_BC");
    expect(etatDeLaCase(f({ validee: true, pieces: acceptee, lignesBc: [{ statut: "ACTIVE", paiementDemande: false, payee: false }], billetDepose: true }))).toBe("EMISE");
    expect(etatDeLaCase(f({ validee: true, pieces: acceptee, lignesBc: [{ statut: "ACHETEE", paiementDemande: false, payee: false }] }))).toBe("EMISE");
    expect(etatDeLaCase(f({ validee: true, pieces: acceptee, lignesBc: [{ statut: "ACHETEE", paiementDemande: true, payee: false }] }))).toBe("PAIEMENT_DEMANDE");
    expect(etatDeLaCase(f({ validee: true, pieces: acceptee, lignesBc: [{ statut: "ACHETEE", paiementDemande: true, payee: true }] }))).toBe("PAYEE");
  });

  it("le paiement direct d'une pièce se lit sur la pièce, ou sur l'ordre de la case", () => {
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "ACCEPTED", paiementDemande: true, payee: false }] }))).toBe("PAIEMENT_DEMANDE");
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "ACCEPTED", paiementDemande: true, payee: true }] }))).toBe("PAYEE");
    expect(etatDeLaCase(f({ ordre: { payee: false } }))).toBe("PAIEMENT_DEMANDE");
  });

  it("une pièce refusée ne compte pas ; une ligne de BC barrée non plus", () => {
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "REJECTED", paiementDemande: false, payee: false }] }))).toBe("A_CHIFFRER");
    expect(etatDeLaCase(f({ validee: true, pieces: [{ statut: "ACCEPTED", paiementDemande: false, payee: false }], lignesBc: [{ statut: "RETIREE_AVANT_ACHAT", paiementDemande: false, payee: false }] }))).toBe("ACCEPTEE");
  });

  it("une ligne refusée ou retirée, une case retirée : « Refusée » — jamais pour la ligne du groupe", () => {
    expect(etatDeLaCase(f({ statutLigne: "REJECTED", validee: true }))).toBe("REFUSEE");
    expect(etatDeLaCase(f({ statutLigne: "WITHDRAWN" }))).toBe("REFUSEE");
    expect(etatDeLaCase(f({ retiree: true, validee: true }))).toBe("REFUSEE");
    expect(etatDeLaCase(f({ statutLigne: "APPROVED", estGroupe: true, validee: true }))).toBe("A_CHIFFRER");
  });

  it("d'avant le tableau : un prix validé par la Direction Marketing vaut une pièce acceptée", () => {
    expect(etatDeLaCase(f({ validee: true, prixValide: true }))).toBe("ACCEPTEE");
  });

  it("« Valider les cases cochées » ne compte que les lignes accordées et celle du groupe", () => {
    expect(attendLaValidation("A_VALIDER", { statut: "APPROVED", estGroupe: false })).toBe(true);
    expect(attendLaValidation("A_VALIDER", { statut: "PROPOSED", estGroupe: false })).toBe(false);
    expect(attendLaValidation("A_VALIDER", { statut: "APPROVED", estGroupe: true })).toBe(true);
    expect(attendLaValidation("A_CHIFFRER", { statut: "APPROVED", estGroupe: false })).toBe(false);
  });
});

describe("les repas", () => {
  it("compris dans l'hôtel : les repas connus, sans doublon, dans l'ordre de la journée", () => {
    expect(lireRepasCompris('["DINER","PETIT_DEJEUNER","PETIT_DEJEUNER","GOUTER"]')).toEqual(["PETIT_DEJEUNER", "DINER"]);
    expect(lireRepasCompris(["DEJEUNER"])).toEqual(["DEJEUNER"]);
    expect(lireRepasCompris("pas du json")).toEqual([]);
  });

  it("pris en charge à part : un mode connu, un nombre entier positif, des dates — le reste « non »", () => {
    const r = lireRepasDeLaCase(JSON.stringify({ DINER: { mode: "PRIS_EN_CHARGE", nombre: "2", dates: " 28/08 et 29/08 " }, DEJEUNER: { mode: "HOTEL" }, PETIT_DEJEUNER: { mode: "BIZARRE", nombre: -3 } }));
    expect(r).toEqual({
      PETIT_DEJEUNER: { mode: "NON", nombre: null, dates: null },
      DEJEUNER: { mode: "HOTEL", nombre: null, dates: null },
      DINER: { mode: "PRIS_EN_CHARGE", nombre: 2, dates: "28/08 et 29/08" },
    });
    expect(lireRepasDeLaCase("[1,2]")).toBeNull();
    expect(lireRepasDeLaCase(null)).toBeNull();
  });
});

describe("le libellé et le détail d'une case", () => {
  it("un billet se nomme par son trajet, un hôtel par son nom — un libellé saisi l'emporte", () => {
    expect(libelleDeLaCase("BILLETTERIE", { ...VIDE, libelle: "Billet", villeDepart: "Alger", villeArrivee: "Barcelone" })).toBe("Billet Alger → Barcelone");
    expect(libelleDeLaCase("HOTELLERIE", { ...VIDE, hotel: "Mar Blau" })).toBe("Hôtel Mar Blau");
    expect(libelleDeLaCase("AUTRES", { ...VIDE, libelle: "Per diem" })).toBe("Per diem");
    expect(libelleDeLaCase("ACTIVITES", VIDE)).toBe("Activité");
  });

  it("le détail d'un hôtel : dates, nuits, chambre, repas compris ; d'un billet : mode, trajet, aller, retour", () => {
    const hotel = detailsDeLaCase("HOTELLERIE", { ...VIDE, hotel: "Mar Blau", ville: "Barcelone", dateDebut: "2027-08-26", dateFin: "2027-08-31", chambre: "Single" }, ["PETIT_DEJEUNER"], null);
    expect(hotel).toEqual([
      { libelle: "Hôtel", valeur: "Mar Blau" }, { libelle: "Ville", valeur: "Barcelone" }, { libelle: "Arrivée", valeur: "26/08/2027" },
      { libelle: "Départ", valeur: "31/08/2027" }, { libelle: "Nuits", valeur: "5" }, { libelle: "Chambre", valeur: "Single" },
      { libelle: "Repas compris", valeur: "petit-déjeuner" },
    ]);
    const billet = detailsDeLaCase("BILLETTERIE", { ...VIDE, transport: "AVION", trajet: "ALLER_RETOUR", villeDepart: "Alger", villeArrivee: "Barcelone", dateDebut: "2027-08-26" }, [], null);
    expect(billet).toEqual([{ libelle: "Mode", valeur: "Avion" }, { libelle: "Trajet", valeur: "Alger → Barcelone, aller-retour" }, { libelle: "Aller", valeur: "26/08/2027" }]);
    const repas = detailsDeLaCase("REPAS", VIDE, [], { ...REPAS_VIDE, DINER: { mode: "PRIS_EN_CHARGE", nombre: 1, dates: "28/08" } });
    expect(repas.map((d) => d.valeur)).toEqual(["non pris en charge", "non pris en charge", "pris en charge · 1 repas · 28/08"]);
    expect(nuits("2027-08-31", "2027-08-26")).toBeNull();
  });
});

describe("les postes d'avant le tableau, rangés sous leur colonne", () => {
  it("billetterie, hôtellerie, dîners, déplacement ; « Autre » d'inscription ou de visa ; le reste en « Autres »", () => {
    expect(colonneDuPosteHistorique("TICKETING", "Billets")).toBe("BILLETTERIE");
    expect(colonneDuPosteHistorique("ACCOMMODATION", null)).toBe("HOTELLERIE");
    expect(colonneDuPosteHistorique("DINNER", "Dîner de gala")).toBe("REPAS");
    expect(colonneDuPosteHistorique("TRAVEL", "Navette")).toBe("DEPLACEMENT");
    expect(colonneDuPosteHistorique("OTHER", "Frais d'inscription au congrès")).toBe("INSCRIPTION");
    expect(colonneDuPosteHistorique("OTHER", "Frais de VISA")).toBe("VISA");
    expect(colonneDuPosteHistorique("OTHER", "Per diem")).toBe("AUTRES");
    expect(colonneDuPosteHistorique("CATERING", "Traiteur")).toBe("AUTRES");
  });
});

describe("le regard et les gestes", () => {
  it("Direction d'abord, puis l'assistante, le demandeur, un lecteur — sinon rien", () => {
    expect(regardDuTableau({ direction: true, assistante: true, demandeur: true, lecteur: true })).toBe("DIRECTION");
    expect(regardDuTableau({ direction: false, assistante: true, demandeur: true, lecteur: true })).toBe("ASSISTANTE");
    expect(regardDuTableau({ direction: false, assistante: false, demandeur: true, lecteur: true })).toBe("DEMANDEUR");
    expect(regardDuTableau({ direction: false, assistante: false, demandeur: false, lecteur: true })).toBe("LECTURE");
    expect(regardDuTableau({ direction: false, assistante: false, demandeur: false, lecteur: false })).toBeNull();
  });

  it("la Direction retire tant que rien n'est engagé ; le demandeur, tant que la case n'est pas validée ; la lecture, jamais", () => {
    expect(gestesDeLaCase("DIRECTION", "ACCEPTEE")).toEqual({ modifier: true, retirer: true });
    expect(gestesDeLaCase("DIRECTION", "DANS_UN_BC")).toEqual({ modifier: true, retirer: false });
    expect(gestesDeLaCase("DIRECTION", "PAYEE")).toEqual({ modifier: false, retirer: false });
    expect(gestesDeLaCase("DEMANDEUR", "A_VALIDER")).toEqual({ modifier: true, retirer: true });
    expect(gestesDeLaCase("DEMANDEUR", "A_CHIFFRER")).toEqual({ modifier: true, retirer: false });
    expect(gestesDeLaCase("ASSISTANTE", "A_CHIFFRER")).toEqual({ modifier: true, retirer: false });
    expect(gestesDeLaCase("LECTURE", "A_CHIFFRER")).toEqual({ modifier: false, retirer: false });
    // « Tout le monde crée » (08/12/2026) : l'assistante et un lecteur qui peut modifier la demande retirent une case encore à valider.
    expect(gestesDeLaCase("ASSISTANTE", "A_VALIDER")).toEqual({ modifier: true, retirer: true });
    expect(gestesDeLaCase("LECTURE", "A_VALIDER")).toEqual({ modifier: false, retirer: false });
    expect(gestesDeLaCase("LECTURE", "A_VALIDER", true)).toEqual({ modifier: true, retirer: true });
    expect(gestesDeLaCase("LECTURE", "DANS_UN_BC", true)).toEqual({ modifier: true, retirer: false });
  });
});

describe("les totaux", () => {
  it("seules les cases acceptées et au-delà comptent, par colonne et en tout (au centime)", () => {
    const cases = [
      { colonne: "BILLETTERIE" as const, etat: "DANS_UN_BC" as const, montantDzd: 145000.1 },
      { colonne: "BILLETTERIE" as const, etat: "ACCEPTEE" as const, montantDzd: 145000.2 },
      { colonne: "HOTELLERIE" as const, etat: "PIECE_A_ACCEPTER" as const, montantDzd: 312000 },
      { colonne: "INSCRIPTION" as const, etat: "PAYEE" as const, montantDzd: 228000 },
    ];
    expect(totauxDesCases(cases)).toEqual({ parColonne: { BILLETTERIE: 290000.3, INSCRIPTION: 228000 }, total: 518000.3 });
    expect(totalDeLaLigne([{ etat: "A_CHIFFRER", montantDzd: null }])).toBeNull();
    expect(totalDeLaLigne([{ etat: "ACCEPTEE", montantDzd: 10 }, { etat: "PAYEE", montantDzd: 5 }])).toBe(15);
  });
});

describe("le regroupement de la sélection (le contrat : un BC par fournisseur, un paiement par pièce)", () => {
  const cas = (id: string, o: Partial<CaseVue>): CaseVue => ({
    id, beneficiaireId: "b", colonne: "BILLETTERIE", kind: "TICKET", libelle: id, etat: "ACCEPTEE", validee: true, montantDzd: 100, fournisseur: "Agence",
    voie: "BC", details: [], champs: VIDE, repasCompris: [], repas: null, piecesIds: [], bc: null, billetDepose: false, peut: { modifier: true, retirer: true }, ...o,
  });
  const piece = (id: string, etat: PieceVue["etat"]): PieceVue => ({
    id, type: "PRO_FORMA", fournisseur: "CMCI", reference: null, montantDzd: 0, etat, casesIds: [], fichier: null, deposeeParLaDirection: true, peut: { accepter: false, refuser: false, demanderPaiement: true },
  });

  it("billets et hôtel de la même agence : UN BC ; deux agences : deux BC ; le direct par pièce ; le reste écarté avec sa raison", () => {
    const t = {
      cases: [
        cas("b1", { montantDzd: 145000, fournisseur: "Tassili" }), cas("h1", { colonne: "HOTELLERIE", kind: "HOTEL", montantDzd: 312000, fournisseur: "Tassili" }),
        cas("b2", { montantDzd: 90000, fournisseur: "Autre agence" }),
        cas("i1", { colonne: "INSCRIPTION", kind: "REGISTRATION", voie: "DIRECT", montantDzd: 228000, fournisseur: "CMCI", piecesIds: ["p1"] }),
        cas("a1", { colonne: "ACTIVITES", kind: "ACTIVITY", voie: "DIRECT", montantDzd: 38000, fournisseur: "CMCI", piecesIds: ["p1"] }),
        cas("x1", { etat: "PIECE_A_ACCEPTER" }),
      ],
      pieces: [piece("p1", "ACCEPTEE")],
    };
    const r = regrouperSelection(t, ["b1", "h1", "b2", "i1", "a1", "x1"]);
    // Sans fiche d'annuaire, le nom (plié) fait la clé du regroupement (recette du 20/12/2026, PN9).
    expect(r.bc).toEqual([
      { cle: "nom:tassili", fournisseur: "Tassili", fournisseurId: null, casesIds: ["b1", "h1"], totalDzd: 457000 },
      { cle: "nom:autre agence", fournisseur: "Autre agence", fournisseurId: null, casesIds: ["b2"], totalDzd: 90000 },
    ]);
    expect(r.direct).toEqual([{ pieceId: "p1", fournisseur: "CMCI", casesIds: ["i1", "a1"], totalDzd: 266000 }]);
    expect(r.ecartees).toEqual([{ caseId: "x1", raison: "pièce à accepter" }]);
  });
});
