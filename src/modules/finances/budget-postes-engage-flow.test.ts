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
import { regrouperParDemande } from "@/lib/budget-marketing/demandes-vue";
import { budgetDesPostesAccordes } from "@/modules/ad-pro/partage";
import { decidePayment } from "./actions-centre";
import { settleExpenseOrder } from "./actions-depenses";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * L'ENGAGÉ DES POSTES, DES BC DE PRISE EN CHARGE ET L'ONGLET « DEMANDES AD & PRO » — UN SEUL CALCUL (audit budget, 08/12/2026).
 *
 *   1. l'onglet ne compte « accordé » que pour les postes ACCORDÉS (le « Budget de la demande ») ;
 *   2. les postes d'une AUTRE DEMANDE Ad & Pro se rangent sous elle ;
 *   3. son « engagé » est la part du poste dans l'engagé de l'enveloppe (ordre en révision compris, ordre refusé exclu) ;
 *   4. l'ordre pèse sur SA catégorie quand il en porte une ; sans catégorie, il se règle sur celle de son poste ;
 *   8. une demande annulée libère l'engagement de ses postes ;
 *   9. un BC de prise en charge signé engage ses lignes vivantes jusqu'à son ordre, puis l'ordre seul — jamais les deux.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__budpostes__";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const session = async (id: string, role: string): Promise<SessionUser> =>
  ({ id, name: `${TAG}${role}`, email: `${TAG}${id}@t.dz`, role, secondaryRole: null, access: await getAccess(id, role as never), mustChangePassword: false }) as unknown as SessionUser;

suite("l'engagé des postes et des BC de prise en charge — l'onglet Ad & Pro lit le même calcul", () => {
  const u: Record<string, string> = {};
  const p: Record<string, string> = {};
  const o: Record<string, string> = {};
  let soc = "", env = "", cat = "", cat2 = "", r1 = "", r2 = "", cn = "", bcPec = "";
  const annee = new Date().getUTCFullYear();
  const fin = new Date(Date.UTC(annee, 11, 31, 23, 59, 59));

  async function nettoyer() {
    const societes = (await prisma.company.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((c) => c.id);
    const ordres = await prisma.expenseOrder.findMany({ where: { reference: { startsWith: TAG } }, select: { id: true, transactionId: true } });
    const ids = ordres.map((x) => x.id);
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ids } } }).catch(() => {});
    await prisma.carePecBcLigne.deleteMany({ where: { bc: { fournisseur: { startsWith: TAG } } } }).catch(() => {});
    await prisma.carePecBc.deleteMany({ where: { fournisseur: { startsWith: TAG } } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { label: { startsWith: TAG } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { id: { in: ordres.map((x) => x.transactionId).filter((t): t is string => Boolean(t)) } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await prisma.adProOtherRequest.deleteMany({ where: { reference: { startsWith: TAG } } }).catch(() => {});
    const envs = (await prisma.budgetEnvelope.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } })).map((e) => e.id);
    await prisma.budgetCategoryLine.deleteMany({ where: { envelopeId: { in: envs } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: { in: envs } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: ids } }, { actor: { email: { startsWith: TAG } } }] } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { user: { email: { startsWith: TAG } } } }).catch(() => {});
    await prisma.treasuryAccount.deleteMany({ where: { companyId: { in: societes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } });
    await prisma.company.deleteMany({ where: { id: { in: societes } } }).catch(() => {});
  }

  const poste = async (cle: string, data: { demande: string; status: "APPROVED" | "REJECTED" | "PENDING"; granted?: number; estimated?: number; categorie?: string; impute?: boolean }) => {
    p[cle] = (await prisma.adProItem.create({
      data: {
        otherRequestId: data.demande, label: `${TAG} ${cle}`, status: data.status,
        amountGranted: data.granted ?? null, amountEstimated: data.estimated ?? null,
        budgetCategoryId: data.categorie ?? null, depenseImputeeLe: data.impute ? new Date() : null,
      },
      select: { id: true },
    })).id;
  };
  const bcSigne = async (cle: string, montant: number) => {
    const doc = await prisma.legalDocument.create({ data: { title: `${TAG} BC ${cle}`, kind: "PURCHASE_ORDER", amount: montant, signedAt: new Date() }, select: { id: true } });
    await prisma.adProItemPiece.create({ data: { itemId: p[cle]!, legalDocumentId: doc.id, nature: "BON_DE_COMMANDE" } });
  };
  const ordre = async (cle: string, data: { montant: number; status?: "PENDING" | "REVISION_REQUESTED"; centralStatus?: "AWAITING" | "REFUSED"; categorie?: string | null; sourceType?: "AD_PRO_OTHER" | "CONGRESS_NATIONAL"; sourceId?: string; dePoste?: string }) => {
    o[cle] = (await prisma.expenseOrder.create({
      data: {
        reference: `${TAG}${cle}`, label: `${TAG} ${cle}`, amount: data.montant, category: "AUTRE", beneficiary: `${TAG}Fournisseur`,
        status: data.status ?? "PENDING", centralStatus: data.centralStatus ?? "AWAITING", budgetCategoryId: data.categorie ?? null,
        sourceType: data.sourceType ?? "AD_PRO_OTHER", sourceId: data.sourceId ?? r1, companyId: soc, requiresInvoice: false, justificatifExige: false,
      },
      select: { id: true },
    })).id;
    if (data.dePoste) await prisma.adProItem.update({ where: { id: p[data.dePoste]! }, data: { expenseOrderId: o[cle] } });
  };
  const detailsDe = async (filtre: (d: { ordreId?: string | null; posteId: string | null; sourceType: string | null; sourceId: string | null; nature: string }) => boolean) =>
    (await engagementsDesCategories([cat, cat2], fin)).details.filter(filtre).map((d) => [d.categoryId, d.montant, d.nature]);

  beforeAll(async () => {
    await nettoyer();
    for (const [k, role] of [["dg", "GENERAL_MANAGER"], ["cpt", "FINANCE_BUDGET_MANAGER"]] as const) {
      u[k] = (await prisma.user.create({ data: { name: `${TAG}${k}`, email: `${TAG}${k}@t.dz`, passwordHash: "x", role }, select: { id: true } })).id;
    }
    soc = (await prisma.company.create({ data: { name: `${TAG}Société`, shortName: `${TAG}S` } })).id;
    await prisma.userCompanyAccess.create({ data: { userId: u.cpt!, companyId: soc, canEdit: true } });
    // Une enveloppe Marketing INACTIVE : l'attribution automatique n'y verse pas les ordres sans catégorie des autres bancs.
    env = (await prisma.budgetEnvelope.create({
      data: { name: `${TAG}Marketing`, domaine: "MARKETING", companyId: soc, isActive: false, totalAmount: 5_000_000, periodStart: new Date(Date.UTC(annee, 0, 1)), periodEnd: fin },
      select: { id: true },
    })).id;
    cat = (await prisma.budgetCategoryLine.create({ data: { envelopeId: env, name: `${TAG}Événements`, allocated: 3_000_000 }, select: { id: true } })).id;
    cat2 = (await prisma.budgetCategoryLine.create({ data: { envelopeId: env, name: `${TAG}Sponsoring`, allocated: 2_000_000 }, select: { id: true } })).id;
    r1 = (await prisma.adProOtherRequest.create({ data: { reference: `${TAG}AUT-1`, title: "Journée scientifique", status: "APPROVED", companyId: soc }, select: { id: true } })).id;
    r2 = (await prisma.adProOtherRequest.create({ data: { reference: `${TAG}AUT-2`, title: "Atelier annulé", status: "CANCELLED", companyId: soc }, select: { id: true } })).id;

    await poste("P1", { demande: r1, status: "APPROVED", granted: 100_000, categorie: cat, impute: true });
    await bcSigne("P1", 100_000);
    await poste("P2", { demande: r1, status: "REJECTED", granted: 50_000, categorie: cat });
    await poste("P3", { demande: r1, status: "PENDING", estimated: 70_000, categorie: cat });
    await poste("P4", { demande: r1, status: "APPROVED", granted: 40_000, categorie: cat, impute: true });
    await ordre("O4", { montant: 40_000, status: "REVISION_REQUESTED", categorie: cat, dePoste: "P4" });
    await poste("P5", { demande: r1, status: "APPROVED", granted: 30_000, categorie: cat, impute: true });
    await ordre("O5", { montant: 30_000, centralStatus: "REFUSED", categorie: cat, dePoste: "P5" });
    await poste("P6", { demande: r2, status: "APPROVED", granted: 60_000, categorie: cat, impute: true });
    await bcSigne("P6", 60_000);
    // P7 : son budget a changé sur la fiche, son ordre est resté sur l'autre ligne ; P8 : un ordre sans catégorie.
    await poste("P7", { demande: r1, status: "APPROVED", granted: 25_000, categorie: cat, impute: true });
    await ordre("O7", { montant: 25_000, categorie: cat2, dePoste: "P7" });
    await poste("P8", { demande: r1, status: "APPROVED", granted: 12_000, categorie: cat, impute: true });
    await ordre("O8", { montant: 12_000, categorie: null, dePoste: "P8" });

    // La prise en charge : un BC signé de trois lignes (une dans le BC, une achetée moins cher, une barrée).
    cn = (await prisma.congressNational.create({ data: { name: `${TAG}Congrès`, status: "VALIDATED", companyId: soc }, select: { id: true } })).id;
    const benef = await prisma.careBeneficiary.create({ data: { congressNationalId: cn, lastName: `${TAG}Dr` }, select: { id: true } });
    const cellules = await Promise.all(([["billet", "TICKET"], ["hôtel", "HOTEL"], ["dîner", "CATERING"]] as const).map(([l, serviceKind]) =>
      prisma.careCell.create({ data: { beneficiaryId: benef.id, kind: "SERVICE", serviceKind, label: `${TAG}${l}` }, select: { id: true } })));
    const docPec = await prisma.legalDocument.create({ data: { title: `${TAG} BC PEC`, kind: "PURCHASE_ORDER", amount: 40_000, signedAt: new Date() }, select: { id: true } });
    bcPec = (await prisma.carePecBc.create({
      data: {
        congressNationalId: cn, numero: 1, legalDocumentId: docPec.id, fournisseur: `${TAG}Agence`, budgetCategoryId: cat2,
        lignes: { create: [
          { cellId: cellules[0]!.id, libelle: "Billet", montantDzd: 20_000, statut: "ACTIVE" },
          { cellId: cellules[1]!.id, libelle: "Hôtel", montantDzd: 15_000, montantAchatDzd: 14_000, statut: "ACHETEE" },
          { cellId: cellules[2]!.id, libelle: "Dîner", montantDzd: 5_000, statut: "RETIREE_AVANT_ACHAT" },
        ] },
      },
      select: { id: true },
    })).id;
  }, 90_000);

  afterAll(nettoyer, 90_000);

  it("l'onglet « Demandes Ad & Pro » : accordé = postes accordés, la demande « autre » porte ses postes, l'engagé est celui de l'enveloppe", async () => {
    const lignes = await demandesAdProDeLEnveloppe([{ id: cat, name: "Événements" }, { id: cat2, name: "Sponsoring" }], fin);
    const ligne = (cle: string) => lignes.find((l) => l.id === p[cle]);
    // 2. Sous sa demande, pas en ligne orpheline.
    expect(ligne("P1")).toMatchObject({ cleDemande: `AD_PRO_OTHER:${r1}`, nature: "Autre demande Ad & Pro", accorde: 100_000, engage: 100_000 });
    // 1. Refusé, soumis : listés avec leur statut, sans peser.
    expect([ligne("P2")?.accorde, ligne("P3")?.accorde]).toEqual([0, 0]);
    // 3. L'ordre en révision engage ; l'ordre refusé au centre n'engage plus ; 4. l'ordre porte sa propre catégorie.
    expect([ligne("P4")?.engage, ligne("P5")?.engage, ligne("P7")?.engage, ligne("P8")?.engage]).toEqual([40_000, 0, 25_000, 12_000]);
    // 8. La demande annulée : son poste accordé, imputé, BC signé, n'engage plus rien.
    expect(ligne("P6")?.engage).toBe(0);

    // La demande : son accordé est le « Budget de la demande » de la fiche…
    const demande = regrouperParDemande(lignes).find((d) => d.cle === `AD_PRO_OTHER:${r1}`)!;
    const postesR1 = await prisma.adProItem.findMany({ where: { otherRequestId: r1 }, select: { status: true, amountGranted: true } });
    expect(demande.accorde).toBe(budgetDesPostesAccordes(postesR1.map((x) => ({ status: x.status, amountGranted: x.amountGranted == null ? null : Number(x.amountGranted) }))).total);
    expect(demande.accorde).toBe(207_000);
    // …et son engagé, la part de ses postes dans l'engagé de l'enveloppe.
    const engage = await engagementsDesCategories([cat, cat2], fin);
    const desPostes = engage.details.filter((d) => d.posteId && Object.values(p).includes(d.posteId)).reduce((a, d) => a + d.montant, 0);
    expect(demande.engage).toBe(desPostes);
    expect(demande.engage).toBe(177_000);
  });

  it("4. l'ordre s'engage sur SA catégorie ; 8. la dépense du poste d'une demande annulée se lit « Annulée »", async () => {
    expect(await detailsDe((d) => d.ordreId === o.O7)).toEqual([[cat2, 25_000, "EN_CIRCUIT"]]);
    expect(await detailsDe((d) => d.ordreId === o.O8)).toEqual([[cat, 12_000, "EN_CIRCUIT"]]);
    const p6 = await prisma.adProItem.findUniqueOrThrow({ where: { id: p.P6! }, select: { id: true, status: true, expenseOrderId: true, amountGranted: true, budgetCategoryId: true, montantPayeHistorique: true, depenseImputeeLe: true, depenseAnnuleeLe: true } });
    expect((await depensesDesPostes([p6])).get(p6.id)?.depense).toMatchObject({ etat: "ANNULEE", engage: 0 });
  });

  it("4. sans catégorie, l'ordre d'un poste se règle sur la catégorie du poste — celle de son engagé", async () => {
    ACTEUR = await session(u.dg!, "GENERAL_MANAGER");
    const d = await decidePayment(fd({ id: o.O8!, decision: "APPROVE" }));
    expect(d.ok, d.error).toBe(true);
    ACTEUR = await session(u.cpt!, "FINANCE_BUDGET_MANAGER");
    const s = await settleExpenseOrder(fd({ id: o.O8! }));
    expect(s.ok, s.ok ? undefined : s.error).toBe(true);
    const regle = await prisma.expenseOrder.findUniqueOrThrow({ where: { id: o.O8! }, select: { status: true, transactionId: true } });
    const ecriture = await prisma.financeTransaction.findUniqueOrThrow({ where: { id: regle.transactionId! } });
    expect([regle.status, ecriture.budgetCategoryId, Number(ecriture.amount)]).toEqual(["PAID", cat, 12_000]);
    // Payé : il n'est plus engagé.
    expect(await detailsDe((x) => x.ordreId === o.O8)).toEqual([]);
  });

  it("9. le BC de prise en charge signé engage ses lignes vivantes, puis son ordre seul — jamais les deux", async () => {
    const duBc = (x: { sourceType: string | null; sourceId: string | null; nature: string }) => x.sourceType === "CONGRESS_NATIONAL" && x.sourceId === cn && x.nature === "ENGAGE";
    // Dans le BC (20 000) + acheté (14 000, le prix de l'achat) ; la ligne barrée ne compte pas.
    expect(await detailsDe(duBc)).toEqual([[cat2, 34_000, "ENGAGE"]]);

    await ordre("OPEC", { montant: 34_000, categorie: cat2, sourceType: "CONGRESS_NATIONAL", sourceId: cn });
    await prisma.carePecBc.update({ where: { id: bcPec }, data: { expenseOrderId: o.OPEC, paiementDemandeLe: new Date() } });
    expect(await detailsDe(duBc)).toEqual([]);
    expect(await detailsDe((x) => x.ordreId === o.OPEC)).toEqual([[cat2, 34_000, "EN_CIRCUIT"]]);

    // Refusé au centre, l'ordre ne paiera pas : le BC signé engage de nouveau.
    await prisma.expenseOrder.update({ where: { id: o.OPEC! }, data: { centralStatus: "REFUSED" } });
    expect(await detailsDe((x) => x.ordreId === o.OPEC)).toEqual([]);
    expect(await detailsDe(duBc)).toEqual([[cat2, 34_000, "ENGAGE"]]);

    // La prise en charge annulée : plus rien.
    await prisma.congressNational.update({ where: { id: cn }, data: { status: "CANCELLED" } });
    expect(await detailsDe(duBc)).toEqual([]);
  });
});
