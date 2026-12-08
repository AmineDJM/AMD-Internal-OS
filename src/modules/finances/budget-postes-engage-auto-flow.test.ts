import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTEUR: unknown = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR, getUser: async () => ACTEUR, requireModule: async () => ACTEUR,
}));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { depensesDesPostes, engagementsDesCategories } from "@/lib/queries/budget-sources";
import { demandesAdProDeLEnveloppe } from "@/lib/queries/budget-marketing";
import { getBudgetOverview } from "@/lib/queries/budget";
import { depensesPostesMarketing } from "@/lib/queries/budget-marketing-depenses";
import { consommerDepensePoste, imputerDepensePoste } from "@/lib/actions/budget-depense-poste-actions";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UN POSTE ACCORDÉ DONT LE BUDGET EST CHOISI EST ENGAGÉ D'OFFICE — plus de clic « Imputer » (Direction, 08/12/2026 :
 * « yes make it engaged automatically »). Le même calcul que les tuiles (`engagementsDesCategories`) :
 *
 *   1. accordé + budget choisi, sans imputation → engagé à son montant ACCORDÉ ; ses BC tous signés → leur somme ;
 *   2. le budget choisi AVANT l'accord → engagé à l'accord ;
 *   3. le montant accordé corrigé → l'engagé suit ;
 *   4. refusé, rendu pour révision → plus engagé ;
 *   5. le paiement demandé puis réglé → l'ordre prend le relais, UNE fois (jamais l'engagé du poste en plus) ;
 *   6. accordé SANS budget → « À imputer » dans Budget Marketing, n'engage rien ; rangé, il se lit
 *      « Engagée (budget choisi sur la fiche) », n'est plus « à imputer », et se consomme sans imputation.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__budengauto__";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const session = async (id: string, role: string): Promise<SessionUser> =>
  ({ id, name: `${TAG}${role}`, email: `${TAG}${id}@t.dz`, role, secondaryRole: null, access: await getAccess(id, role as never), mustChangePassword: false }) as unknown as SessionUser;

suite("l'engagé d'office d'un poste accordé dont le budget est choisi — sans « Imputer »", () => {
  const p: Record<string, string> = {};
  const bc: Record<string, string> = {};
  let soc = "", env = "", cat = "", r1 = "", pm = "", ordreA = "";
  const annee = new Date().getUTCFullYear();
  const fin = new Date(Date.UTC(annee, 11, 31, 23, 59, 59));

  async function nettoyer() {
    const societes = (await prisma.company.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((c) => c.id);
    const ordres = await prisma.expenseOrder.findMany({ where: { OR: [{ reference: { startsWith: TAG } }, { label: { startsWith: TAG } }] }, select: { id: true, transactionId: true } });
    const ids = ordres.map((x) => x.id);
    const postes = (await prisma.adProItem.findMany({ where: { label: { startsWith: TAG } }, select: { id: true } })).map((x) => x.id);
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {});
    await prisma.adProItem.updateMany({ where: { id: { in: postes } }, data: { expenseOrderId: null } }).catch(() => {});
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    const dossiers = await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ids } }, select: { id: true } }).catch(() => []);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers.map((d) => d.id) } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers.map((d) => d.id) } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { id: { in: ordres.map((x) => x.transactionId).filter((t): t is string => Boolean(t)) } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: { in: (await prisma.adProOtherRequest.findMany({ where: { reference: { startsWith: TAG } }, select: { id: true } })).map((r) => r.id) } } }).catch(() => {});
    await prisma.adProOtherRequest.deleteMany({ where: { reference: { startsWith: TAG } } }).catch(() => {});
    const envs = (await prisma.budgetEnvelope.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((e) => e.id);
    await prisma.budgetCategoryLine.deleteMany({ where: { envelopeId: { in: envs } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: { in: envs } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...ids, ...postes] } }, { actor: { email: { startsWith: TAG } } }] } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { user: { email: { startsWith: TAG } } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } });
    await prisma.company.deleteMany({ where: { id: { in: societes } } }).catch(() => {});
  }

  const poste = async (cle: string, data: { status: "APPROVED" | "PENDING"; granted?: number; estimated?: number; categorie?: string | null }) => {
    p[cle] = (await prisma.adProItem.create({
      data: {
        otherRequestId: r1, label: `${TAG} ${cle}`, status: data.status, kind: "STAND", supplier: `${TAG}Fournisseur`,
        amountGranted: data.granted ?? null, amountEstimated: data.estimated ?? null, budgetCategoryId: data.categorie ?? null,
      },
      select: { id: true },
    })).id;
  };
  const bonDeCommande = async (cle: string, montant: number, signe: boolean) => {
    const doc = await prisma.legalDocument.create({ data: { title: `${TAG} BC ${cle}`, kind: "PURCHASE_ORDER", amount: montant, signedAt: signe ? new Date() : null }, select: { id: true } });
    await prisma.adProItemPiece.create({ data: { itemId: p[cle]!, legalDocumentId: doc.id, nature: "BON_DE_COMMANDE" } });
    bc[cle] = doc.id;
  };
  /** Ce que le poste pèse dans l'engagé de l'enveloppe — le calcul des tuiles, détail par détail. */
  const engageDu = async (cle: string) =>
    (await engagementsDesCategories([cat], fin)).details.filter((d) => d.posteId === p[cle]).map((d) => [d.categoryId, d.montant, d.nature]);
  const depenseDu = async (cle: string) => {
    const lu = await prisma.adProItem.findUniqueOrThrow({
      where: { id: p[cle]! },
      select: { id: true, status: true, expenseOrderId: true, amountGranted: true, budgetCategoryId: true, montantPayeHistorique: true, depenseImputeeLe: true, depenseAnnuleeLe: true },
    });
    return (await depensesDesPostes([lu])).get(lu.id)!.depense;
  };
  const lignesDuBudget = async () => {
    const ov = await getBudgetOverview(ACTEUR as SessionUser, env, null, null, { portee: "MARKETING" });
    expect(ov, "l'enveloppe se lit dans Budget Marketing").not.toBeNull();
    return (await depensesPostesMarketing(ACTEUR as SessionUser, ov!)).donnees.lignes;
  };

  beforeAll(async () => {
    await nettoyer();
    pm = (await prisma.user.create({ data: { name: `${TAG}pm`, email: `${TAG}pm@t.dz`, passwordHash: "x", role: "PRODUCT_MANAGER" }, select: { id: true } })).id;
    soc = (await prisma.company.create({ data: { name: `${TAG}Société`, shortName: `${TAG}S` } })).id;
    // Une enveloppe Marketing INACTIVE : l'attribution automatique n'y verse pas les ordres sans catégorie des autres bancs.
    env = (await prisma.budgetEnvelope.create({
      data: {
        name: `${TAG}Marketing`, domaine: "MARKETING", isActive: false, totalAmount: 5_000_000, accessUserIds: [pm],
        periodStart: new Date(Date.UTC(annee, 0, 1)), periodEnd: fin,
      },
      select: { id: true },
    })).id;
    cat = (await prisma.budgetCategoryLine.create({ data: { envelopeId: env, name: `${TAG}Événements`, allocated: 3_000_000 }, select: { id: true } })).id;
    r1 = (await prisma.adProOtherRequest.create({ data: { reference: `${TAG}AUT-1`, title: "Journée scientifique", status: "APPROVED", companyId: soc }, select: { id: true } })).id;
    // La porte du DG sur le total, validée : « Consommer » demande le paiement, comme depuis la fiche (ADPRO-02).
    await prisma.adProPorteDg.create({ data: { entityType: "AD_PRO_OTHER", entityId: r1, statut: "VALIDEE", montant: 1_000_000, decideLe: new Date() } });
  }, 90_000);

  afterAll(async () => { ACTEUR = null; await nettoyer(); }, 90_000);

  it("1. accordé + budget choisi, SANS imputation → engagé à son montant accordé ; ses BC tous signés → leur somme", async () => {
    await poste("A", { status: "APPROVED", granted: 100_000, categorie: cat });
    expect(await engageDu("A"), "sans BC : le montant accordé").toEqual([[cat, 100_000, "ENGAGE"]]);
    await bonDeCommande("A", 90_000, false);
    expect(await engageDu("A"), "BC pas encore signé : toujours l'accordé").toEqual([[cat, 100_000, "ENGAGE"]]);
    expect(await depenseDu("A")).toMatchObject({ etat: "ENGAGEE", budgetDeLaFiche: true, engage: 100_000 });
    await prisma.legalDocument.update({ where: { id: bc.A! }, data: { signedAt: new Date() } });
    expect(await engageDu("A"), "BC signé : ce qui est promis au fournisseur").toEqual([[cat, 90_000, "ENGAGE"]]);
    expect((await prisma.adProItem.findUniqueOrThrow({ where: { id: p.A! } })).depenseImputeeLe, "aucun geste, aucune écriture").toBeNull();
  });

  it("2. le budget choisi AVANT l'accord → engagé à l'accord ; 3. le montant accordé corrigé → l'engagé suit ; 4. refusé ou rendu → plus rien", async () => {
    await poste("B", { status: "PENDING", estimated: 50_000, categorie: cat });
    expect(await engageDu("B"), "soumis : rien").toEqual([]);
    await prisma.adProItem.update({ where: { id: p.B! }, data: { status: "APPROVED", amountGranted: 60_000 } });
    expect(await engageDu("B"), "accordé, déjà rangé").toEqual([[cat, 60_000, "ENGAGE"]]);
    await prisma.adProItem.update({ where: { id: p.B! }, data: { amountGranted: 75_000 } });
    expect(await engageDu("B"), "la correction des lignes fait suivre l'engagé").toEqual([[cat, 75_000, "ENGAGE"]]);
    // L'onglet « Demandes Ad & Pro » lit la même part.
    const lignes = await demandesAdProDeLEnveloppe([{ id: cat, name: "Événements" }], fin);
    expect(lignes.find((l) => l.id === p.B)).toMatchObject({ accorde: 75_000, engage: 75_000 });

    await prisma.adProItem.update({ where: { id: p.B! }, data: { status: "REJECTED" } });
    expect(await engageDu("B"), "refusé").toEqual([]);
    await prisma.adProItem.update({ where: { id: p.B! }, data: { status: "PENDING", amountGranted: null } });
    expect(await engageDu("B"), "rendu pour révision").toEqual([]);
    expect((await depenseDu("B")).etat).toBeNull();
  });

  it("5. le paiement demandé puis réglé : l'ordre prend le relais, UNE fois — jamais l'engagé du poste en plus", async () => {
    ordreA = (await prisma.expenseOrder.create({
      data: {
        reference: `${TAG}OD-A`, label: `${TAG} paiement A`, amount: 90_000, category: "AUTRE", beneficiary: `${TAG}Fournisseur`,
        status: "PENDING", centralStatus: "AWAITING", budgetCategoryId: null, sourceType: "AD_PRO_OTHER", sourceId: r1, companyId: soc,
        requiresInvoice: false, justificatifExige: false,
      },
      select: { id: true },
    })).id;
    await prisma.adProItem.update({ where: { id: p.A! }, data: { expenseOrderId: ordreA, orderStage: "ISSUED" } });
    expect(await engageDu("A"), "l'ordre seul, sur la catégorie du poste").toEqual([[cat, 90_000, "EN_CIRCUIT"]]);
    const tous = (await engagementsDesCategories([cat], fin)).details.filter((d) => d.ordreId === ordreA || d.posteId === p.A);
    expect(tous.reduce((a, d) => a + d.montant, 0), "90 000, pas 180 000").toBe(90_000);

    await prisma.expenseOrder.update({ where: { id: ordreA }, data: { status: "PAID", paidDate: new Date() } });
    expect(await engageDu("A"), "réglé : plus rien d'engagé").toEqual([]);
    expect(await depenseDu("A")).toMatchObject({ etat: "PAYEE", engage: 0, paye: 90_000 });
  });

  it("6. Budget Marketing : accordé SANS budget → « À imputer », rien d'engagé ; rangé sur la fiche → « Engagée (budget choisi sur la fiche) », consommable sans imputation", async () => {
    ACTEUR = await session(pm, "PRODUCT_MANAGER");
    await poste("C", { status: "APPROVED", granted: 30_000, categorie: null });
    await bonDeCommande("C", 30_000, true);
    await poste("D", { status: "APPROVED", granted: 45_000, categorie: cat });
    await bonDeCommande("D", 45_000, true);
    await poste("E", { status: "APPROVED", granted: 20_000, categorie: cat });
    await bonDeCommande("E", 20_000, false);

    expect(await depenseDu("C")).toMatchObject({ etat: "A_IMPUTER", engage: 0 });
    expect(await engageDu("C")).toEqual([]);
    const lignes = await lignesDuBudget();
    const ligne = (cle: string) => lignes.find((l) => l.id === p[cle]);
    expect(ligne("C"), "sans budget : à imputer").toMatchObject({ etat: "A_IMPUTER", categorieId: null });
    expect(ligne("D"), "rangé sur la fiche : engagé, plus à imputer").toMatchObject({ etat: "ENGAGEE", budgetDeLaFiche: true, montantEngage: 45_000, categorieId: cat, bcsASigner: false });
    expect(ligne("E"), "rangé, BC à signer : engagé à l'accordé").toMatchObject({ etat: "ENGAGEE", budgetDeLaFiche: true, montantEngage: 20_000, bcsASigner: true });
    expect(lignes.filter((l) => l.etat === "A_IMPUTER" && [p.A, p.D, p.E].includes(l.id)), "aucun poste rangé n'est « à imputer »").toEqual([]);

    // « Imputer » un poste déjà rangé est refusé : il est déjà engagé.
    expect((await imputerDepensePoste(fd({ id: p.D!, categorieId: cat }))).ok).toBe(false);
    // Le BC pas signé : la dépense, engagée, ne se consomme pas encore.
    const attente = await consommerDepensePoste(fd({ id: p.E!, montant: "20000" }));
    expect(attente.ok).toBe(false);
    expect(attente.error).toMatch(/pas tous signés/);
    // Engagée d'office, BC signé : elle se consomme sans imputation — l'ordre prend le relais de l'engagé.
    const r = await consommerDepensePoste(fd({ id: p.D!, montant: "45000" }));
    expect(r.ok, r.error).toBe(true);
    expect(await engageDu("D")).toEqual([[cat, 45_000, "EN_CIRCUIT"]]);
    expect((await lignesDuBudget()).find((l) => l.id === p.D)).toMatchObject({ etat: "CONSOMMEE", consomme: 45_000 });
  });
});
