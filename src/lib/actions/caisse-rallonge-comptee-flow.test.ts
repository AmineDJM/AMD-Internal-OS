import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR,
  getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR,
}));
/**
 * LE SERVICE DES MOYENS GÉNÉRAUX EST UN RÉGLAGE GLOBAL (§118.132) : le banc l'injecte dans son processus, la base
 * partagée garde son réglage.
 */
let SERVICE: string | null = null;
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), generalMeansDepartmentId: SERVICE }) };
});

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { allotPettyCash, confirmPettyCashReceipt, decidePettyCashTopUp, requestPettyCashTopUp, spendFromPettyCash, closePettyCash, verserRemiseMaintenant } from "./petty-cash-actions";
import { decidePayment } from "@/modules/finances/actions-centre";
import { settleExpenseOrder } from "@/modules/finances/actions-depenses";
import { getGeneralMeans, openRemittances } from "@/lib/queries/general-means";
import { libelleRallongeAccordee, libelleRemise, REFUS_CONFIRMATION_RALLONGE } from "@/lib/general-means/remise-centre";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__rallongecomptee__${Date.now().toString(36)}`;
const YEAR = 2026;

const fd = (champs: Record<string, string>, fichiers: File[] = []) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  for (const x of fichiers) f.append("files", x);
  return f;
};
/** LE BON DE REMISE — facultatif depuis la voie directe (Finances, 22/12/2026) : joint, il est rangé sur l'ordre. */
const avecBon = (f: FormData): FormData => {
  f.set("bonDeRemise", new File([`bon ${Math.random()}`], "bon-de-remise.pdf", { type: "application/pdf" }));
  return f;
};
const pdf = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, Math.floor(Math.random() * 250)])], "ticket.pdf", { type: "application/pdf" });

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access: await getAccess(id, role), mustChangePassword: false };
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA RALLONGE ACCORDÉE COMPTE DANS LA CAISSE DÈS SON ACCORD (Direction, 06/12/2026).
 *
 * « En caisse » monte du montant accordé aussitôt ; les Finances suivent pour le dossier, sans retenir le solde — et
 * depuis la voie directe (Finances, 22/12/2026) sans centre de paiement ni bon de remise : accordée par les RH, la
 * rallonge attend les Finances dans « Paiements à faire » ; accordée par les Finances, elle est versée dans le geste.
 * Les remises mensuelles gardent la confirmation du caissier (24/11). Le cas de production : 6 490 DZD en caisse sur
 * 24 000 remis, une rallonge de 1 510 DZD accordée, à payer → 8 000 DZD sur 25 510.
 *
 * Par les VRAIES actions — l'accord passe par `decidePettyCashTopUp`, les Finances par `settleExpenseOrder` ou
 * « Verser maintenant » —, et le solde lu par le chargeur de l'ÉCRAN (`getGeneralMeans`) et par celui des actions
 * (`openRemittances`), qui doivent dire la même chose. Le centre (`decidePayment`) ne joue plus que pour une remise
 * d'avant la règle, déjà partie au centre (simulée en posant son statut `AWAITING`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Caisse d'avance — la rallonge accordée compte dès son accord", () => {
  const u: Record<string, string> = {};
  let soc = "", compte = "", dMg = "", dSeule = "";
  let mensuelleId = "";

  const vue = async (dept = dMg) => (await getGeneralMeans(await acteur(u.caissier, "DIRECTION_ASSISTANT"), dept, YEAR))!;
  const sa = () => acteur(u.sa, "SUPER_ADMIN");
  /** LES RH remettent : elles ne tiennent pas « Payer » — la remise attend les Finances (voie directe, 22/12/2026). */
  const rh = () => acteur(u.rh, "DIRECTION_ASSISTANT");
  const remettre = async (dept: string, amount: string) => {
    ACTOR = await rh();
    return allotPettyCash(avecBon(fd({ departmentId: dept, holderId: u.caissier, amount })));
  };
  const centre = async (orderId: string, decision: "APPROVE" | "REFUSE", body = "") => {
    ACTOR = await acteur(u.pdg, "GENERAL_MANAGER");
    return decidePayment(fd({ id: orderId, decision, body }));
  };
  const payer = async (orderId: string) => {
    ACTOR = await acteur(u.fin, "FINANCE_BUDGET_MANAGER");
    return settleExpenseOrder(fd({ id: orderId, treasuryAccountId: compte }));
  };
  const confirmer = async (id: string) => {
    ACTOR = await acteur(u.caissier, "DIRECTION_ASSISTANT");
    return confirmPettyCashReceipt(fd({ id }));
  };
  const depenser = async (cashId: string, amount: string, label: string) => {
    ACTOR = await acteur(u.caissier, "DIRECTION_ASSISTANT");
    return spendFromPettyCash(fd({ cashId, label: `${TAG} ${label}`, amount, year: String(YEAR) }, [pdf()]));
  };
  /** UNE REMISE D'AVANT LA VOIE DIRECTE, déjà partie au centre : son statut, posé comme il l'était. */
  const dAvantLaRegle = (orderId: string) => prisma.expenseOrder.update({ where: { id: orderId }, data: { centralStatus: "AWAITING" } });
  /** La caissière demande, l'administration accorde — par les vraies actions. Rend la demande et la remise née de l'accord. */
  const accorder = async (dept: string, cashId: string, montant: string, opts: { bon: boolean; motif?: string; parLesFinances?: boolean }) => {
    ACTOR = await acteur(u.caissier, "DIRECTION_ASSISTANT");
    const demande = await requestPettyCashTopUp(fd({ cashId, amount: montant, reason: opts.motif ?? `${TAG} rallonge` }));
    expect(demande.ok, demande.error).toBe(true);
    const req = await prisma.pettyCashTopUpRequest.findFirstOrThrow({ where: { allotment: { departmentId: dept }, status: "PENDING" } });
    const avant = new Set((await prisma.pettyCashAllotment.findMany({ where: { departmentId: dept }, select: { id: true } })).map((r) => r.id));
    ACTOR = opts.parLesFinances ? await acteur(u.fin, "FINANCE_BUDGET_MANAGER") : await rh();
    const formulaire = fd({ id: req.id, decision: "APPROVED", amountGranted: montant });
    const r = await decidePettyCashTopUp(opts.bon ? avecBon(formulaire) : formulaire);
    expect(r.ok, r.error).toBe(true);
    const remise = await prisma.pettyCashAllotment.findFirstOrThrow({
      where: { departmentId: dept, id: { notIn: [...avant] } }, include: { expenseOrder: true },
    });
    return { r, req, remise };
  };

  beforeAll(async () => {
    const mk = async (k: string, role: SessionUser["role"]) => {
      u[k] = (await prisma.user.create({ data: { name: `${TAG} ${k}`, email: `${TAG}${k}@t.dz`, role, passwordHash: "x" } })).id;
    };
    // TROIS MAINS pour l'argent (séparation des tâches) : l'administration remet et accorde, le DG autorise, les Finances paient.
    await Promise.all([mk("sa", "SUPER_ADMIN"), mk("pdg", "GENERAL_MANAGER"), mk("fin", "FINANCE_BUDGET_MANAGER"), mk("caissier", "DIRECTION_ASSISTANT"), mk("rh", "DIRECTION_ASSISTANT")]);
    soc = (await prisma.company.create({ data: { name: `${TAG} Adventum`, shortName: `${TAG}A` } })).id;
    compte = (await prisma.treasuryAccount.create({ data: { name: `${TAG} Banque`, openingBalance: 1_000_000, openingDate: new Date("2026-01-01"), companyId: soc, principal: true } })).id;
    dMg = (await prisma.department.create({ data: { name: `${TAG} Moyens généraux`, code: `${TAG}MG`, companyId: soc } })).id;
    dSeule = (await prisma.department.create({ data: { name: `${TAG} Moyens généraux bis`, code: `${TAG}MG2`, companyId: soc } })).id;
    SERVICE = dMg;
    await prisma.userAccess.create({ data: { userId: u.caissier, module: "GENERAL_MEANS", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
    await prisma.userAccess.create({ data: { userId: u.rh, module: "RH", canView: true, canCreate: true, canUpdate: true, scope: "ALL" } });
  }, 60_000);

  afterAll(async () => {
    const ids = Object.values(u);
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: ids } } }).catch(() => {});
    const depts = [dMg, dSeule];
    const depenses = (await prisma.departmentBudgetExpense.findMany({ where: { departmentId: { in: depts } }, select: { id: true } }).catch(() => [])).map((e) => e.id);
    const remises = await prisma.pettyCashAllotment.findMany({ where: { departmentId: { in: depts } }, select: { expenseOrderId: true } }).catch(() => []);
    const ordres = [...remises.map((r) => r.expenseOrderId).filter((x): x is string => Boolean(x)),
      ...(await prisma.expenseOrder.findMany({ where: { companyId: soc }, select: { id: true } }).catch(() => [])).map((o) => o.id)];
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentPiece.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: [...depenses, ...ordres] } } }).catch(() => {});
    await prisma.departmentExpenseLine.deleteMany({ where: { expenseId: { in: depenses } } }).catch(() => {});
    await prisma.departmentBudgetExpense.deleteMany({ where: { departmentId: { in: depts } } }).catch(() => {});
    await prisma.pettyCashTopUpRequest.deleteMany({ where: { allotment: { departmentId: { in: depts } } } }).catch(() => {});
    await prisma.pettyCashAllotment.deleteMany({ where: { departmentId: { in: depts } } }).catch(() => {});
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ordres } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.financeTransaction.updateMany({ where: { companyId: soc }, data: { compensationDeId: null } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { companyId: soc } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { id: compte } }).catch(() => {});
    await prisma.userAccess.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await prisma.department.deleteMany({ where: { id: { in: depts } } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: soc } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    SERVICE = null;
    ACTOR = null;
  }, 60_000);

  it("0. LE FOND DE DÉPART, comme en production : 24 000 DZD remis, payés, reçus ; 17 510 dépensés — 6 490 en caisse", async () => {
    expect((await remettre(dMg, "24000")).ok).toBe(true);
    const m = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount: 24_000 } });
    mensuelleId = m.id;
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: m.expenseOrderId! } })).centralStatus, "ni centre ni bon : payable").toBe("NOT_REQUIRED");
    expect((await payer(m.expenseOrderId!)).ok).toBe(true);
    expect((await confirmer(m.id)).ok).toBe(true);
    const dep = await depenser(m.id, "17510", "achats de novembre");
    expect(dep.ok, dep.error).toBe(true);
    const f = (await vue()).cash!.fund;
    expect([f.remaining, f.remitted]).toEqual([6_490, 24_000]);
  });

  it("1. ACCORDÉE SANS BON DE REMISE, PAR LES RH : « En caisse » passe à 8 000 DZD, sur 25 510 — à payer par les Finances, sans rien « à confirmer »", async () => {
    const { r, req, remise } = await accorder(dMg, mensuelleId, "1510", { bon: false, motif: `${TAG} COMPLEMENT POUR CARTON DE CAFE` });
    // Ni bon ni centre : l'ordre est payable (« Paiements à faire ») ; rien n'est payé — et la somme compte quand même.
    expect(remise.expenseOrder?.centralStatus).toBe("NOT_REQUIRED");
    expect([remise.status, remise.transactionId]).toEqual(["ALLOTTED", null]);
    expect(r.message).toMatch(/comptent dès maintenant dans la caisse/);
    expect(r.message).toMatch(/à payer par les Finances/);
    expect(r.message).not.toMatch(/bon de remise|centre de paiement/);
    expect(r.message).not.toMatch(/confirm/);

    const v = await vue();
    const f = v.cash!.fund;
    expect([f.remaining, f.remitted, f.received], "En caisse 8 000 DZD, sur 25 510 DZD").toEqual([8_000, 25_510, 25_510]);
    expect([f.awaitingReceipt, f.awaitingAmount], "la rallonge n'attend aucune confirmation").toEqual([false, 0]);
    const ligne = v.cash!.remittances.find((x) => x.id === remise.id)!;
    expect([ligne.rallonge, ligne.centre]).toEqual([true, "A_VERSER"]);
    expect(libelleRemise(ligne.centre, ligne.status, ligne.rallonge).label).toBe("Comptée — à payer par les Finances");
    // LA LIGNE DE LA RALLONGE : « Accordée — 1 510 DZD · comptée dans la caisse ».
    const t = v.topUps.find((x) => x.id === req.id)!;
    expect([t.status, t.remise?.id, t.remise?.centre]).toEqual(["APPROVED", remise.id, "A_VERSER"]);
    expect(libelleRallongeAccordee("1 510 DZD", t.remise!.centre).label).toBe("Accordée — 1 510 DZD · comptée dans la caisse");

    // LES ACTIONS LISENT LE MÊME FOND QUE L'ÉCRAN : la rallonge est en main, pas « en attente du centre ».
    const ouvertes = await openRemittances(dMg);
    const r2 = ouvertes.find((x) => x.id === remise.id)!;
    expect([r2.status, r2.enAttenteDuCentre]).toEqual(["RECEIVED", false]);

    // La caissière l'apprend : la somme compte maintenant, le dossier suit.
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: u.caissier, title: "Rallonge accordée" }, orderBy: { createdAt: "desc" } });
    expect(n.body).toMatch(/comptent dès maintenant dans la caisse, sans confirmation de réception/);
    expect(n.body).toMatch(/à payer par les Finances/);
  });

  it("2. RIEN À CONFIRMER : la confirmation de la rallonge est refusée en le disant ; la dépense suivante va sur la remise déjà versée", async () => {
    const rallonge = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount: 1_510 } });
    const c = await confirmer(rallonge.id);
    expect(c.ok).toBe(false);
    expect(c.error).toBe(REFUS_CONFIRMATION_RALLONGE);
    expect((await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: rallonge.id } })).status).toBe("ALLOTTED");

    // LA RALLONGE EST DÉPENSABLE (8 000 en caisse couvrent 7 000) ; la dépense s'inscrit sur la mensuelle, versée :
    // refusée plus tard, la rallonge n'emporterait pas avec elle un achat déjà payé.
    const v = await vue();
    expect(v.cash!.currentId).toBe(mensuelleId);
    const dep = await depenser(v.cash!.currentId!, "7000", "carton de café");
    expect(dep.ok, dep.error).toBe(true);
    const d = await prisma.departmentBudgetExpense.findUniqueOrThrow({ where: { id: dep.id! } });
    expect(d.pettyCashId).toBe(mensuelleId);
    expect((await vue()).cash!.fund.remaining).toBe(1_000);
  });

  it("3. PAYÉE PAR LES FINANCES PUIS « CONFIRMÉE » : comptée une seule fois — le paiement régularise le dossier, il ne crédite rien", async () => {
    const { remise } = await accorder(dMg, mensuelleId, "5000", { bon: true });
    expect(remise.expenseOrder?.centralStatus, "le bon joint ne l'envoie pas au centre").toBe("NOT_REQUIRED");
    expect((await vue()).cash!.fund.remaining, "comptée dès l'accord, avant le paiement").toBe(6_000);
    const v1 = await vue();
    expect(libelleRemise("A_VERSER", "ALLOTTED", true).label).toBe(libelleRemise(v1.cash!.remittances.find((x) => x.id === remise.id)!.centre, "ALLOTTED", true).label);

    const paye = await payer(remise.expenseOrderId!);
    expect(paye.ok, paye.error).toBe(true);
    expect(paye.message).toMatch(/y comptaient déjà depuis l'accord : rien à confirmer/);
    const relue = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: remise.id }, include: { expenseOrder: true } });
    expect([relue.expenseOrder?.status, Boolean(relue.transactionId)], "l'argent est sorti de la banque, au livre").toEqual(["PAID", true]);
    expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Caisse d'avance payée — confirmez la réception", link: { contains: remise.id } } }),
      "on ne demande pas au caissier de confirmer une rallonge").toBe(0);
    expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Rallonge de caisse payée par les Finances" } })).toBe(1);

    const v2 = await vue();
    expect([v2.cash!.fund.remaining, v2.cash!.fund.received, v2.cash!.fund.awaitingAmount], "payée : toujours 5 000 de plus, pas 10 000").toEqual([6_000, 30_510, 0]);
    const ligne = v2.cash!.remittances.find((x) => x.id === remise.id)!;
    expect(libelleRemise(ligne.centre, ligne.status, ligne.rallonge).label).toBe("Comptée — versée");

    // « Confirmer » ne la compte pas une seconde fois — c'est refusé ; et une confirmation d'avant la règle (RECEIVED) non plus.
    expect((await confirmer(remise.id)).error).toBe(REFUS_CONFIRMATION_RALLONGE);
    await prisma.pettyCashAllotment.update({ where: { id: remise.id }, data: { status: "RECEIVED", receivedAt: new Date() } });
    expect((await vue()).cash!.fund.remaining, "reçue ou non, une seule fois").toBe(6_000);
    expect((await confirmer(remise.id)).ok).toBe(false);
  });

  it("4. D'AVANT LA VOIE DIRECTE, REFUSÉE PAR LE CENTRE : la rallonge sort du solde, la ligne le dit, la caissière l'apprend", async () => {
    const { remise, req } = await accorder(dMg, mensuelleId, "2000", { bon: true });
    await dAvantLaRegle(remise.expenseOrderId!);
    expect((await vue()).cash!.fund.remaining).toBe(8_000);
    expect((await centre(remise.expenseOrderId!, "REFUSE", "Rallonge non justifiée")).ok).toBe(true);
    const relue = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: remise.id } });
    expect(relue.status, "sans dépense dessus, elle se clôt comme une remise refusée").toBe("CLOSED");
    const v = await vue();
    expect([v.cash!.fund.remaining, v.cash!.fund.remitted]).toEqual([6_000, 30_510]);
    expect([v.refusee?.id, v.refusee?.motif]).toEqual([remise.id, "Rallonge non justifiée"]);
    const t = v.topUps.find((x) => x.id === req.id)!;
    expect(t.remise?.centre).toBe("REFUSEE");
    expect(libelleRallongeAccordee("2 000 DZD", t.remise!.centre).label).toBe("Accordée — 2 000 DZD · refusée par le centre de paiement");
    const n = await prisma.notification.findFirstOrThrow({ where: { userId: u.caissier, title: "Rallonge de caisse refusée" } });
    expect(n.body).toMatch(/comptés dans la caisse .* depuis leur accord, en sortent/);
  });

  it("5. LA REMISE MENSUELLE GARDE LA RÈGLE DU 24/11 : hors du solde tant qu'elle est à payer, payée — elle compte à la confirmation du caissier", async () => {
    expect((await remettre(dMg, "20000")).ok).toBe(true);
    const m = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount: 20_000 } });
    const ligne = async () => (await vue()).cash!.remittances.find((x) => x.id === m.id)!;
    expect((await ligne()).rallonge).toBe(false);
    expect((await vue()).cash!.fund.remaining).toBe(6_000);
    expect((await ligne()).centre, "à payer par les Finances").toBe("A_VERSER");
    expect((await payer(m.expenseOrderId!)).message).toMatch(/quand le caissier en aura confirmé la réception/);
    const v = await vue();
    expect([v.cash!.fund.remaining, v.cash!.fund.awaitingAmount], "payée, à confirmer").toEqual([6_000, 20_000]);
    expect(libelleRemise((await ligne()).centre, (await ligne()).status, false).label).toBe("Versée — à confirmer par le caissier");
    expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Caisse d'avance payée — confirmez la réception", link: { contains: m.id } } })).toBe(1);
    expect((await confirmer(m.id)).ok).toBe(true);
    expect((await vue()).cash!.fund.remaining).toBe(26_000);
  });

  it("6. SOLDER LA CAISSE ARRÊTE LA RALLONGE COMPTÉE AVEC LE FOND — elle y est ; son dossier, lui, continue", async () => {
    const rallonge = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount: 1_510 } });
    ACTOR = await acteur(u.caissier, "DIRECTION_ASSISTANT");
    const r = await closePettyCash(fd({ id: mensuelleId }));
    expect(r.ok, r.error).toBe(true);
    expect((await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: rallonge.id } })).status, "laissée ouverte, elle compterait deux fois : dans le reliquat rendu, et dans le fond suivant").toBe("CLOSED");
    expect((await vue()).cash, "plus rien en cours").toBeNull();
  });

  it("6 bis. LA RALLONGE D'UNE CAISSE SOLDÉE, ENCORE À PAYER (le cas OD-2026-060) : « Verser maintenant » règle son dossier — le solde arrêté ne bouge pas", async () => {
    const rallonge = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg, amount: 1_510 }, include: { expenseOrder: true } });
    expect([rallonge.status, rallonge.expenseOrder?.status]).toEqual(["CLOSED", "PENDING"]);
    const solde = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: mensuelleId } });
    // Qui ne tient pas « Payer » ne la verse pas : la caissière, les RH.
    ACTOR = await rh();
    const refus = await verserRemiseMaintenant(fd({ id: rallonge.id }));
    expect([refus.ok, refus.error]).toEqual([false, expect.stringMatching(/réservé à qui tient « Payer »/)]);
    ACTOR = await acteur(u.fin, "FINANCE_BUDGET_MANAGER");
    const r = await verserRemiseMaintenant(fd({ id: rallonge.id }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/comptait déjà dans la caisse/);
    const relue = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: rallonge.id }, include: { expenseOrder: true } });
    expect([relue.status, relue.expenseOrder?.status, Boolean(relue.transactionId)], "versée ; elle reste soldée").toEqual(["CLOSED", "PAID", true]);
    expect(await prisma.financeTransaction.count({ where: { companyId: soc, amount: 1_510 } }), "une seule écriture").toBe(1);
    const apres = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: mensuelleId } });
    expect([apres.status, apres.closedAt?.getTime()]).toEqual([solde.status, solde.closedAt?.getTime()]);
    expect((await vue()).cash, "rien ne se rouvre").toBeNull();
    // Une seconde fois : refusé, en le disant — pas de seconde écriture.
    const encore = await verserRemiseMaintenant(fd({ id: rallonge.id }));
    expect([encore.ok, encore.error]).toEqual([false, expect.stringMatching(/déjà versée/)]);
    expect(await prisma.financeTransaction.count({ where: { companyId: soc, amount: 1_510 } })).toBe(1);
  });

  it("7. REFUSÉE ALORS QU'UNE DÉPENSE Y EST IMPUTÉE (seule remise en main) : elle reste ouverte — sa somme sort, la dépense reste comptée", async () => {
    SERVICE = dSeule;
    try {
      // La remise mensuelle attend les Finances : rien n'est en main. La rallonge accordée est la seule somme dans la caisse.
      expect((await remettre(dSeule, "10000")).ok).toBe(true);
      const m = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dSeule, amount: 10_000 } });
      const { remise } = await accorder(dSeule, m.id, "3000", { bon: true });
      await dAvantLaRegle(remise.expenseOrderId!);
      const v0 = await vue(dSeule);
      expect([v0.cash!.fund.remaining, v0.cash!.currentId]).toEqual([3_000, remise.id]);
      const dep = await depenser(remise.id, "1000", "fournitures");
      expect(dep.ok, dep.error).toBe(true);
      expect((await prisma.departmentBudgetExpense.findUniqueOrThrow({ where: { id: dep.id! } })).pettyCashId).toBe(remise.id);

      expect((await centre(remise.expenseOrderId!, "REFUSE", "Pas de rallonge sur une caisse non reçue")).ok).toBe(true);
      const relue = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: remise.id } });
      expect(relue.status, "close, elle emporterait la dépense et le solde remonterait").toBe("ALLOTTED");
      expect(relue.note).toMatch(/Refusée par le centre de paiement : Pas de rallonge/);
      const v = await vue(dSeule);
      expect([v.cash!.fund.received, v.cash!.fund.spent, v.cash!.fund.remaining], "les 1 000 dépensés restent sortis du tiroir").toEqual([0, 1_000, -1_000]);
      expect(v.cash!.fund.overspent).toBe(true);
      expect(v.refusee?.motif).toBe("Pas de rallonge sur une caisse non reçue");
      const dansLesActions = (await openRemittances(dSeule)).find((x) => x.id === remise.id)!;
      expect([dansLesActions.status, dansLesActions.enAttenteDuCentre]).toEqual(["ALLOTTED", false]);
    } finally {
      SERVICE = dMg;
    }
  });

  it("8. ACCORDÉE PAR LES FINANCES : la rallonge est versée dans le même geste — comptée dès l'accord, sans confirmation, une écriture", async () => {
    SERVICE = dSeule;
    try {
      const m = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dSeule, amount: 10_000 } });
      const avant = (await vue(dSeule)).cash!.fund.remaining;
      const ecritures = await prisma.financeTransaction.count({ where: { companyId: soc } });
      const { r, remise } = await accorder(dSeule, m.id, "1200", { bon: false, parLesFinances: true });
      expect(r.message).toMatch(/déjà réglé par les Finances/);
      const relue = await prisma.pettyCashAllotment.findUniqueOrThrow({ where: { id: remise.id }, include: { expenseOrder: true } });
      expect([relue.expenseOrder?.status, relue.expenseOrder?.centralStatus, Boolean(relue.transactionId), relue.status]).toEqual(["PAID", "NOT_REQUIRED", true, "ALLOTTED"]);
      expect(await prisma.financeTransaction.count({ where: { companyId: soc } }), "une seule écriture").toBe(ecritures + 1);
      expect((await vue(dSeule)).cash!.fund.remaining, "comptée dès l'accord").toBe(avant + 1_200);
      expect((await confirmer(remise.id)).error).toBe(REFUS_CONFIRMATION_RALLONGE);
      expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Caisse d'avance payée — confirmez la réception", link: { contains: remise.id } } })).toBe(0);
    } finally {
      SERVICE = dMg;
    }
  });
});
