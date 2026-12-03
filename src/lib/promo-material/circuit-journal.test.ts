import { describe, expect, it } from "vitest";
import {
  MARQUE_ETAPE_VALIDEE, etapeValideeDuJournal, libelleEtape, phraseEtapeValidee, validationsDuJournal,
  type LigneDuJournal, type PromoStep, type VersionCircuit,
} from "./circuit";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * QUI A VALIDÉ UN MATÉRIEL PROMOTIONNEL — la phrase du journal, écrite et relue au même endroit (recette 03/12/2026).
 *
 * MP-2026-014 : la demande validée par le N+1, le choix des lignes validé par la Direction Marketing (après un renvoi),
 * puis par le Directeur Général (1 142 400 DZD, au-dessus du seuil). Ses ordres OD-2026-061/062 disaient « Aucune
 * validation en amont connue pour cette origine », et la séparation des tâches du centre ne connaissait pas le DG : le
 * circuit ne garde qui a validé quoi que dans son journal. Ces cas tiennent la lecture — chaque validation écrite se
 * relit, le choix du demandeur n'est pas une approbation, et rien d'autre du journal n'en devient une.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const le = (h: number, m: number, s = 0) => new Date(Date.UTC(2026, 11, 3, h, m, s));
/** Les étapes que `validatePromoStep` tranche — celles qui ont un acteur, dans les deux circuits. */
const VALIDATIONS: PromoStep[] = ["REVIEW_REQUEST", "REVIEW_REQUESTER", "REVIEW_MANAGER", "REVIEW_DG", "REVIEW_EXECUTIVE", "REVIEW_MEDICAL_INFO"];
const FIGE = "montant retenu 1 142 400,00 DZD TTC — Atlas Print Services EURL, Numidia Packaging & Com SPA";

describe("la phrase du journal d'une étape validée", () => {
  it("toute validation écrite se relit, dans les deux circuits, avec ou sans ce qu'elle fige", () => {
    for (const version of [1, 2] as VersionCircuit[]) {
      for (const etape of VALIDATIONS) {
        for (const precision of [null, FIGE]) {
          const phrase = phraseEtapeValidee(etape, "IN_EXECUTION", version, precision);
          expect(phrase).toContain(MARQUE_ETAPE_VALIDEE);
          expect(etapeValideeDuJournal(phrase), phrase).toBe(libelleEtape(etape, version));
        }
      }
    }
  });

  it("la phrase reste celle d'avant, au caractère près : les dossiers en cours se relisent tels qu'ils sont en base", () => {
    expect(phraseEtapeValidee("REVIEW_DG", "IN_EXECUTION", 2))
      .toBe("Validation du Directeur Général — validé. Étape suivante : En exécution (BC · factures et paiements · visas)");
    expect(phraseEtapeValidee("REVIEW_REQUESTER", "REVIEW_MANAGER", 2, FIGE))
      .toBe(`Choix des lignes par le demandeur — validé (${FIGE}). Étape suivante : Validation de la Direction Marketing`);
  });

  it("rien d'autre du journal n'est une validation : renvoi, refus, choix enregistré, BC « validés », imputation", () => {
    for (const resume of [
      "Renvoyé pour correction à l'étape « Validation de la Direction Marketing » — Ajoutez la conception chez Atlas Print (150 000 HT, le moins cher)",
      "Renvoyé pour correction à l'étape « Validation du Directeur Général » — validé (sous réserve d'un second devis)",
      "Refusé à l'étape « Validation du Directeur Général » — validé trop vite",
      "Choix des lignes : 3 ligne(s) sur 2 devis — 1 142 400,00 DZD TTC",
      "Bons de commande validés par le demandeur et envoyés aux Finances : 068/DG/2026 (Atlas Print Services EURL, 702 100,00 DZD TTC)",
      "Validation de la demande — validée. Étape suivante : Devis à demander",
      "MP-2026-014 imputé au budget « Ad & Pro 2026 › Materiel Promotionnel ».",
      "",
      null,
    ]) expect(etapeValideeDuJournal(resume), String(resume)).toBeNull();
  });
});

describe("les validations d'un dossier, lues dans son journal", () => {
  const LEILA = "leila", BRAHIM = "brahim", ASSIA = "assia", KHALED = "khaled";
  /** Le journal de MP-2026-014, tel qu'il est en production (03/12/2026), dans l'ordre. */
  const MP_2026_014: LigneDuJournal[] = [
    { acteurId: LEILA, le: le(17, 37), resume: "Matériel promotionnel créé — MP-2026-014, 1 ligne(s) demandée(s). Le N+1 du demandeur valide la demande. Étape : Validation de la demande." },
    { acteurId: BRAHIM, le: le(17, 38, 52), resume: "Validation de la demande — validé. Étape suivante : Devis à demander" },
    { acteurId: BRAHIM, le: le(17, 38, 53), resume: "Demande de devis envoyée au secrétariat (DEM-2026-002)" },
    { acteurId: LEILA, le: le(17, 46, 32), resume: "Choix des lignes : 2 ligne(s) sur 2 devis — 963 900,00 DZD TTC" },
    { acteurId: LEILA, le: le(17, 46, 33), resume: "Choix des lignes par le demandeur — validé (montant retenu 963 900,00 DZD TTC — Atlas Print Services EURL, Numidia Packaging & Com SPA). Étape suivante : Validation de la Direction Marketing" },
    { acteurId: ASSIA, le: le(17, 47, 6), resume: "Renvoyé pour correction à l'étape « Validation de la Direction Marketing » — Ajoutez la conception chez Atlas Print (150 000 HT, le moins cher) : sans maquette, l'imprimeur n'a rien à tirer." },
    { acteurId: LEILA, le: le(17, 47, 40), resume: `Choix des lignes par le demandeur — validé (${FIGE}). Étape suivante : Validation de la Direction Marketing` },
    { acteurId: ASSIA, le: le(17, 48, 16), resume: "Validation de la Direction Marketing — validé. Étape suivante : Validation du Directeur Général" },
    { acteurId: ASSIA, le: le(17, 48, 40), resume: "MP-2026-014 imputé au budget « Ad & Pro 2026 › Materiel Promotionnel »." },
    { acteurId: KHALED, le: le(17, 49, 12), resume: "Validation du Directeur Général — validé. Étape suivante : En exécution (BC · factures et paiements · visas)" },
    { acteurId: KHALED, le: le(17, 49, 13), resume: "Brouillon — à vérifier par le demandeur (préparé à la dernière validation) — Atlas Print Services EURL, Numidia Packaging & Com SPA : aucun numéro attribué." },
    { acteurId: LEILA, le: le(18, 3, 32), resume: "Paiement demandé — facture FA-AP-27-0140 (702 100,00 DZD, ordre OD-2026-061) ; demande de visa publicitaire DIM-2026-041 adressée à l'information médicale" },
  ];

  it("MP-2026-014 : le N+1, la Direction Marketing et le DG — le montant retenu sur les validations du choix, pas sur celle de la demande", () => {
    expect(validationsDuJournal(MP_2026_014, 1_142_400)).toEqual([
      { acteurId: BRAHIM, etape: "Validation de la demande", le: le(17, 38, 52), montant: null },
      { acteurId: ASSIA, etape: "Validation de la Direction Marketing", le: le(17, 48, 16), montant: 1_142_400 },
      { acteurId: KHALED, etape: "Validation du Directeur Général", le: le(17, 49, 12), montant: 1_142_400 },
    ]);
  });

  it("le choix du demandeur n'est pas une approbation : on n'approuve pas sa propre demande", () => {
    expect(validationsDuJournal(MP_2026_014, 1_142_400).map((v) => v.acteurId)).not.toContain(LEILA);
  });

  it("un accord donné AVANT un renvoi ne porte pas le montant d'aujourd'hui ; celui qui suit le nouveau choix, si", () => {
    const lues = validationsDuJournal([
      { acteurId: LEILA, le: le(9, 0), resume: "Choix des lignes par le demandeur — validé (montant retenu 900 000,00 DZD TTC — A). Étape suivante : Validation de la Direction Marketing" },
      { acteurId: ASSIA, le: le(9, 10), resume: "Validation de la Direction Marketing — validé. Étape suivante : Validation du Directeur Général" },
      { acteurId: LEILA, le: le(10, 0), resume: "Choix des lignes par le demandeur — validé (montant retenu 1 200 000,00 DZD TTC — A). Étape suivante : Validation de la Direction Marketing" },
      { acteurId: ASSIA, le: le(10, 10), resume: "Validation de la Direction Marketing — validé. Étape suivante : Validation du Directeur Général" },
    ], 1_200_000);
    expect(lues.map((v) => [v.le.getUTCHours(), v.montant])).toEqual([[9, null], [10, 1_200_000]]);
  });

  it("circuit 1, et un libellé d'AVANT (« Validation du N+1 », renommée le 21/09/2026) : une validation reste une validation", () => {
    const SA = "super-admin", PHARMA = "pharmacien";
    const lues = validationsDuJournal([
      { acteurId: SA, le: le(10, 21), resume: "Validation du demandeur — validé. Étape suivante : Validation du N+1" },
      { acteurId: SA, le: le(10, 22), resume: "Validation du N+1 — validé. Étape suivante : Validation PDG / Super Admin" },
      { acteurId: SA, le: le(10, 23), resume: "Validation PDG / Super Admin — validé. Étape suivante : Validation information médicale" },
      { acteurId: PHARMA, le: le(10, 24), resume: "Validation information médicale — validé. Étape suivante : En exécution (BC · paiement · visa)" },
      // Une ligne sans auteur (un geste du système) ne désigne personne.
      { acteurId: null, le: le(10, 25), resume: "Validation information médicale — validé. Étape suivante : En exécution (BC · paiement · visa)" },
    ], 16_065);
    expect(lues.map((v) => `${v.etape} · ${v.acteurId} · ${v.montant}`)).toEqual([
      "Validation du N+1 · super-admin · 16065",
      "Validation PDG / Super Admin · super-admin · 16065",
      "Validation information médicale · pharmacien · 16065",
    ]);
  });

  it("rien de validé, ou un dossier sans montant retenu : rien d'inventé", () => {
    expect(validationsDuJournal([], 1_000)).toEqual([]);
    expect(validationsDuJournal(MP_2026_014, null).every((v) => v.montant === null)).toBe(true);
  });
});
