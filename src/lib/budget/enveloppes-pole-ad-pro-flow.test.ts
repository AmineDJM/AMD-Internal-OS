import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { completerCategoriesPole } from "@/lib/actions/budget-pole-actions";
import { naturesAdProSansCategorie } from "./enveloppes-pole";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__adprocat${Date.now().toString(36)}__`;

async function actorFor(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}
const form = (fields: Record<string, string>): FormData => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * BUDGET MARKETING › RÉGLAGES — COMPLÉTER LES CATÉGORIES AD & PRO (recette 01/12/2026).
 *
 * « Ad & Pro 2026 » couvre cinq natures sur six (pas « Autres ») et ses catégories ne déclarent aucune nature : toute
 * catégorie était refusée à une autre demande, et aucun écran ne savait le réparer. Par le vrai point d'entrée : l'écran
 * nomme le manque, seul qui gère l'enveloppe le comble, un clic ajoute UNE catégorie liée à `AD_PRO_OTHER` (allocation 0),
 * reconnue ensuite par son module — jamais par son nom —, et la couverture de l'enveloppe ne bouge pas.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Budget Marketing › Réglages — compléter les catégories Ad & Pro", () => {
  const CINQ = ["SPONSORING", "CONGRESS_INTERNATIONAL", "CONGRESS_NATIONAL", "EVENTS", "PROMO_MATERIAL"];
  let pmId = "", finId = "", recette = "", autresSansModule = "", dejaReparee = "", generale = "";
  const envs = () => [recette, autresSansModule, dejaReparee, generale].filter(Boolean);
  const completer = (envelopeId: string) => completerCategoriesPole(form({ domaine: "MARKETING", envelopeId }));
  const lignesAutres = (envelopeId: string) => prisma.budgetCategoryLine.findMany({ where: { envelopeId, module: "AD_PRO_OTHER" } });

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"]) =>
      prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    pmId = (await mk("pm", "PRODUCT_MANAGER")).id;
    finId = (await mk("fin", "FINANCE_BUDGET_MANAGER")).id;
    const annee = new Date().getUTCFullYear();
    const enveloppe = async (nom: string, domaine: string, categories: { name: string; module: string | null }[]) => {
      const id = (await prisma.budgetEnvelope.create({
        data: {
          name: `${TAG} ${nom}`, domaine, modules: CINQ, module: "SPONSORING", totalAmount: 1_000_000,
          periodStart: new Date(Date.UTC(annee, 0, 1)), periodEnd: new Date(Date.UTC(annee, 11, 31, 23, 59)),
        },
      })).id;
      for (const c of categories) await prisma.budgetCategoryLine.create({ data: { envelopeId: id, ...c, allocated: 100_000 } });
      return id;
    };
    const libres = [{ name: "Materiel Promotionnel", module: null }, { name: "Sponsoring", module: null }];
    recette = await enveloppe("Ad & Pro (recette)", "MARKETING", libres);
    autresSansModule = await enveloppe("Ad & Pro (« Autres » sans module)", "MARKETING", [...libres, { name: "Autres", module: null }]);
    dejaReparee = await enveloppe("Ad & Pro (réparée à la main)", "MARKETING", [...libres, { name: "Autres demandes", module: "AD_PRO_OTHER" }]);
    generale = await enveloppe("Générale", "GENERAL", []);
  }, 60_000);

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: envs() } } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { envelopeId: { in: envs() } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: { in: envs() } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [pmId, finId] } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  });

  it("l'écran nomme le manque : seules les autres demandes n'ont aucune catégorie", async () => {
    expect((await naturesAdProSansCategorie(recette)).map((t) => [t.nature, t.nom, t.libelle])).toEqual([["AD_PRO_OTHER", "Autres", "Autres demandes Ad & Pro"]]);
    expect(await naturesAdProSansCategorie(dejaReparee)).toEqual([]);
    // Une enveloppe générale se règle dans Budgets : Budget Marketing n'en dit rien.
    expect(await naturesAdProSansCategorie(generale)).toEqual([]);
  });

  it("qui ne gère pas l'enveloppe ne complète rien", async () => {
    ACTOR = await actorFor(finId, "FINANCE_BUDGET_MANAGER");
    const r = await completer(recette);
    expect(r.ok).toBe(false);
    expect(await lignesAutres(recette)).toHaveLength(0);
  });

  it("un clic : « Autres », liée à AD_PRO_OTHER, allocation 0 — la couverture ne bouge pas, et la trace reste", async () => {
    ACTOR = await actorFor(pmId, "PRODUCT_MANAGER");
    const r = await completer(recette);
    expect(r.ok, r.error).toBe(true);
    const crees = await lignesAutres(recette);
    expect(crees.map((c) => [c.name, Number(c.allocated), c.parentId])).toEqual([["Autres", 0, null]]);
    expect(await prisma.budgetCategoryLine.count({ where: { envelopeId: recette } })).toBe(3);
    const env = await prisma.budgetEnvelope.findUniqueOrThrow({ where: { id: recette }, select: { modules: true, module: true } });
    expect([env.modules, env.module]).toEqual([CINQ, "SPONSORING"]);
    const trace = await prisma.auditLog.findFirst({ where: { entityId: recette, actorId: pmId } });
    expect(trace?.summary).toMatch(/« Autres »/);
    expect(await naturesAdProSansCategorie(recette)).toEqual([]);
    // Relancer n'ajoute rien.
    const encore = await completer(recette);
    expect(encore.ok).toBe(true);
    expect(encore.message).toMatch(/Rien à ajouter/);
    expect(await prisma.budgetCategoryLine.count({ where: { envelopeId: recette } })).toBe(3);
  });

  it("deux clics simultanés ne créent qu'une catégorie", async () => {
    ACTOR = await actorFor(pmId, "PRODUCT_MANAGER");
    const [a, b] = await Promise.all([completer(autresSansModule), completer(autresSansModule)]);
    expect([a.ok, b.ok]).toEqual([true, true]);
    expect(await lignesAutres(autresSansModule)).toHaveLength(1);
  });

  it("une « Autres » sans module ne couvre rien : la nouvelle catégorie prend le nom du module plutôt que de doubler « Autres »", async () => {
    const tetes = await prisma.budgetCategoryLine.findMany({ where: { envelopeId: autresSansModule, parentId: null }, select: { name: true, module: true }, orderBy: { name: "asc" } });
    expect(tetes.filter((t) => t.name === "Autres")).toHaveLength(1);
    expect(tetes.find((t) => t.module === "AD_PRO_OTHER")?.name).toBe("Autres demandes Ad & Pro");
  });

  it("« Autres demandes » liée à AD_PRO_OTHER, créée à la main, suffit : rien n'est ajouté", async () => {
    ACTOR = await actorFor(pmId, "PRODUCT_MANAGER");
    const r = await completer(dejaReparee);
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/Rien à ajouter/);
    expect((await lignesAutres(dejaReparee)).map((c) => c.name)).toEqual(["Autres demandes"]);
    expect(await prisma.budgetCategoryLine.count({ where: { envelopeId: dejaReparee } })).toBe(3);
  });
});
