import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR,
  getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR,
}));
/** Le service des moyens généraux est un réglage global : le banc l'injecte dans son processus (§118.132). */
let SERVICE: string | null = null;
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), generalMeansDepartmentId: SERVICE }) };
});

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { allotPettyCash, confirmPettyCashReceipt, decidePettyCashTopUp, requestPettyCashTopUp, closePettyCash } from "./petty-cash-actions";
import { settleExpenseOrder } from "@/modules/finances/actions-depenses";
import { getGeneralMeans, openRemittances } from "@/lib/queries/general-means";
import { REFUS_REMISE_RESERVEE } from "@/lib/general-means/remettre";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__caissedemarre__${Date.now().toString(36)}`;
const YEAR = 2026;

const fd = (champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};
const avecBon = (f: FormData): FormData => {
  f.set("bonDeRemise", new File([`bon ${Math.random()}`], "bon-de-remise.pdf", { type: "application/pdf" }));
  return f;
};

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access: await getAccess(id, role), mustChangePassword: false };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA DÉTENTRICE SOLDE SA CAISSE ET EN DÉMARRE UNE NOUVELLE (Super Admin, 07/12/2026).
 *
 * « Radia ne peut pas solder la caisse et en démarrer une nouvelle. » Le cas de production : 24 000 DZD remis et reçus,
 * une rallonge de 1 510 DZD accordée, à payer (comptée depuis le 06/12), le réglage mensuel à son nom (24 000 DZD). Elle
 * solde — la rallonge comptée part avec le fond —, puis démarre la caisse suivante pour elle-même, au plus le montant
 * mensuel, par la voie directe (Finances, 22/12/2026 : ni centre ni bon, les Finances la paient, elle la confirme). Par les VRAIES actions, et l'écran lu par son chargeur (`getGeneralMeans`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Caisse d'avance — la détentrice solde, puis démarre sa nouvelle caisse", () => {
  const u: Record<string, string> = {};
  let soc = "", compte = "", dMg = "";

  const caissiere = () => acteur(u.caissier, "DIRECTION_ASSISTANT");
  const vue = async () => (await getGeneralMeans(await caissiere(), dMg, YEAR))!;

  beforeAll(async () => {
    const mk = async (k: string, role: SessionUser["role"]) => {
      u[k] = (await prisma.user.create({ data: { name: `${TAG} ${k}`, email: `${TAG}${k}@t.dz`, role, passwordHash: "x" } })).id;
    };
    await Promise.all([mk("sa", "SUPER_ADMIN"), mk("pdg", "GENERAL_MANAGER"), mk("fin", "FINANCE_BUDGET_MANAGER"), mk("caissier", "DIRECTION_ASSISTANT"), mk("autre", "DIRECTION_ASSISTANT")]);
    soc = (await prisma.company.create({ data: { name: `${TAG} Adventum`, shortName: `${TAG}A` } })).id;
    compte = (await prisma.treasuryAccount.create({ data: { name: `${TAG} Banque`, openingBalance: 1_000_000, openingDate: new Date("2026-01-01"), companyId: soc, principal: true } })).id;
    dMg = (await prisma.department.create({ data: { name: `${TAG} Moyens généraux`, code: `${TAG}MG`, companyId: soc } })).id;
    SERVICE = dMg;
    for (const k of ["caissier", "autre"]) {
      await prisma.userAccess.create({ data: { userId: u[k]!, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    }
    // LE RÉGLAGE MENSUEL, comme en production : 24 000 DZD, à son nom.
    await prisma.pettyCashPlan.create({ data: { departmentId: dMg, monthlyAmount: 24_000, rechargeDay: 1, holderId: u.caissier, isActive: true, setById: u.sa } });

    // Le fond de départ : 24 000 remis par l'administration — qui tient « Payer » : versés dans le geste —, puis reçus.
    ACTOR = await acteur(u.sa!, "SUPER_ADMIN");
    expect((await allotPettyCash(avecBon(fd({ departmentId: dMg, holderId: u.caissier!, amount: "24000" })))).ok).toBe(true);
    const mensuelle = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg }, include: { expenseOrder: true } });
    expect(mensuelle.expenseOrder?.status, "versée aussitôt").toBe("PAID");
    ACTOR = await acteur(u.fin!, "FINANCE_BUDGET_MANAGER");
    expect((await settleExpenseOrder(fd({ id: mensuelle.expenseOrderId!, treasuryAccountId: compte }))).ok, "déjà versée : rien de plus").toBe(true);
    ACTOR = await caissiere();
    expect((await confirmPettyCashReceipt(fd({ id: mensuelle.id }))).ok).toBe(true);
    // La rallonge de 1 510 DZD, accordée SANS bon de remise : elle compte dans la caisse.
    expect((await requestPettyCashTopUp(fd({ cashId: mensuelle.id, amount: "1510", reason: `${TAG} carton de café` }))).ok).toBe(true);
    const req = await prisma.pettyCashTopUpRequest.findFirstOrThrow({ where: { allotment: { departmentId: dMg }, status: "PENDING" } });
    ACTOR = await acteur(u.sa!, "SUPER_ADMIN");
    expect((await decidePettyCashTopUp(fd({ id: req.id, decision: "APPROVED", amountGranted: "1510" }))).ok).toBe(true);
  }, 90_000);

  afterAll(async () => {
    const ids = Object.values(u);
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: ids } } }).catch(() => {});
    const remises = await prisma.pettyCashAllotment.findMany({ where: { departmentId: dMg }, select: { expenseOrderId: true } }).catch(() => []);
    const ordres = [...remises.map((r) => r.expenseOrderId).filter((x): x is string => Boolean(x)),
      ...(await prisma.expenseOrder.findMany({ where: { companyId: soc }, select: { id: true } }).catch(() => [])).map((o) => o.id)];
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentPiece.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: ordres } } }).catch(() => {});
    await prisma.pettyCashTopUpRequest.deleteMany({ where: { allotment: { departmentId: dMg } } }).catch(() => {});
    await prisma.pettyCashAllotment.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
    await prisma.pettyCashPlan.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ordres } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.financeTransaction.updateMany({ where: { companyId: soc }, data: { compensationDeId: null } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { companyId: soc } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { id: compte } }).catch(() => {});
    await prisma.userAccess.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await prisma.department.deleteMany({ where: { id: dMg } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: soc } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    SERVICE = null;
    ACTOR = null;
  }, 60_000);

  it("1. LA CAISSE EN COURS : elle la détient, peut la solder — et ne peut pas en démarrer une autre tant qu'elle est ouverte", async () => {
    const v = await vue();
    expect(v.isHolder).toBe(true);
    expect(v.cash?.currentId, "« Solder la caisse » a sa remise").toBeTruthy();
    expect(v.cash?.fund.remitted, "la rallonge comptée est dans le fond").toBe(25_510);
    expect(v.peutDemarrer).toBe(false);
    ACTOR = await caissiere();
    const tropTot = await allotPettyCash(fd({ departmentId: dMg, amount: "24000" }));
    expect(tropTot.ok ? "" : tropTot.error).toMatch(/Soldez d'abord la caisse en cours/);
  });

  it("2. ELLE SOLDE : la remise du mois ET la rallonge comptée s'arrêtent ensemble — plus rien d'ouvert", async () => {
    const v = await vue();
    ACTOR = await caissiere();
    const r = await closePettyCash(fd({ id: v.cash!.currentId! }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await openRemittances(dMg)).toHaveLength(0);
  });

  it("3. ELLE DÉMARRE LA NOUVELLE CAISSE, à son nom, au plus le montant mensuel — sans centre, à payer par les Finances", async () => {
    const v = await vue();
    expect(v.cash).toBeNull();
    expect(v.peutDemarrer, "le bouton s'offre à la détentrice désignée").toBe(true);
    ACTOR = await caissiere();
    const trop = await allotPettyCash(fd({ departmentId: dMg, amount: "30000" }));
    expect(trop.ok ? "" : trop.error).toMatch(/Au plus 24.000 DZD/);
    const r = await allotPettyCash(avecBon(fd({ departmentId: dMg, amount: "24000", holderId: u.autre! })));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const nouvelle = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, status: { not: "CLOSED" } }, include: { expenseOrder: true } });
    expect(nouvelle.holderId, "la remise est à SON nom, quoi que dise le formulaire").toBe(u.caissier);
    expect(Number(nouvelle.amount)).toBe(24_000);
    expect([nouvelle.expenseOrder?.centralStatus, nouvelle.expenseOrder?.status], "ni centre ni bon : à payer par les Finances (elle ne tient pas « Payer »)").toEqual(["NOT_REQUIRED", "PENDING"]);
    expect(nouvelle.status, "elle comptera à la confirmation de la réception, comme toute remise mensuelle").toBe("ALLOTTED");
    // Une seconde est refusée : la première est en route.
    expect((await allotPettyCash(fd({ departmentId: dMg, amount: "24000" }))).ok).toBe(false);
    expect((await vue()).peutDemarrer).toBe(false);
  });

  it("4. PERSONNE D'AUTRE : une assistante qui n'est pas la détentrice désignée ne démarre rien", async () => {
    ACTOR = await acteur(u.autre!, "DIRECTION_ASSISTANT");
    const r = await allotPettyCash(fd({ departmentId: dMg, amount: "1000" }));
    expect(r.ok ? "" : r.error).toBe(REFUS_REMISE_RESERVEE);
  });
});
