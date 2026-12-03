import { describe, expect, it } from "vitest";
import { decouperValeur, identifiantsDuTexte, separerIdentifiants } from "./identifiants-tiers";

/**
 * RECETTE 01/12/2026 — « RC 16/00-TEST-4471 · NIF 0016TEST44710 » finissait tout entier dans le RC du bon de commande
 * 062/DG/2026 (El Djazair Print), le NIF restait vide. La lecture du papier se teste dans `pieces-lues/` ; ici, la règle
 * pure, et la copie vers un bon de commande d'une fiche ou d'une identité déjà enregistrée d'un seul tenant.
 */
const PIED = "RC 16/00-0987654 B 12 · NIF 001216098700412 · NIS 001216010203040 · AI 16015432101";

describe("la valeur d'un identifiant s'arrête à la mention suivante", () => {
  it("au séparateur, à l'étiquette suivante, à une adresse e-mail", () => {
    expect(decouperValeur("16/00-TEST-4471 · NIF 0016TEST44710")).toEqual({ valeur: "16/00-TEST-4471", suite: "NIF 0016TEST44710" });
    expect(decouperValeur("16/00-0987654 B 12 NIF 001216098700412")).toEqual({ valeur: "16/00-0987654 B 12", suite: "NIF 001216098700412" });
    expect(decouperValeur("16/00-1234567 B 16, N° NIF : 001616012345678").valeur).toBe("16/00-1234567 B 16");
    expect(decouperValeur("16/00-0123456 B 16 devis@atlas.test").valeur).toBe("16/00-0123456 B 16");
    expect(decouperValeur("16/00-0123456 B 16 - NIF 000916019876543").valeur).toBe("16/00-0123456 B 16");
  });
  it("une valeur seule ressort intacte ; « ai » ou « rc » en minuscules sont des mots, pas des étiquettes", () => {
    expect(decouperValeur("09/00-0123456 B 16")).toEqual({ valeur: "09/00-0123456 B 16", suite: "" });
    expect(decouperValeur("08B0087867-19/02")).toEqual({ valeur: "08B0087867-19/02", suite: "" });
    expect(decouperValeur("12 rue des ai, Alger").suite).toBe("");
  });
  it("un téléphone ne s'arrête qu'au séparateur : « Tél/Fax : 021 … » garde son numéro", () => {
    expect(decouperValeur("/Fax : 021 23 45 67", { separateursSeuls: true }).valeur).toBe("/Fax : 021 23 45 67");
    expect(decouperValeur("021 23 45 67 · NIF 001216098700412", { separateursSeuls: true })).toEqual({ valeur: "021 23 45 67", suite: "NIF 001216098700412" });
  });
  it("les identifiants d'une ligne, chacun le sien", () => {
    expect(identifiantsDuTexte(PIED)).toEqual({ rc: "16/00-0987654 B 12", nif: "001216098700412", nis: "001216010203040", ai: "16015432101" });
  });
});

describe("la copie vers le bon de commande : chaque identifiant à sa place, même depuis une fiche déjà enregistrée", () => {
  it("le RC d'El Djazair Print, tel qu'en base depuis la recette : coupé ; le NIF invalide n'est pas inventé", () => {
    const t = separerIdentifiants({ nom: "El Djazair Print SARL", rc: "16/00-TEST-4471 · NIF 0016TEST44710", nif: null, email: "devis@eldjazair-print.test" });
    expect(t).toEqual({ nom: "El Djazair Print SARL", rc: "16/00-TEST-4471", nif: null, email: "devis@eldjazair-print.test" });
  });
  it("ce qui débordait va au champ qu'il nomme, s'il est vide et le reconnaît — jamais par-dessus une valeur", () => {
    expect(separerIdentifiants({ rc: PIED.replace(/^RC /, ""), nif: null }))
      .toEqual({ rc: "16/00-0987654 B 12", nif: "001216098700412", nis: "001216010203040", ai: "16015432101" });
    expect(separerIdentifiants({ rc: "25/00-TEST-1111 · NIF 099925000011111", nif: "000000000000001" }))
      .toEqual({ rc: "25/00-TEST-1111", nif: "000000000000001" });
    // Un NIF imprimé par groupes se recopie en chiffres, comme la lecture le rend.
    expect(separerIdentifiants({ rc: "16/00-0987654 B 12 · NIF 001 216 098 700 412", nif: null })).toEqual({ rc: "16/00-0987654 B 12", nif: "001216098700412" });
  });
  it("un tiers propre ressort tel quel", () => {
    const propre = { nom: "Atlas", adresse: "Alger", rc: "16/00-0987654 B 18", nif: "001816024567812", rib: null, telephone: "023 50 66 71", email: null };
    expect(separerIdentifiants(propre)).toEqual(propre);
    expect(separerIdentifiants({ nom: "Sans identifiant", rc: null, nif: "" })).toEqual({ nom: "Sans identifiant", rc: null, nif: "" });
  });
});
