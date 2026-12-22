import { describe, expect, it } from "vitest";
import {
  ACTEURS_SANS_NOM, estAVous, etapesDuTableau, etapeSuivanteDeLaCase, laSuite, majuscule, phraseDeLaSuite, quiEst,
  type ContexteDeLaCase, type EtapeSuivante,
} from "./prochaine-etape";
import type { ActeursDeLaPec, CaseVue, LigneVue, PieceVue, TableauPec } from "./tableau";

const NOMMES: ActeursDeLaPec = { direction: "Samia Haddad", assistante: "Nora Saïdi", assistanteSollicitee: true };

function caseDe(p: Partial<CaseVue> = {}): CaseVue {
  return {
    id: "c1", beneficiaireId: "b1", colonne: "BILLETTERIE", kind: "FLIGHT", libelle: "Billet Alger → Paris", etat: "A_VALIDER",
    validee: false, montantDzd: null, fournisseur: null, voie: "BC", details: [], champs: {}, repasCompris: [], repas: null,
    piecesIds: [], bc: null, billetDepose: false, peut: { modifier: true, retirer: true }, ...p,
  } as CaseVue;
}

const ligneAcceptee: ContexteDeLaCase["ligne"] = { statut: "APPROVED", estGroupe: false, nom: "Dr Karim Meziane" };
const ctx = (p: Partial<ContexteDeLaCase> = {}): ContexteDeLaCase => ({ ligne: ligneAcceptee, pieces: [], acteurs: NOMMES, montants: true, prevalidee: true, ...p });
const bc2 = { id: "bc-2", numero: 2 };

describe("la prochaine étape d'une case — qui agit (nommé) et quoi faire (13/12/2026)", () => {
  it("cochée, pas encore validée : la Direction Marketing, nommée, la valide", () => {
    const e = etapeSuivanteDeLaCase(caseDe({ etat: "A_VALIDER" }), ctx())!;
    expect(e).toMatchObject({ acteur: "DIRECTION", geste: "VALIDER_CASE", qui: "Samia Haddad (Direction Marketing)" });
    expect(e.quoi).toContain("Valider les cases cochées");
  });

  it("un professionnel encore « À décider » : la Direction l'accepte ou le refuse d'abord — compté une fois par professionnel", () => {
    const ligne = { statut: "PROPOSED" as const, estGroupe: false, nom: "Dr Lina Kaci" };
    for (const etat of ["A_VALIDER", "A_CHIFFRER", "ACCEPTEE"] as const) {
      const e = etapeSuivanteDeLaCase(caseDe({ etat, beneficiaireId: "b9" }), ctx({ ligne }))!;
      expect(e).toMatchObject({ acteur: "DIRECTION", geste: "DECIDER_PRO", cle: "pro:b9" });
      expect(e.quoi).toContain("Dr Lina Kaci");
    }
    // La ligne du groupe n'attend aucune acceptation.
    const groupe = etapeSuivanteDeLaCase(caseDe({ etat: "A_VALIDER" }), ctx({ ligne: { statut: "PROPOSED", estGroupe: true, nom: "Pour le groupe" } }))!;
    expect(groupe.geste).toBe("VALIDER_CASE");
  });

  it("demande pas encore prévalidée : les cases cochées attendent le circuit (N+1 → DO → DM) — compté une fois, pour la demande", () => {
    for (const etat of ["A_VALIDER", "A_CHIFFRER"] as const) {
      const e = etapeSuivanteDeLaCase(caseDe({ etat }), ctx({ prevalidee: false }))!;
      expect(e).toMatchObject({ acteur: "CIRCUIT", geste: "PREVALIDER", cle: "demande" });
      expect(e.qui).toContain("N+1 → Directeur des opérations → Direction Marketing");
    }
    // Le professionnel se décide déjà ; une case engagée suit son cours.
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "A_VALIDER" }), ctx({ prevalidee: false, ligne: { statut: "PROPOSED", estGroupe: false, nom: "Dr Lina Kaci" } }))!.geste).toBe("DECIDER_PRO");
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "ACCEPTEE" }), ctx({ prevalidee: false }))!.geste).toBe("PREPARER_BC");
    const suite = laSuite([etapeSuivanteDeLaCase(caseDe({ id: "a" }), ctx({ prevalidee: false }))!, etapeSuivanteDeLaCase(caseDe({ id: "b" }), ctx({ prevalidee: false }))!], "DEMANDEUR");
    expect(suite.map((l) => [l.acteur, phraseDeLaSuite(l)])).toEqual([["CIRCUIT", "la prévalider"]]);
  });

  it("à chiffrer : l'assistante sollicitée (nommée) obtient le devis ; sinon la Direction le lui demande (ou joint la pièce)", () => {
    const chezElle = etapeSuivanteDeLaCase(caseDe({ etat: "A_CHIFFRER" }), ctx())!;
    expect(chezElle).toMatchObject({ acteur: "ASSISTANTE", geste: "OBTENIR_DEVIS", qui: "Nora Saïdi (assistante de direction)" });
    expect(chezElle.quoi).toMatch(/devis.*joindre/);
    const pasEncore = etapeSuivanteDeLaCase(caseDe({ etat: "A_CHIFFRER" }), ctx({ acteurs: { ...NOMMES, assistanteSollicitee: false } }))!;
    expect(pasEncore).toMatchObject({ acteur: "DIRECTION", geste: "DEMANDER_DEVIS" });
    // Le libellé du bouton du tableau, mot pour mot (`tableau-pec.tsx`) : « Demander un devis ».
    expect(pasEncore.quoi).toContain("« Demander un devis »");
  });

  it("une pièce à accepter : la Direction décide — le fournisseur nommé, sauf pour le délégué (décision 8)", () => {
    const pieces: ContexteDeLaCase["pieces"] = [{ id: "q1", etat: "A_ACCEPTER", fournisseur: "Agence Atlas" }];
    const e = etapeSuivanteDeLaCase(caseDe({ etat: "PIECE_A_ACCEPTER" }), ctx({ pieces }))!;
    expect(e).toMatchObject({ acteur: "DIRECTION", geste: "ACCEPTER_PIECE", cle: "piece:q1" });
    expect(e.quoi).toContain("Agence Atlas");
    const delegue = etapeSuivanteDeLaCase(caseDe({ etat: "PIECE_A_ACCEPTER" }), ctx({ pieces: [], montants: false }))!;
    expect(delegue.quoi).toBe("accepter ou refuser la pièce");
  });

  it("acceptée : un billet ou un hôtel part dans un BC (la Direction le prépare) ; le reste se paie directement", () => {
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "ACCEPTEE", voie: "BC" }), ctx())).toMatchObject({ acteur: "DIRECTION", geste: "PREPARER_BC" });
    // RETENUE PAR UN BROUILLON DE BC (recette du 20/12/2026, PN12) : plus « à mettre en BC » — le brouillon attend sa
    // confirmation, compté une fois pour le brouillon.
    const retenue = etapeSuivanteDeLaCase(caseDe({ etat: "ACCEPTEE", voie: "BC", brouillonBc: { id: "b1" } }), ctx())!;
    expect(retenue).toMatchObject({ acteur: "DIRECTION", geste: "CONFIRMER_BC", cle: "brouillon:b1" });
    expect(retenue.quoi).toContain("Confirmer le BC");
    const pieces: ContexteDeLaCase["pieces"] = [{ id: "q7", etat: "ACCEPTEE", fournisseur: "Hôtel Aurassi" }];
    const direct = etapeSuivanteDeLaCase(caseDe({ etat: "ACCEPTEE", voie: "DIRECT", colonne: "INSCRIPTION" }), ctx({ pieces }))!;
    expect(direct).toMatchObject({ acteur: "ASSISTANTE", geste: "DEMANDER_PAIEMENT", cle: "piece:q7" });
    const sansAssistante = etapeSuivanteDeLaCase(caseDe({ etat: "ACCEPTEE", voie: "DIRECT" }), ctx({ acteurs: ACTEURS_SANS_NOM }))!;
    expect(sansAssistante).toMatchObject({ acteur: "DIRECTION", qui: "la Direction Marketing" });
  });

  it("dans un BC : l'étape réelle du BC — signature DM, visa du centre, signature des Finances, achat, refus", () => {
    const e = (etapeBc: CaseVue["etapeBc"], colonne: CaseVue["colonne"] = "BILLETTERIE") =>
      etapeSuivanteDeLaCase(caseDe({ etat: "DANS_UN_BC", bc: bc2, etapeBc, colonne }), ctx())!;
    expect(e("SIGNATURE_DM")).toMatchObject({ acteur: "DIRECTION", geste: "SIGNER_BC_DM", cle: "bc:bc-2", quoi: "signer et cacheter le BC n°2" });
    expect(e("CENTRE")).toMatchObject({ acteur: "CENTRE_AD_PRO", geste: "VISER_BC", qui: "le centre Ad & Pro (Direction générale)" });
    expect(e("SIGNATURE_FINANCES")).toMatchObject({ acteur: "FINANCES", geste: "SIGNER_BC_FINANCES", qui: "les Finances", quoi: "signer le BC n°2" });
    expect(e("ACHAT")).toMatchObject({ acteur: "ASSISTANTE", geste: "ACHETER", cle: "case:c1", quoi: "acheter le billet et le déposer (BC n°2)" });
    expect(e("ACHAT", "HOTELLERIE").quoi).toContain("réserver l'hôtel");
    expect(e("REFUSE")).toMatchObject({ acteur: "DIRECTION", geste: "REVOIR_BC" });
    // Sans l'étape du BC (une lecture d'avant), on ne devine pas.
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "DANS_UN_BC", bc: bc2 }), ctx())).toBeNull();
  });

  it("émise : l'assistante finit les achats du BC, puis joint la FACTURE FINALE de l'agence et demande le paiement", () => {
    const finir = etapeSuivanteDeLaCase(caseDe({ etat: "EMISE", bc: bc2, etapeBc: "ACHAT" }), ctx())!;
    expect(finir).toMatchObject({ acteur: "ASSISTANTE", geste: "FINIR_ACHATS", cle: "bc:bc-2" });
    const payer = etapeSuivanteDeLaCase(caseDe({ etat: "EMISE", bc: bc2, etapeBc: "PAIEMENT" }), ctx())!;
    expect(payer).toMatchObject({ acteur: "ASSISTANTE", geste: "PAYER_BC", cle: "bc:bc-2" });
    expect(payer.quoi).toBe("joindre la facture finale de l'agence et demander le paiement du BC n°2");
    // SANS ASSISTANTE SOLLICITÉE (pas de sujet) : seule la Direction tient les montants — elle achète et demande le paiement.
    const seule = ctx({ acteurs: { ...NOMMES, assistanteSollicitee: false } });
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "DANS_UN_BC", bc: bc2, etapeBc: "ACHAT" }), seule)).toMatchObject({ acteur: "DIRECTION", geste: "ACHETER" });
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "EMISE", bc: bc2, etapeBc: "PAIEMENT" }), seule)).toMatchObject({ acteur: "DIRECTION", geste: "PAYER_BC" });
    // Une case directe émise (visa déposé) : son paiement se demande.
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "EMISE", voie: "DIRECT", colonne: "VISA" }), ctx())!.geste).toBe("DEMANDER_PAIEMENT");
  });

  it("paiement demandé : les Finances règlent (après le centre de paiement) ; payée ou refusée : plus rien n'attend", () => {
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "PAIEMENT_DEMANDE", bc: bc2, etapeBc: "PAIEMENT" }), ctx()))
      .toMatchObject({ acteur: "FINANCES", geste: "REGLER", cle: "bc:bc-2" });
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "PAYEE" }), ctx())).toBeNull();
    expect(etapeSuivanteDeLaCase(caseDe({ etat: "REFUSEE" }), ctx())).toBeNull();
  });

  it("les noms : la personne quand on la connaît, le rôle sinon ; « À vous » pour la Direction et l'assistante seulement", () => {
    expect(quiEst("DIRECTION", ACTEURS_SANS_NOM)).toBe("la Direction Marketing");
    expect(quiEst("ASSISTANTE", ACTEURS_SANS_NOM)).toBe("l'assistante de direction");
    expect(majuscule(quiEst("FINANCES", NOMMES))).toBe("Les Finances");
    expect(estAVous("DIRECTION", "DIRECTION")).toBe(true);
    expect(estAVous("ASSISTANTE", "ASSISTANTE")).toBe(true);
    expect(estAVous("DIRECTION", "ASSISTANTE")).toBe(false);
    expect(estAVous("DEMANDEUR", "DIRECTION")).toBe(false);
    expect(estAVous("LECTURE", "FINANCES")).toBe(false);
    expect(estAVous("DIRECTION", "CIRCUIT")).toBe(false);
  });
});

describe("la suite du tableau — qui doit quoi, compté une fois", () => {
  const etape = (p: Partial<EtapeSuivante> & Pick<EtapeSuivante, "acteur" | "geste" | "cle">): EtapeSuivante =>
    ({ qui: quiEst(p.acteur, NOMMES), quoi: "…", ...p });

  it("regroupe par personne, la personne qui regarde d'abord ; un BC porté par deux cases ne compte qu'une fois", () => {
    const suite = laSuite([
      etape({ acteur: "ASSISTANTE", geste: "OBTENIR_DEVIS", cle: "case:a" }),
      etape({ acteur: "ASSISTANTE", geste: "OBTENIR_DEVIS", cle: "case:b" }),
      etape({ acteur: "DIRECTION", geste: "ACCEPTER_PIECE", cle: "piece:q" }),
      etape({ acteur: "DIRECTION", geste: "VALIDER_CASE", cle: "case:c" }),
      etape({ acteur: "FINANCES", geste: "SIGNER_BC_FINANCES", cle: "bc:1" }),
      etape({ acteur: "FINANCES", geste: "SIGNER_BC_FINANCES", cle: "bc:1" }),
      etape({ acteur: "ASSISTANTE", geste: "FINIR_ACHATS", cle: "bc:2" }),
    ], "ASSISTANTE");
    expect(suite.map((l) => [l.acteur, l.aVous, phraseDeLaSuite(l)])).toEqual([
      ["ASSISTANTE", true, "2 devis à obtenir"],
      ["DIRECTION", false, "1 case à valider, 1 pièce à accepter"],
      ["FINANCES", false, "1 BC à signer"],
    ]);
    expect(suite[0]!.qui).toBe("Nora Saïdi (assistante de direction)");
  });

  it("une personne dont les seules étapes attendent d'autres cases n'apparaît pas", () => {
    expect(laSuite([etape({ acteur: "ASSISTANTE", geste: "FINIR_ACHATS", cle: "bc:2" })], "DIRECTION")).toEqual([]);
  });
});

describe("les étapes d'un tableau entier", () => {
  const ligne = (p: Partial<LigneVue>): LigneVue => ({
    beneficiaireId: "b1", nom: "Dr Karim Meziane", qualite: null, statut: "APPROVED", estGroupe: false, motif: null, totalDzd: null,
    peut: { accepter: false, refuser: false, retirer: false, cocher: false }, ...p,
  });
  const piece: PieceVue = {
    id: "q1", type: "DEVIS", fournisseur: "Agence Atlas", reference: null, montantDzd: 85000, etat: "A_ACCEPTER", casesIds: ["c2"], fichier: null,
    deposeeParLaDirection: false, peut: { accepter: true, refuser: true, demanderPaiement: false },
  };
  const base = (regard: TableauPec["regard"], montants: boolean): Pick<TableauPec, "cases" | "lignes" | "pieces" | "regard" | "acteurs"> => ({
    regard, acteurs: NOMMES,
    lignes: [ligne({}), ligne({ beneficiaireId: "b2", nom: "Dr Lina Kaci", statut: "PROPOSED" })],
    pieces: montants ? [piece] : [],
    cases: [
      caseDe({ id: "c1", etat: "A_CHIFFRER" }),
      caseDe({ id: "c2", etat: "PIECE_A_ACCEPTER", piecesIds: montants ? ["q1"] : [] }),
      caseDe({ id: "c3", beneficiaireId: "b2", etat: "A_VALIDER" }),
      caseDe({ id: "c4", etat: "PAYEE" }),
    ],
  });

  it("une étape par case vivante, la pièce lue par ses ids — la Direction voit le fournisseur", () => {
    const m = etapesDuTableau(base("DIRECTION", true));
    expect([...m.keys()]).toEqual(["c1", "c2", "c3"]);
    expect(m.get("c2")!.quoi).toContain("Agence Atlas");
    expect(m.get("c3")!.geste).toBe("DECIDER_PRO");
  });

  it("le délégué demandeur : qui et quoi, jamais un fournisseur ni un montant", () => {
    const m = etapesDuTableau(base("DEMANDEUR", false));
    for (const e of m.values()) {
      expect(e.quoi).not.toContain("Agence Atlas");
      expect(e.quoi).not.toMatch(/DZD|\d{4,}/);
    }
    expect(m.get("c1")!.qui).toBe("Nora Saïdi (assistante de direction)");
  });

  it("sans lecture des personnes : les rôles, et les devis à la Direction", () => {
    const m = etapesDuTableau({ ...base("DIRECTION", true), acteurs: undefined });
    expect(m.get("c1")).toMatchObject({ acteur: "DIRECTION", geste: "DEMANDER_DEVIS", qui: "la Direction Marketing" });
  });
});
