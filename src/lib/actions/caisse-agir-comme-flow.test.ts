// EN PREMIER, comme le serveur : le contexte asynchrone de Next, réel hors de son serveur.
import "@/lib/async-local-storage-global";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
/**
 * LA VRAIE SESSION, pas un `requireUser` remplacé : la session NextAuth (le compte réel du Super Admin) et les deux
 * témoins de la vue — `amd_impersonate` (la personne) et `amd_impersonate_agir` (le mode « Agir comme ») —, comme le
 * navigateur les envoie. `session.ts` rend la personne et POSE la vue de la requête (audit, journal des gestes).
 */
const ETAT = vi.hoisted(() => ({
  session: null as unknown,
  vue: undefined as string | undefined,
  agir: undefined as string | undefined,
  action: null as null | { run: <T>(s: { isAction: boolean }, f: () => T) => T },
}));
vi.mock("@/auth", () => ({ auth: async () => ETAT.session }));
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (n: string) => (n === "amd_impersonate" && ETAT.vue ? { value: ETAT.vue } : n === "amd_impersonate_agir" && ETAT.agir ? { value: ETAT.agir } : undefined),
    set: () => {},
  }),
  headers: () => new Headers(),
}));
// Le stockage qui marque le CORPS d'une action serveur — celui que Next instancie, recréé ici.
vi.mock("next/dist/server/app-render/action-async-storage.external", async () => {
  const { AsyncLocalStorage: ALS } = await import("node:async_hooks");
  const store = new ALS<{ isAction: boolean }>();
  ETAT.action = store as never;
  return { actionAsyncStorage: store };
});
/** LE SERVICE DES MOYENS GÉNÉRAUX EST UN RÉGLAGE GLOBAL (§118.132) : le banc l'injecte dans son processus. */
let SERVICE: string | null = null;
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), generalMeansDepartmentId: SERVICE, separationTachesPaiement: true }) };
});

import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { prisma, prismaBrut } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, userCan } from "@/lib/rbac";
import { getGeneralMeans } from "@/lib/queries/general-means";
import { allotPettyCash, confirmPettyCashReceipt, verserRemiseMaintenant } from "./petty-cash-actions";
import type { ActionResult } from "./types";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `__caisseagir__${Date.now().toString(36)}`;
const YEAR = 2026;
const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fd = (champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CAISSE D'AVANCE EN « AGIR COMME » (Finances, 22/12/2026).
 *
 * Le Super Admin rejoue la voie directe dans la peau des personnes : en tant que Finances (comme Redouane Djouamai) il
 * saisit une remise de 16 000 DZD pour la détentrice des moyens généraux (comme Radia Kebir) — versée aussitôt, AU NOM
 * des Finances, une écriture, l'audit marqué du Super Admin ; puis en tant que la détentrice il en confirme la réception.
 * La séparation des tâches juge les identités RENDUES (qui paie, qui détient), jamais l'humain derrière : le même Super
 * Admin fait les deux gestes, et ils passent — comme ils passeraient pour les deux vraies personnes. Une remise d'avant la
 * règle (« en attente du bon de remise », comme OD-2026-073) se verse par « Verser maintenant », une fois.
 *
 * Chaque geste tourne comme une action serveur : une requête de Next (sa case de travail) et le corps d'une action.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Caisse d'avance — le Super Admin en « Agir comme »", () => {
  const u: Record<string, string> = {};
  let soc = "", compte = "", dMg = "";

  /** Une action serveur jouée par le Super Admin en « Agir comme » `cibleId` (ou, sans cible, par `reelId` lui-même). */
  async function action(reelId: string, cibleId: string | null, fn: () => Promise<ActionResult>): Promise<ActionResult> {
    const reel = await prisma.user.findUniqueOrThrow({ where: { id: reelId } });
    ETAT.session = { user: { id: reel.id, role: reel.role, name: reel.name, email: reel.email } };
    ETAT.vue = cibleId ?? undefined;
    ETAT.agir = cibleId ?? undefined;
    const store = { route: "/moyens-generaux", page: "/moyens-generaux", isStaticGeneration: false, forceDynamic: true, incrementalCache: {}, pendingRevalidatedTags: [] };
    try {
      return await workAsyncStorage.run(store as never, () => ETAT.action!.run({ isAction: true }, fn));
    } finally {
      ETAT.session = null; ETAT.vue = undefined; ETAT.agir = undefined;
    }
  }
  const commeFinances = (fn: () => Promise<ActionResult>) => action(u.sa, u.fin, fn);
  const commeDetentrice = (fn: () => Promise<ActionResult>) => action(u.sa, u.detentrice, fn);
  const ecritures = () => prisma.financeTransaction.count({ where: { companyId: soc } });
  const remiseDe = (amount: number) => prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount }, include: { expenseOrder: true } });
  const caisse = async () => {
    const qui = await prisma.user.findUniqueOrThrow({ where: { id: u.detentrice } });
    return (await getGeneralMeans({ id: qui.id, name: qui.name, email: qui.email, role: qui.role, access: await getAccess(qui.id, qui.role), mustChangePassword: false }, dMg, YEAR))!.cash!.fund;
  };

  beforeAll(async () => {
    const mk = async (k: string, role: "SUPER_ADMIN" | "FINANCE_BUDGET_MANAGER" | "DIRECTION_ASSISTANT") => {
      u[k] = (await prisma.user.create({ data: { name: `${RUN} ${k}`, email: `${RUN}${k}@t.dz`, role, passwordHash: "x" } })).id;
    };
    await Promise.all([mk("sa", "SUPER_ADMIN"), mk("fin", "FINANCE_BUDGET_MANAGER"), mk("detentrice", "DIRECTION_ASSISTANT"), mk("rh", "DIRECTION_ASSISTANT")]);
    soc = (await prisma.company.create({ data: { name: `${RUN} Adventum`, shortName: `${RUN}A` } })).id;
    compte = (await prisma.treasuryAccount.create({ data: { name: `${RUN} Banque`, openingBalance: 1_000_000, openingDate: new Date("2026-01-01"), companyId: soc, principal: true } })).id;
    dMg = (await prisma.department.create({ data: { name: `${RUN} Moyens généraux`, code: `${RUN}MG`, companyId: soc } })).id;
    SERVICE = dMg;
    await prisma.userAccess.create({ data: { userId: u.detentrice, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    await prisma.userAccess.create({ data: { userId: u.rh, module: "RH", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    await prisma.userAccess.create({ data: { userId: u.rh, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
  }, 60_000);

  afterAll(async () => {
    // Le journal « Agir comme » s'écrit APRÈS LE CALME : on le laisse finir avant de ranger.
    await attendre(1_500);
    const ids = Object.values(u);
    const gestes = (await prismaBrut.assistantGesteJournal.findMany({
      where: { OR: [{ principalId: { in: ids } }, { parVueExacteId: { in: ids } }] }, select: { id: true },
    }).catch(() => [])).map((g) => g.id);
    await prismaBrut.assistantEffet.deleteMany({ where: { gesteId: { in: gestes } } }).catch(() => {});
    await prismaBrut.assistantGesteJournal.deleteMany({ where: { id: { in: gestes } } }).catch(() => {});
    const remises = await prisma.pettyCashAllotment.findMany({ where: { departmentId: dMg }, select: { expenseOrderId: true } }).catch(() => []);
    const ordres = [...remises.map((r) => r.expenseOrderId).filter((x): x is string => Boolean(x)),
      ...(await prisma.expenseOrder.findMany({ where: { companyId: soc }, select: { id: true } }).catch(() => [])).map((o) => o.id)];
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentPiece.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: ordres } } }).catch(() => {});
    await prisma.pettyCashTopUpRequest.deleteMany({ where: { allotment: { departmentId: dMg } } }).catch(() => {});
    await prisma.pettyCashAllotment.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ordres } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.financeTransaction.updateMany({ where: { companyId: soc }, data: { compensationDeId: null } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { companyId: soc } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { id: compte } }).catch(() => {});
    await prisma.userAccess.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    // Les avis aux Finances (« Remise de caisse d'avance à payer ») vont à TOUS les comptes du rôle : on les retrouve par
    // le nom du service du banc, qu'ils portent.
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { body: { contains: RUN } }, { title: { contains: RUN } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { parVueExacteId: { in: ids } }] } }).catch(() => {});
    await prisma.department.deleteMany({ where: { id: dMg } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: soc } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    SERVICE = null;
    // RÉSIDU 0 : rien du banc ne reste en base.
    const reste = await Promise.all([
      prisma.user.count({ where: { email: { startsWith: RUN } } }),
      prisma.company.count({ where: { name: { startsWith: RUN } } }),
      prisma.department.count({ where: { name: { startsWith: RUN } } }),
      prisma.pettyCashAllotment.count({ where: { departmentId: dMg } }),
      prisma.expenseOrder.count({ where: { companyId: soc } }),
      prisma.financeTransaction.count({ where: { companyId: soc } }),
      prisma.auditLog.count({ where: { OR: [{ actorId: { in: ids } }, { parVueExacteId: { in: ids } }] } }),
      prismaBrut.assistantGesteJournal.count({ where: { OR: [{ principalId: { in: ids } }, { parVueExacteId: { in: ids } }] } }),
      prisma.notification.count({ where: { OR: [{ userId: { in: ids } }, { body: { contains: RUN } }, { title: { contains: RUN } }] } }),
    ]);
    expect(reste, "résidu du banc").toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  }, 60_000);

  it("PRÉMISSE : la vraie session rend la personne en « Agir comme » — Finances avec « Payer », détentrice sans", async () => {
    const fin = await prisma.user.findUniqueOrThrow({ where: { id: u.fin } });
    expect(userCan({ role: fin.role, access: await getAccess(fin.id, fin.role) } as never, "FINANCES_BANQUE", "UPDATE")).toBe(true);
    const det = await prisma.user.findUniqueOrThrow({ where: { id: u.detentrice } });
    expect(userCan({ role: det.role, access: await getAccess(det.id, det.role) } as never, "FINANCES_BANQUE", "UPDATE")).toBe(false);
  });

  it("1 + 2 + 3. EN TANT QUE LES FINANCES, la remise de 16 000 DZD est versée aussitôt à leur nom (une écriture, audit marqué du Super Admin) ; EN TANT QUE LA DÉTENTRICE, le même Super Admin en confirme la réception — elle compte", async () => {
    const avant = await ecritures();
    const r = await commeFinances(() => allotPettyCash(fd({ departmentId: dMg, holderId: u.detentrice, amount: "16000" })));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/versée/);
    const m = await remiseDe(16_000);
    // VERSÉE PAR L'IDENTITÉ RENDUE (les Finances), jamais par le compte du Super Admin.
    expect([m.expenseOrder?.status, m.expenseOrder?.paidById, m.createdById, m.holderId, Boolean(m.transactionId), m.status])
      .toEqual(["PAID", u.fin, u.fin, u.detentrice, true, "ALLOTTED"]);
    expect(await ecritures(), "une seule écriture de trésorerie").toBe(avant + 1);
    const ecriture = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: m.transactionId! } });
    expect([ecriture.direction, Number(ecriture.amount), ecriture.createdById, ecriture.treasuryAccountId]).toEqual(["OUT", 16_000, u.fin, compte]);
    // L'AUDIT : au nom des Finances, marqué du Super Admin réel.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: dMg, summary: { contains: "versée aussitôt" } } });
    expect([audit.actorId, audit.parVueExacteId]).toEqual([u.fin, u.sa]);
    expect(await prisma.auditLog.count({ where: { actorId: u.sa } }), "rien au nom du compte réel du Super Admin").toBe(0);
    // La détentrice prévenue par le versement — qui nomme les Finances, pas le Super Admin.
    const avis = await prisma.notification.findFirstOrThrow({ where: { userId: u.detentrice, title: "Caisse d'avance payée — confirmez la réception" } });
    expect(avis.body).toContain(`versés par ${RUN} fin (Finances)`);
    expect([(await caisse()).remaining, (await caisse()).awaitingAmount], "payée n'est pas reçue").toEqual([0, 16_000]);

    // 2 + 3. LE MÊME SUPER ADMIN, EN TANT QUE LA DÉTENTRICE : la séparation juge la détentrice ≠ le payeur — permis.
    const c = await commeDetentrice(() => confirmPettyCashReceipt(fd({ id: m.id })));
    expect(c.ok, c.error).toBe(true);
    const recue = await remiseDe(16_000);
    expect(recue.status).toBe("RECEIVED");
    expect((await caisse()).remaining, "confirmée : elle compte dans la caisse").toBe(16_000);
    expect(await ecritures(), "confirmer n'écrit rien de plus").toBe(avant + 1);
    const auditRecu = await prisma.auditLog.findFirstOrThrow({ where: { entityId: dMg, summary: { startsWith: "Remise en caisse d'avance reçue" } } });
    expect([auditRecu.actorId, auditRecu.parVueExacteId]).toEqual([u.detentrice, u.sa]);
  });

  it("3 bis. LA SÉPARATION JUGE L'IDENTITÉ RENDUE, sans l'exemption du Super Admin : en tant que les Finances, une remise à LEUR nom n'est pas versée", async () => {
    const avant = await ecritures();
    const r = await commeFinances(() => allotPettyCash(fd({ departmentId: dMg, holderId: u.fin, amount: "1250" })));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/à payer par les Finances/);
    const m = await remiseDe(1_250);
    expect(m.expenseOrder?.status, "pas versée à soi-même, même par le Super Admin derrière").toBe("PENDING");
    const vm = await commeFinances(() => verserRemiseMaintenant(fd({ id: m.id })));
    expect([vm.ok, vm.error]).toEqual([false, expect.stringMatching(/à votre nom/)]);
    expect(await ecritures()).toBe(avant);
  });

  it("4. LA REMISE D'AVANT LA RÈGLE, « en attente du bon de remise » (comme OD-2026-073) : en tant que les Finances, « Verser maintenant » la verse une fois", async () => {
    // Née comme alors : saisie par les RH (leur propre compte, sans vue), l'ordre « en attente du justificatif ».
    const saisie = await action(u.rh, null, () => allotPettyCash(fd({ departmentId: dMg, holderId: u.detentrice, amount: "4000" })));
    expect(saisie.ok, saisie.error).toBe(true);
    const m = await remiseDe(4_000);
    await prisma.expenseOrder.update({ where: { id: m.expenseOrderId! }, data: { centralStatus: "AWAITING_PROOF", justificatifExige: true } });
    expect((await remiseDe(4_000)).expenseOrder?.status).toBe("PENDING");

    const avant = await ecritures();
    const r = await commeFinances(() => verserRemiseMaintenant(fd({ id: m.id })));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/Remise de 4.000 DZD versée/);
    const relue = await remiseDe(4_000);
    expect([relue.expenseOrder?.status, relue.expenseOrder?.paidById, Boolean(relue.transactionId), relue.status]).toEqual(["PAID", u.fin, true, "ALLOTTED"]);
    expect(await ecritures()).toBe(avant + 1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: m.id, summary: { contains: "Verser maintenant" } } });
    expect([audit.actorId, audit.parVueExacteId]).toEqual([u.fin, u.sa]);
    // Un second clic : refusé en le disant — pas de seconde écriture.
    const encore = await commeFinances(() => verserRemiseMaintenant(fd({ id: m.id })));
    expect([encore.ok, encore.error]).toEqual([false, expect.stringMatching(/déjà versée/)]);
    expect(await ecritures()).toBe(avant + 1);
    // Et la détentrice (le Super Admin dans sa peau) la confirme.
    const c = await commeDetentrice(() => confirmPettyCashReceipt(fd({ id: m.id })));
    expect(c.ok, c.error).toBe(true);
  });

  it("LE JOURNAL « AGIR COMME » : les gestes sont inscrits au nom des personnes, marqués du Super Admin", async () => {
    await attendre(1_000);
    const gestes = await prismaBrut.assistantGesteJournal.findMany({ where: { parVueExacteId: u.sa }, select: { principalId: true } });
    const personnes = new Set(gestes.map((g) => g.principalId));
    expect(personnes.has(u.fin) && personnes.has(u.detentrice), JSON.stringify([...personnes])).toBe(true);
    expect(personnes.has(u.sa)).toBe(false);
  });
});
