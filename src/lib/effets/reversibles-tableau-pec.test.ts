import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * K10c — LE TABLEAU D'UNE PRISE EN CHARGE, RÉVERSIBLE (Direction, 07/12/2026) : le paiement direct d'une pièce
 * (`demanderPaiementPiecePec`), EXÉCUTÉ par sa vraie action puis ANNULÉ (le bouton « Annuler ») contre la base — l'ordre
 * compensé, la pièce et ses cases sans ordre, le journal et l'audit, comme la déclaration (`declarations/metiers.ts`) le
 * promet. Le décor : un professionnel accepté, son inscription cochée, la pro forma de l'organisateur jointe par la
 * Direction Marketing (acceptée d'office).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 1_000, adProDgThreshold: 900_000_000 }) };
});

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu, retirerNoeudsDriveEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { annulerGeste, type CompteRenduAnnulation } from "@/lib/effets/annulation";
import { addCareBeneficiary, decideCareBeneficiary } from "@/modules/ad-pro/actions-prise-en-charge";
import { cocherCasePec, demanderPaiementPiecePec, joindrePiecePec } from "@/modules/ad-pro/actions-prise-en-charge-tableau";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `zk10ctab${Date.now().toString(36)}`;
const ROLES = { kam: "MEDICAL_DELEGATE", dm: "PRODUCT_MANAGER" } as const;
type Qui = keyof typeof ROLES;

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const pdf = (nom: string) => new File([new TextEncoder().encode(`%PDF-1.4\n% ${nom} ${Math.random()}\n%%EOF\n`)], nom, { type: "application/pdf" });
const ok = (r: { ok: boolean; error?: string }) => expect(r.ok, r.error ?? "").toBe(true);

suite("K10c — tableau de la prise en charge : paiement direct d'une pièce, exécuté puis annulé", () => {
  const u = {} as Record<Qui, string>;
  let moi: CurrentUser;
  const comme = async (qui: Qui) => {
    const x = await prisma.user.findUniqueOrThrow({ where: { id: u[qui] } });
    ACTOR = { id: x.id, name: x.name, email: x.email, role: ROLES[qui] as UserRole, secondaryRole: null, access: await getAccess(x.id, ROLES[qui] as UserRole), mustChangePassword: false } as CurrentUser;
    moi = ACTOR;
    return ACTOR;
  };
  let companyId = "", pecId = "", cellId = "", pieceId = "", envId = "", catId = "";

  const gesteDe = (r: unknown): string => {
    const g = (r as { annulable?: { gesteId?: string } }).annulable?.gesteId;
    expect(g, JSON.stringify(r)).toBeTruthy();
    return g!;
  };
  const annuler = async (gesteId: string): Promise<CompteRenduAnnulation> => {
    const r = await annulerGeste(gesteId, moi);
    if ("refus" in r) throw new Error(r.refus);
    return r;
  };

  beforeAll(async () => {
    const cles = Object.keys(ROLES) as Qui[];
    const comptes = await Promise.all(cles.map((k) => prisma.user.create({ data: { name: `${RUN}${k}`, email: `${RUN}${k}@t.dz`, role: ROLES[k], passwordHash: "x" } })));
    cles.forEach((k, i) => { u[k] = comptes[i]!.id; });
    companyId = (await prisma.company.create({ data: { name: `${RUN} Pharma`, shortName: RUN.slice(-12), color: "#1B7F79" } })).id;
    await Promise.all(cles.map((k) => prisma.employee.create({ data: { fullName: `${RUN} ${k}`, userId: u[k], companyId } })));
    // LE BUDGET DE LA PRISE EN CHARGE (08/12/2026) : sans lui, aucun paiement ne se demande — une catégorie de son exercice.
    const an = new Date().getUTCFullYear();
    envId = (await prisma.budgetEnvelope.create({ data: { name: `${RUN}Enveloppe`, modules: ["CONGRESS_NATIONAL"], totalAmount: 50_000_000, periodStart: new Date(`${an}-01-01`), periodEnd: new Date(`${an + 1}-12-31`) }, select: { id: true } })).id;
    catId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Congrès`, module: "CONGRESS_NATIONAL", allocated: 10_000_000 }, select: { id: true } })).id;
    pecId = (await prisma.congressNational.create({
      data: { name: `${RUN} Congrès`, requesterId: u.kam, productManagerId: u.dm, requestStatus: "APPROVED", companyId, city: "Oran", date: new Date("2027-08-26"), endDate: new Date("2027-08-31"), circuitAchatAt: new Date(), budgetCategoryId: catId },
      select: { id: true },
    })).id;
    await comme("kam");
    const b = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, lastName: `${RUN} Nadia`, firstName: "Dr" }));
    ok(b);
    const c = await cocherCasePec(undefined, fd({ entityType: "CONGRESS_NATIONAL", entityId: pecId, beneficiaireId: b.id!, colonne: "INSCRIPTION" }));
    ok(c);
    cellId = c.id!;
    await comme("dm");
    ok(await decideCareBeneficiary(undefined, fd({ id: b.id!, decision: "APPROVED" })));
    const f = fd({ entityType: "CONGRESS_NATIONAL", entityId: pecId, type: "PRO_FORMA", fournisseur: "Comité d'organisation", cases: JSON.stringify([{ id: cellId, montantDzd: 228000 }]) });
    f.set("fichier", pdf("pro-forma.pdf"));
    const p = await joindrePiecePec(undefined, f);
    ok(p);
    pieceId = p.id!;
  }, 120_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: ids } } }).catch(() => undefined);
    await retirerDocumentsEtContenu({ where: { entityId: pecId } }).catch(() => undefined);
    const ordres = (await prisma.expenseOrder.findMany({ where: { sourceId: pecId }, select: { id: true } }).catch(() => [])).map((o) => o.id);
    await prisma.careQuote.deleteMany({ where: { congressNationalId: pecId } }).catch(() => undefined);
    await prisma.careBeneficiary.deleteMany({ where: { congressNationalId: pecId } }).catch(() => undefined);
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => undefined);
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => undefined);
    await prisma.dossier.deleteMany({ where: { sourceId: { in: ordres } } }).catch(() => undefined);
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { entityId: pecId } }).catch(() => undefined);
    await prisma.adProPorteDg.deleteMany({ where: { entityId: pecId } }).catch(() => undefined);
    await prisma.congressNational.deleteMany({ where: { id: pecId } }).catch(() => undefined);
    await prisma.fileVersion.deleteMany({ where: { node: { ownerId: { in: ids } } } }).catch(() => undefined);
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids }, type: "FILE" } }).catch(() => undefined);
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids } } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: RUN } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => undefined);
    await prisma.company.delete({ where: { id: companyId } }).catch(() => undefined);
    await prisma.budgetCategoryLine.deleteMany({ where: { id: catId } }).catch(() => undefined);
    await prisma.budgetEnvelope.deleteMany({ where: { id: envId } }).catch(() => undefined);
  }, 120_000);

  it("demanderPaiementPiecePec : l'ordre est compensé, la pièce et sa case ne portent plus d'ordre — et le paiement se redemande", async () => {
    await comme("dm");
    const r = await demanderPaiementPiecePec(undefined, fd({ id: pieceId }));
    ok(r);
    const g = gesteDe(r);
    const ordre = r.id!;
    expect((await prisma.careQuote.findUniqueOrThrow({ where: { id: pieceId } })).expenseOrderId).toBe(ordre);
    expect((await prisma.careCell.findUniqueOrThrow({ where: { id: cellId } })).expenseOrderId).toBe(ordre);

    const c = await annuler(g);
    const externes = new Set((await prisma.assistantEffet.findMany({ where: { gesteId: g, type: "EXTERNE" }, select: { id: true } })).map((e) => e.id));
    expect(c.details.filter((d) => d.issue === "IMPOSSIBLE" && !externes.has(d.effetId))).toEqual([]);
    const o = await prisma.expenseOrder.findUnique({ where: { id: ordre }, select: { status: true } });
    expect(o === null || o.status === "CANCELLED").toBe(true);
    expect((await prisma.careQuote.findUniqueOrThrow({ where: { id: pieceId } })).expenseOrderId).toBeNull();
    expect((await prisma.careCell.findUniqueOrThrow({ where: { id: cellId } })).expenseOrderId).toBeNull();
    const journal = await prisma.assistantGesteJournal.findUniqueOrThrow({ where: { id: g } });
    expect(journal.annuleParId).toBe(moi.id);

    const encore = await demanderPaiementPiecePec(undefined, fd({ id: pieceId }));
    ok(encore);
    expect(encore.id).not.toBe(ordre);
    expect(Number((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: encore.id! } })).amount)).toBe(228_000);
  });
});
