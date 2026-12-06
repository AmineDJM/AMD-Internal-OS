import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTEUR: unknown = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR, getUser: async () => ACTEUR, requireModule: async () => ACTEUR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { createExpenseOrder } from "./infra/expense-orders";
import { decidePayment } from "./actions-centre";
import { settleExpenseOrder } from "./actions-depenses";
import { chargerCentre } from "./infra/requetes/centre-paiement";
import { signauxDeFractionnement } from "./infra/requetes/fractionnement";
import { approbateursEnAmont } from "./infra/approbateurs-amont";
import { notifyModule } from "@/lib/notify";
import { personnesAyantLeModule } from "@/lib/notifications/admission";
import {
  PAYMENT_CENTRE_REFUSAL, REFUS_AUTORISER_SA_DEMANDE, REFUS_AUTORISER_SON_APPROBATION, REFUS_REGLER_SON_AUTORISATION,
} from "./partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES GARDE-FOUS DE L'ARGENT, JOUÉS PAR LES VRAIS POINTS D'ENTRÉE (Super Admin, 24/11/2026) — avant toute délégation
 * de pouvoirs aux directeurs :
 *   1. le centre de paiement est réservé à la Direction générale (le DG et le Super Admin) ;
 *   2. séparation des tâches personne par personne : qui demande ou a approuvé en amont n'autorise pas ; qui autorise
 *      ne paie pas — le Super Admin excepté ;
 *   3. anti-fractionnement : le cumul sur 30 jours du même demandeur au même bénéficiaire est signalé et journalisé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__gardefous__";
const RUN = `${TAG}${Date.now().toString(36)}`;
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const session = async (id: string, role: string): Promise<SessionUser> =>
  ({ id, name: `${TAG}${role}`, email: `${RUN}${id}@t.dz`, role, secondaryRole: null, access: await getAccess(id, role as never), mustChangePassword: false }) as unknown as SessionUser;

suite("garde-fous de l'argent : centre de la Direction générale, séparation des tâches, fractionnement", () => {
  const u: Record<string, string> = {};
  const roles = { dg: "GENERAL_MANAGER", pdg: "DIRECTION", fin: "FINANCE_BUDGET_MANAGER", sa: "SUPER_ADMIN", dem: "PRODUCT_MANAGER" } as const;
  const ordres: string[] = [];
  let envId = "", catId = "", validationId = "";
  let reglagesAvant: { separationTachesPaiement: boolean; adProDgThreshold: unknown } | null = null;
  const comme = async (k: keyof typeof roles) => { ACTEUR = await session(u[k], roles[k]); };
  const ordre = async (o: { label: string; amount: number; requestedById?: string; beneficiary?: string; sourceType?: string; sourceId?: string }) => {
    const r = await createExpenseOrder({
      label: `${TAG}${o.label}`, amount: o.amount, category: "FOURNISSEUR", beneficiary: o.beneficiary ?? `${RUN} Fournisseur`,
      requestedById: o.requestedById ?? u.dem, budgetCategoryId: catId,
      // Justificatif obligatoire (24/11/2026) : sans pièce, l'ordre attend hors du centre — le décor joint sa facture.
      justificatif: { fichier: new File([`facture ${Math.random()}`], "facture.pdf", { type: "application/pdf" }), nature: "INVOICE" },
      ...(o.sourceType ? { sourceType: o.sourceType as never, sourceId: o.sourceId } : {}),
    });
    ordres.push(r.id);
    return r.id;
  };

  beforeAll(async () => {
    for (const [k, role] of Object.entries(roles)) {
      u[k] = (await prisma.user.create({ data: { name: `${TAG}${k}`, email: `${RUN}${k}@t.dz`, passwordHash: "x", role: role as never }, select: { id: true } })).id;
    }
    reglagesAvant = await prisma.appSetting.findUnique({ where: { id: "global" }, select: { separationTachesPaiement: true, adProDgThreshold: true } });
    // La règle telle qu'elle est livrée : séparation active, porte DG à 1 M DZD.
    await prisma.appSetting.upsert({
      where: { id: "global" }, create: { id: "global", separationTachesPaiement: true, adProDgThreshold: 1_000_000 },
      update: { separationTachesPaiement: true, adProDgThreshold: 1_000_000 },
    });
    envId = (await prisma.budgetEnvelope.create({ data: { name: `${TAG}Env`, modules: ["FINANCES"], periodStart: new Date("2020-01-01"), periodEnd: new Date("2099-12-31"), totalAmount: 50_000_000 } })).id;
    catId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${TAG}Cat`, allocated: 50_000_000 } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTEUR = null;
    if (reglagesAvant) {
      await prisma.appSetting.update({ where: { id: "global" }, data: { separationTachesPaiement: reglagesAvant.separationTachesPaiement, adProDgThreshold: reglagesAvant.adProDgThreshold as never } }).catch(() => {});
    }
    const comptes = Object.values(u);
    const lus = await prisma.expenseOrder.findMany({ where: { id: { in: ordres } }, select: { transactionId: true } });
    if (validationId) await prisma.validationRequest.deleteMany({ where: { id: validationId } }).catch(() => {});
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ordres } } }).catch(() => {});
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } })).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { entityId: { in: ordres } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { OR: [{ id: { in: lus.map((l) => l.transactionId).filter((x): x is string => Boolean(x)) } }, { label: { startsWith: TAG } }] } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: envId } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: comptes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => {});
  }, 60_000);

  it("1. le PDG (DIRECTION) et les Finances sont refusés au centre — file comprise ; le DG décide", async () => {
    const o = await ordre({ label: "Imprimerie", amount: 120_000 });
    for (const k of ["pdg", "fin"] as const) {
      await comme(k);
      expect((await chargerCentre(ACTEUR as SessionUser, {})).canDecide, k).toBe(false);
      expect(await decidePayment(fd({ id: o, decision: "APPROVE" })), k).toEqual({ ok: false, error: PAYMENT_CENTRE_REFUSAL });
    }
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: o } })).centralStatus, "rien n'est écrit").toBe("AWAITING");
    await comme("dg");
    expect((await chargerCentre(ACTEUR as SessionUser, {})).canDecide).toBe(true);
    const r = await decidePayment(fd({ id: o, decision: "APPROVE" }));
    expect(r.ok, r.error).toBe(true);
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: o } })).centralDecidedById).toBe(u.dg);
  });

  it("2. le DG qui a autorisé ne marque pas payé ; les Finances, si", async () => {
    const o = await ordre({ label: "Traiteur", amount: 80_000 });
    await comme("dg");
    expect((await decidePayment(fd({ id: o, decision: "APPROVE" }))).ok).toBe(true);
    expect(await settleExpenseOrder(fd({ id: o }))).toEqual({ ok: false, error: REFUS_REGLER_SON_AUTORISATION });
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: o } })).status).toBe("PENDING");
    await comme("fin");
    const p = await settleExpenseOrder(fd({ id: o }));
    expect(p.ok, p.error).toBe(true);
  });

  /** L'annonce « Autorisation de paiement demandée » d'un ordre de ce banc, chez une personne. */
  const annonces = (userId: string, label: string) =>
    prisma.notification.count({ where: { userId, title: "Autorisation de paiement demandée", body: { contains: `${TAG}${label}` } } });

  it("3. le DG n'autorise pas SA demande : l'autre membre de la Direction générale (le Super Admin) le fait", async () => {
    const o = await ordre({ label: "Billet du DG", amount: 60_000, requestedById: u.dg });
    // L'ANNONCE suit la même règle (recette 06/12/2026, R9) : pas au DG, qui ne peut pas l'autoriser ; au Super Admin, oui.
    expect(await annonces(u.dg, "Billet du DG")).toBe(0);
    expect(await annonces(u.sa, "Billet du DG")).toBe(1);
    await comme("dg");
    expect(await decidePayment(fd({ id: o, decision: "APPROVE" }))).toEqual({ ok: false, error: REFUS_AUTORISER_SA_DEMANDE });
    expect(REFUS_AUTORISER_SA_DEMANDE).toMatch(/autre membre de la Direction générale/);
    await comme("sa");
    const r = await decidePayment(fd({ id: o, decision: "APPROVE" }));
    expect(r.ok, r.error).toBe(true);
  });

  it("4. qui a APPROUVÉ la demande en amont (validation) ne l'autorise pas au centre ; le Super Admin, si — et peut payer ce qu'il a autorisé", async () => {
    const source = `${RUN}-demande-admin`;
    validationId = (await prisma.validationRequest.create({
      data: {
        reference: `${RUN}-VAL`, module: "Demandes administratives", title: `${TAG} achat`, requesterId: u.dem, status: "APPROVED",
        entityType: "ADMIN_REQUEST", entityId: source, steps: { create: [{ order: 1, validatorId: u.dg, status: "APPROVED", decidedAt: new Date() }] },
      },
      select: { id: true },
    })).id;
    const o = await ordre({ label: "Achat validé par le DG", amount: 90_000, sourceType: "ADMIN_REQUEST", sourceId: source });
    expect(await approbateursEnAmont({ id: o, sourceType: "ADMIN_REQUEST", sourceId: source })).toEqual([u.dg]);
    // RECETTE 06/12/2026, R9 — le DG, approbateur en amont, recevait « Autorisation de paiement demandée » pour un ordre que
    // le centre lui refuse ensuite. L'annonce va au siège qui peut autoriser.
    expect(await annonces(u.dg, "Achat validé par le DG")).toBe(0);
    expect(await annonces(u.sa, "Achat validé par le DG")).toBe(1);
    await comme("dg");
    expect(await decidePayment(fd({ id: o, decision: "APPROVE" }))).toEqual({ ok: false, error: REFUS_AUTORISER_SON_APPROBATION });
    // Refuser reste permis : refuser n'engage rien. (On ne le fait pas ici — le Super Admin autorise.)
    await comme("sa");
    expect((await decidePayment(fd({ id: o, decision: "APPROVE" }))).ok).toBe(true);
    const p = await settleExpenseOrder(fd({ id: o }));
    expect(p.ok, p.error).toBe(true);
  });

  it("4 bis. un écart qui ne laisserait PERSONNE au centre n'écarte personne : un paiement annoncé à personne dormirait", async () => {
    const tous = await personnesAyantLeModule("PAYMENT_CENTRE");
    expect(tous).toEqual(expect.arrayContaining([u.dg, u.sa]));
    const titre = `${TAG} annonce sans destinataire`;
    await notifyModule("PAYMENT_CENTRE", { type: "VALIDATION_REQUIRED", title: titre, body: RUN }, { sauf: tous });
    expect(await prisma.notification.count({ where: { title: titre, userId: { in: [u.dg, u.sa] } } })).toBe(2);
    const titre2 = `${TAG} annonce sans le DG`;
    await notifyModule("PAYMENT_CENTRE", { type: "VALIDATION_REQUIRED", title: titre2, body: RUN }, { sauf: [u.dg] });
    expect(await prisma.notification.count({ where: { title: titre2, userId: u.dg } })).toBe(0);
    expect(await prisma.notification.count({ where: { title: titre2, userId: u.sa } })).toBe(1);
  });

  it("5. FRACTIONNEMENT : trois demandes de 400 000 au même bénéficiaire en un mois — signalées, journalisées, sans re-routage", async () => {
    const beneficiaire = `${RUN} SARL Fraction`;
    const [a, b, c] = [
      await ordre({ label: "Lot 1", amount: 400_000, beneficiary: beneficiaire }),
      await ordre({ label: "Lot 2", amount: 400_000, beneficiary: beneficiaire }),
      await ordre({ label: "Lot 3", amount: 400_000, beneficiary: beneficiaire }),
    ];
    const t = Date.now();
    // Hors de la ligne budgétaire des cas précédents (qui les lierait aussi) : ici, c'est le BÉNÉFICIAIRE qui lie.
    await prisma.expenseOrder.updateMany({ where: { id: { in: [a, b, c] } }, data: { budgetCategoryId: null } });
    await prisma.expenseOrder.update({ where: { id: a }, data: { createdAt: new Date(t - 20 * 86_400_000) } });
    await prisma.expenseOrder.update({ where: { id: b }, data: { createdAt: new Date(t - 10 * 86_400_000) } });
    const signal = (await signauxDeFractionnement([c])).get(c);
    expect(signal?.cumul).toBe(1_200_000);
    expect(signal?.liees.map((l) => l.id).sort()).toEqual([a, b].sort());
    // Un ordre seul, à un autre bénéficiaire, n'est pas signalé.
    const seul = await ordre({ label: "Seul", amount: 400_000, beneficiary: `${RUN} Autre` });
    await prisma.expenseOrder.update({ where: { id: seul }, data: { budgetCategoryId: null } });
    expect((await signauxDeFractionnement([seul])).has(seul)).toBe(false);

    await comme("dg");
    const r = await decidePayment(fd({ id: c, decision: "APPROVE" }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/Possible fractionnement : 3 demandes/);
    // L'ordre n'est pas re-routé : il est autorisé, et seul le signal est gardé au journal.
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: c } })).centralStatus).toBe("APPROVED");
    const trace = await prisma.auditLog.findFirst({ where: { entityId: c, field: "fractionnement" }, select: { summary: true, newValue: true } });
    expect(trace?.summary).toMatch(/sous signal de fractionnement/);
    expect(trace?.newValue).toBeTruthy();
  });

  it("6. RECETTE 01/12 : les factures d'un MÊME matériel promotionnel (deux fournisseurs, deux BC) ne se signalent pas ; un autre dossier, si", async () => {
    // Un demandeur à part : les ordres des cas précédents (même ligne budgétaire) ne doivent pas entrer dans le cumul.
    u.mp = (await prisma.user.create({ data: { name: `${TAG}mp`, email: `${RUN}mp@t.dz`, passwordHash: "x", role: "PRODUCT_MANAGER" }, select: { id: true } })).id;
    const facture = async (titre: string, dossier: string) => (await prisma.legalDocument.create({
      data: { title: `${RUN}${titre}`, kind: "INVOICE", direction: "OUT", sourceType: "PROMO_MATERIAL", sourceId: dossier }, select: { id: true },
    })).id;
    try {
      const [f56, f57] = [await facture("facture A", `${RUN}mp13`), await facture("facture B", `${RUN}mp13`)];
      const od056 = await ordre({ label: "MP A", amount: 600_000, beneficiary: `${RUN} Imprimerie A`, requestedById: u.mp, sourceType: "LEGAL_DOCUMENT", sourceId: f56 });
      const od057 = await ordre({ label: "MP B", amount: 535_500, beneficiary: `${RUN} Imprimerie B`, requestedById: u.mp, sourceType: "LEGAL_DOCUMENT", sourceId: f57 });
      // Même demandeur, même ligne, 1 135 500 DZD au-delà de la porte du DG : mais un seul dossier, coupé par construction.
      const avant = await signauxDeFractionnement([od056, od057]);
      expect(avant.has(od056)).toBe(false);
      expect(avant.has(od057)).toBe(false);
      // La facture d'un AUTRE dossier du même demandeur, sur la même ligne : là, le signal reste.
      const autre = await ordre({ label: "MP C", amount: 535_500, beneficiary: `${RUN} Imprimerie C`, requestedById: u.mp, sourceType: "LEGAL_DOCUMENT", sourceId: await facture("facture C", `${RUN}mp14`) });
      expect((await signauxDeFractionnement([autre])).get(autre)?.liees.map((l) => l.id).sort()).toEqual([od056, od057].sort());
    } finally {
      await prisma.legalDocument.deleteMany({ where: { title: { startsWith: RUN } } }).catch(() => {});
    }
  });
});
