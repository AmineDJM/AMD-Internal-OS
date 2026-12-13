import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { formatCurrency } from "@/lib/utils";
import { colonnesDe, type CaseVue, type LigneVue, type PieceProfessionnelVue, type TableauPec } from "../../../domaine/prise-en-charge/tableau";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — l'écran rendu sur une prise en charge internationale fictive :
 * deux professionnels acceptés, un refusé, la ligne du groupe ; billets et hôtels dans le BC n°1, l'hôtel de Nadia avec le
 * petit-déjeuner compris, son dîner de gala pris en charge à part, deux activités pour Karim, l'inscription payée, une pro
 * forma qui couvre trois cases, un poste d'avant le tableau rangé dans la ligne du groupe.
 *
 * La Direction voit montants, totaux, sélection et « Valider les cases cochées » ; le délégué demandeur ne voit AUCUN
 * montant, fournisseur ni pièce — même si la donnée en portait (l'écran ne s'en remet pas au seul serveur).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("@/components/shared/use-rafraichir", () => ({ useRafraichir: () => ({ enCours: false, rafraichir: () => {} }) }));
vi.mock("../../../actions-prise-en-charge-tableau", () => ({
  cocherCasePec: vi.fn(), modifierCasePec: vi.fn(), retirerCasePec: vi.fn(), validerCasesPec: vi.fn(), joindrePiecePec: vi.fn(),
  deciderPiecePec: vi.fn(), demanderDevisPec: vi.fn(), preparerBcPec: vi.fn(), demanderPaiementPiecePec: vi.fn(), joindrePieceProfessionnelPec: vi.fn(),
  choisirBudgetPec: vi.fn(),
}));
vi.mock("../../../actions-prise-en-charge", () => ({ addCareBeneficiary: vi.fn(), decideCareBeneficiary: vi.fn(), removeCareBeneficiary: vi.fn() }));
vi.mock("../../../actions-congres-beneficiaires", () => ({ listBeneficiaryRefs: vi.fn() }));

import { TableauPriseEnCharge } from "./tableau-pec";
import { FenetreCase } from "./fenetre-case";
import { FormulaireCase } from "./formulaire-case";
import { friseDeLaCase, lignesAffichees, lireMontant } from "./regles";

const TASSILI = "Tassili Évasion Voyages (fictif)";
const CMCI = "CMCI 2027 — Comité d'organisation (fictif)";
const enHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

const VIDES = { libelle: null, dateDebut: null, dateFin: null, villeDepart: null, villeArrivee: null, transport: null, trajet: null, hotel: null, ville: null, chambre: null, notes: null };
const PEUT_TOUT = { modifier: true, retirer: false };

function caseVue(id: string, beneficiaireId: string, colonne: CaseVue["colonne"], p: Partial<CaseVue>): CaseVue {
  return {
    id, beneficiaireId, colonne, kind: "OTHER", libelle: "", etat: "A_CHIFFRER", validee: true, montantDzd: null, fournisseur: null,
    voie: colonne === "BILLETTERIE" || colonne === "HOTELLERIE" ? "BC" : "DIRECT", details: [], champs: VIDES, repasCompris: [], repas: null,
    piecesIds: [], bc: null, billetDepose: false, peut: PEUT_TOUT, ...p,
  };
}

function ligne(beneficiaireId: string, nom: string, p: Partial<LigneVue>): LigneVue {
  return {
    beneficiaireId, nom, qualite: null, statut: "APPROVED", estGroupe: false, motif: null, totalDzd: null,
    peut: { accepter: false, refuser: true, retirer: false, cocher: true }, ...p,
  };
}

const BC1 = { id: "bc-1", numero: 1 };

/** Les pièces d'un professionnel : le passeport de Nadia est reçu (un fichier), le reste est à joindre. */
const PASSEPORT_RECU: PieceProfessionnelVue = {
  cle: "PASSEPORT", libelle: "Passeport", etat: "RECUE", fichiers: [{ documentId: "doc-pass", nom: "passeport-nadia.pdf", url: "/api/documents/doc-pass" }], peut: { joindre: true },
};
const aJoindre = (cle: PieceProfessionnelVue["cle"], libelle: string): PieceProfessionnelVue => ({ cle, libelle, etat: "A_JOINDRE", fichiers: [], peut: { joindre: true } });

function fixture(): TableauPec {
  return {
    entite: { type: "CONGRESS_INTERNATIONAL", id: "pec-1" },
    internationale: true,
    regard: "DIRECTION",
    colonnes: colonnesDe(true),
    lignes: [
      ligne("nadia", "Dr Nadia BELKACEM-TEST", { qualite: "Cardiologue · participante", totalDzd: 694_000, pieces: [PASSEPORT_RECU, aJoindre("LETTRE_INVITATION", "Lettre d'invitation")] }),
      ligne("karim", "Dr Karim MEZIANE-TEST", { qualite: "Cardiologue · orateur", totalDzd: 495_000, pieces: [aJoindre("PASSEPORT", "Passeport"), aJoindre("LETTRE_INVITATION", "Lettre d'invitation")] }),
      ligne("refus", "Dr Test REFUS-TEST", { statut: "REJECTED", motif: "Hors cible de la gamme", peut: { accepter: true, refuser: false, retirer: true, cocher: false } }),
      ligne("groupe", "Pour le groupe", { estGroupe: true, qualite: "Dépenses non nominatives" }),
    ],
    cases: [
      caseVue("n-bil", "nadia", "BILLETTERIE", { kind: "TICKET", libelle: "Billet Alger → Barcelone", etat: "EMISE", montantDzd: 145_000, fournisseur: TASSILI, bc: BC1, billetDepose: true,
        details: [{ libelle: "Trajet", valeur: "Alger → Barcelone, aller-retour" }, { libelle: "Coût", valeur: "145 000 DZD" }] }),
      caseVue("n-hot", "nadia", "HOTELLERIE", { kind: "HOTEL", libelle: "Mar Blau Barcelona", etat: "DANS_UN_BC", montantDzd: 312_000, fournisseur: TASSILI, bc: BC1,
        repasCompris: ["PETIT_DEJEUNER"], champs: { ...VIDES, hotel: "Mar Blau Barcelona", ville: "Barcelone", dateDebut: "2027-08-26", dateFin: "2027-08-31", chambre: "Single" } }),
      caseVue("n-rep", "nadia", "REPAS", { kind: "CATERING", libelle: "Dîner de gala", etat: "ACCEPTEE", montantDzd: 9_000, fournisseur: CMCI, piecesIds: ["pf-1"],
        repas: { PETIT_DEJEUNER: { mode: "NON", nombre: null, dates: null }, DEJEUNER: { mode: "NON", nombre: null, dates: null }, DINER: { mode: "PRIS_EN_CHARGE", nombre: 1, dates: "28/08" } } }),
      caseVue("n-ins", "nadia", "INSCRIPTION", { kind: "REGISTRATION", libelle: "Inscription complète", etat: "PAYEE", montantDzd: 228_000, fournisseur: CMCI, piecesIds: ["pf-1"] }),
      caseVue("k-bil", "karim", "BILLETTERIE", { kind: "TICKET", etat: "DANS_UN_BC", montantDzd: 145_000, fournisseur: TASSILI, bc: BC1 }),
      caseVue("k-hot", "karim", "HOTELLERIE", { kind: "HOTEL", etat: "DANS_UN_BC", montantDzd: 312_000, fournisseur: TASSILI, bc: BC1 }),
      caseVue("k-act-1", "karim", "ACTIVITES", { kind: "ACTIVITY", libelle: "Atelier pratique d'angioplastie", etat: "PAYEE", montantDzd: 38_000, fournisseur: CMCI, piecesIds: ["pf-1"] }),
      caseVue("k-act-2", "karim", "ACTIVITES", { kind: "ACTIVITY", libelle: "Visite guidée de la Sagrada Família", etat: "A_CHIFFRER" }),
      caseVue("k-dep", "karim", "DEPLACEMENT", { kind: "TRANSPORT", libelle: "Taxi aéroport → hôtel", etat: "A_VALIDER", validee: false }),
      caseVue("r-bil", "refus", "BILLETTERIE", { kind: "TICKET", etat: "REFUSEE", peut: { modifier: false, retirer: false } }),
    ],
    pieces: [{
      id: "pf-1", type: "PRO_FORMA", fournisseur: CMCI, reference: "CMCI-PF-2027-0087", montantDzd: 275_000, etat: "PAYEE",
      casesIds: ["n-ins", "n-rep", "k-act-1"], fichier: null, deposeeParLaDirection: true, peut: { accepter: false, refuser: false, demanderPaiement: false },
    }],
    bcs: [{ id: "bc-1", numero: 1, fournisseur: TASSILI, montantDzd: 914_000, etat: "Signé → à acheter", casesIds: ["n-bil", "n-hot", "k-bil", "k-hot"], pdfUrl: null }],
    postesHistoriques: [{ id: "item-1", libelle: "Navette aéroport (poste d'avant)", colonne: "DEPLACEMENT", montantDzd: 24_000, etat: "Accordé", ancre: "poste-item-1" }],
    totaux: { parColonne: { BILLETTERIE: 290_000, HOTELLERIE: 624_000, REPAS: 9_000, INSCRIPTION: 228_000, ACTIVITES: 38_000 }, total: 1_189_000 },
    peut: { ajouterProfessionnel: true, cocher: true, validerCases: true, joindrePiece: true, demanderDevis: true, preparerBc: true, demanderPaiement: true },
    aValider: 1,
  };
}

/** Le même tableau vu par le délégué demandeur — la donnée laissée PLEINE : l'écran ne doit rien en montrer. */
function vuParLeDelegue(): TableauPec {
  return {
    ...fixture(),
    regard: "DEMANDEUR",
    peut: { ajouterProfessionnel: true, cocher: true, validerCases: false, joindrePiece: false, demanderDevis: false, preparerBc: false, demanderPaiement: false },
  };
}

const rendre = (t: TableauPec) => renderToStaticMarkup(React.createElement(TableauPriseEnCharge, { tableau: t, directory: [] }));
/** La ligne `<tr>` du tableau qui nomme `qui`. */
const rangee = (html: string, qui: string) => html.split("<tr").find((r) => r.includes(qui)) ?? "";

describe("le tableau vu par la Direction Marketing", () => {
  const html = rendre(fixture());

  it("la carte, son ancre et son titre ; « Valider les cases cochées (N) » dans son en-tête", () => {
    expect(html.startsWith('<section id="tableau-pec"')).toBe(true);
    expect(html).toContain("Prise en charge des professionnels");
    expect(html).toContain("Valider les cases cochées (1)");
    expect(html).toContain("Ajouter un professionnel");
  });

  it("« Ajouter un professionnel » : une ligne du tableau, sous le dernier professionnel et avant le groupe — plus en haut à droite (10/12/2026)", () => {
    expect(rangee(html, "Ajouter un professionnel")).toContain("<button");
    const ajout = html.indexOf("Ajouter un professionnel");
    expect(ajout).toBeGreaterThan(html.indexOf("<tbody"));
    expect(ajout).toBeGreaterThan(html.indexOf(">Dr Test REFUS-TEST<"));
    expect(ajout).toBeLessThan(html.indexOf('aria-label="Sélectionner Pour le groupe"'));
    // Sans le droit d'ajouter, pas de ligne d'ajout.
    expect(rendre({ ...fixture(), peut: { ...fixture().peut, ajouterProfessionnel: false } })).not.toContain("Ajouter un professionnel");
  });

  it("une colonne par nature (Frais de visa compris, à l'international), chacune avec sa voie de paiement", () => {
    for (const c of colonnesDe(true)) expect(html, c.court).toContain(`>${c.court}</span>`);
    expect(html).toContain(">BC</span>");
    expect(html).toContain(">sans BC</span>");
    expect(html).toContain(">compris hôtel ou direct</span>");
  });

  it("les montants, le total de chaque ligne, le pied de tableau ; « hors avantages » pour le groupe", () => {
    expect(html).toContain(formatCurrency(145_000));
    expect(html).toContain(formatCurrency(694_000));
    expect(html).toContain("Total accepté");
    expect(html).toContain(formatCurrency(624_000));
    expect(html).toContain(formatCurrency(1_189_000));
    expect(rangee(html, "Pour le groupe")).toContain("hors avantages");
    expect(rangee(html, "Pour le groupe")).toContain("sans objet");
  });

  it("la sélection : une case à cocher par colonne et par ligne acceptée (et le groupe) — jamais sur la ligne refusée", () => {
    expect(html.split('type="checkbox"').length - 1).toBe(8 + 3);
    expect(html).toContain('aria-label="Sélectionner la colonne Billetterie"');
    expect(html).toContain('aria-label="Sélectionner Dr Nadia BELKACEM-TEST"');
    expect(html).toContain('aria-label="Sélectionner Pour le groupe"');
    expect(html).not.toContain('aria-label="Sélectionner Dr Test REFUS-TEST"');
  });

  it("les cases : état, BC n°, « sans BC », deux activités comptées ; la ligne refusée barrée avec son motif", () => {
    expect(html).toContain("Émise / réservée");
    expect(html).toContain("BC n°1");
    expect(html).toContain("sans BC");
    expect(html).toContain("2 activités");
    expect(html).toContain("1 à chiffrer · 1 payée");
    const refus = rangee(html, "Dr Test REFUS-TEST");
    expect(refus).toContain("line-through");
    expect(refus).toContain("Motif : Hors cible de la gamme");
    expect(refus).toContain(">Refusée<");
  });

  it("la colonne Repas : le petit-déjeuner compris dans l'hôtel, le dîner pris en charge à part", () => {
    const nadia = rangee(html, "Dr Nadia BELKACEM-TEST");
    expect(nadia).toContain('title="Petit-déjeuner : compris (hôtel)"');
    expect(nadia).toContain('title="Dîner : pris en charge, × 1, 28/08"');
    expect(nadia).toContain('title="Déjeuner : non"');
    // Karim n'a pas de petit-déjeuner compris : sa colonne Repas reste à cocher.
    expect(rangee(html, "Dr Karim MEZIANE-TEST")).toContain("Cocher « Repas » pour Dr Karim MEZIANE-TEST");
  });

  it("le poste d'avant le tableau : dans la ligne du groupe, sous sa colonne, avec le lien vers sa carte", () => {
    const groupe = rangee(html, "Pour le groupe");
    expect(groupe).toContain('href="#poste-item-1"');
    expect(groupe).toContain(enHtml("Navette aéroport (poste d'avant)"));
    expect(rangee(html, "Dr Nadia BELKACEM-TEST")).not.toContain("#poste-item-1");
  });

  it("les pièces sous le tableau : la pro forma, son fournisseur, ses trois cases ; et le BC n°1", () => {
    expect(html).toContain("Pièces de la prise en charge");
    expect(html).toContain("CMCI-PF-2027-0087");
    expect(html).toContain(enHtml(CMCI));
    expect(html).toContain("3 cases");
    expect(html).toContain("Bon de commande · BC n°1");
    expect(html).toContain("aria-pressed=\"false\"");
  });

  it("plus de légende sous le tableau — « ça surcharge l'écran » (Direction, 13/12/2026) : chaque case écrit son état", () => {
    expect(html).not.toContain("Légende des cases");
    // Un état qu'aucune case de ce tableau ne porte ne s'affiche plus nulle part…
    for (const e of ["Pièce à accepter", "Paiement demandé"]) expect(html, e).not.toContain(`>${e}</span>`);
    // … celui d'une case, oui : dans sa case.
    for (const e of ["Émise / réservée", "Dans un BC", "Payée"]) expect(html, e).toContain(`>${e}</span>`);
  });
});

describe("le tableau vu par le délégué demandeur — ni montant, ni fournisseur, ni pièce", () => {
  const html = rendre(vuParLeDelegue());

  it("aucun « DZD », aucun fournisseur, aucune liste de pièces, aucune case à cocher, aucun total", () => {
    expect(html).not.toContain("DZD");
    expect(html).not.toContain("Tassili");
    expect(html).not.toContain("CMCI 2027");
    expect(html).not.toContain("Pièces de la prise en charge");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("Total accepté");
    expect(html).not.toContain("Valider les cases cochées");
  });

  it("elle coche et suit : la consigne, les états, les repas, le lien du poste d'avant", () => {
    expect(html).toContain("Cochez ce que chaque professionnel reçoit ; la Direction Marketing décide des montants.");
    expect(html).toContain("Dans un BC");
    expect(rangee(html, "Dr Nadia BELKACEM-TEST")).toContain('title="Petit-déjeuner : compris (hôtel)"');
    expect(html).toContain("Cocher « Repas » pour Dr Karim MEZIANE-TEST");
    expect(rangee(html, "Pour le groupe")).toContain('href="#poste-item-1"');
  });

  it("la fenêtre d'une case : ses détails sans montant ni fournisseur", () => {
    const t = vuParLeDelegue();
    const nadia = t.lignes[0];
    const col = t.colonnes.find((c) => c.cle === "BILLETTERIE")!;
    const f = renderToStaticMarkup(React.createElement(FenetreCase, {
      t, ligne: nadia, colonne: col, cases: t.cases.filter((c) => c.id === "n-bil"), caseInitiale: "n-bil", hotel: null, onFermer: () => {},
    }));
    expect(f).toContain("Alger → Barcelone, aller-retour");
    expect(f).toContain("BC n°1");
    expect(f).not.toContain("DZD");
    expect(f).not.toContain("Tassili");
  });
});

describe("la fenêtre d'une case", () => {
  const t = fixture();
  const nadia = t.lignes[0];
  const colonne = (cle: string) => t.colonnes.find((c) => c.cle === cle)!;

  it("une case Repas nouvelle reprend le petit-déjeuner compris dans l'hôtel", () => {
    const f = renderToStaticMarkup(React.createElement(FenetreCase, {
      t, ligne: t.lignes[1], colonne: colonne("REPAS"), cases: [], caseInitiale: null,
      hotel: { ...t.cases.find((c) => c.id === "k-hot")!, repasCompris: ["PETIT_DEJEUNER"] }, onFermer: () => {},
    }));
    // Le bouton radio coché d'un repas, quel que soit l'ordre des attributs.
    const coche = (repas: string) => (f.match(/<input[^>]*>/g) ?? [])
      .find((b) => b.includes(`name="mode-${repas}"`) && b.includes('checked=""'))?.match(/value="([A-Z_]+)"/)?.[1];
    expect(f).toContain("Nouvelle case");
    expect(coche("PETIT_DEJEUNER")).toBe("HOTEL");
    expect(coche("DEJEUNER")).toBe("NON");
    expect(coche("DINER")).toBe("NON");
    expect(f).toContain("Cocher la case");
  });

  it("l'hôtel : sa frise, son BC, son montant ; « Modifier » quand le serveur le permet", () => {
    const f = renderToStaticMarkup(React.createElement(FenetreCase, {
      t, ligne: nadia, colonne: colonne("HOTELLERIE"), cases: [t.cases.find((c) => c.id === "n-hot")!], caseInitiale: "n-hot", hotel: null, onFermer: () => {},
    }));
    expect(f).toContain('aria-current="step"');
    expect(f).toContain("BC n°1");
    expect(f).toContain(formatCurrency(312_000));
    expect(f).toContain(">Modifier</button>");
  });
});

describe("les fenêtres complètes — chaque colonne a TOUS ses champs, créer comme modifier (07/12/2026)", () => {
  const t = fixture();
  const [nadia, karim, , groupe] = t.lignes;
  const colonne = (cle: string) => t.colonnes.find((c) => c.cle === cle)!;
  /** La fenêtre d'une case nouvelle de la colonne, pour Karim (ou `qui`). */
  const nouvelle = (cle: string, qui: LigneVue = karim, tableau: TableauPec = t) => renderToStaticMarkup(React.createElement(FenetreCase, {
    t: tableau, ligne: qui, colonne: colonne(cle), cases: [], caseInitiale: null, hotel: null, onFermer: () => {},
  }));
  /** Les noms des champs d'un formulaire rendu, dans l'ordre. */
  const noms = (html: string) => [...html.matchAll(/<(?:input|select|textarea)[^>]*\bname="([^"]+)"/g)].map((m) => m[1]);
  const type = (html: string, nom: string) => html.match(new RegExp(`<input[^>]*name="${nom}"[^>]*>`))?.[0].match(/type="([a-z]+)"/)?.[1] ?? "text";

  it("Billetterie : transport et trajet à choisir, villes, date et heure de l'aller et du retour, classe, préférences, notes — et le passeport", () => {
    const f = nouvelle("BILLETTERIE");
    expect(noms(f)).toEqual(["transport", "trajet", "villeDepart", "villeArrivee", "dateDebut", "heureDebut", "dateFin", "heureFin", "classe", "preferences", "notes"]);
    expect(f).toMatch(/<select[^>]*name="transport"/);
    for (const o of ["Avion", "Train", "Bus", "Aller simple", "Aller-retour", "Économique", "Affaires"]) expect(f, o).toContain(`>${o}</option>`);
    expect([type(f, "dateDebut"), type(f, "heureDebut"), type(f, "dateFin"), type(f, "heureFin")]).toEqual(["date", "time", "date", "time"]);
    expect(f).toContain('aria-required="true"');
    expect(f).toContain("champ exigé");
    expect(f).toContain("Pièces de Dr Karim MEZIANE-TEST");
    expect(f).toContain("Passeport");
    expect(f).toContain("À joindre");
    expect(f).toContain(">Joindre<");
    expect(f).not.toContain("Lettre d&#x27;invitation");
    expect(f).toContain('type="file"');
  });

  it("le passeport déjà reçu se montre et se remplace ; la ligne du groupe n'a pas de pièces", () => {
    const f = nouvelle("BILLETTERIE", nadia);
    expect(f).toContain("passeport-nadia.pdf");
    expect(f).toContain('href="/api/documents/doc-pass"');
    expect(f).toContain(">Reçue<");
    expect(f).toContain(">Remplacer<");
    expect(nouvelle("BILLETTERIE", groupe)).not.toContain("Pièces de");
  });

  it("Hôtellerie : hôtel souhaité, ville, adresse, arrivée, départ, nuits calculées, chambre single / double / twin, repas compris, notes", () => {
    const f = nouvelle("HOTELLERIE");
    expect(noms(f)).toEqual(["hotel", "ville", "adresse", "dateDebut", "dateFin", "chambre", "compris-PETIT_DEJEUNER", "compris-DEJEUNER", "compris-DINER", "notes"]);
    expect(f).toContain("Nombre de nuits");
    for (const o of ["Single", "Double", "Twin"]) expect(f, o).toContain(`>${o}</option>`);
    // Modifier : les valeurs reviennent, les nuits se calculent (26 → 31/08 : 5).
    const m = renderToStaticMarkup(React.createElement(FormulaireCase, {
      id: "f", colonne: colonne("HOTELLERIE"), champs: t.cases.find((c) => c.id === "n-hot")!.champs, repasCompris: ["PETIT_DEJEUNER"], repas: { ...REPAS_VIDE_TEST }, onEnvoyer: () => {},
    }));
    expect(m).toContain('value="Mar Blau Barcelona"');
    expect(m).toContain('value="2027-08-26"');
    expect(m).toMatch(/Nombre de nuits : <span[^>]*>5<\/span>/);
    expect(m).toMatch(/<option value="Single" selected="">Single<\/option>/);
  });

  it("Repas : par repas, le mode, un nombre, des dates — et des notes", () => {
    const f = nouvelle("REPAS");
    expect(noms(f)).toContain("mode-DINER");
    expect(noms(f)).toContain("nombre-DEJEUNER");
    expect(noms(f).at(-1)).toBe("notes");
  });

  it("Inscription au congrès : type (et sa précision), statut participant / orateur / modérateur, nombre de jours, notes", () => {
    const f = nouvelle("INSCRIPTION");
    expect(noms(f)).toEqual(["typeInscription", "detail", "statutParticipant", "nombreJours", "notes"]);
    for (const o of ["Inscription complète", "À la journée", "Atelier", "Participant", "Orateur", "Modérateur"]) expect(f, o).toContain(`>${o}</option>`);
    expect(type(f, "nombreJours")).toBe("number");
  });

  it("Frais de visa : type, consulat ou centre, date et heure du rendez-vous, notes — et les pièces : passeport et lettre d'invitation", () => {
    const f = nouvelle("VISA");
    expect(noms(f)).toEqual(["typeVisa", "detail", "adresse", "dateDebut", "heureDebut", "notes"]);
    expect(f).toContain(">Schengen court séjour</option>");
    expect(f).toContain("Consulat ou centre");
    expect(f).toContain('placeholder="VFS Alger"');
    expect(f).toContain("Date du rendez-vous");
    expect(f).toContain("Heure du rendez-vous");
    expect(type(f, "heureDebut")).toBe("time");
    expect(f).toContain("Passeport");
    expect(f).toContain("Lettre d&#x27;invitation");
    expect(f.split(">Joindre<").length - 1).toBe(2);
    // La lecture d'un visa complet : ses lignes, et les pièces encore là.
    const visa = caseVue("k-visa", "karim", "VISA", {
      kind: "VISA_FEE", libelle: "Visa Schengen court séjour", etat: "A_VALIDER", validee: false,
      champs: { ...VIDES, typeVisa: "SCHENGEN_COURT_SEJOUR", adresse: "VFS Alger", dateDebut: "2027-07-10", heureDebut: "09:15" },
      details: [{ libelle: "Type de visa", valeur: "Schengen court séjour" }, { libelle: "Consulat ou centre", valeur: "VFS Alger" }, { libelle: "Rendez-vous", valeur: "10/07/2027 à 09:15" }],
    });
    const lu = renderToStaticMarkup(React.createElement(FenetreCase, { t, ligne: karim, colonne: colonne("VISA"), cases: [visa], caseInitiale: "k-visa", hotel: null, onFermer: () => {} }));
    for (const x of ["Type de visa", "Consulat ou centre", "VFS Alger", "Rendez-vous", "10/07/2027 à 09:15", "Lettre d&#x27;invitation", ">Modifier</button>"]) expect(lu, x).toContain(x);
    // Modifier : le type choisi revient sélectionné.
    const m = renderToStaticMarkup(React.createElement(FormulaireCase, { id: "f", colonne: colonne("VISA"), champs: visa.champs, repasCompris: [], repas: { ...REPAS_VIDE_TEST }, onEnvoyer: () => {} }));
    expect(m).toMatch(/<option value="SCHENGEN_COURT_SEJOUR" selected="">/);
    expect(m).toContain('value="09:15"');
  });

  it("Déplacement sur place : type taxi / navette / transfert / location / train, de, vers, date et heure, notes", () => {
    const f = nouvelle("DEPLACEMENT");
    expect(noms(f)).toEqual(["typeDeplacement", "villeDepart", "villeArrivee", "dateDebut", "heureDebut", "notes"]);
    for (const o of ["Taxi", "Navette", "Transfert", "Location de voiture", "Train"]) expect(f, o).toContain(`>${o}</option>`);
  });

  it("Activités : libellé exigé, date et heure, lieu, notes ; Autres postes : libellé exigé, détail, dates, notes", () => {
    const a = nouvelle("ACTIVITES");
    expect(noms(a)).toEqual(["libelle", "dateDebut", "heureDebut", "adresse", "notes"]);
    expect(a).toContain("Lieu");
    expect(a).toMatch(/<input[^>]*name="libelle"[^>]*aria-required="true"|<input[^>]*aria-required="true"[^>]*name="libelle"/);
    const o = nouvelle("AUTRES");
    expect(noms(o)).toEqual(["libelle", "detail", "dateDebut", "dateFin", "notes"]);
    expect(o).toContain("Détail");
  });

  it("le délégué remplit la même fenêtre, sans montant : le billet de Nadia, ses champs et son passeport", () => {
    const d = vuParLeDelegue();
    const f = nouvelle("BILLETTERIE", d.lignes[0], d);
    expect(noms(f)).toContain("classe");
    expect(f).toContain("passeport-nadia.pdf");
    expect(f).not.toContain("DZD");
    expect(f).toContain("Demander");
  });

  it("« tout le monde crée, la Direction Marketing pré-valide » (08/12/2026) : la Direction coche (validée d'office), l'assistante demande", () => {
    const direction = nouvelle("INSCRIPTION");
    expect(direction).toContain("Cocher la case");
    expect(direction).toContain("Cochée par la Direction Marketing, la case est validée");
    const assistante = nouvelle("INSCRIPTION", karim, { ...t, regard: "ASSISTANTE" });
    expect(assistante).toContain(">Demander</button>");
    expect(assistante).not.toContain("Cocher la case");
    expect(assistante).toContain("Votre demande part à la Direction Marketing : elle la valide");
    // La fenêtre d'une case « À valider » dit qui l'a demandée ; une case validée, non.
    const taxi = { ...t.cases.find((c) => c.id === "k-dep")!, cocheePar: "Samir Délégué" };
    const ouverte = (c: CaseVue) => renderToStaticMarkup(React.createElement(FenetreCase, {
      t, ligne: karim, colonne: colonne("DEPLACEMENT"), cases: [c], caseInitiale: c.id, hotel: null, onFermer: () => {},
    }));
    expect(ouverte(taxi)).toContain("Demandée par");
    expect(ouverte(taxi)).toContain("Samir Délégué");
    expect(ouverte({ ...taxi, etat: "A_CHIFFRER", validee: true })).not.toContain("Demandée par");
  });
});

const REPAS_VIDE_TEST = {
  PETIT_DEJEUNER: { mode: "NON" as const, nombre: null, dates: null }, DEJEUNER: { mode: "NON" as const, nombre: null, dates: null }, DINER: { mode: "NON" as const, nombre: null, dates: null },
};

describe("le budget de la prise en charge (08/12/2026) — la Direction le choisit, l'assistante le lit, le délégué n'en voit rien", () => {
  const OPTIONS = [{ id: "cat-pec", libelle: "Ad & Pro 2026 › Prise en charge internationale" }, { id: "cat-heb", libelle: "Ad & Pro 2026 › Hébergement" }];
  const AVIS = "Choisissez le budget avant de préparer un BC ou de demander un paiement.";
  const direction = (categoryId: string | null): TableauPec => ({
    ...fixture(),
    budget: { categoryId, libelle: categoryId ? OPTIONS.find((o) => o.id === categoryId)!.libelle : null, options: OPTIONS },
    peut: { ...fixture().peut, choisirBudget: true },
  });

  it("la Direction : le menu « Budget » EN DERNIER, sous le tableau et ses pièces, avec les catégories que la règle accepte ; l'avis tant qu'aucun n'est choisi", () => {
    const html = rendre(direction(null));
    expect(html).toMatch(/<select[^>]*aria-label="Budget de la prise en charge"/);
    expect(html).toContain(">— Choisir le budget —</option>");
    expect(html).toContain(enHtml(">Ad & Pro 2026 › Prise en charge internationale</option>"));
    expect(html).toContain(enHtml(AVIS));
    // « Le budget ne doit pas être au début — à la fin, on choisit le budget » (Direction, 10/12/2026) : son titre, le menu et
    // l'avis viennent APRÈS le tableau et ses pièces, plus dans l'en-tête.
    const pieces = html.indexOf("Pièces de la prise en charge");
    expect(pieces).toBeGreaterThan(html.indexOf("</table>"));
    for (const x of ["Budget de la prise en charge</h3>", 'aria-label="Budget de la prise en charge"', enHtml(AVIS)]) {
      expect(html.indexOf(x), x).toBeGreaterThan(pieces);
    }
  });

  it("le budget choisi : le menu le porte, l'avis disparaît", () => {
    const html = rendre(direction("cat-pec"));
    expect(html).toMatch(/<option value="cat-pec" selected="">/);
    expect(html).not.toContain(enHtml(AVIS));
  });

  it("l'assistante : le budget en lecture, sans menu ; sans budget, ni BC ni paiement — elle le lit aussi", () => {
    const assistante = (categoryId: string | null): TableauPec => ({
      ...fixture(), regard: "ASSISTANTE", budget: { categoryId, libelle: categoryId ? "Ad & Pro 2026 › Prise en charge internationale" : null, options: [] },
      peut: { ...fixture().peut, validerCases: false, demanderDevis: false, preparerBc: false, choisirBudget: false },
    });
    const avec = rendre(assistante("cat-pec"));
    expect(avec).not.toMatch(/<select[^>]*aria-label="Budget de la prise en charge"/);
    expect(avec).not.toContain(">— Choisir le budget —</option>");
    expect(avec).toContain(enHtml("Ad & Pro 2026 › Prise en charge internationale"));
    const sans = rendre(assistante(null));
    expect(sans).toContain("pas encore choisi par la Direction Marketing");
    expect(sans).not.toContain(enHtml(AVIS));
  });

  it("le délégué : rien sur les budgets, même si la donnée en portait", () => {
    const html = rendre({ ...vuParLeDelegue(), budget: null });
    expect(html).not.toContain("Budget");
    expect(html).not.toContain("budget");
  });
});

describe("les règles d'affichage", () => {
  it("la ligne du groupe vient en dernier — représentée quand elle n'existe pas encore et qu'on peut cocher", () => {
    const t = fixture();
    const sansGroupe = { ...t, lignes: t.lignes.filter((l) => !l.estGroupe) };
    expect(lignesAffichees(sansGroupe).at(-1)).toMatchObject({ beneficiaireId: "GROUPE", estGroupe: true });
    expect(lignesAffichees({ ...sansGroupe, postesHistoriques: [], peut: { ...t.peut, cocher: false } }).some((l) => l.estGroupe)).toBe(false);
    expect(lignesAffichees({ ...t, lignes: [t.lignes[3], ...t.lignes.slice(0, 3)] }).at(-1)?.beneficiaireId).toBe("groupe");
  });

  it("un montant tapé au centime, jamais arrondi ; illisible → NaN ; vide → null", () => {
    expect(lireMontant("145 000,50")).toBe(145_000.5);
    expect(lireMontant("452300")).toBe(452_300);
    expect(lireMontant("")).toBeNull();
    expect(Number.isNaN(lireMontant("12,345"))).toBe(true);
    expect(Number.isNaN(lireMontant("abc"))).toBe(true);
  });

  it("la frise d'un paiement direct n'a ni BC ni émission", () => {
    expect(friseDeLaCase("ACCEPTEE", "DIRECT").map((e) => e.etat)).toEqual(["A_VALIDER", "A_CHIFFRER", "PIECE_A_ACCEPTER", "ACCEPTEE", "PAIEMENT_DEMANDE", "PAYEE"]);
    expect(friseDeLaCase("DANS_UN_BC", "BC").find((e) => e.ou === "en_cours")?.etat).toBe("DANS_UN_BC");
    expect(friseDeLaCase("REFUSEE", "BC")).toEqual([{ etat: "REFUSEE", ou: "en_cours" }]);
  });
});

// ─────────────────────────────── LA FICHE : LE TABLEAU REMPLACE POSTES, DOSSIER ET PROFESSIONNELS ───────────────────────────────

describe("la fiche d'une prise en charge monte le tableau quand la lecture répond", () => {
  const src = readFileSync(join(process.cwd(), "src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx"), "utf8");
  const debut = src.indexOf("<TableauPriseEnCharge ");
  const ouvre = src.lastIndexOf("{tableau ? (", debut);
  const sinon = src.indexOf(") : (", debut);
  const fin = src.indexOf("</>", sinon);
  const avec = src.slice(ouvre, sinon);
  const sans = src.slice(sinon, fin);
  const dehors = src.slice(0, ouvre) + src.slice(fin);

  it("la lecture du tableau est chargée avec la fiche", () => {
    // Avec le menu du budget, pour la Direction qui le choisit (08/12/2026).
    expect(src).toContain("chargerTableauPec(user, nature, detail.id, { optionsBudget: true })");
    expect(src).toContain('import { TableauPriseEnCharge } from "./tableau/tableau-pec";');
    expect(debut).toBeGreaterThan(src.indexOf("<BlocHistorique "));
  });

  it("avec le tableau : ni « Professionnels », ni la carte des postes, ni le dossier détaillé", () => {
    expect(ouvre).toBeGreaterThan(-1);
    expect(avec).toContain("<TableauPriseEnCharge tableau={tableau}");
    for (const x of ["<Professionnels", "<CartePostes", "<CarePanel", "<AdProItemsPanel", "{panneauDesPostes}"]) expect(avec, x).not.toContain(x);
  });

  it("sans lui (null) : la fiche d'avant, à l'identique — postes, dossier détaillé, professionnels", () => {
    for (const x of ["<CartePostes>", "{panneauDesPostes}", "<CarePanel", "<Professionnels"]) expect(sans, x).toContain(x);
    for (const x of ["<Professionnels", "<CartePostes", "<CarePanel"]) expect(dehors, `${x} hors de la branche « sans tableau »`).not.toContain(x);
  });

  it("les postes d'avant le tableau : repliés dans « Plus d'informations », sous `tableau &&`, ouverts par leur ancre", () => {
    expect(src.split("<AdProItemsPanel").length - 1, "un seul panneau des postes, monté à deux endroits exclusifs").toBe(1);
    const plus = src.slice(src.indexOf("<PlusDInformations"), src.indexOf("</PlusDInformations>"));
    expect(plus).toMatch(/\{tableau && \(items\.length > 0 \|\| tableau\.postesHistoriques\.length > 0\) && \(\s*<SectionRepliable id="postes" titre="Postes d'avant le tableau" compte=\{items\.length\}>\s*<OuvrirSurAncre \/>\s*\{panneauDesPostes\}/);
  });

  it("« À vous » : la Direction valide les cases cochées — le geste mène au tableau", () => {
    expect(src).toContain("tableau && tableau.peut.validerCases && tableau.aValider > 0");
    expect(src).toContain("titre: `valider les cases cochées (${tableau.aValider})`");
    expect(src).toContain('<BoutonVersAncre ancre="tableau-pec">Voir les cases à valider</BoutonVersAncre>');
    expect(src).toMatch(/gesteDesProfessionnels,\s*gesteDesCases,/);
  });
});
