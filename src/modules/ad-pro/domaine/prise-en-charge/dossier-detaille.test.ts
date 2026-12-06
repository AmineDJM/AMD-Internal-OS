import { describe, expect, it } from "vitest";
import {
  dossierDetaille, refusRealisationPec, resumeDuDossierDetaille, REFUS_REALISEE_SANS_ENVOI,
  type FaitsDossierDetaille, type PosteARegler, type PrestationDuDossier,
} from "./dossier-detaille";

/**
 * LE DOSSIER DÉTAILLÉ (circuit d'avant) ET « MARQUER RÉALISÉE » (Direction, 06/12/2026) — les règles pures.
 * Une prise en charge commencée dans la grille par professionnel ou dans le circuit d'achat garde son écran ; une neuve
 * passe aux postes, et se marque réalisée quand chaque poste est réglé.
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
    expect(refusRealisationPec({ envoyeeAuxFinances: false, dossierDetaille: false, postes: [] })).toMatch(/^Aucun poste sur cette prise en charge/);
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
