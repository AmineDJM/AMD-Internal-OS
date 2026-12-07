import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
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
import { allotPettyCash, confirmPettyCashReceipt, decidePettyCashTopUp, requestPettyCashTopUp, spendFromPettyCash, closePettyCash } from "./petty-cash-actions";
import { decidePayment } from "@/modules/finances/actions-centre";
import { settleExpenseOrder } from "@/modules/finances/actions-depenses";
import { getGeneralMeans } from "@/lib/queries/general-means";
import { exporterRapportSolde } from "@/lib/exports/rapport-solde";
import { REFUS_RAPPORT_SOLDE } from "@/lib/general-means/droits-caisse";
import { cheminRapportSolde } from "@/lib/general-means/rapport-solde";
import { lienSoldeCaisse } from "@/lib/chemins/moyens-generaux";
import { GET as rapportDuSolde } from "@/app/api/moyens-generaux/solde/[id]/rapport/route";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__rapportsolde__${Date.now().toString(36)}`;
const YEAR = 2026;

const fd = (champs: Record<string, string>, fichiers: File[] = []) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  for (const x of fichiers) f.append("files", x);
  return f;
};

/** Un vrai PDF d'une ou plusieurs pages, chacune marquée de son texte — relu ensuite dans le rapport. */
async function pdf(pages: string[]): Promise<Buffer> {
  const d = new PDFDocument({ size: "A5", margin: 0 });
  const parts: Buffer[] = [];
  d.on("data", (c: Buffer) => parts.push(c));
  const fin = new Promise<Buffer>((r) => d.on("end", () => r(Buffer.concat(parts))));
  pages.forEach((t, i) => { if (i) d.addPage({ size: "A5", margin: 0 }); d.fontSize(16).text(t, 30, 40); });
  d.end();
  return fin;
}
const fichier = (octets: Buffer, nom: string, type: string) => new File([new Uint8Array(octets)], nom, { type });

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access: await getAccess(id, role), mustChangePassword: false };
}

async function pagesDe(octets: Uint8Array): Promise<string[]> {
  const mupdf = await import("mupdf");
  const doc = new mupdf.PDFDocument(octets);
  const pages: string[] = [];
  for (let i = 0; i < doc.countPages(); i++) pages.push(doc.loadPage(i).toStructuredText().asText());
  return pages;
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE RAPPORT RÉCAPITULATIF D'UNE CAISSE SOLDÉE (Super Admin, 07/12/2026).
 *
 * « Quand Radia fait "Solder la caisse", je veux un rapport récapitulatif en PDF montrant tous les détails, tous les bons
 * et tout — le financier le voit aussi, et Radia peut s'en servir. » Par les VRAIES actions : la remise (avec son bon de
 * remise) autorisée, payée, reçue ; deux dépenses avec leur ticket (une photo, un PDF de deux pages) ; une rallonge
 * accordée ; puis la détentrice solde. La fiche du solde, ses totaux, le lien des remises, la notification des Finances,
 * le PDF relu par mupdf (ses annexes, le reçu PDF posé vectoriel, le bon de remise), et la porte de la route.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Caisse d'avance — le solde et son rapport récapitulatif", () => {
  const u: Record<string, string> = {};
  let soc = "", compte = "", dMg = "", soldeId = "";

  const caissiere = () => acteur(u.caissier!, "DIRECTION_ASSISTANT");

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

    // LA REMISE DU MOIS, avec un VRAI bon de remise (PDF) : autorisée par le centre, payée par les Finances, reçue.
    ACTOR = await acteur(u.sa!, "SUPER_ADMIN");
    const bon = fichier(await pdf([`BON-DE-REMISE-${TAG}`]), "bon-de-remise.pdf", "application/pdf");
    const remise = fd({ departmentId: dMg, holderId: u.caissier!, amount: "20000" });
    remise.set("bonDeRemise", bon);
    expect((await allotPettyCash(remise)).ok).toBe(true);
    const mensuelle = await prisma.pettyCashAllotment.findFirstOrThrow({ where: { departmentId: dMg } });
    ACTOR = await acteur(u.pdg!, "GENERAL_MANAGER");
    expect((await decidePayment(fd({ id: mensuelle.expenseOrderId!, decision: "APPROVE", body: "" }))).ok).toBe(true);
    ACTOR = await acteur(u.fin!, "FINANCE_BUDGET_MANAGER");
    expect((await settleExpenseOrder(fd({ id: mensuelle.expenseOrderId!, treasuryAccountId: compte }))).ok).toBe(true);
    ACTOR = await caissiere();
    expect((await confirmPettyCashReceipt(fd({ id: mensuelle.id }))).ok).toBe(true);

    // DEUX DÉPENSES, chacune avec son ticket : une photo (PNG), un PDF de deux pages.
    const sharp = (await import("sharp")).default;
    const photo = await sharp({ create: { width: 300, height: 420, channels: 3, background: { r: 240, g: 230, b: 200 } } }).png().toBuffer();
    const d1 = await spendFromPettyCash(fd({ cashId: mensuelle.id, label: `${TAG} Ramettes de papier`, amount: "2400", year: String(YEAR) }, [fichier(photo, "ticket.png", "image/png")]));
    expect(d1.ok, d1.error).toBe(true);
    const ticketPdf = fichier(await pdf([`TICKET-RECTO-${TAG}`, `TICKET-VERSO-${TAG}`]), "facture.pdf", "application/pdf");
    const d2 = await spendFromPettyCash(fd({ cashId: mensuelle.id, label: `${TAG} Café et eau`, amount: "3000", year: String(YEAR) }, [ticketPdf]));
    expect(d2.ok, d2.error).toBe(true);

    // UNE RALLONGE de 1 510 DZD, accordée sans bon de remise : elle compte dans la caisse dès son accord.
    expect((await requestPettyCashTopUp(fd({ cashId: mensuelle.id, amount: "1510", reason: `${TAG} fin de mois` }))).ok).toBe(true);
    const req = await prisma.pettyCashTopUpRequest.findFirstOrThrow({ where: { allotment: { departmentId: dMg }, status: "PENDING" } });
    ACTOR = await acteur(u.sa!, "SUPER_ADMIN");
    expect((await decidePettyCashTopUp(fd({ id: req.id, decision: "APPROVED", amountGranted: "1510" }))).ok).toBe(true);
  }, 120_000);

  afterAll(async () => {
    const ids = Object.values(u);
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: ids } } }).catch(() => {});
    const remises = await prisma.pettyCashAllotment.findMany({ where: { departmentId: dMg }, select: { id: true, expenseOrderId: true } }).catch(() => []);
    const ordres = [...remises.map((r) => r.expenseOrderId).filter((x): x is string => Boolean(x)),
      ...(await prisma.expenseOrder.findMany({ where: { companyId: soc }, select: { id: true } }).catch(() => [])).map((o) => o.id)];
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    const depenses = (await prisma.departmentBudgetExpense.findMany({ where: { departmentId: dMg }, select: { id: true } }).catch(() => [])).map((e) => e.id);
    const rallonges = (await prisma.pettyCashTopUpRequest.findMany({ where: { allotment: { departmentId: dMg } }, select: { id: true } }).catch(() => [])).map((t) => t.id);
    // Les notifications envoyées par RÔLE (les Finances, le centre) atteignent aussi les comptes de la base : elles partent
    // par leur lien, qui nomme l'objet de ce banc.
    const traces = [soc, soldeId, ...ordres, ...dossiers, ...remises.map((r) => r.id), ...rallonges].filter(Boolean);
    await prisma.notification.deleteMany({ where: { OR: traces.map((t) => ({ link: { contains: t } })) } }).catch(() => {});
    await prisma.paymentPiece.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: [...ordres, ...depenses, ...dossiers] } } }).catch(() => {});
    await prisma.departmentBudgetExpense.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
    await prisma.pettyCashTopUpRequest.deleteMany({ where: { allotment: { departmentId: dMg } } }).catch(() => {});
    await prisma.pettyCashAllotment.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
    await prisma.pettyCashSolde.deleteMany({ where: { departmentId: dMg } }).catch(() => {});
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

  it("1. LA DÉTENTRICE SOLDE : une fiche de solde naît, les deux remises la désignent, les totaux sont figés", async () => {
    const v = (await getGeneralMeans(await caissiere(), dMg, YEAR))!;
    expect(v.cash?.fund.remitted, "la remise et la rallonge comptée").toBe(21_510);
    ACTOR = await caissiere();
    const r = await closePettyCash(fd({ id: v.cash!.currentId! }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(r.id, "l'action rend la fiche du solde").toBeTruthy();
    expect(r.message).toMatch(/rapport récapitulatif est prêt/);
    soldeId = r.id!;

    const solde = await prisma.pettyCashSolde.findUniqueOrThrow({ where: { id: soldeId }, include: { remittances: { select: { id: true, status: true } } } });
    expect(solde.departmentId).toBe(dMg);
    expect(solde.closedById).toBe(u.caissier);
    expect([Number(solde.remitted), Number(solde.topUpAmount), Number(solde.received), Number(solde.spent), Number(solde.remaining)])
      .toEqual([21_510, 1_510, 21_510, 5_400, 16_110]);
    expect([solde.remittanceCount, solde.expenseCount]).toEqual([2, 2]);
    expect(solde.remittances).toHaveLength(2);
    expect(solde.remittances.every((x) => x.status === "CLOSED")).toBe(true);

    // Une seconde clôture ne trouve plus rien : aucune fiche vide.
    expect((await closePettyCash(fd({ id: v.cash!.currentId! }))).ok).toBe(false);
    expect(await prisma.pettyCashSolde.count({ where: { departmentId: dMg } })).toBe(1);
  }, 60_000);

  it("2. LES FINANCES SONT PRÉVENUES, avec le lien de la ligne du solde ; le journal nomme le rapport", async () => {
    const avis = await prisma.notification.findFirst({ where: { userId: u.fin, title: "Caisse d'avance soldée — rapport récapitulatif" } });
    expect(avis?.link).toBe(lienSoldeCaisse(soldeId));
    expect(avis?.body).toMatch(/Moyens généraux : soldée le .* par .* — 2 remises/);
    // Elle a soldé elle-même : elle a le lien sous les yeux, pas de notification de son propre geste.
    expect(await prisma.notification.count({ where: { userId: u.caissier, title: "Caisse d'avance soldée — rapport récapitulatif" } })).toBe(0);
    const journal = await prisma.auditLog.findFirst({ where: { actorId: u.caissier, summary: { startsWith: "Caisse d'avance soldée" } }, orderBy: { createdAt: "desc" } });
    expect(journal?.summary).toContain(`rapport récapitulatif ${cheminRapportSolde(soldeId)}`);
  });

  it("3. L'HISTORIQUE : chaque remise désigne son solde ; le lien du rapport s'offre à qui l'ouvre, pas à une autre assistante", async () => {
    const v = (await getGeneralMeans(await caissiere(), dMg, YEAR))!;
    expect(v.history.map((r) => r.soldeId)).toEqual([soldeId, soldeId]);
    expect(v.soldes.map((s) => [s.id, s.remittanceCount, s.remaining, s.rapport])).toEqual([[soldeId, 2, 16_110, cheminRapportSolde(soldeId)]]);
    const finance = (await getGeneralMeans(await acteur(u.fin!, "FINANCE_BUDGET_MANAGER"), dMg, YEAR))!;
    expect(finance.soldes[0]?.rapport).toBe(cheminRapportSolde(soldeId));
    const autre = (await getGeneralMeans(await acteur(u.autre!, "DIRECTION_ASSISTANT"), dMg, YEAR))!;
    expect(autre.soldes[0]?.rapport, "un lien visible ne mène pas à un refus").toBeNull();
  });

  it("4. LE PDF : la synthèse, puis les bons — la photo, le reçu PDF (deux pages, posées vectorielles), le bon de remise", async () => {
    const r = await exporterRapportSolde(await caissiere(), { solde: soldeId });
    expect(r.ok, r.ok ? "" : r.erreur).toBe(true);
    if (!r.ok) return;
    expect(Buffer.from(r.fichier.octets.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(r.fichier.mime).toBe("application/pdf");
    const pages = await pagesDe(r.fichier.octets);
    const premiere = pages.findIndex((t) => t.includes("Annexe A1"));
    expect(premiere, "la synthèse vient d'abord").toBeGreaterThan(0);
    // Plus de pages que la synthèse seule : la photo (1), le reçu PDF (2), le bon de remise (1).
    expect(pages.length - premiere).toBe(4);
    const resume = pages.slice(0, premiere).join("\n");
    expect(resume).toContain("Caisse d'avance — rapport récapitulatif");
    expect(resume).toContain("Rallonge");
    expect(resume).toContain("Remise mensuelle");
    expect(resume).toContain(`${TAG} Ramettes de papier`);
    expect(resume).toContain(`${TAG} Café et eau`);
    const annexes = pages.slice(premiere).join("\n");
    expect(annexes).toContain(`TICKET-RECTO-${TAG}`);
    expect(annexes).toContain(`TICKET-VERSO-${TAG}`);
    expect(annexes).toContain(`BON-DE-REMISE-${TAG}`);
    expect(await prisma.auditLog.count({ where: { actorId: u.caissier, action: "EXPORT", summary: { startsWith: "Rapport récapitulatif de la caisse d'avance soldée" } } })).toBe(1);
  }, 60_000);

  it("5. SANS IDENTIFIANT, l'assistant désigne le dernier solde de la caisse, ou un solde par sa date", async () => {
    const fin = await acteur(u.fin!, "FINANCE_BUDGET_MANAGER");
    const dernier = await exporterRapportSolde(fin, {});
    expect(dernier.ok, dernier.ok ? "" : dernier.erreur).toBe(true);
    const solde = await prisma.pettyCashSolde.findUniqueOrThrow({ where: { id: soldeId }, select: { closedAt: true } });
    const jour = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Algiers", day: "2-digit", month: "2-digit", year: "numeric" }).format(solde.closedAt);
    expect((await exporterRapportSolde(fin, { solde: jour })).ok).toBe(true);
    const ailleurs = await exporterRapportSolde(fin, { solde: "01/01/2001" });
    expect(ailleurs.ok ? 0 : ailleurs.statut).toBe(404);
  }, 60_000);

  it("6. LA ROUTE : la détentrice et les Finances l'ouvrent dans l'onglet ; une autre assistante reçoit un refus en français", async () => {
    const appel = async (qui: CurrentUser | null) => {
      ACTOR = qui;
      return rapportDuSolde(new Request(`http://localhost${cheminRapportSolde(soldeId)}`), { params: Promise.resolve({ id: soldeId }) });
    };
    const detentrice = await appel(await caissiere());
    expect(detentrice.status).toBe(200);
    expect(detentrice.headers.get("content-type")).toBe("application/pdf");
    expect(detentrice.headers.get("content-disposition")).toMatch(/^inline/);
    const finance = await appel(await acteur(u.fin!, "FINANCE_BUDGET_MANAGER"));
    expect(finance.status).toBe(200);
    const autre = await appel(await acteur(u.autre!, "DIRECTION_ASSISTANT"));
    expect(autre.status).toBe(403);
    expect(await autre.json()).toEqual({ error: REFUS_RAPPORT_SOLDE });
    expect((await appel(null)).status).toBe(401);
  }, 60_000);
});
