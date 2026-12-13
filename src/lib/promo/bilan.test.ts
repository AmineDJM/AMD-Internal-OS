import { describe, it, expect } from "vitest";
import { bilanDetenteur, colonneDe, colonnesUtiles, lirePeriode, totauxBilan, type MouvementBilan } from "./bilan";

/**
 * LE BILAN D'UN DÉTENTEUR (Direction, 13/12/2026) — chaque cas nomme ce qui ferait tomber l'assertion.
 */

const j = (iso: string) => new Date(`${iso}T10:00:00+01:00`);
const m = (p: Partial<MouvementBilan> & Pick<MouvementBilan, "kind" | "delta" | "occurredAt">): MouvementBilan => ({ itemId: "fiche", nature: null, ...p });

describe("chaque mouvement dans SA colonne", () => {
  it("les jambes de transfert se rangent par nature et par sens", () => {
    expect(colonneDe("TRANSFER_IN", "DOTATION")).toBe("dotations");
    expect(colonneDe("TRANSFER_IN", "TRANSFERT")).toBe("recuCollegues");
    expect(colonneDe("TRANSFER_IN", "RETOUR")).toBe("retoursMagasin");
    expect(colonneDe("TRANSFER_OUT", "TRANSFERT")).toBe("transferes");
    expect(colonneDe("TRANSFER_OUT", "RETOUR")).toBe("rendus");
    expect(colonneDe("TRANSFER_OUT", "DOTATION")).toBe("dotationsFaites");
  });

  it("un retour à l'envoyeur défait le départ ; une annulation défait le mouvement annulé", () => {
    expect(colonneDe("TRANSFER_BACK", "TRANSFERT")).toBe("transferes");
    expect(colonneDe("REVERSAL", null, { kind: "DISTRIBUTION", nature: null })).toBe("remisMedecins");
    expect(colonneDe("REVERSAL", null, { kind: "TRANSFER_IN", nature: "DOTATION" })).toBe("dotations");
    expect(colonneDe("REVERSAL", null, null), "sans trace du mouvement défait : l'écart reste visible").toBe("corrections");
  });
});

describe("le bilan d'un délégué sur une période", () => {
  const du = j("2026-12-01");
  const au = new Date("2026-12-31T23:59:59+01:00");
  const registre: MouvementBilan[] = [
    m({ kind: "TRANSFER_IN", nature: "DOTATION", delta: 50, occurredAt: j("2026-11-10") }), // avant : solde au début
    m({ kind: "DISTRIBUTION", delta: -5, occurredAt: j("2026-11-20") }),
    m({ kind: "TRANSFER_IN", nature: "DOTATION", delta: 30, occurredAt: j("2026-12-02") }),
    m({ kind: "TRANSFER_IN", nature: "TRANSFERT", delta: 4, occurredAt: j("2026-12-03") }),
    m({ kind: "DISTRIBUTION", delta: -12, occurredAt: j("2026-12-05") }),
    m({ kind: "REVERSAL", delta: 2, occurredAt: j("2026-12-06"), annule: { kind: "DISTRIBUTION", nature: null } }), // visite corrigée
    m({ kind: "TRANSFER_OUT", nature: "TRANSFERT", delta: -6, occurredAt: j("2026-12-07") }),
    m({ kind: "TRANSFER_BACK", nature: "TRANSFERT", delta: 6, occurredAt: j("2026-12-08") }), // refusé : revient
    m({ kind: "TRANSFER_OUT", nature: "RETOUR", delta: -10, occurredAt: j("2026-12-09") }),
    m({ kind: "LOSS", delta: -1, occurredAt: j("2026-12-10") }),
    m({ kind: "CORRECTION", delta: -3, occurredAt: j("2026-12-11") }),
    m({ kind: "DISTRIBUTION", delta: -7, occurredAt: j("2027-01-02") }), // après : ignoré
  ];

  it("solde au début, colonnes nettes, solde à la fin — et le compte tombe juste", () => {
    const [l] = bilanDetenteur(registre, du, au);
    expect(l!.soldeDebut).toBe(45);
    expect(l!.colonnes).toEqual({ dotations: 30, recuCollegues: 4, remisMedecins: -10, rendus: -10, pertes: -1, corrections: -3 });
    expect(l!.colonnes.transferes, "un transfert refusé ne laisse rien — ni sortie, ni entrée").toBeUndefined();
    const somme = Object.values(l!.colonnes).reduce((t, v) => t + v!, 0);
    expect(l!.soldeFin).toBe(l!.soldeDebut + somme);
    expect(l!.soldeFin).toBe(55);
  });

  it("le solde à la fin est celui du registre au dernier instant de la période", () => {
    const registreJusquAu = registre.filter((x) => x.occurredAt <= au).reduce((t, x) => t + x.delta, 0);
    expect(bilanDetenteur(registre, du, au)[0]!.soldeFin).toBe(registreJusquAu);
  });

  it("sans début de période, tout est mouvement : le solde au début vaut zéro", () => {
    const [l] = bilanDetenteur(registre, null, au);
    expect(l!.soldeDebut).toBe(0);
    expect(l!.colonnes.dotations).toBe(80);
    expect(l!.soldeFin).toBe(55);
  });

  it("un article rendu en entier avant la période, sans mouvement dedans, n'a pas de ligne ; un solde dormant en a une", () => {
    const vide = bilanDetenteur([m({ itemId: "a", kind: "OPENING", delta: 5, occurredAt: j("2026-10-01") }), m({ itemId: "a", kind: "TRANSFER_OUT", nature: "RETOUR", delta: -5, occurredAt: j("2026-10-02") })], du, au);
    expect(vide).toEqual([]);
    const dormant = bilanDetenteur([m({ itemId: "b", kind: "OPENING", delta: 5, occurredAt: j("2026-10-01") })], du, au);
    expect(dormant).toEqual([{ itemId: "b", soldeDebut: 5, soldeFin: 5, colonnes: {} }]);
  });

  it("les quantités à trois décimales ne laissent pas de poussière de flottant", () => {
    const [l] = bilanDetenteur([m({ kind: "OPENING", delta: 0.1, occurredAt: j("2026-12-02") }), m({ kind: "OPENING", delta: 0.2, occurredAt: j("2026-12-03") })], du, au);
    expect(l!.soldeFin).toBe(0.3);
  });

  it("les colonnes utiles et les totaux, sur plusieurs articles", () => {
    const lignes = bilanDetenteur([...registre, m({ itemId: "stylo", kind: "TRANSFER_IN", nature: "DOTATION", delta: 20, occurredAt: j("2026-12-04") })], du, au);
    expect(colonnesUtiles(lignes)).toEqual(["dotations", "recuCollegues", "remisMedecins", "rendus", "pertes", "corrections"]);
    const t = totauxBilan(lignes);
    expect(t.colonnes.dotations).toBe(50);
    expect([t.soldeDebut, t.soldeFin]).toEqual([45, 75]);
  });
});

describe("la période lue dans l'adresse", () => {
  const maintenant = new Date("2026-12-13T15:00:00+01:00");

  it("par défaut : du premier du mois à aujourd'hui, journée de fin incluse", () => {
    const p = lirePeriode(null, null, maintenant);
    expect([p.duIso, p.auIso, p.corrigee]).toEqual(["2026-12-01", "2026-12-13", false]);
    expect(p.au.toISOString()).toBe("2026-12-13T22:59:59.999Z");
    expect(p.du.toISOString()).toBe("2026-11-30T23:00:00.000Z");
  });

  it("une date illisible, ou un début après la fin, retombe sur le défaut et le dit", () => {
    expect(lirePeriode("13/12/2026", null, maintenant)).toMatchObject({ duIso: "2026-12-01", corrigee: true });
    expect(lirePeriode("2026-12-20", "2026-12-10", maintenant)).toMatchObject({ duIso: "2026-12-01", auIso: "2026-12-13", corrigee: true });
    expect(lirePeriode("2026-01-01", "2026-06-30", maintenant)).toMatchObject({ duIso: "2026-01-01", auIso: "2026-06-30", corrigee: false });
  });
});
