import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR,
  getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR,
}));
/** LE SERVICE DES MOYENS GÉNÉRAUX EST UN RÉGLAGE GLOBAL (§118.132) : le banc l'injecte dans son processus. */
let SERVICE: string | null = null;
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), generalMeansDepartmentId: SERVICE }) };
});

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { annulerGeste } from "@/lib/effets/annulation";
import { allotPettyCash, confirmPettyCashReceipt, verserRemiseMaintenant } from "./petty-cash-actions";
import { settleExpenseOrder } from "@/modules/finances/actions-depenses";
import { chargerOrdresDesFinances, ORDRES_AUTORISES_NON_REGLES } from "@/modules/finances/api";
import { getGeneralMeans } from "@/lib/queries/general-means";
import { lignesJustificatifsAJoindre } from "@/lib/queries/action-center-justificatifs";
import { libelleRemise } from "@/lib/general-means/remise-centre";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `__remisedirecte__${Date.now().toString(36)}`;
const YEAR = 2026;

const fd = (champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};
const bon = () => new File([`bon ${Math.random()}`], "bon-de-remise.pdf", { type: "application/pdf" });

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access: await getAccess(id, role), mustChangePassword: false };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA VOIE DIRECTE DE LA CAISSE D'AVANCE (Finances, 22/12/2026).
 *
 * « On n'a pas besoin de bon de remise : quand les Finances la saisissent, elle va directement à la détentrice. » Ni
 * centre de paiement, ni bon exigé. Saisie par qui tient « Payer » (Banque & paiements), la remise est VERSÉE dans le
 * même geste — par l'écrivain du bouton « Payer », une écriture ; saisie par les RH, elle arrive dans « Paiements à
 * faire ». Versée, elle compte dans la caisse quand la détentrice en confirme la réception. Une remise restée
 * « en attente du justificatif » d'avant la règle se verse de même (« Verser maintenant », ou la file des Finances).
 *
 * Par les VRAIES actions et les VRAIS chargeurs (l'écran de la caisse, la file des Finances, « Mon espace »).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Caisse d'avance — la voie directe : ni centre ni bon de remise", () => {
  const u: Record<string, string> = {};
  let soc = "", compte = "", dMg = "";

  const fin = () => acteur(u.fin, "FINANCE_BUDGET_MANAGER");
  const fin2 = () => acteur(u.fin2, "FINANCE_BUDGET_MANAGER");
  const rh = () => acteur(u.rh, "DIRECTION_ASSISTANT");
  const caissiere = () => acteur(u.caissier, "DIRECTION_ASSISTANT");
  const vue = async (qui: CurrentUser) => (await getGeneralMeans(qui, dMg, YEAR))!;
  const ecritures = () => prisma.financeTransaction.count({ where: { companyId: soc } });
  const remiseDe = async (amount: number) => prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount }, include: { expenseOrder: true } });
  const remettre = async (qui: CurrentUser, amount: string, avecBon = false) => {
    ACTOR = qui;
    const f = fd({ departmentId: dMg, holderId: u.caissier, amount });
    if (avecBon) f.set("bonDeRemise", bon());
    return allotPettyCash(f);
  };
  const confirmer = async (id: string) => {
    ACTOR = await caissiere();
    return confirmPettyCashReceipt(fd({ id }));
  };

  beforeAll(async () => {
    const mk = async (k: string, role: SessionUser["role"]) => {
      u[k] = (await prisma.user.create({ data: { name: `${RUN} ${k}`, email: `${RUN}${k}@t.dz`, role, passwordHash: "x" } })).id;
    };
    await Promise.all([mk("fin", "FINANCE_BUDGET_MANAGER"), mk("fin2", "FINANCE_BUDGET_MANAGER"), mk("rh", "DIRECTION_ASSISTANT"), mk("caissier", "DIRECTION_ASSISTANT")]);
    soc = (await prisma.company.create({ data: { name: `${RUN} Adventum`, shortName: `${RUN}A` } })).id;
    compte = (await prisma.treasuryAccount.create({ data: { name: `${RUN} Banque`, openingBalance: 1_000_000, openingDate: new Date("2026-01-01"), companyId: soc, principal: true } })).id;
    dMg = (await prisma.department.create({ data: { name: `${RUN} Moyens généraux`, code: `${RUN}MG`, companyId: soc } })).id;
    SERVICE = dMg;
    await prisma.userAccess.create({ data: { userId: u.caissier, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    await prisma.userAccess.create({ data: { userId: u.rh, module: "RH", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    await prisma.userAccess.create({ data: { userId: u.rh, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
  }, 60_000);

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

  it("A. SAISIE PAR LES FINANCES, SANS BON : versée dans le même geste — une écriture, la détentrice prévenue de confirmer ; la caisse ne bouge qu'à sa confirmation", async () => {
    const avant = await ecritures();
    const r = await remettre(await fin(), "16000");
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/versée/);
    expect(r.message).not.toMatch(/centre de paiement|bon de remise/);
    const m = await remiseDe(16_000);
    expect([m.expenseOrder?.status, m.expenseOrder?.centralStatus, m.expenseOrder?.paidById, Boolean(m.transactionId), m.status])
      .toEqual(["PAID", "NOT_REQUIRED", u.fin, true, "ALLOTTED"]);
    expect(await ecritures(), "une seule écriture de trésorerie").toBe(avant + 1);
    const ecriture = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: m.transactionId! } });
    expect([ecriture.direction, Number(ecriture.amount), ecriture.treasuryAccountId]).toEqual(["OUT", 16_000, compte]);
    // La détentrice est prévenue UNE fois — par le versement, qui nomme qui a versé et quand.
    const avis = await prisma.notification.findMany({ where: { userId: u.caissier } });
    expect(avis.map((n) => n.title)).toEqual(["Caisse d'avance payée — confirmez la réception"]);
    expect(avis[0]!.body).toMatch(new RegExp(`versés par ${RUN} fin \\(Finances\\) le \\d{2}/\\d{2}/\\d{4}`));
    // Payée n'est pas reçue : hors du solde, « à confirmer ».
    const v = await vue(await caissiere());
    expect([v.cash!.fund.remaining, v.cash!.fund.awaitingAmount]).toEqual([0, 16_000]);
    const ligne = v.cash!.remittances.find((x) => x.id === m.id)!;
    expect(libelleRemise(ligne.centre, ligne.status, ligne.rallonge).label).toBe("Versée — à confirmer par le caissier");
    expect((await confirmer(m.id)).ok).toBe(true);
    expect((await vue(await caissiere())).cash!.fund.remaining, "confirmée : elle compte").toBe(16_000);
    expect(await ecritures(), "confirmer n'écrit rien de plus").toBe(avant + 1);
  });

  it("B. SAISIE PAR LES RH, SANS BON : ni centre ni « Joindre le bon » — directement dans « Paiements à faire » ; les Finances paient, la détentrice confirme", async () => {
    const r = await remettre(await rh(), "5000");
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/à payer par les Finances dans « Paiements à faire »/);
    const m = await remiseDe(5_000);
    expect([m.expenseOrder?.status, m.expenseOrder?.centralStatus, m.expenseOrder?.justificatifExige]).toEqual(["PENDING", "NOT_REQUIRED", false]);
    // DANS LA FILE DES FINANCES, payable — pas au centre, pas dans « Justificatif à joindre ».
    const file = await chargerOrdresDesFinances({ companyId: soc });
    expect(file.map((o) => o.id)).toContain(m.expenseOrderId);
    const mesLignes = JSON.stringify(await lignesJustificatifsAJoindre(await rh()));
    expect(mesLignes).not.toContain(m.expenseOrder!.reference);
    // Annoncée à la détentrice comme « à payer par les Finances » ; les Finances en sont prévenues.
    const annonce = await prisma.notification.findFirstOrThrow({ where: { userId: u.caissier, link: { contains: m.id } }, orderBy: { createdAt: "desc" } });
    expect(annonce.body).toMatch(/à payer par les Finances/);
    expect(annonce.body).not.toMatch(/bon de remise|centre/);
    // L'écran : à payer ; « Verser maintenant » pour les Finances seulement.
    const pourRh = await vue(await rh());
    expect(pourRh.peutVerser).toBe(false);
    expect(pourRh.cash!.remittances.find((x) => x.id === m.id)!.centre).toBe("A_VERSER");
    expect(libelleRemise("A_VERSER", "ALLOTTED").label).toBe("À payer par les Finances");
    expect((await vue(await fin())).peutVerser).toBe(true);
    // Les Finances paient depuis leur file — le bouton « Payer » ordinaire.
    const avant = await ecritures();
    ACTOR = await fin();
    const p = await settleExpenseOrder(fd({ id: m.expenseOrderId!, treasuryAccountId: compte }));
    expect(p.ok, p.error).toBe(true);
    expect(await ecritures()).toBe(avant + 1);
    expect((await remiseDe(5_000)).expenseOrder?.status).toBe("PAID");
    expect((await confirmer(m.id)).ok).toBe(true);
    expect((await vue(await caissiere())).cash!.fund.remaining).toBe(21_000);
  });

  it("D. LA REMISE D'AVANT LA RÈGLE, « en attente du bon de remise » (le cas de production, 16 000 DZD du 22/12) : « Verser maintenant » la verse une fois — réservé aux Finances", async () => {
    // Elle est née comme alors : sans bon, l'ordre « en attente du justificatif », jamais parti au centre.
    expect((await remettre(await rh(), "4000")).ok).toBe(true);
    const m = await remiseDe(4_000);
    await prisma.expenseOrder.update({ where: { id: m.expenseOrderId! }, data: { centralStatus: "AWAITING_PROOF", justificatifExige: true } });
    // La règle nouvelle s'y applique : à payer par les Finances, dans leur file — et pas dans « Justificatif à joindre ».
    const ligne = (await vue(await caissiere())).cash!.remittances.find((x) => x.id === m.id)!;
    expect(ligne.centre).toBe("A_VERSER");
    expect((await chargerOrdresDesFinances({ companyId: soc })).map((o) => o.id)).toContain(m.expenseOrderId);
    // … et dans la file comptable de l'espace d'actions et le « Montant à régler » de la trésorerie : le même prédicat.
    expect(await prisma.expenseOrder.count({ where: { id: m.expenseOrderId!, ...ORDRES_AUTORISES_NON_REGLES } })).toBe(1);
    expect(JSON.stringify(await lignesJustificatifsAJoindre(await rh()))).not.toContain(m.expenseOrder!.reference);
    // Qui ne tient pas « Payer » ne la verse pas.
    ACTOR = await rh();
    const refus = await verserRemiseMaintenant(fd({ id: m.id }));
    expect([refus.ok, refus.error]).toEqual([false, expect.stringMatching(/réservé à qui tient « Payer »/)]);
    ACTOR = await caissiere();
    expect((await verserRemiseMaintenant(fd({ id: m.id }))).ok).toBe(false);
    // Les Finances la versent : une écriture, la détentrice prévenue.
    const avant = await ecritures();
    ACTOR = await fin();
    const r = await verserRemiseMaintenant(fd({ id: m.id }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/Remise de 4.000 DZD versée/);
    const relue = await remiseDe(4_000);
    expect([relue.expenseOrder?.status, Boolean(relue.transactionId), relue.status]).toEqual(["PAID", true, "ALLOTTED"]);
    expect(await ecritures()).toBe(avant + 1);
    expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Caisse d'avance payée — confirmez la réception", link: { contains: m.id } } })).toBe(1);
    // Un second clic : refusé en le disant — pas de seconde écriture.
    const encore = await verserRemiseMaintenant(fd({ id: m.id }));
    expect([encore.ok, encore.error]).toEqual([false, expect.stringMatching(/déjà versée/)]);
    expect(await ecritures()).toBe(avant + 1);
    expect((await confirmer(m.id)).ok).toBe(true);
  });

  it("D bis. LA MÊME, payée depuis « Paiements à faire » (le bouton « Payer ») : versée sans bon ni centre, une fois", async () => {
    expect((await remettre(await rh(), "3000")).ok).toBe(true);
    const m = await remiseDe(3_000);
    await prisma.expenseOrder.update({ where: { id: m.expenseOrderId! }, data: { centralStatus: "AWAITING_PROOF", justificatifExige: true } });
    const avant = await ecritures();
    ACTOR = await fin();
    const p = await settleExpenseOrder(fd({ id: m.expenseOrderId!, treasuryAccountId: compte }));
    expect(p.ok, p.error).toBe(true);
    expect((await remiseDe(3_000)).expenseOrder?.status).toBe("PAID");
    const second = await settleExpenseOrder(fd({ id: m.expenseOrderId!, treasuryAccountId: compte }));
    expect(second.ok, "déjà versée : rien de plus").toBe(true);
    expect(await ecritures(), "une seule écriture").toBe(avant + 1);
    expect((await confirmer(m.id)).ok).toBe(true);
  });

  it("E. ANNULER « Verser maintenant » défait le paiement par le chemin des paiements : l'ordre redevient à payer, l'écriture ne reste pas seule", async () => {
    expect((await remettre(await rh(), "2000")).ok).toBe(true);
    const m = await remiseDe(2_000);
    ACTOR = await fin();
    expect((await verserRemiseMaintenant(fd({ id: m.id }))).ok).toBe(true);
    const payee = await remiseDe(2_000);
    const ecriture = payee.transactionId!;
    const geste = await prisma.assistantGesteJournal.findFirstOrThrow({ where: { principalId: u.fin, capaciteId: "petty-cash-actions:verserRemiseMaintenant", annuleLe: null }, orderBy: { creeLe: "desc" } });
    const c = await annulerGeste(geste.id, ACTOR!);
    expect("refus" in c ? c.refus : null).toBeNull();
    const relue = await remiseDe(2_000);
    expect(relue.expenseOrder?.status, "à payer de nouveau").toBe("PENDING");
    const sortie = await prisma.financeTransaction.findUnique({ where: { id: ecriture } });
    const contre = await prisma.financeTransaction.count({ where: { compensationDeId: ecriture } });
    expect(sortie === null || contre === 1, "le paiement défait ne reste pas au livre sans contrepartie").toBe(true);
    // Elle se reverse ensuite normalement.
    expect((await verserRemiseMaintenant(fd({ id: m.id }))).ok).toBe(true);
    expect((await confirmer(m.id)).ok).toBe(true);
  });

  it("G. SÉPARATION DES TÂCHES : les Finances qui se remettent une caisse à LEUR nom ne se la versent pas — un autre membre des Finances la verse, la détentrice confirme", async () => {
    const avant = await ecritures();
    ACTOR = await fin();
    const r = await allotPettyCash(fd({ departmentId: dMg, holderId: u.fin, amount: "1250" }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/à payer par les Finances/);
    const m = await remiseDe(1_250);
    expect(m.holderId).toBe(u.fin);
    expect(m.expenseOrder?.status, "pas versée à soi-même").toBe("PENDING");
    expect(await ecritures(), "rien n'est sorti de la banque").toBe(avant);
    expect((await chargerOrdresDesFinances({ companyId: soc })).map((o) => o.id)).toContain(m.expenseOrderId);
    // Ni « Verser maintenant », ni « Payer » par la détentrice elle-même.
    const vm = await verserRemiseMaintenant(fd({ id: m.id }));
    expect([vm.ok, vm.error]).toEqual([false, expect.stringMatching(/à votre nom/)]);
    const pay = await settleExpenseOrder(fd({ id: m.expenseOrderId!, treasuryAccountId: compte }));
    expect([pay.ok, pay.error]).toEqual([false, expect.stringMatching(/à votre nom/)]);
    expect(await ecritures()).toBe(avant);
    // Un AUTRE membre des Finances la verse ; la détentrice confirme — le second regard.
    ACTOR = await fin2();
    const ok = await verserRemiseMaintenant(fd({ id: m.id }));
    expect(ok.ok, ok.error).toBe(true);
    expect((await remiseDe(1_250)).expenseOrder?.paidById).toBe(u.fin2);
    expect(await ecritures()).toBe(avant + 1);
    ACTOR = await fin();
    expect((await confirmPettyCashReceipt(fd({ id: m.id }))).ok).toBe(true);
  });

  it("F. LE BON, QUAND IL EXISTE, SE JOINT ENCORE : rangé sur l'ordre et dans son dossier — il ne retient rien", async () => {
    const r = await remettre(await fin(), "1500", true);
    expect(r.ok, r.error).toBe(true);
    const m = await remiseDe(1_500);
    expect(m.expenseOrder?.status, "versée aussitôt, bon ou pas").toBe("PAID");
    expect(await prisma.document.count({ where: { entityType: "EXPENSE_ORDER", entityId: m.expenseOrderId! } })).toBe(1);
    const dossier = await prisma.paymentRequest.findFirst({ where: { expenseOrderId: m.expenseOrderId! }, select: { id: true } });
    if (dossier) expect(await prisma.paymentPiece.count({ where: { requestId: dossier.id, kind: "CASH_VOUCHER" } })).toBe(1);
  });
});
