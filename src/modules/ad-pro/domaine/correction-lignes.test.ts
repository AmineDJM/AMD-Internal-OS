import { describe, expect, it } from "vitest";
import {
  ceQuiAChange, changementsDeLEntete, changementsDesLignes, contenuChange, phraseMontantSuivi, phrasesDesChangements, refusCorrectionSousBc,
  refusLigneDAilleurs, refusLigneRetenueIncomplete,
} from "./correction-lignes";
import { montantDesLignesRetenues } from "./choix-agences";

/**
 * CORRIGER LES LIGNES D'UN DEVIS D'AGENCE APRÈS SA TRANSMISSION (Super Admin, 07/12/2026) — les règles pures : ce qui a changé
 * (dit avec ou sans les valeurs), ce qu'une ligne retenue garde, ce que le BC émis refuse et le remède qu'il nomme.
 */

const avant = [
  { id: "l1", reference: "Stand modulaire", unit: "u", quantity: 1, unitPrice: 900_000 },
  { id: "l2", reference: "Montage", unit: null, quantity: null, unitPrice: 150_000 },
  { id: "l3", reference: "Écran LED", unit: "u", quantity: 1, unitPrice: 300_000 },
];

describe("ce qu'une correction a changé — quelle ligne, avant → après", () => {
  it("une quantité saisie, un prix corrigé, une ligne retirée, une ligne ajoutée — les lignes intactes ne figurent pas", () => {
    const ch = changementsDesLignes(avant, [
      { id: "l1", reference: "Stand modulaire", unit: "u", quantity: 1, unitPrice: 900_000 },
      { id: "l2", reference: "Montage", unit: null, quantity: 2, unitPrice: 140_000 },
      { id: null, reference: "Moquette", unit: "m²", quantity: 36, unitPrice: 1_000 },
    ]);
    expect(ch.map((c) => [c.ligne, c.geste])).toEqual([["Montage", "CORRIGEE"], ["Moquette", "AJOUTEE"], ["Écran LED", "RETIREE"]]);
    expect(ch[0]!.champs.map((x) => x.champ)).toEqual(["quantité", "prix unitaire HT"]);
    const avecValeurs = phrasesDesChangements(ch, { valeurs: true });
    // Le séparateur des milliers de `fr-FR` est une espace insécable fine : `.` la lit, quelle qu'elle soit.
    expect(avecValeurs[0]).toMatch(/^« Montage » : quantité vide → 2, prix unitaire HT 150.000.DZD → 140.000.DZD$/u);
    expect(avecValeurs[1]).toMatch(/^« Moquette » ajoutée \(quantité 36, prix unitaire HT 1.000.DZD\)$/u);
    expect(avecValeurs[2]).toBe("« Écran LED » retirée du devis");
  });

  it("sans les valeurs — la discussion du poste, que le délégué lit aussi : ni montant ni quantité", () => {
    const ch = changementsDesLignes(avant, [{ id: "l1", reference: "Stand modulaire 36 m²", unit: "u", quantity: 1, unitPrice: 950_000 }, avant[1]!, avant[2]!]);
    const sans = phrasesDesChangements(ch, { valeurs: false });
    expect(sans).toEqual(["« Stand modulaire 36 m² » : correction de la désignation et du prix unitaire HT"]);
    const trois = changementsDesLignes(avant, [{ id: "l2", reference: "Montage", unit: "forfait", quantity: 1, unitPrice: 140_000 }, avant[0]!, avant[2]!]);
    expect(phrasesDesChangements(trois, { valeurs: false })).toEqual(["« Montage » : correction de l'unité, de la quantité et du prix unitaire HT"]);
    expect(sans.join(" "), "ni montant, ni « avant → après »").not.toMatch(/DZD|→|950/);
  });

  it("l'en-tête : seuls les champs envoyés comptent — une TVA absente du formulaire ne « change » pas", () => {
    expect(changementsDeLEntete({ tvaRate: 19, announcedTotal: 1_350_000 }, { tvaRate: 9 })).toEqual(["TVA 19 % → 9 %"]);
    expect(changementsDeLEntete({ tvaRate: 19 }, {})).toEqual([]);
    expect(changementsDeLEntete({ tvaRate: null }, { tvaRate: null, extraTaxRate: 2 })).toEqual(["taxe additionnelle non indiquée → 2 %"]);
    const dit = ceQuiAChange(avant, avant, { tvaRate: 19 }, { tvaRate: 0 });
    expect(dit.details).toEqual(["TVA 19 % → 0 %"]);
    expect(dit.resume).toEqual(["en-tête du devis corrigé (TVA, taxe ou total imprimé)"]);
  });

  it("le contenu change-t-il ? une quantité en base arrive en Decimal (sa chaîne)", () => {
    expect(contenuChange({ reference: "A", unit: null, quantity: "2.000", unitPrice: "10.00" }, { reference: "A", unit: null, quantity: 2, unitPrice: 10 })).toBe(false);
    expect(contenuChange({ reference: "A", unit: null, quantity: null, unitPrice: "10.00" }, { reference: "A", unit: null, quantity: 1, unitPrice: 10 })).toBe(true);
    expect(contenuChange({ reference: "A", unit: "u", quantity: 1, unitPrice: 10 }, { reference: "A", unit: null, quantity: 1, unitPrice: 10 })).toBe(true);
  });
});

describe("une ligne retenue corrigée reste retenue — complète", () => {
  it("vide sa quantité : refusé, la phrase dit pourquoi et qui la retire de la commande", () => {
    const r = refusLigneRetenueIncomplete({ reference: "Montage", quantity: null, unitPrice: 150_000 });
    expect(r).toMatch(/^« Montage » : la quantité est illisible ou nulle\. Cette ligne est retenue pour ce poste/);
    expect(r).toMatch(/la Direction Marketing la décoche\.$/);
    expect(refusLigneRetenueIncomplete({ reference: "Montage", quantity: 2, unitPrice: 150_000 })).toBeNull();
  });
  it("une ligne retenue pour un autre poste se corrige depuis lui", () => {
    expect(refusLigneDAilleurs("Kakémonos", "Stand — Beta")).toBe("« Kakémonos » est retenue pour le poste « Stand — Beta » : elle se corrige depuis ce poste-là, jamais d'ici.");
  });
});

describe("le BC émis tient les lignes : son état, et le remède", () => {
  it("validé et signé par la Direction Marketing (pas par les Finances) : « Annuler la demande de BC »", () => {
    const r = refusCorrectionSousBc({ reference: "012/DG/2026", signe: false, facture: null, signeMarketing: true });
    expect(r).toMatch(/^Le bon de commande 012\/DG\/2026 est validé et signé par la Direction Marketing : les lignes de son devis ne se corrigent plus d'ici\./);
    expect(r).toContain("« Annuler la demande de BC »");
    expect(r).toContain("chez l'assistante");
  });
  it("signé par les Finances ou facturé : figé — le refus ne promet pas d'annulation", () => {
    const signe = refusCorrectionSousBc({ reference: "012/DG/2026", signe: true, facture: null, signeMarketing: true });
    expect(signe).toMatch(/signé par les Finances/);
    expect(signe).toMatch(/Les lignes de son devis ne se corrigent plus\.$/);
    expect(signe).not.toContain("Annuler la demande de BC");
    expect(refusCorrectionSousBc({ reference: "012/DG/2026", signe: false, facture: "FA-77", signeMarketing: true })).toMatch(/Une facture \(FA-77\) découle déjà/);
  });
});

describe("le montant du poste suit ses lignes retenues — la même arithmétique que le choix de l'agence", () => {
  it("TTC quand la TVA est imprimée, HT sinon, au centime", () => {
    expect(montantDesLignesRetenues({ entete: { tvaRate: 19 }, totalValideHt: 160_000, totalValideTtc: 190_400.004 })).toBe(190_400);
    expect(montantDesLignesRetenues({ entete: { tvaRate: null }, totalValideHt: 160_000.333, totalValideTtc: 160_000.333 })).toBe(160_000.33);
  });
  it("la phrase : avant → après", () => {
    expect(phraseMontantSuivi(166_600, 190_400, true)).toMatch(/^Montant du poste : 166.600.DZD → 190.400.DZD TTC \(ses lignes retenues\)\.$/u);
    expect(phraseMontantSuivi(null, 40_000, false)).toMatch(/HT, sans TVA/);
  });
});
