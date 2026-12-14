import { describe, expect, it } from "vitest";
import {
  casesARegler, dossierDetaille, motifDeRealisation, refusRealisationDuTableau, refusRealisationPec, resumeDuDossierDetaille, REFUS_REALISEE_SANS_ENVOI, REFUS_SANS_POSTE,
  REFUS_TABLEAU_VIDE, type CaseARegler, type FaitsDossierDetaille, type PosteARegler, type PrestationDuDossier,
} from "./dossier-detaille";

/**
 * LE DOSSIER DÉTAILLÉ (circuit d'avant) ET « MARQUER RÉALISÉE » (Direction, 06/12/2026) — les règles pures.
 * Une prise en charge commencée dans la grille par professionnel ou dans le circuit d'achat garde son écran ; une neuve
 * passe aux postes, et se marque réalisée quand chaque poste est réglé. Avec le tableau (07/12/2026), elle se juge sur ses
 * cases : chaque case payée ou refusée (Direction, 14/12/2026).
 */

const vide: FaitsDossierDetaille = { devis: 0, bcs: 0, chiffragesOuverts: 0, postesDeGroupe: 0, prestations: [] };
const prestation = (p: Partial<PrestationDuDossier> = {}): PrestationDuDossier => ({
  amount: null, amountDzd: null, montantValideDzd: null, chiffreLe: null, quoteId: null, expenseOrderId: null, lignesBc: 0, ...p,
});
const poste = (p: Partial<PosteARegler> = {}): PosteARegler => ({
  label: "Billetterie", status: "APPROVED", kind: "TICKETING", expenseOrder: { status: "PAID" }, lignesStock: [], ...p,
});

describe("dossierDetaille — la prise en charge a-t-elle commencé dans le circuit d'avant ?", () => {
  it("rien d'engagé : une fiche de professionnel, un billet encore sans prix — la demande passe aux postes", () => {
    expect(dossierDetaille(vide)).toBe(false);
    expect(dossierDetaille({ ...vide, prestations: [prestation(), prestation()] })).toBe(false);
  });

  it("un seul fait suffit : devis, BC numéroté, chiffrage ouvert, poste de groupe", () => {
    expect(dossierDetaille({ ...vide, devis: 1 })).toBe(true);
    expect(dossierDetaille({ ...vide, bcs: 1 })).toBe(true);
    expect(dossierDetaille({ ...vide, chiffragesOuverts: 1 })).toBe(true);
    expect(dossierDetaille({ ...vide, postesDeGroupe: 2 })).toBe(true);
  });

  it("une prestation engagée : un montant, un prix, un montant validé, un devis, un ordre, une ligne de BC", () => {
    for (const p of [
      prestation({ amount: 120 }), prestation({ amountDzd: 28_800 }), prestation({ montantValideDzd: 40_000 }),
      prestation({ chiffreLe: "2026-11-30T10:00:00.000Z" }), prestation({ quoteId: "q1" }), prestation({ expenseOrderId: "o1" }),
      prestation({ lignesBc: 1 }),
    ]) {
      expect(dossierDetaille({ ...vide, prestations: [prestation(), p] }), JSON.stringify(p)).toBe(true);
    }
  });

  it("un montant à ZÉRO est un montant saisi — il engage aussi", () => {
    expect(dossierDetaille({ ...vide, prestations: [prestation({ amountDzd: 0 })] })).toBe(true);
  });

  it("le résumé dit ce qui fait le dossier, au singulier comme au pluriel ; vide sans dossier", () => {
    expect(resumeDuDossierDetaille(vide)).toBe("");
    expect(resumeDuDossierDetaille({ devis: 2, bcs: 1, chiffragesOuverts: 1, postesDeGroupe: 0, prestations: [prestation({ amountDzd: 1 }), prestation()] }))
      .toBe("2 devis · 1 BC numéroté · un chiffrage en cours chez l'assistante · 1 prestation chiffrée");
    expect(resumeDuDossierDetaille({ ...vide, bcs: 2, postesDeGroupe: 3, prestations: [prestation({ lignesBc: 2 }), prestation({ quoteId: "q" })] }))
      .toBe("2 BC numérotés · 3 postes de groupe · 2 prestations chiffrées");
  });
});

describe("refusRealisationPec — ce qui refuse « Marquer réalisée »", () => {
  it("un envoi aux Finances déjà tracé suffit, dans les deux circuits (les demandes d'avant gardent leur règle)", () => {
    expect(refusRealisationPec({ envoyeeAuxFinances: true, dossierDetaille: true, postes: [] })).toBeNull();
    expect(refusRealisationPec({ envoyeeAuxFinances: true, dossierDetaille: false, postes: [poste({ expenseOrder: null })] })).toBeNull();
  });

  it("le dossier détaillé encore actif exige l'envoi aux Finances, même si ses postes sont réglés — inchangé", () => {
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: true, postes: [poste()] })).toBe(REFUS_REALISEE_SANS_ENVOI);
  });

  it("en postes : aucun poste, rien n'a été pris en charge", () => {
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: false, postes: [] })).toBe(REFUS_SANS_POSTE);
    expect(REFUS_SANS_POSTE).toMatch(/^Aucun poste sur cette prise en charge/);
  });

  it("en postes : chaque poste payé ou refusé — la prise en charge se marque réalisée SANS passer par « Transmettre aux Finances »", () => {
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: false, postes: [poste(), poste({ label: "Inscription", status: "REJECTED", expenseOrder: null })] })).toBeNull();
  });

  it("un poste accordé dont l'ordre n'est pas payé, ou encore en préparation, refuse — et le refus NOMME ce qui reste", () => {
    const r = refusRealisationPec({
      envoyeeAuxFinances: false, dossierDetaille: false,
      postes: [poste(), poste({ label: "Hôtellerie", expenseOrder: { status: "PENDING" } }), poste({ label: "Per diem", status: "DRAFT", expenseOrder: null })],
    });
    expect(r).toBe("Tous les postes ne sont pas réglés — « Hôtellerie », « Per diem » : une prise en charge se marque réalisée quand chaque poste est payé ou refusé.");
  });

  it("au-delà de trois postes, le refus en nomme trois et compte les autres", () => {
    const restent = ["A", "B", "C", "D", "E"].map((label) => poste({ label, expenseOrder: null }));
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: false, postes: [poste(), ...restent] }))
      .toMatch(/— « A », « B », « C » et 2 autres :/);
  });
});

/**
 * LE TABLEAU (Direction, 14/12/2026 — recette PI30 / PN21) : ses pièces et ses BC vivent dans les tables du circuit d'avant, et
 * `dossierDetaille` le prenait pour un dossier commencé — l'action exigeait un envoi aux Finances que plus aucun écran ne
 * propose. Quand le tableau répond, il décide seul : plus rien n'attend.
 */
describe("refusRealisationPec — avec le tableau : chaque case payée ou refusée", () => {
  const kase = (c: Partial<CaseARegler> = {}): CaseARegler => ({ libelle: "Billet Alger → Oran", etat: "PAYEE", ligne: "Dr Nadia Saïdi", ...c });
  const pec = (tableau: CaseARegler[], postes: PosteARegler[] = [], envoyeeAuxFinances = false) =>
    refusRealisationPec({ envoyeeAuxFinances, dossierDetaille: true, postes, tableau });

  it("chaque case payée ou refusée : réalisée — sans envoi aux Finances, même quand ses pièces et ses BC font un « dossier détaillé »", () => {
    expect(pec([kase(), kase({ libelle: "Inscription au congrès", etat: "REFUSEE" })])).toBeNull();
    expect(pec([kase({ etat: "REFUSEE" })]), "tout refusé : plus rien n'attend, comme des postes tous refusés").toBeNull();
  });

  it("une case qui attend refuse — et le refus la NOMME : son libellé, sa ligne, son état", () => {
    expect(pec([kase(), kase({ libelle: "Hôtel Le Méridien", etat: "PAIEMENT_DEMANDE" }), kase({ libelle: "Navette", etat: "DANS_UN_BC", ligne: "Pour le groupe" })]))
      .toBe("Tout n'est pas réglé — « Hôtel Le Méridien » (Dr Nadia Saïdi, paiement demandé), « Navette » (Pour le groupe, dans un BC) : une prise en charge se marque réalisée quand chaque case du tableau est payée ou refusée.");
  });

  it("seules « Payée » et « Refusée » sont réglées : chaque état d'avant le paiement attend", () => {
    for (const etat of ["A_VALIDER", "A_CHIFFRER", "PIECE_A_ACCEPTER", "ACCEPTEE", "DANS_UN_BC", "EMISE", "PAIEMENT_DEMANDE"] as const) {
      expect(refusRealisationDuTableau([kase({ etat })], []), etat).toMatch(/^Tout n'est pas réglé — « Billet Alger → Oran » \(Dr Nadia Saïdi, /);
    }
  });

  it("au-delà de trois, le refus en nomme trois et compte les autres", () => {
    const restent = ["A", "B", "C", "D"].map((libelle) => kase({ libelle, etat: "A_CHIFFRER", ligne: "" }));
    expect(pec([kase(), ...restent])).toMatch(/— « A » \(à chiffrer\), « B » \(à chiffrer\), « C » \(à chiffrer\) et 1 autre :/);
  });

  it("les postes d'avant le tableau comptent aussi : un poste pas payé refuse, nommé après les cases", () => {
    expect(pec([kase()], [poste({ label: "Per diem", expenseOrder: null })]))
      .toBe("Tout n'est pas réglé — le poste « Per diem » : une prise en charge se marque réalisée quand chaque case du tableau et chaque poste d'avant le tableau sont payés ou refusés.");
    expect(pec([kase()], [poste(), poste({ label: "Visa", status: "REJECTED", expenseOrder: null })])).toBeNull();
  });

  it("sans case : la demande se juge sur ses postes d'avant le tableau, à leur règle", () => {
    expect(pec([], [poste()])).toBeNull();
    expect(pec([], [poste({ label: "Hôtellerie", expenseOrder: { status: "PENDING" } })]))
      .toBe("Tous les postes ne sont pas réglés — « Hôtellerie » : une prise en charge se marque réalisée quand chaque poste est payé ou refusé.");
  });

  it("sans case ni poste : rien n'est coché — le refus renvoie au tableau, plus à un poste que la fiche n'ajoute plus", () => {
    expect(pec([])).toBe(REFUS_TABLEAU_VIDE);
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: false, postes: [], tableau: [] })).toBe(REFUS_TABLEAU_VIDE);
  });

  it("un envoi aux Finances déjà tracé suffit toujours, même quand le tableau attend", () => {
    expect(pec([kase({ etat: "A_CHIFFRER" })], [], true)).toBeNull();
  });

  it("sans tableau (`null`), la règle d'avant, inchangée : le dossier détaillé exige l'envoi", () => {
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: true, postes: [poste()], tableau: null })).toBe(REFUS_REALISEE_SANS_ENVOI);
  });

  it("la trace d'audit dit ce qui a été jugé réglé : les cases, les postes, ou les deux", () => {
    expect(motifDeRealisation({ cases: 2, postes: 0 })).toBe(" — chaque case du tableau payée ou refusée");
    expect(motifDeRealisation({ cases: 2, postes: 1 })).toBe(" — chaque case du tableau et chaque poste payés ou refusés");
    expect(motifDeRealisation({ cases: 0, postes: 3 }), "en postes, la trace d'avant").toBe(" — tous ses postes réglés");
  });

  it("casesARegler : chaque case nommée par sa ligne — le professionnel, ou « Pour le groupe »", () => {
    expect(casesARegler({
      lignes: [{ beneficiaireId: "b1", nom: "Dr Nadia Saïdi" }, { beneficiaireId: "g", nom: "Pour le groupe" }],
      cases: [{ beneficiaireId: "b1", libelle: "Billet Alger → Oran", etat: "PAYEE" }, { beneficiaireId: "g", libelle: "Navette", etat: "A_CHIFFRER" }],
    })).toEqual([
      { libelle: "Billet Alger → Oran", etat: "PAYEE", ligne: "Dr Nadia Saïdi" },
      { libelle: "Navette", etat: "A_CHIFFRER", ligne: "Pour le groupe" },
    ]);
  });
});
