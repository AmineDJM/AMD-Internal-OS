import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  champsDuConge, joursEnToutesLettres, lendemain, libelleCongeAccorde, MARQUEURS_ATTESTATION_CONGE, MARQUEURS_TITRE_CONGE,
  nomDocumentConge, refusDocumentConge, soldeApresConge, valeursDocumentConge, type ChampsDocumentConge, type CongeAccorde,
} from "../../domaine/documents-rh/conge";
import {
  dateAvecJourFr, dateHeureAlger, heureFr, MARQUEURS_CONVOCATION, nomConvocation, refusConvocation, valeursConvocation, type ChampsConvocation,
} from "../../domaine/documents-rh/convocation";
import { ANCRE_SIGNATURE, FICHIER_MODELE_CONGE, FICHIER_MODELE_CONVOCATION, remplirConvocation, remplirDocumentConge } from "./modele";

/**
 * LES GÉNÉRATEURS DU LOT B (20/12/2026) — titre de congé, attestation de congé, convocation à un entretien : les règles pures
 * (ce qui s'imprime), les trois modèles Word (chaque marqueur présent, le bloc « Signature et cachet », le papier à en-tête
 * intact), le remplissage aller-retour et le PDF.
 */

const dossier = join(process.cwd(), "src/modules/rh/infra/documents-rh");
const modele = (f: string) => readFileSync(join(dossier, f));
const texteDe = async (docx: Buffer) => {
  const xml = await (await JSZip.loadAsync(docx)).file("word/document.xml")!.async("string");
  return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
};

const conge: ChampsDocumentConge = {
  reference: "041/DG/2026", civilite: "Madame", salarie: "KACI Lina", poste: "Déléguée médicale", dateEmbauche: "2025-07-01",
  societe: "SARL ADVENTUM PHARMA", societeSignature: "ADVENTUM PHARMA", typeConge: "congé annuel", du: "2026-12-01", au: "2026-12-15",
  jours: "15", dateReprise: "2026-12-16", solde: "7,5", signataireCivilite: "Monsieur", signataire: "SAIDI Karim",
  signataireFonction: "Directeur Financier et Administratif", lieuSignature: "Alger", dateSignature: "2026-12-20",
};
const convocation: ChampsConvocation = {
  reference: "012/DG/2026", civilite: "Monsieur", salarie: "KACI Yacine", poste: "Délégué médical", societe: "SARL ADVENTUM PHARMA",
  societeSignature: "ADVENTUM PHARMA", dateEntretien: "2027-01-05", heureEntretien: "10:30", lieu: "Siège social, Alger",
  objet: "Point sur le plan de carrière", signataireCivilite: "Madame", signataire: "BELHADJ Sara", signataireFonction: "DRH",
  lieuSignature: "Alger", dateSignature: "2026-12-20",
};

describe("titre et attestation de congé — les règles", () => {
  it("jours, lendemain, ligne de la liste", () => {
    expect(joursEnToutesLettres("15")).toBe("15 jours");
    expect(joursEnToutesLettres("1")).toBe("1 jour");
    expect(joursEnToutesLettres("2,5")).toBe("2,5 jours");
    expect(lendemain("2026-12-31")).toBe("2027-01-01");
    expect(lendemain("oups")).toBe("");
    expect(libelleCongeAccorde({ id: "c", type: "ANNUAL", du: "2026-07-01", au: "2026-07-15", jours: 15 })).toBe("Congé annuel du 01/07/2026 au 15/07/2026 — 15 jours");
  });

  it("le solde n'est prérempli que pour le DERNIER congé annuel accordé (déjà débité de la fiche)", () => {
    const a: CongeAccorde = { id: "a", type: "ANNUAL", du: "2026-12-01", au: "2026-12-15", jours: 15 };
    const b: CongeAccorde = { id: "b", type: "ANNUAL", du: "2026-07-01", au: "2026-07-10", jours: 10 };
    const m: CongeAccorde = { id: "m", type: "SICK", du: "2026-12-18", au: "2026-12-19", jours: 2 };
    expect(soldeApresConge(a, [a, b, m], 7.5)).toBe(7.5);
    expect(soldeApresConge(b, [a, b, m], 7.5)).toBeNull();
    expect(soldeApresConge(m, [a, b, m], 7.5)).toBeNull();
    expect(soldeApresConge(a, [a], null)).toBeNull();
    // L'ordre qui compte est celui de l'ACCORD : juillet accordé après décembre a débité la fiche en dernier.
    const aTot = { ...a, accordeLe: "2026-06-01T09:00:00.000Z" };
    const bTard = { ...b, accordeLe: "2026-06-20T09:00:00.000Z" };
    expect(soldeApresConge(bTard, [aTot, bTard, m], 7.5)).toBe(7.5);
    expect(soldeApresConge(aTot, [aTot, bTard, m], 7.5)).toBeNull();
    expect(champsDuConge(a, 7.5)).toEqual({ typeConge: "congé annuel", du: "2026-12-01", au: "2026-12-15", jours: "15", dateReprise: "2026-12-16", solde: "7,5" });
  });

  it("ce qui manque, le nom du fichier", () => {
    expect(refusDocumentConge("TITRE", conge)).toBeNull();
    expect(refusDocumentConge("TITRE", { ...conge, du: "", jours: "", signataire: " " })).toBe(
      "Pour générer le titre de congé, indiquez la période du congé (du … au …), le nombre de jours, le signataire.",
    );
    expect(refusDocumentConge("ATTESTATION", { ...conge, dateReprise: "2026-12-10" })).toMatch(/^Pour générer l'attestation de congé, indiquez une date de reprise postérieure/);
    expect(refusDocumentConge("TITRE", { ...conge, au: "2026-11-01" })).toMatch(/une période dont la fin ne précède pas le début/);
    expect(nomDocumentConge("TITRE", "041/DG/2026", "KACI Lina")).toBe("Titre de congé 041-DG-2026 — KACI Lina");
    expect(nomDocumentConge("ATTESTATION", "", "KACI Lina", 2)).toBe("Attestation de congé — KACI Lina (v2)");
  });

  it("les accords et le temps du verbe", () => {
    const v = valeursDocumentConge(conge);
    expect(v.INTERESSE_MAJ).toBe("L'intéressée");
    expect(v.TENU).toBe("tenue");
    expect(v.BENEFICIE).toBe("a bénéficié");
    expect(valeursDocumentConge({ ...conge, au: "2026-12-31", dateReprise: "2027-01-01" }).BENEFICIE).toBe("bénéficie");
    expect(v.SOLDE_LIGNE).toBe("Solde de congé restant : 7,5 jours");
    expect(valeursDocumentConge({ ...conge, solde: "" }).SOLDE_LIGNE).toBe("");
    expect(v.EMBAUCHE).toBe(" depuis le 01/07/2025");
  });
});

describe("convocation à un entretien — les règles", () => {
  it("la date avec son jour, l'heure, l'instant à Alger (UTC+1)", () => {
    expect(dateAvecJourFr("2027-01-05")).toBe("mardi 05 janvier 2027");
    expect(heureFr("10:30")).toBe("10 h 30");
    expect(dateHeureAlger(new Date("2027-01-05T09:30:00Z"))).toEqual({ date: "2027-01-05", heure: "10:30" });
    expect(dateHeureAlger(new Date("2027-01-05T23:15:00Z"))).toEqual({ date: "2027-01-06", heure: "00:15" });
    expect(dateHeureAlger(null)).toEqual({ date: "", heure: "" });
  });

  it("ce qui manque, l'appel, le nom du fichier", () => {
    expect(refusConvocation(convocation)).toBeNull();
    expect(refusConvocation({ ...convocation, heureEntretien: "10h", lieu: " " })).toBe(
      "Pour générer la convocation, indiquez l'heure de l'entretien (HH:MM), le lieu de l'entretien.",
    );
    expect(valeursConvocation({ ...convocation, civilite: "" }).APPEL).toBe("Madame, Monsieur");
    expect(valeursConvocation(convocation).OBJET).toBe("Point sur le plan de carrière.");
    expect(nomConvocation("012/DG/2026", "KACI Yacine", 3)).toBe("Convocation à un entretien 012-DG-2026 — KACI Yacine (v3)");
  });
});

describe("les trois modèles Word", () => {
  const cas = [
    { quoi: "titre de congé", fichier: FICHIER_MODELE_CONGE.TITRE, marqueurs: MARQUEURS_TITRE_CONGE as readonly string[] },
    { quoi: "attestation de congé", fichier: FICHIER_MODELE_CONGE.ATTESTATION, marqueurs: MARQUEURS_ATTESTATION_CONGE as readonly string[] },
    { quoi: "convocation", fichier: FICHIER_MODELE_CONVOCATION, marqueurs: MARQUEURS_CONVOCATION as readonly string[] },
  ];

  it.each(cas)("$quoi : chaque marqueur est dans le modèle, et le bloc « Signature et cachet » aussi", async ({ fichier, marqueurs }) => {
    const t = await texteDe(modele(fichier));
    for (const m of marqueurs) expect(t, m).toContain(`{{${m}}}`);
    expect(t).toContain(ANCRE_SIGNATURE);
  });

  it("le titre rempli : plus aucun marqueur, le texte attendu", async () => {
    const t = await texteDe(await remplirDocumentConge(modele(FICHIER_MODELE_CONGE.TITRE), "TITRE", conge));
    expect(t).not.toMatch(/\{\{/);
    expect(t).toContain("KACI Lina");
    expect(t).toContain("01 décembre 2026");
    expect(t).toContain("16 décembre 2026");
    expect(t).toContain("Solde de congé restant : 7,5 jours");
    expect(t).toContain("Signature et cachet");
  });

  it("l'attestation remplie : « a bénéficié », plus aucun marqueur", async () => {
    const t = await texteDe(await remplirDocumentConge(modele(FICHIER_MODELE_CONGE.ATTESTATION), "ATTESTATION", conge));
    expect(t).not.toMatch(/\{\{/);
    expect(t).toContain("a bénéficié");
    expect(t).toContain("Signature et cachet");
  });

  it("la convocation remplie : la date, l'heure, le lieu, l'objet", async () => {
    const t = await texteDe(await remplirConvocation(modele(FICHIER_MODELE_CONVOCATION), convocation));
    expect(t).not.toMatch(/\{\{/);
    expect(t).toContain("mardi 05 janvier 2027");
    expect(t).toContain("10 h 30");
    expect(t).toContain("Siège social, Alger");
    expect(t).toContain("Point sur le plan de carrière.");
    expect(t).toContain("Signature et cachet");
  });

  it.each(cas)("$quoi : en-tête, pied, logo et styles du papier à en-tête voyagent intacts", async ({ fichier }) => {
    const z = await JSZip.loadAsync(modele(fichier));
    for (const f of ["word/header1.xml", "word/footer1.xml", "word/media/image1.png", "word/styles.xml"]) expect(z.file(f), f).not.toBeNull();
    expect(await z.file("[Content_Types].xml")!.async("string")).toContain("wordprocessingml.document.main+xml");
  });

  it("les PDF se produisent (le convertisseur de l'attestation de travail)", async () => {
    const { docxToPdf } = await import("@/lib/payslip/to-pdf");
    for (const docx of [
      await remplirDocumentConge(modele(FICHIER_MODELE_CONGE.TITRE), "TITRE", conge),
      await remplirConvocation(modele(FICHIER_MODELE_CONVOCATION), convocation),
    ]) {
      const pdf = await docxToPdf(docx);
      expect(pdf.ok, pdf.ok ? "" : pdf.error).toBe(true);
      if (pdf.ok) expect(pdf.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    }
  }, 120_000);
});
