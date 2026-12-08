import { describe, it, expect } from "vitest";
import { pickAutoCategory, envelopeCovers } from "./auto-category";

const env = (id: string, over: Partial<Parameters<typeof envelopeCovers>[0]> = {}) => ({
  id, isActive: true, modules: [] as string[], periodStart: "2026-01-01", ...over,
});
const cat = (id: string, envelopeId: string, over: Partial<{ module: string | null; parentId: string | null; createdAt: string }> = {}) => ({
  id, envelopeId, module: null as string | null, parentId: null as string | null, createdAt: "2026-01-01", ...over,
});

describe("Une enveloppe qui couvre le module suffit — c'est ce qui branche les BV", () => {
  it("le bordereau payé tombe dans la première catégorie de l'enveloppe Regulatory", () => {
    // Le cas réel : on crée l'enveloppe, on coche « Regulatory », et on n'a RIEN d'autre à faire.
    const envelopes = [env("reg", { modules: ["REGULATORY"] })];
    const cats = [cat("droits", "reg"), cat("expertise", "reg", { createdAt: "2026-02-01" })];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBe("droits");
  });

  it("une catégorie qui déclare le module l'emporte sur le simple rattachement d'enveloppe", () => {
    const envelopes = [env("reg", { modules: ["REGULATORY"] })];
    const cats = [cat("divers", "reg"), cat("bv", "reg", { module: "REGULATORY", createdAt: "2026-03-01" })];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBe("bv");
  });

  it("ignore les enveloppes CLÔTURÉES — on n'alimente pas un exercice fermé", () => {
    const envelopes = [env("vieille", { modules: ["REGULATORY"], isActive: false })];
    expect(pickAutoCategory("REGULATORY", envelopes, [cat("x", "vieille")])).toBeNull();
  });

  it("entre deux enveloppes actives, la plus récente reçoit", () => {
    const envelopes = [
      env("2025", { modules: ["REGULATORY"], periodStart: "2025-01-01" }),
      env("2026", { modules: ["REGULATORY"], periodStart: "2026-01-01" }),
    ];
    const cats = [cat("c25", "2025"), cat("c26", "2026")];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBe("c26");
  });

  it("ne vise jamais une SOUS-catégorie : ce choix-là revient à la Direction", () => {
    const envelopes = [env("reg", { modules: ["REGULATORY"] })];
    const cats = [cat("sous", "reg", { parentId: "parent", module: "REGULATORY" })];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBeNull();
  });

  it("aucune enveloppe pour ce module : « à imputer », et non une enveloppe voisine", () => {
    const envelopes = [env("adpro", { modules: ["SPONSORING"] })];
    expect(pickAutoCategory("REGULATORY", envelopes, [cat("spons", "adpro")])).toBeNull();
  });

  it("une enveloppe couvrante mais VIDE ne capte rien — il n'y a pas où poser la somme", () => {
    const envelopes = [env("reg", { modules: ["REGULATORY"] })];
    expect(pickAutoCategory("REGULATORY", envelopes, [])).toBeNull();
  });

  it("sans module source, on n'invente pas de destination", () => {
    expect(pickAutoCategory(null, [env("reg", { modules: ["REGULATORY"] })], [cat("c", "reg")])).toBeNull();
  });

  it("reconnaît le champ historique `module` d'une enveloppe ancienne", () => {
    expect(envelopeCovers(env("x", { module: "REGULATORY" }), "REGULATORY")).toBe(true);
    expect(envelopeCovers(env("x", { modules: ["RH"] }), "REGULATORY")).toBe(false);
  });
});

describe("La société et l'exercice de la dépense (08/12/2026) — jamais le budget d'une autre société, ni celui d'une autre année", () => {
  const annee = (y: number) => ({ periodStart: `${y}-01-01`, periodEnd: `${y}-12-31T23:59:59Z` });

  it("un ordre de la société B ne tombe jamais dans la catégorie de la société A, même plus ancienne", () => {
    const envelopes = [
      env("A", { module: "ADMINISTRATION", companyId: "socA", ...annee(2026) }),
      env("B", { module: "ADMINISTRATION", companyId: "socB", ...annee(2026) }),
    ];
    const cats = [cat("mgA", "A", { module: "GENERAL_MEANS", createdAt: "2026-01-01" }), cat("mgB", "B", { module: "GENERAL_MEANS", createdAt: "2026-02-01" })];
    // Sans contexte, la règle d'avant (la plus ancienne) — c'est le défaut corrigé.
    expect(pickAutoCategory("GENERAL_MEANS", envelopes, cats)).toBe("mgA");
    expect(pickAutoCategory("GENERAL_MEANS", envelopes, cats, { societeId: "socB" })).toBe("mgB");
    // Une autre société seulement : « à imputer », jamais la voisine.
    expect(pickAutoCategory("GENERAL_MEANS", [envelopes[0]], [cats[0]], { societeId: "socB" })).toBeNull();
  });

  it("l'enveloppe de SA société passe devant une enveloppe de groupe ; à défaut, le groupe reçoit", () => {
    const envelopes = [
      env("G", { modules: ["SPONSORING"], companyId: null, ...annee(2026) }),
      env("B", { modules: ["SPONSORING"], companyId: "socB", ...annee(2026) }),
    ];
    const cats = [cat("g", "G", { module: "SPONSORING" }), cat("b", "B", { module: "SPONSORING", createdAt: "2026-06-01" })];
    expect(pickAutoCategory("SPONSORING", envelopes, cats, { societeId: "socB" })).toBe("b");
    expect(pickAutoCategory("SPONSORING", envelopes, cats, { societeId: "socC" })).toBe("g");
  });

  it("en décembre, l'enveloppe de l'an prochain (déjà ouverte) ne reçoit pas un paiement de l'année", () => {
    const envelopes = [env("26", { modules: ["REGULATORY"], ...annee(2026) }), env("27", { modules: ["REGULATORY"], ...annee(2027) })];
    const cats = [cat("c26", "26"), cat("c27", "27", { createdAt: "2026-12-01" })];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBe("c27");
    expect(pickAutoCategory("REGULATORY", envelopes, cats, { quand: new Date("2026-12-08T10:00:00Z") })).toBe("c26");
    expect(pickAutoCategory("REGULATORY", envelopes, cats, { quand: new Date("2027-01-15T10:00:00Z") })).toBe("c27");
  });

  it("la catégorie déclarée de l'an passé ne capte plus les paiements de l'année en cours", () => {
    const envelopes = [env("25", { modules: ["REGULATORY"], ...annee(2025) }), env("26", { modules: ["REGULATORY"], ...annee(2026) })];
    const cats = [cat("bv25", "25", { module: "REGULATORY", createdAt: "2025-01-01" }), cat("bv26", "26", { module: "REGULATORY", createdAt: "2026-01-01" })];
    expect(pickAutoCategory("REGULATORY", envelopes, cats)).toBe("bv25");
    expect(pickAutoCategory("REGULATORY", envelopes, cats, { quand: new Date("2026-05-01") })).toBe("bv26");
  });

  it("aucun exercice ne couvre la date : la règle d'avant, plutôt que « à imputer »", () => {
    const envelopes = [env("26", { modules: ["REGULATORY"], ...annee(2026) })];
    expect(pickAutoCategory("REGULATORY", envelopes, [cat("c26", "26")], { quand: new Date("2028-03-01") })).toBe("c26");
  });
});
