import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTEUR: unknown = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR, getUser: async () => ACTEUR, requireModule: async () => ACTEUR,
}));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { engagementsDesCategories } from "@/lib/queries/budget-sources";
import { getBudgetOverview, getEnvelopesGrandTotal } from "@/lib/queries/budget";
import { decidePayment } from "./actions-centre";
import { settleExpenseOrder } from "./actions-depenses";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UN PAIEMENT, UN BUDGET : LE BON, CELUI DE SA SOCIÉTÉ ET DE SON EXERCICE — ET COMPTÉ UNE FOIS (audit budget, 08/12/2026).
 *
 * Par les vrais gestes du centre de paiement et des Finances (`decidePayment`, `settleExpenseOrder`) :
 *   1. un ordre SANS catégorie de la société B atterrit — engagé, puis consommé — dans l'enveloppe de B qui couvre la date
 *      du paiement : ni dans celle de la société A (plus ancienne, qui déclare le même module), ni dans celle de l'an
 *      prochain que la campagne a déjà ouverte. Engagé tant qu'il attend, consommé une fois réglé : jamais les deux ;
 *   2. refusé au centre, un ordre n'engage plus rien ;
 *   3. un ordre imputé au budget d'un exercice passé et réglé aujourd'hui compte dans CET exercice (vue d'ensemble, courbe
 *      et « Total des enveloppes » d'accord) — il ne disparaît plus de toutes les vues d'ensemble ; un trimestre intérieur
 *      reste borné.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__budexo__";
// Un module que rien d'autre n'utilise en base : l'attribution automatique ne voit que les enveloppes de ce banc.
const SOURCE = "BD_PROJECT" as const;
const MODULE = "BD_PROJECTS";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const session = async (id: string, role: string): Promise<SessionUser> =>
  ({ id, name: `${TAG}${role}`, email: `${TAG}${id}@t.dz`, role, secondaryRole: null, access: await getAccess(id, role as never), mustChangePassword: false }) as unknown as SessionUser;
const SUPER = { id: `${TAG}lecteur`, role: "SUPER_ADMIN", access: {} } as unknown as SessionUser;
const annee = (y: number) => ({ periodStart: new Date(Date.UTC(y, 0, 1)), periodEnd: new Date(Date.UTC(y, 11, 31, 23, 59, 59)) });

suite("le budget d'un paiement — sa société, son exercice, une seule fois", () => {
  const u: Record<string, string> = {};
  const soc: Record<string, string> = {};
  const env: Record<string, string> = {};
  const cat: Record<string, string> = {};
  const ordre: Record<string, string> = {};
  const ceteAnnee = new Date().getUTCFullYear();

  async function nettoyer() {
    const societes = (await prisma.company.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((c) => c.id);
    const ordres = await prisma.expenseOrder.findMany({ where: { label: { startsWith: TAG } }, select: { id: true, transactionId: true } });
    const ids = ordres.map((o) => o.id);
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {});
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ids } }, select: { id: true } })).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { id: { in: ordres.map((o) => o.transactionId).filter((t): t is string => Boolean(t)) } } }).catch(() => {});
    const envs = (await prisma.budgetEnvelope.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((e) => e.id);
    await prisma.budgetExpenseLine.deleteMany({ where: { category: { envelopeId: { in: envs } } } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { envelopeId: { in: envs } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: { in: envs } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: ids } }, { actor: { email: { startsWith: TAG } } }] } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { user: { email: { startsWith: TAG } } } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { companyId: { in: societes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } });
    await prisma.company.deleteMany({ where: { id: { in: societes } } }).catch(() => {});
  }

  const enveloppe = async (cle: string, companyId: string, y: number, isActive = true) => {
    env[cle] = (await prisma.budgetEnvelope.create({
      data: { name: `${TAG}${cle}`, companyId, modules: [MODULE], ...annee(y), totalAmount: 1_000_000, isActive },
      select: { id: true },
    })).id;
    cat[cle] = (await prisma.budgetCategoryLine.create({ data: { envelopeId: env[cle], name: `${TAG}${cle} — projets`, module: MODULE, allocated: 1_000_000 }, select: { id: true } })).id;
  };
  // L'ordre tel qu'un circuit l'émet, justifié et en attente du centre — le budget est ce qu'on regarde ici.
  const emettre = async (cle: string, companyId: string, montant: number, budgetCategoryId: string | null = null) => {
    ordre[cle] = (await prisma.expenseOrder.create({
      data: {
        reference: `${TAG}${cle}`, label: `${TAG} ${cle}`, amount: montant, category: "AUTRE", beneficiary: `${TAG}Fournisseur`,
        sourceType: SOURCE, sourceId: `${TAG}projet-${cle}`, companyId, budgetCategoryId, status: "PENDING", centralStatus: "AWAITING",
        requiresInvoice: false, justificatifExige: false,
      },
      select: { id: true },
    })).id;
  };
  const autoriserPuisRegler = async (cle: string) => {
    ACTEUR = await session(u.dg!, "GENERAL_MANAGER");
    const d = await decidePayment(fd({ id: ordre[cle]!, decision: "APPROVE" }));
    expect(d.ok, d.error).toBe(true);
    ACTEUR = await session(u.cpt!, "FINANCE_BUDGET_MANAGER");
    const s = await settleExpenseOrder(fd({ id: ordre[cle]! }));
    expect(s.ok, s.ok ? undefined : s.error).toBe(true);
    const regle = await prisma.expenseOrder.findUniqueOrThrow({ where: { id: ordre[cle]! }, select: { status: true, transactionId: true } });
    expect(regle.status).toBe("PAID");
    return prisma.financeTransaction.findUniqueOrThrow({ where: { id: regle.transactionId! } });
  };
  /** Ce que l'ordre engage, catégorie par catégorie (les autres ordres de la base ne comptent pas ici). */
  const engageDe = async (cle: string, catIds: string[]) =>
    (await engagementsDesCategories(catIds, new Date(Date.UTC(ceteAnnee + 2, 0, 1)))).details
      .filter((d) => d.ordreId === ordre[cle])
      .map((d) => [d.categoryId, d.montant]);

  beforeAll(async () => {
    await nettoyer();
    for (const [k, role] of [["dg", "GENERAL_MANAGER"], ["cpt", "FINANCE_BUDGET_MANAGER"]] as const) {
      u[k] = (await prisma.user.create({ data: { name: `${TAG}${k}`, email: `${TAG}${k}@t.dz`, passwordHash: "x", role }, select: { id: true } })).id;
    }
    for (const k of ["A", "B"]) soc[k] = (await prisma.company.create({ data: { name: `${TAG}Société ${k}`, shortName: `${TAG}${k}` } })).id;
    for (const k of ["A", "B"]) await prisma.userCompanyAccess.create({ data: { userId: u.cpt!, companyId: soc[k]!, canEdit: true } });
    // L'ORDRE DE CRÉATION EST LE PIÈGE : la catégorie de la société A est la plus ancienne qui déclare le module, et
    // l'enveloppe de l'an prochain (déjà ouverte par la campagne) la plus récente.
    await enveloppe("A", soc.A!, ceteAnnee);
    await enveloppe("B", soc.B!, ceteAnnee);
    await enveloppe("Bsuivante", soc.B!, ceteAnnee + 1);
    // Un exercice passé, clos : on y impute encore à la main ce qui lui revient.
    await enveloppe("Bpassee", soc.B!, ceteAnnee - 1, false);
  }, 60_000);

  afterAll(nettoyer, 60_000);

  it("sans catégorie, l'ordre de la société B s'engage puis se consomme dans le budget de B de l'exercice — une seule fois", async () => {
    const toutes = [cat.A!, cat.B!, cat.Bsuivante!];
    await emettre("auto", soc.B!, 120_000);
    // En attente : engagé sur la ligne de B de l'année, nulle part ailleurs.
    expect(await engageDe("auto", toutes)).toEqual([[cat.B, 120_000]]);

    const ecriture = await autoriserPuisRegler("auto");
    expect([Number(ecriture.amount), ecriture.direction, ecriture.budgetCategoryId]).toEqual([120_000, "OUT", cat.B]);
    // Réglé : il ne s'engage plus — et se consomme sur la même ligne, une fois.
    expect(await engageDe("auto", toutes)).toEqual([]);
    const vue = await getBudgetOverview(SUPER, env.B!);
    const ligne = vue!.categories.find((c) => c.id === cat.B);
    expect([ligne?.consumed, ligne?.committed]).toEqual([120_000, 0]);
    expect(vue!.totals.remaining).toBe(1_000_000 - 120_000);
    for (const autre of ["A", "Bsuivante"]) {
      const v = await getBudgetOverview(SUPER, env[autre]!);
      expect(v!.categories.find((c) => c.id === cat[autre])?.consumed, autre).toBe(0);
    }
  });

  it("refusé au centre, l'ordre n'engage plus rien", async () => {
    await emettre("refuse", soc.B!, 50_000);
    expect(await engageDe("refuse", [cat.B!])).toEqual([[cat.B, 50_000]]);
    ACTEUR = await session(u.dg!, "GENERAL_MANAGER");
    const d = await decidePayment(fd({ id: ordre.refuse!, decision: "REFUSE", body: "Hors budget cette année." }));
    expect(d.ok, d.error).toBe(true);
    expect(await engageDe("refuse", [cat.B!])).toEqual([]);
  });

  it("imputé au budget de l'an passé et réglé aujourd'hui, il compte dans cet exercice — vue, courbe et total d'accord", async () => {
    await emettre("passe", soc.B!, 80_000, cat.Bpassee!);
    const avant = await getBudgetOverview(SUPER, env.Bpassee!);
    expect([avant!.totals.committed, avant!.totals.consumed]).toEqual([80_000, 0]);

    const ecriture = await autoriserPuisRegler("passe");
    expect(ecriture.budgetCategoryId).toBe(cat.Bpassee);
    expect(ecriture.date.getUTCFullYear()).toBe(ceteAnnee);

    // Toute la période de l'exercice : l'écriture datée d'aujourd'hui y compte — elle n'est plus engagée, elle est payée.
    const apres = await getBudgetOverview(SUPER, env.Bpassee!);
    expect([apres!.totals.committed, apres!.totals.consumed]).toEqual([0, 80_000]);
    expect(apres!.monthly.at(-1)?.cumulative).toBe(80_000);
    expect(apres!.attributed.transactions.some((t) => t.id === ecriture.id)).toBe(true);
    // Le « Total des enveloppes » dit la même chose.
    const total = await getEnvelopesGrandTotal(SUPER);
    expect(total.items.find((i) => i.id === env.Bpassee)?.consumed).toBe(80_000);
    // Un semestre intérieur (janvier → juin) reste borné : le paiement n'y est pas.
    const s1 = await getBudgetOverview(SUPER, env.Bpassee!, annee(ceteAnnee - 1).periodStart, new Date(Date.UTC(ceteAnnee - 1, 5, 30, 23, 59, 59)));
    expect(s1!.totals.consumed).toBe(0);
  });
});
