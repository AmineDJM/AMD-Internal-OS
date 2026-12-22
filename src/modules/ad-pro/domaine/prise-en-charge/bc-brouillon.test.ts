import { describe, expect, it } from "vitest";
import {
  brouillonPecPerime, empreinteDesPostes, lignesDuBrouillonPec, lireSurcharges, objetDuBcPec, objetEffectifDuBcPec, refusCorrectionsDeMontant, surchargesDeLaSaisie,
  REFUS_LIGNES_FIXES, REFUS_MONTANTS_FIXES, UNITE_LIGNE_PEC,
} from "./bc-brouillon";

/** Le brouillon du BC d'une prise en charge — les règles pures (recette du 20/12/2026, PN12). */
const postes = [
  { cellId: "c1", libelle: "Dr A — Billet : Alger → Paris", montant: 85000 },
  { cellId: "c2", libelle: "Dr B — Hôtel : 3 nuits", montant: 42000.5 },
];
const saisieDe = (lignes = lignesDuBrouillonPec(postes, null)) => lignes.map((l) => ({ ...l }));

describe("le brouillon du BC d'une prise en charge", () => {
  it("l'empreinte : les cases et leurs montants, sans l'ordre — un montant revu ou une case en moins la rend périmée", () => {
    const e = empreinteDesPostes(postes);
    expect(empreinteDesPostes([...postes].reverse())).toBe(e);
    expect(brouillonPecPerime(e, postes)).toBe(false);
    expect(brouillonPecPerime(e, [postes[0]!, { ...postes[1]!, montant: 42001 }])).toBe(true);
    expect(brouillonPecPerime(e, [postes[0]!])).toBe(true);
  });

  it("une ligne par case, au montant de la case (quantité 1, forfait, TVA 0) ; la désignation réécrite l'emporte", () => {
    const l = lignesDuBrouillonPec(postes, { c2: { designation: "Hébergement — Hôtel El Djazaïr", details: ["Du 3 au 6 mars"] } });
    expect(l).toEqual([
      { designation: postes[0]!.libelle, details: [], quantite: 1, unite: UNITE_LIGNE_PEC, prixUnitaire: 85000, tva: 0 },
      { designation: "Hébergement — Hôtel El Djazaïr", details: ["Du 3 au 6 mars"], quantite: 1, unite: UNITE_LIGNE_PEC, prixUnitaire: 42000.5, tva: 0 },
    ]);
  });

  it("la saisie du composeur : désignation et détails se gardent, seuls les vrais changements", () => {
    const s = saisieDe();
    s[1] = { ...s[1]!, designation: "Hôtel — 3 nuits", details: [" Petit-déjeuner compris ", ""] };
    expect(surchargesDeLaSaisie(s, postes)).toEqual({ ok: true, surcharges: { c2: { designation: "Hôtel — 3 nuits", details: ["Petit-déjeuner compris"] } } });
    expect(surchargesDeLaSaisie(saisieDe(), postes)).toEqual({ ok: true, surcharges: {} });
  });

  it("les montants ne bougent pas : prix, quantité, TVA, remise, unité — refusés en nommant la ligne", () => {
    for (const change of [{ prixUnitaire: 90000 }, { quantite: 2 }, { tva: 19 }, { remise: 5 }, { unite: "nuit" }]) {
      const s = saisieDe();
      s[0] = { ...s[0]!, ...change };
      expect(surchargesDeLaSaisie(s, postes)).toEqual({ ok: false, error: `${REFUS_MONTANTS_FIXES} (ligne 1)` });
    }
  });

  it("une ligne ne s'ajoute ni ne se retire, une section n'entre pas ; une désignation vide est refusée", () => {
    expect(surchargesDeLaSaisie(saisieDe().slice(0, 1), postes)).toEqual({ ok: false, error: REFUS_LIGNES_FIXES });
    expect(surchargesDeLaSaisie([...saisieDe(), { designation: "Frais", quantite: 1, prixUnitaire: 10 }], postes)).toEqual({ ok: false, error: REFUS_LIGNES_FIXES });
    const section = saisieDe();
    section[0] = { ...section[0]!, section: true };
    expect(surchargesDeLaSaisie(section, postes)).toEqual({ ok: false, error: REFUS_LIGNES_FIXES });
    const vide = saisieDe();
    vide[1] = { ...vide[1]!, designation: "  " };
    const r = surchargesDeLaSaisie(vide, postes);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/ligne 2/);
  });

  it("TVA par défaut, remise globale, taxes : refusées dès qu'elles touchent aux montants", () => {
    expect(refusCorrectionsDeMontant({ tvaDefaut: 0, remiseGlobale: 0, taxes: null })).toBeNull();
    expect(refusCorrectionsDeMontant({})).toBeNull();
    expect(refusCorrectionsDeMontant({ tvaDefaut: 19 })).toBe(REFUS_MONTANTS_FIXES);
    expect(refusCorrectionsDeMontant({ remiseGlobale: 10 })).toBe(REFUS_MONTANTS_FIXES);
    expect(refusCorrectionsDeMontant({ taxes: [{ libelle: "Taxe Pub", taux: 2 }] })).toBe(REFUS_MONTANTS_FIXES);
  });

  it("les surcharges gardées se relisent sans rien inventer ; l'objet nomme la prise en charge et le rang", () => {
    expect(lireSurcharges(null)).toEqual({});
    expect(lireSurcharges([1])).toEqual({});
    expect(lireSurcharges({ c1: { designation: " X ", details: ["a", 3, ""] }, c2: "?", c3: { designation: "" } })).toEqual({ c1: { designation: "X", details: ["a"] } });
    expect(objetDuBcPec("Congrès SAC", 2)).toBe("Prise en charge « Congrès SAC » — BC n°2");
  });

  it("l'objet par défaut gardé du composeur suit le rang RÉEL de l'émission ; un objet réécrit est gardé (recette du 20/12/2026)", () => {
    // Deux brouillons ouverts au même rang prévu (« BC n°1 ») : le second confirmé est le BC n°2, et son PDF le dit.
    expect(objetEffectifDuBcPec("Congrès SAC", 2, objetDuBcPec("Congrès SAC", 1))).toBe("Prise en charge « Congrès SAC » — BC n°2");
    expect(objetEffectifDuBcPec("Congrès SAC", 3, null)).toBe(objetDuBcPec("Congrès SAC", 3));
    expect(objetEffectifDuBcPec("Congrès SAC", 2, "Billets et hôtels — El Bahia")).toBe("Billets et hôtels — El Bahia");
    expect(objetEffectifDuBcPec("Congrès SAC", 2, "Prise en charge « Congrès SAC » — BC n°1 (navettes)")).toBe("Prise en charge « Congrès SAC » — BC n°1 (navettes)");
  });
});
