import { describe, expect, it } from "vitest";
import { emetteurEtDestinataire, estDuGroupe, formeJuridiqueSeule, nomDuFichier, zoneDuClient } from "./emetteur-destinataire";
import { identiteEmetteurDuTexte } from "./emetteur";

/**
 * L'ÉMETTEUR EST LE FOURNISSEUR, LE CLIENT EST LA SOCIÉTÉ DU GROUPE (lot B1, décision 0049) — le défaut du
 * 02/11 : « Fournisseur : ADVENTUM PHARMA » sur le BC d'un devis INSIGNE.
 */
const GROUPE = [
  { id: "adv", noms: ["Adventum Pharma", "Adventum"], nifs: ["001616098765432"], rcs: ["16/00-1234567 B 16"] },
  { id: "phg", noms: ["Pharmagène"], nifs: [], rcs: [] },
];

const INSIGNE = `INSIGNE
INSIGNE
Agence de communication — Conception & impression
14, rue Didouche Mourad, Alger-Centre
DEVIS N° DV-2026/318
Client :
ADVENTUM PHARMA
Lot 12, Zone d'activité, Chéraga — Alger
NIF : 001616098765432
RC : 16/00-1234567 B 16
Objet : Matériel promotionnel — lancement ADV
N°
Désignation
INSIGNE — RC 16/00-0987654 B 12 — NIF 001216098700412 — NIS 001216010203040 — AI 16015432101`;

describe("émetteur et destinataire", () => {
  it("le bloc CLIENT n'est jamais lu comme l'émetteur — ni son NIF, ni son RC (la cause du 02/11)", () => {
    const lignes = INSIGNE.split("\n");
    const z = zoneDuClient(lignes);
    expect([...z].map((i) => lignes[i])).toEqual(["Client :", "ADVENTUM PHARMA", "Lot 12, Zone d'activité, Chéraga — Alger", "NIF : 001616098765432", "RC : 16/00-1234567 B 16"]);
    // L'ancienne lecture des étiquettes prenait le NIF et le RC du client : elle saute désormais le bloc.
    const id = identiteEmetteurDuTexte(INSIGNE);
    expect(id.nif).not.toBe("001616098765432");
    expect(id.rc).not.toBe("16/00-1234567 B 16");
  });

  it("INSIGNE émet, ADVENTUM reçoit — même quand le modèle dit l'inverse", () => {
    const r = emetteurEtDestinataire({ texte: INSIGNE, nomFichier: "Devis matériel promotionnel INSIGNE.pdf", groupe: GROUPE, nomModele: "ADVENTUM PHARMA" });
    expect(r.emetteur).toMatchObject({ nom: "INSIGNE", nif: "001216098700412", rc: "16/00-0987654 B 12", nis: "001216010203040", ai: "16015432101" });
    expect(r.destinataire).toEqual({ societeId: "adv", par: "NOM" });
  });

  it("une société du groupe n'est jamais retenue comme émetteur, sous aucun de ses noms", () => {
    expect(estDuGroupe("ADVENTUM PHARMA SPA", GROUPE)?.id).toBe("adv");
    expect(estDuGroupe("Pharmagène", GROUPE)?.id).toBe("phg");
    expect(estDuGroupe("INSIGNE", GROUPE)).toBeNull();
    const r = emetteurEtDestinataire({ texte: "Client : Adventum Pharma\nDésignation", nomFichier: "devis.pdf", groupe: GROUPE, nomModele: "Adventum" });
    expect(r.emetteur.nom).toBeNull();
  });

  it("LE NOM N'EST PLUS COUPÉ AU TIRET (recette 06/12/2026, R6) : le papier dit « SAFC », le modèle a lu la raison sociale entière", () => {
    const pied = `Formation : session de sensibilisation
SAFC - Société Algérienne de Formation Continue — RC 25/00-1234567 B 20 — NIF 002516012345678`;
    const r = emetteurEtDestinataire({ texte: pied, nomFichier: "SP-7-pro-forma.pdf", groupe: GROUPE, nomModele: "SAFC - Société Algérienne de Formation Continue" });
    expect(r.emetteur).toMatchObject({ nom: "SAFC - Société Algérienne de Formation Continue", rc: "25/00-1234567 B 20", source: "lecture du devis" });
    const entete = `Association Cirteenne – Section de cardiologie
Pro forma n° 12`;
    const a = emetteurEtDestinataire({ texte: entete, nomFichier: "pro-forma.pdf", groupe: GROUPE, nomModele: "Association Cirteenne – Section de cardiologie" });
    expect(a.emetteur.nom).toBe("Association Cirteenne – Section de cardiologie");
    // Sans le modèle (pièce confidentielle, IA coupée), la lecture du papier reste celle d'avant.
    expect(emetteurEtDestinataire({ texte: pied, nomFichier: "SP-7-pro-forma.pdf", groupe: GROUPE }).emetteur.nom).toBe("SAFC");
    // Un nom du modèle qui ne PROLONGE pas celui du papier ne l'emporte pas : le papier fait foi.
    expect(emetteurEtDestinataire({ texte: pied, nomFichier: "SP-7-pro-forma.pdf", groupe: GROUPE, nomModele: "Société de Formation SA" }).emetteur.nom).toBe("SAFC");
    // Jamais une société du groupe, même quand elle « prolonge » le nom lu.
    expect(emetteurEtDestinataire({ texte: INSIGNE, nomFichier: "Devis matériel promotionnel INSIGNE.pdf", groupe: GROUPE, nomModele: "ADVENTUM PHARMA" }).emetteur.nom).toBe("INSIGNE");
  });

  it("LA FORME JURIDIQUE SEULE SUR SA LIGNE complète le nom d'au-dessus, et n'est jamais un nom (recette 06/12/2026, R7)", () => {
    // L'en-tête du devis MP-4 tel que le PDF le rend : la raison sociale sur deux lignes — la lecture retenait « SARL ».
    const tassili = `Imprimerie Tassili Graphic
SARL

Zone d'activité Ben Boulaïd, lot 14 — Blida
Tél. 025 40 12 34 · devis@tassili-graphic.test
NIF 000916019876543 · RC 09/00-0123456 B 16

DEVIS

N° DV-2027-0112

CLIENT
ADVENTUM PHARMA
Direction Marketing`;
    const r = emetteurEtDestinataire({ texte: tassili, nomFichier: "MP-4-devis-Tassili-Graphic.pdf", groupe: GROUPE });
    expect(r.emetteur).toMatchObject({ nom: "Imprimerie Tassili Graphic SARL", nif: "000916019876543", rc: "09/00-0123456 B 16", source: "en-tête" });
    // Le modèle qui lit la raison sociale entière ne change rien : le papier la donne déjà.
    expect(emetteurEtDestinataire({ texte: tassili, nomFichier: "x.pdf", groupe: GROUPE, nomModele: "Imprimerie Tassili Graphic SARL" }).emetteur.nom)
      .toBe("Imprimerie Tassili Graphic SARL");
    for (const f of ["SARL", "S.A.R.L.", "spa", "S.P.A", "EURL", "Ets", "SNC"]) expect(formeJuridiqueSeule(f), f).toBe(true);
    for (const f of ["SARL Imprimerie du Sahel", "Sahel", "SAHEL SPA"]) expect(formeJuridiqueSeule(f), f).toBe(false);
    // Une forme seule, sans nom au-dessus (ou sous le bloc client), ne nomme rien : le nom vient d'ailleurs, jamais « SARL ».
    const seule = emetteurEtDestinataire({ texte: `SARL
IMPRIMERIE DU SAHEL
Devis n° 7`, nomFichier: "devis.pdf", groupe: GROUPE });
    expect(seule.emetteur.nom).toBe("IMPRIMERIE DU SAHEL");
    const rien = emetteurEtDestinataire({ texte: `SARL
Devis n° 7
Total HT 120 000`, nomFichier: "devis_imp-0457.pdf", groupe: GROUPE });
    expect(rien.emetteur.nom, "un nom fait de formes juridiques seulement ne désigne personne").toBeNull();
  });

  it("le nom du fichier porte le nom de l'émetteur quand le papier ne le dit pas", () => {
    expect(nomDuFichier("Devis matériel promotionnel INSIGNE.pdf")).toBe("INSIGNE");
    expect(nomDuFichier("Proforma GOODIES DZ 2026-77.pdf")).toBe("GOODIES DZ");
    expect(nomDuFichier("devis_imp-0457.pdf")).toBeNull();
  });
});
