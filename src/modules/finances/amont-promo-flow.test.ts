import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTEUR: unknown = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR, getUser: async () => ACTEUR, requireModule: async () => ACTEUR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { phraseEtapeValidee } from "@/lib/promo-material/circuit";
import { contexteDuCentre } from "@/lib/queries/centre-contexte";
import { createExpenseOrder } from "./infra/expense-orders";
import { approbateursEnAmont } from "./infra/approbateurs-amont";
import { decidePayment } from "./actions-centre";
import { REFUS_AUTORISER_SON_APPROBATION, type ContexteDecision } from "./partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * RECETTE 03/12/2026 — MP-2026-014 REJOUÉ : LES ORDRES NÉS DES FACTURES D'UN MATÉRIEL PROMOTIONNEL.
 *
 * En production, OD-2026-061 (702 100 DZD, Atlas Print Services EURL) et OD-2026-062 (440 300 DZD, Numidia Packaging) —
 * nés des factures des BC 068/DG/2026 et 069/DG/2026, source `LEGAL_DOCUMENT` — disaient sous « DÉJÀ VALIDÉ » « Aucune
 * validation en amont connue pour cette origine », alors que le dossier avait été validé par le N+1 (la demande), la
 * Direction Marketing (le choix des lignes, après un renvoi) et le Directeur Général (1 142 400 DZD, au-dessus du seuil).
 * La garde de la séparation des tâches lisait la même chose : le DG qui avait validé le dossier pouvait en autoriser les
 * paiements — la règle (« qui a approuvé la demande en amont n'autorise pas au centre », garde-fous du 24/11/2026) le
 * refuse, comme elle refuse au DG l'ordre d'une demande Ad & Pro dont il a validé le total.
 *
 * Le décor est celui de la production : le journal du dossier tel que `validatePromoStep` l'écrit (sa phrase), le BC et
 * sa facture rattachés au dossier, l'ordre émis comme `demanderPaiementFacturePromo` l'émet. Un témoin — une facture Legal
 * sans dossier — garde son comportement d'avant.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__amontpromo__";
const RUN = `${TAG}${Date.now().toString(36)}`;
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const session = async (id: string, role: string): Promise<SessionUser> =>
  ({ id, name: `${RUN} ${role}`, email: `${RUN}${id}@t.dz`, role, secondaryRole: null, access: await getAccess(id, role as never), mustChangePassword: false }) as unknown as SessionUser;
/** L'heure de la recette (03/12/2026, UTC) — le journal de MP-2026-014, minute par minute. */
const a = (h: number, m: number, s = 0) => new Date(Date.UTC(2026, 11, 3, h, m, s));

suite("RECETTE 03/12 : les approbations d'un matériel promotionnel suivent ses factures au centre de paiement", () => {
  const u: Record<string, string> = {};
  const roles = { demandeur: "MEDICAL_DELEGATE", n1: "NATIONAL_SALES", dm: "PRODUCT_MANAGER", dg: "GENERAL_MANAGER", sa: "SUPER_ADMIN" } as const;
  const nom = (k: keyof typeof roles) => `${RUN} ${k}`;
  let pmId = "", bcId = "", factureId = "", temoinId = "", ordre = "", ordreTemoin = "";
  let separationAvant: boolean | null = null;
  const comme = async (k: keyof typeof roles) => { ACTEUR = await session(u[k], roles[k]); };

  beforeAll(async () => {
    const [comptes, reglages] = await Promise.all([
      Promise.all(Object.entries(roles).map(async ([k, role]) => [k, (await prisma.user.create({
        data: { name: `${RUN} ${k}`, email: `${RUN}${k}@t.dz`, passwordHash: "x", role: role as never }, select: { id: true },
      })).id] as const)),
      prisma.appSetting.findUnique({ where: { id: "global" }, select: { separationTachesPaiement: true } }),
    ]);
    for (const [k, id] of comptes) u[k] = id;
    separationAvant = reglages?.separationTachesPaiement ?? null;
    // La règle telle qu'elle est livrée — et telle qu'elle est en production : la séparation des tâches active.
    await prisma.appSetting.upsert({ where: { id: "global" }, create: { id: "global", separationTachesPaiement: true }, update: { separationTachesPaiement: true } });

    // LE DOSSIER, circuit 2, en exécution : le montant retenu au dernier choix (1 142 400 DZD TTC, au-dessus du seuil du DG).
    pmId = (await prisma.promoMaterial.create({
      data: {
        reference: `${RUN}MP`, title: `${RUN} Brochure A4 et sacs kraft`, circuitVersion: 2, circuitState: "IN_EXECUTION",
        requesterId: u.demandeur, requestValidatorId: u.n1, requestValidation: true, chosenAmount: 1_142_400,
        chosenAgency: "Atlas Print Services EURL, Numidia Packaging & Com SPA",
      },
      select: { id: true },
    })).id;

    // SON JOURNAL, tel que les actions l'écrivent : les validations par la phrase de `validatePromoStep`, et autour d'elles
    // ce qui n'en est pas (le choix enregistré, le renvoi de la Direction Marketing, l'imputation, l'envoi des BC).
    const ligne = (acteur: string, le: Date, summary: string) => ({
      actorId: acteur, action: "UPDATE" as const, module: "Matériel promotionnel", entityType: "PROMO_MATERIAL" as const, entityId: pmId, summary, createdAt: le,
    });
    const fige = (montant: string) => `montant retenu ${montant} DZD TTC — Atlas Print Services EURL, Numidia Packaging & Com SPA`;
    const [bc] = await Promise.all([
      prisma.legalDocument.create({
        data: {
          title: `${RUN} Bon de commande n° 068/DG/2026 — Atlas Print Services EURL`, kind: "PURCHASE_ORDER", reference: `${RUN}068/DG/2026`,
          amount: 702_100, signedAt: a(17, 57, 55), sourceType: "PROMO_MATERIAL", sourceId: pmId, counterparty: "Atlas Print Services EURL",
        },
        select: { id: true },
      }),
      prisma.auditLog.createMany({
        data: [
          ligne(u.n1, a(17, 38, 52), phraseEtapeValidee("REVIEW_REQUEST", "QUOTE_TO_REQUEST", 2)),
          ligne(u.demandeur, a(17, 46, 32), "Choix des lignes : 2 ligne(s) sur 2 devis — 963 900,00 DZD TTC"),
          ligne(u.demandeur, a(17, 46, 33), phraseEtapeValidee("REVIEW_REQUESTER", "REVIEW_MANAGER", 2, fige("963 900,00"))),
          ligne(u.dm, a(17, 47, 6), "Renvoyé pour correction à l'étape « Validation de la Direction Marketing » — Ajoutez la conception chez Atlas Print"),
          ligne(u.demandeur, a(17, 47, 40), phraseEtapeValidee("REVIEW_REQUESTER", "REVIEW_MANAGER", 2, fige("1 142 400,00"))),
          ligne(u.dm, a(17, 48, 16), phraseEtapeValidee("REVIEW_MANAGER", "REVIEW_DG", 2)),
          ligne(u.dm, a(17, 48, 40), `${RUN}MP imputé au budget « Ad & Pro 2026 › Materiel Promotionnel ».`),
          ligne(u.dg, a(17, 49, 12), phraseEtapeValidee("REVIEW_DG", "IN_EXECUTION", 2)),
          ligne(u.demandeur, a(17, 50, 25), "Bons de commande validés par le demandeur et envoyés aux Finances : 068/DG/2026 (Atlas Print Services EURL, 702 100,00 DZD TTC)"),
        ],
      }),
    ]);
    bcId = bc.id;

    // LA FACTURE du BC (rattachée au dossier, découlant du BC), et le TÉMOIN : une facture Legal sans dossier.
    const [facture, temoin] = await Promise.all([
      prisma.legalDocument.create({
        data: {
          title: `${RUN} Facture FA-AP-27-0140 — Atlas Print Services EURL`, kind: "INVOICE", reference: `${RUN}FA-AP-27-0140`, amount: 702_100,
          sourceType: "PROMO_MATERIAL", sourceId: pmId, chainFromId: bcId, counterparty: "Atlas Print Services EURL",
        },
        select: { id: true },
      }),
      prisma.legalDocument.create({ data: { title: `${RUN} Facture sans dossier`, kind: "INVOICE", amount: 52_000, counterparty: `${RUN} Fournisseur` }, select: { id: true } }),
    ]);
    factureId = facture.id;
    temoinId = temoin.id;

    // L'ORDRE, émis comme `demanderPaiementFacturePromo` l'émet : la facture pour source, le demandeur du dossier.
    const [o, t] = await Promise.all([
      createExpenseOrder({
        label: `${RUN} FA-AP-27-0140 — Facture FA-AP-27-0140 — Atlas Print Services EURL`, amount: 702_100, category: "FOURNISSEUR",
        beneficiary: "Atlas Print Services EURL", sourceType: "LEGAL_DOCUMENT", sourceId: factureId, requestedById: u.demandeur,
      }),
      createExpenseOrder({
        label: `${RUN} Facture sans dossier`, amount: 52_000, category: "FOURNISSEUR", beneficiary: `${RUN} Fournisseur`,
        sourceType: "LEGAL_DOCUMENT", sourceId: temoinId, requestedById: u.demandeur,
      }),
    ]);
    ordre = o.id;
    ordreTemoin = t.id;
    await Promise.all([
      prisma.legalDocument.update({ where: { id: factureId }, data: { expenseOrderId: ordre } }),
      prisma.legalDocument.update({ where: { id: temoinId }, data: { expenseOrderId: ordreTemoin } }),
    ]);
  }, 120_000);

  afterAll(async () => {
    ACTEUR = null;
    if (separationAvant !== null) await prisma.appSetting.update({ where: { id: "global" }, data: { separationTachesPaiement: separationAvant } }).catch(() => {});
    const ordres = [ordre, ordreTemoin].filter(Boolean);
    const comptes = Object.values(u);
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } })).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.paymentCentreMessage.deleteMany({ where: { orderId: { in: ordres } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: RUN } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [...ordres, pmId, bcId, factureId, temoinId].filter(Boolean) } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.promoMaterial.deleteMany({ where: { reference: { startsWith: RUN } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: comptes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => {});
  }, 120_000);

  it("PRÉMISSES : les deux ordres attendent le centre, nés d'une facture Legal (`LEGAL_DOCUMENT`)", async () => {
    const lus = await prisma.expenseOrder.findMany({ where: { id: { in: [ordre, ordreTemoin] } }, select: { sourceType: true, centralStatus: true } });
    expect(lus).toHaveLength(2);
    expect(lus.every((o) => o.sourceType === "LEGAL_DOCUMENT" && o.centralStatus === "AWAITING")).toBe(true);
  });

  it("LA LECTURE : la facture se ramène à son dossier — le N+1, la Direction Marketing et le DG ; jamais le demandeur", async () => {
    expect((await approbateursEnAmont({ id: ordre, sourceType: "LEGAL_DOCUMENT", sourceId: factureId })).sort()).toEqual([u.n1, u.dm, u.dg].sort());
    // Le témoin, une facture sans dossier : personne, comme avant.
    expect(await approbateursEnAmont({ id: ordreTemoin, sourceType: "LEGAL_DOCUMENT", sourceId: temoinId })).toEqual([]);
  });

  it("« DÉJÀ VALIDÉ » nomme les validations du dossier — datées, le montant retenu sur celles du choix — et la fiche dit pourquoi le DG n'autorise pas", async () => {
    const fiches = new Map((await contexteDuCentre([ordre, ordreTemoin], await session(u.dg, roles.dg), null)).map((f) => [f.id, f] as const));
    const f = fiches.get(ordre) as ContexteDecision;
    const etape = (e: string) => f.chaine.find((c) => c.etape === e);
    expect(etape("Validation de la demande")).toMatchObject({ etat: "OK", detail: expect.stringMatching(new RegExp(`^${nom("n1")} · 3 déc`)) });
    expect(etape("Validation de la Direction Marketing")?.detail).toMatch(new RegExp(`^${nom("dm")} · 3 déc\\.? · 1\\s142\\s400 DZD$`));
    expect(etape("Validation du Directeur Général")?.detail).toMatch(new RegExp(`^${nom("dg")} · 3 déc\\.? · 1\\s142\\s400 DZD$`));
    // Dans l'ordre où elles ont eu lieu ; le choix du demandeur n'est pas une approbation, il ne se liste pas.
    expect(f.chaine.map((c) => c.etape)).toEqual(["Validation de la demande", "Validation de la Direction Marketing", "Validation du Directeur Général"]);
    expect(f.chaine.some((c) => (c.detail ?? "").includes(nom("demandeur")))).toBe(false);
    // LA GARDE ET LA FICHE DISENT LA MÊME CHOSE, avant le clic.
    expect(f.refusAutoriser).toBe(REFUS_AUTORISER_SON_APPROBATION);
    expect(f.alertes.map((x) => x.titre)).toContain("Approbateur = décideur");

    // Le témoin garde sa fiche d'avant : rien de validé en amont, rien de refusé.
    const t = fiches.get(ordreTemoin) as ContexteDecision;
    expect(t.chaine).toEqual([]);
    expect(t.refusAutoriser).toBeNull();
  });

  it("LA GARDE : le DG qui a validé le dossier n'autorise pas ses paiements ; le Super Admin, si — le témoin, le DG l'autorise", async () => {
    await comme("dg");
    expect(await decidePayment(fd({ id: ordre, decision: "APPROVE" }))).toEqual({ ok: false, error: REFUS_AUTORISER_SON_APPROBATION });
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: ordre }, select: { centralStatus: true } })).centralStatus, "rien n'est écrit").toBe("AWAITING");
    const temoin = await decidePayment(fd({ id: ordreTemoin, decision: "APPROVE" }));
    expect(temoin.ok, temoin.ok ? "" : temoin.error).toBe(true);

    await comme("sa");
    const r = await decidePayment(fd({ id: ordre, decision: "APPROVE" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await prisma.expenseOrder.findUniqueOrThrow({ where: { id: ordre }, select: { centralStatus: true, centralDecidedById: true } }))
      .toEqual({ centralStatus: "APPROVED", centralDecidedById: u.sa });
  });
});
