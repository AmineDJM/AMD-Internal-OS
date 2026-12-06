import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { setInvoicePaid } from "@/lib/actions/invoice-actions";
import { chargerTresorerie } from "@/modules/finances/api";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UNE FACTURE « RÉGLÉE » DANS LEGAL SE LIT DANS « PAYÉ AUJOURD'HUI » (recette du 06/12/2026, défaut R8).
 *
 * En production, « Réglée » sur une facture de 1 800 000 DZD a fait baisser le solde bancaire affiché de 1 800 000, mais la
 * ligne « Payé aujourd'hui, pas encore au relevé » ne comptait que les ORDRES payés (−1 185 600) : le solde ne s'expliquait
 * plus depuis l'écran. La ligne se lit désormais sur les écritures mêmes que le solde retire (`sortiesDuJour`), par le
 * vrai geste de Legal (`setInvoicePaid`) et la vraie lecture de l'écran (`chargerTresorerie`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = Date.now().toString(36);
const TAG = `__regleJour${RUN}__`;

async function actorFor(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}

suite("« Payé aujourd'hui » compte la facture réglée dans Legal — le solde s'explique (recette 06/12/2026, R8)", () => {
  let adminId = "";
  let societe = "";
  let facture = "";

  beforeAll(async () => {
    adminId = (await prisma.user.create({ data: { name: `${TAG}admin`, email: `${TAG}admin@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" }, select: { id: true } })).id;
    societe = (await prisma.company.create({ data: { name: `${TAG}Société`, shortName: TAG.slice(0, 20) }, select: { id: true } })).id;
    // Le relevé d'il y a deux jours : tout ce qui sort aujourd'hui vient après lui.
    await prisma.treasuryAccount.create({ data: { name: `${TAG} BNA`, companyId: societe, principal: true, openingBalance: 5_000_000, openingDate: new Date(Date.now() - 2 * 86_400_000) } });
    facture = (await prisma.legalDocument.create({
      data: { title: `${TAG} honoraires avril`, kind: "INVOICE", direction: "OUT", reference: `FAC-${RUN}`, counterparty: `${TAG} Cabinet`, amount: 1_800_000, companyId: societe, createdById: adminId, updatedById: adminId },
      select: { id: true },
    })).id;
    ACTOR = await actorFor(adminId, "SUPER_ADMIN");
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const docs = await prisma.legalDocument.findMany({ where: { title: { startsWith: TAG } }, select: { id: true, settlementTxId: true } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: docs.map((d) => d.id) } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { companyId: societe } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { companyId: societe } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: societe } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  }, 60_000);

  it("« Réglée » retire 1 800 000 du solde ET les dit dans « Payé aujourd'hui » ; « À régler » retire les deux", async () => {
    // Lu en ÉCARTS : le compte principal reçoit aussi les écritures sans compte d'une base partagée (la règle de
    // rattachement) — seul compte ce que le geste change, au dinar près.
    const avant = await chargerTresorerie(adminId, societe);
    expect(avant.comptes.map((c) => c.nom)).toEqual([`${TAG} BNA`]);

    const regle = await setInvoicePaid({ id: facture, paidDate: new Date().toISOString() });
    expect(regle.ok, regle.error).toBe(true);
    const apres = await chargerTresorerie(adminId, societe);
    expect(avant.total - apres.total, "le solde retire la facture réglée").toBe(1_800_000);
    expect(apres.payeAujourdhui.montant - avant.payeAujourdhui.montant, "et la ligne du jour le dit — le solde s'explique").toBe(1_800_000);
    expect(apres.payeAujourdhui.nombre - avant.payeAujourdhui.nombre).toBe(1);

    const annule = await setInvoicePaid({ id: facture, paidDate: null });
    expect(annule.ok, annule.error).toBe(true);
    const remise = await chargerTresorerie(adminId, societe);
    expect(remise.total).toBe(avant.total);
    expect(remise.payeAujourdhui).toEqual(avant.payeAujourdhui);
  });
});
