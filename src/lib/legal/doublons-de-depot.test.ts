import { describe, expect, it } from "vitest";
import {
  DOUBLONS_MAX_FICHIERS, empreintesAVerifier, estEmpreinte, phraseDocumentDejaConnu, phraseFichierDejaDansLegal,
} from "./doublons-de-depot";

const sha = (c: string) => c.repeat(64);

describe("un fichier déjà dans Legal — le signal avant la lecture", () => {
  it("seules des empreintes SHA-256 hexadécimales partent au serveur, sans doublon et bornées", () => {
    expect(estEmpreinte(sha("a"))).toBe(true);
    expect(estEmpreinte("A".repeat(64))).toBe(false);
    expect(estEmpreinte("abc")).toBe(false);
    expect(estEmpreinte(42)).toBe(false);
    expect(empreintesAVerifier([sha("a"), sha("a"), "x", null, sha("b")])).toEqual([sha("a"), sha("b")]);
    const beaucoup = Array.from({ length: 80 }, (_, i) => i.toString(16).padStart(64, "0"));
    expect(empreintesAVerifier(beaucoup)).toHaveLength(DOUBLONS_MAX_FICHIERS);
  });

  it("la phrase nomme la nature, le titre, la date et qui l'a déposé", () => {
    const p = phraseDocumentDejaConnu({ id: "d1", titre: "Contrat MANA PHARMA", nature: "Contrat", deposeLe: "2026-11-12T10:00:00Z", deposePar: "Amel Amrani" });
    expect(p).toBe("Contrat « Contrat MANA PHARMA », déposé le 12 novembre 2026 par Amel Amrani");
    expect(phraseDocumentDejaConnu({ id: "d2", titre: "Police", nature: "Assurance", deposeLe: "invalide", deposePar: null })).toBe("Assurance « Police »");
  });

  it("l'en-tête dit un ou plusieurs documents", () => {
    const d = { id: "d", titre: "T", nature: "Contrat", deposeLe: "2026-11-12T10:00:00Z", deposePar: null };
    expect(phraseFichierDejaDansLegal([])).toBe("");
    expect(phraseFichierDejaDansLegal([d])).toBe("Ce fichier est déjà dans Legal :");
    expect(phraseFichierDejaDansLegal([d, { ...d, id: "e" }])).toMatch(/sur 2 documents/);
  });
});
