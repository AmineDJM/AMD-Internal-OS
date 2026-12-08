import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import type { EntityType, UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { advanceWorkflow } from "@/lib/actions/workflow-actions";
import { ensureInstance, stepCreate } from "@/lib/workflow/engine";
import { defaultDefinition } from "@/lib/workflow/defaults";
import { closeAdProOtherRequest } from "../actions-autres";
import { updateEvent } from "../actions-evenements";
import { sponsoringAppeal } from "../actions-sponsoring";
import { annulerLesOrdresNonReglesDeLaDemande } from "./annulation-ordres";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UNE DEMANDE QUI MEURT EMPORTE SES ORDRES NON RÉGLÉS (Direction, 08/12/2026 : « yes cancel the unpaid orders too »).
 *
 * Avant : la demande annulée ou refusée laissait ses ordres de dépense au centre de paiement et chez les Finances
 * (payables), et « en circuit » au Budget Marketing. Par les VRAIS points d'entrée : l'annulation d'une « autre »
 * demande, le refus définitif du circuit (un sponsoring d'avant les postes, en appel), l'événement passé à « Annulé » —
 * et, pour la prise en charge d'un congrès (qu'aucun geste n'annule aujourd'hui une fois ses paiements demandés), la
 * porte du module elle-même. Un ordre réglé reste, et l'annulation passe quand même.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

// Un suffixe PAR RUN : un banc à étiquette fixe ne survit pas à un run interrompu (§118.136).
const TAG = "__annulordres__";
const RUN = `${TAG}${Date.now().toString(36)}`;
const DEBUT = new Date(Date.now() - 1_000);

const fd = (champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};

suite("Ad & Pro — une demande annulée ou refusée annule ses ordres non réglés (08/12/2026)", () => {
  const ROLES = { kam: "MEDICAL_DELEGATE", pm: "PRODUCT_MANAGER", dir: "DIRECTION" } as const;
  type Qui = keyof typeof ROLES;
  const u = {} as Record<Qui, string>;
  let definitionSponsoring = "";
  const demandes: string[] = [];

  async function comme(qui: Qui): Promise<void> {
    const id = u[qui];
    const access = await getAccess(id, ROLES[qui] as SessionUser["role"]);
    ACTOR = { id, name: `${RUN}${qui}`, email: `${RUN}${qui}@t.dz`, role: ROLES[qui] as SessionUser["role"], secondaryRole: null, access, mustChangePassword: false } as CurrentUser;
  }
  let n = 0;
  /** Un ordre de dépense de la demande, tel que `createExpenseOrder` le pose (au centre de paiement). */
  const ordre = (d: { status?: "PENDING" | "PAID"; sourceType?: EntityType; sourceId?: string; requestedById?: string }) =>
    prisma.expenseOrder.create({
      data: {
        reference: `OD-${RUN}-${++n}`, label: `${RUN} ordre ${n}`, amount: 10_000, status: d.status ?? "PENDING", centralStatus: "AWAITING",
        sourceType: d.sourceType ?? null, sourceId: d.sourceId ?? null, requestedById: d.requestedById ?? null,
        ...(d.status === "PAID" ? { paidDate: new Date() } : {}),
      },
      select: { id: true, reference: true },
    });
  const statut = async (id: string) => (await prisma.expenseOrder.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
  const poste = (id: string) => prisma.adProItem.findUniqueOrThrow({ where: { id }, select: { expenseOrderId: true, orderStage: true } });
  const autre = async (suffixe: string) => {
    const r = await prisma.adProOtherRequest.create({ data: { reference: `${RUN}${suffixe}`.slice(0, 60), title: `${RUN} ${suffixe}`, status: "APPROVED", requesterId: u.kam }, select: { id: true } });
    demandes.push(r.id);
    return r.id;
  };

  beforeAll(async () => {
    const cles = Object.keys(ROLES) as Qui[];
    const comptes = await Promise.all(cles.map((k) => prisma.user.create({
      data: { name: `${RUN}${k}`, email: `${RUN}${k}@t.dz`, role: ROLES[k] as UserRole, passwordHash: "x" },
    })));
    cles.forEach((k, i) => { u[k] = comptes[i].id; });
    // LE CIRCUIT DU BANC : une copie privée du circuit par défaut — celui de la base partagée peut avoir été retouché.
    const d = defaultDefinition("SPONSORING");
    definitionSponsoring = (await prisma.workflowDefinition.create({
      data: { category: `${RUN}SPONSORING`, name: `${RUN}${d.name}`, steps: { create: d.steps.map(stepCreate) } }, select: { id: true },
    })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    const ordres = (await prisma.expenseOrder.findMany({ where: { reference: { startsWith: `OD-${RUN}` } }, select: { id: true } })).map((o) => o.id);
    const postes = (await prisma.adProItem.findMany({ where: { label: { startsWith: RUN } }, select: { id: true } })).map((p) => p.id);
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: RUN } } }).catch(() => {});
    await prisma.workflowStepEvent.deleteMany({ where: { instance: { entityId: { in: demandes } } } }).catch(() => {});
    await prisma.workflowInstance.deleteMany({ where: { OR: [{ entityId: { in: demandes } }, { definitionId: definitionSponsoring }] } }).catch(() => {});
    await prisma.workflowDefinition.deleteMany({ where: { category: { startsWith: RUN } } }).catch(() => {});
    await prisma.adProOtherRequest.deleteMany({ where: { id: { in: demandes } } }).catch(() => {});
    await prisma.sponsoringRequest.deleteMany({ where: { id: { in: demandes } } }).catch(() => {});
    await prisma.congressInternational.deleteMany({ where: { id: { in: demandes } } }).catch(() => {});
    await prisma.event.deleteMany({ where: { id: { in: demandes } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.comment.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => {});
    // Les notifications de rôle (l'appel) partent à tous les porteurs de la base partagée : retirées par leur lien, bornées à ce run.
    for (const id of demandes) await prisma.notification.deleteMany({ where: { link: { contains: id }, createdAt: { gte: DEBUT } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...demandes, ...ordres, ...postes] } }, { actorId: { in: ids } }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
  }, 60_000);

  it("UNE « AUTRE » ANNULÉE emporte les ordres en attente de ses postes — l'ordre, sa facture, le poste détaché", async () => {
    const id = await autre("A");
    // L'ordre émis pour le poste (la Direction Marketing l'a demandé) et la facture qui l'a fait naître.
    const emis = await ordre({ sourceType: "AD_PRO_OTHER", sourceId: id, requestedById: u.pm });
    await prisma.legalDocument.create({ data: { title: `${RUN} facture du stand`, kind: "INVOICE", expenseOrderId: emis.id } });
    const stand = (await prisma.adProItem.create({
      data: { otherRequestId: id, label: `${RUN} stand`, status: "APPROVED", amountGranted: 10_000, orderStage: "ISSUED", orderRequestedAt: new Date(), orderRequestedById: u.pm, expenseOrderId: emis.id },
    })).id;
    // Un second ordre que SEULE la facture déposée sur un autre poste désigne (envoyée au règlement depuis Legal).
    const parLaFacture = await ordre({ sourceType: "LEGAL_DOCUMENT", requestedById: u.pm });
    const facture = await prisma.legalDocument.create({ data: { title: `${RUN} facture du traiteur`, kind: "INVOICE", expenseOrderId: parLaFacture.id } });
    const traiteur = (await prisma.adProItem.create({ data: { otherRequestId: id, label: `${RUN} traiteur`, status: "APPROVED", amountGranted: 10_000 } })).id;
    await prisma.adProItemPiece.create({ data: { itemId: traiteur, legalDocumentId: facture.id, nature: "FACTURE" } });

    await comme("kam");
    const r = await closeAdProOtherRequest(fd({ id, cancel: "1", note: "Projet abandonné" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(r.ok && r.message).toBe(`Demande annulée — 2 ordres non réglés annulés (${emis.reference}, ${parLaFacture.reference}).`);

    expect((await prisma.adProOtherRequest.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");
    expect(await statut(emis.id), "l'ordre du poste ne se paie plus").toBe("CANCELLED");
    expect(await statut(parLaFacture.id), "l'ordre de la facture du poste non plus").toBe("CANCELLED");
    const factures = await prisma.legalDocument.findMany({ where: { title: { startsWith: `${RUN} facture du` } }, select: { status: true } });
    expect(factures.map((f) => f.status), "les factures qui demandaient ces paiements partent avec eux").toEqual(["CANCELLED", "CANCELLED"]);
    expect(await poste(stand), "le poste revient à l'étape d'avant l'émission (visé)").toEqual({ expenseOrderId: null, orderStage: "DIRECTION_OK" });

    const ligne = await prisma.auditLog.findFirst({ where: { entityType: "AD_PRO_OTHER", entityId: id, summary: { startsWith: "Demande annulée" } }, select: { summary: true } });
    expect(ligne?.summary, "l'audit de l'annulation nomme les ordres").toContain(`2 ordres non réglés annulés (${emis.reference}, ${parLaFacture.reference})`);
    const historique = await prisma.auditLog.findFirst({ where: { entityType: "EXPENSE_ORDER", entityId: emis.id }, select: { summary: true } });
    expect(historique?.summary, "l'historique de l'ordre dit pourquoi").toContain("annulée — Projet abandonné");
    // Qui avait demandé les paiements est prévenu, une fois ; l'auteur de l'annulation, jamais.
    const avis = await prisma.notification.findMany({ where: { userId: u.pm, link: { contains: id } }, select: { title: true, body: true } });
    expect(avis.map((a) => a.title)).toEqual(["Ordres de dépense annulés"]);
    expect(avis[0]?.body).toContain(emis.reference);
    expect(await prisma.notification.count({ where: { userId: u.kam, title: { startsWith: "Ordre" }, link: { contains: id } } })).toBe(0);
  }, 60_000);

  it("UN ORDRE DÉJÀ RÉGLÉ RESTE — et l'annulation passe quand même, en le disant", async () => {
    const id = await autre("B");
    const regle = await ordre({ status: "PAID", sourceType: "AD_PRO_OTHER", sourceId: id, requestedById: u.pm });
    const paye = (await prisma.adProItem.create({
      data: { otherRequestId: id, label: `${RUN} salle payée`, status: "APPROVED", amountGranted: 10_000, orderStage: "ISSUED", orderRequestedById: u.pm, expenseOrderId: regle.id },
    })).id;
    const enAttente = await ordre({ sourceType: "AD_PRO_OTHER", sourceId: id, requestedById: u.pm });
    const sansBc = (await prisma.adProItem.create({
      data: { otherRequestId: id, label: `${RUN} affiches`, status: "APPROVED", amountGranted: 10_000, orderStage: "ISSUED", expenseOrderId: enAttente.id },
    })).id;

    await comme("kam");
    const r = await closeAdProOtherRequest(fd({ id, cancel: "1", note: "Reporté à 2027" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(r.ok && r.message).toBe(`Demande annulée — 1 ordre non réglé annulé (${enAttente.reference}) ; ${regle.reference} déjà réglé reste.`);
    expect((await prisma.adProOtherRequest.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");
    expect(await statut(regle.id), "l'argent est parti : l'ordre réglé ne se défait pas").toBe("PAID");
    expect(await poste(paye), "le poste payé garde son ordre").toEqual({ expenseOrderId: regle.id, orderStage: "ISSUED" });
    expect(await statut(enAttente.id)).toBe("CANCELLED");
    expect(await poste(sansBc), "sans demande de BC, le poste revient à « sans BC »").toEqual({ expenseOrderId: null, orderStage: "NONE" });
  }, 60_000);

  it("LE REFUS DÉFINITIF DU CIRCUIT (un sponsoring d'avant les postes, en appel) annule l'ordre global et celui du poste", async () => {
    const spo = (await prisma.sponsoringRequest.create({
      data: { reference: `${RUN}S`, institution: `${RUN} Association`, type: "Congrès", status: "APPROVED", amountGranted: 50_000, requesterId: u.kam },
      select: { id: true },
    })).id;
    demandes.push(spo);
    const global = await ordre({ sourceType: "SPONSORING", sourceId: spo, requestedById: u.kam });
    await prisma.sponsoringRequest.update({ where: { id: spo }, data: { expenseOrderId: global.id } });
    const duPoste = await ordre({ sourceType: "SPONSORING", sourceId: spo, requestedById: u.pm });
    const stand = (await prisma.adProItem.create({
      data: { sponsoringId: spo, label: `${RUN} stand du sponsoring`, status: "APPROVED", amountGranted: 10_000, orderStage: "ISSUED", orderRequestedAt: new Date(), orderRequestedById: u.pm, expenseOrderId: duPoste.id },
    })).id;
    const inst = await ensureInstance("SPONSORING", spo);
    expect(inst?.status, "PRÉMISSE : l'accord d'avant les postes a un circuit conclu").toBe("APPROVED");
    await prisma.workflowInstance.update({ where: { id: inst!.id }, data: { definitionId: definitionSponsoring } });

    await comme("kam");
    const appel = await sponsoringAppeal(fd({ id: spo, reason: "Le montant ne couvre pas le stand" }));
    expect(appel.ok, appel.ok ? "" : appel.error).toBe(true);
    expect(await statut(global.id), "l'appel n'annule rien : la demande vit encore").toBe("PENDING");

    await comme("pm");
    const r = await advanceWorkflow(fd({ entityType: "SPONSORING", entityId: spo, action: "REJECT", note: "Hors stratégie" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(r.ok && r.message).toBe(`Refus enregistré — 2 ordres non réglés annulés (${global.reference}, ${duPoste.reference}).`);
    expect((await prisma.sponsoringRequest.findUniqueOrThrow({ where: { id: spo } })).status).toBe("REFUSED");
    expect(await statut(global.id)).toBe("CANCELLED");
    expect(await statut(duPoste.id)).toBe("CANCELLED");
    expect(await poste(stand)).toEqual({ expenseOrderId: null, orderStage: "DIRECTION_OK" });
    const refus = await prisma.auditLog.findFirst({ where: { entityType: "SPONSORING", entityId: spo, action: "REFUSE" }, select: { summary: true } });
    expect(refus?.summary).toContain(`2 ordres non réglés annulés (${global.reference}, ${duPoste.reference})`);
    // Le délégué avait demandé l'ordre global : il est prévenu ; la Direction Marketing, qui refuse, ne l'est pas.
    expect((await prisma.notification.findMany({ where: { userId: u.kam, title: "Ordre de dépense annulé", link: { contains: spo } } })).length).toBe(1);
    expect(await prisma.notification.count({ where: { userId: u.pm, title: { startsWith: "Ordre" }, link: { contains: spo } } })).toBe(0);
  }, 90_000);

  it("LA PRISE EN CHARGE D'UN CONGRÈS ANNULÉ : la pièce payée directement et le BC reviennent à « paiement à demander »", async () => {
    const congres = (await prisma.congressInternational.create({
      data: { name: `${RUN} Congrès`, requestStatus: "APPROVED", requesterId: u.kam, usdDzdRate: 240 }, select: { id: true },
    })).id;
    demandes.push(congres);
    const personne = (await prisma.careBeneficiary.create({ data: { congressInternationalId: congres, firstName: "Nora", lastName: `${RUN}Voyageuse`, status: "APPROVED" } })).id;
    const inscription = (await prisma.careCell.create({ data: { beneficiaryId: personne, kind: "SERVICE", serviceKind: "REGISTRATION", label: "Inscription" } })).id;
    const billet = (await prisma.careCell.create({ data: { beneficiaryId: personne, kind: "SERVICE", serviceKind: "TICKET", label: "Billet" } })).id;
    // Le paiement direct d'une pièce (`demanderPaiementPiecePec`) : la pièce et ses cases portent l'ordre.
    const direct = await ordre({ sourceType: "CONGRESS_INTERNATIONAL", sourceId: congres, requestedById: u.pm });
    const piece = (await prisma.careQuote.create({
      data: { congressInternationalId: congres, supplier: `${RUN} Société savante`, amountDzd: 10_000, status: "ACCEPTED", typePiece: "FACTURE", expenseOrderId: direct.id, cells: { create: [{ cellId: inscription }] } },
    })).id;
    await prisma.careCell.update({ where: { id: inscription }, data: { expenseOrderId: direct.id } });
    // Le paiement d'un BC (`demanderPaiementBcPec`) : le BC réservé, sa facture, ses postes achetés.
    const parBc = await ordre({ sourceType: "CONGRESS_INTERNATIONAL", sourceId: congres, requestedById: u.pm });
    const bc = (await prisma.carePecBc.create({
      data: { congressInternationalId: congres, numero: 1, fournisseur: `${RUN} Agence`, paiementDemandeLe: new Date(), paiementDemandeParId: u.pm, expenseOrderId: parBc.id, factureDocumentId: `${RUN}facture` },
    })).id;
    await prisma.careCell.update({ where: { id: billet }, data: { expenseOrderId: parBc.id } });
    await prisma.congressInternational.update({ where: { id: congres }, data: { status: "CANCELLED" } });

    const bilan = await annulerLesOrdresNonReglesDeLaDemande("CONGRESS_INTERNATIONAL", congres, { acteurId: u.dir, motif: "annulée — congrès reporté" });
    expect(bilan).toEqual({ annules: [direct.reference, parBc.reference], restent: [], phrase: `2 ordres non réglés annulés (${direct.reference}, ${parBc.reference}).` });
    expect(await statut(direct.id)).toBe("CANCELLED");
    expect(await statut(parBc.id)).toBe("CANCELLED");
    expect((await prisma.careQuote.findUniqueOrThrow({ where: { id: piece } })).expenseOrderId, "la pièce n'est plus payée").toBeNull();
    const cases = await prisma.careCell.findMany({ where: { id: { in: [inscription, billet] } }, select: { expenseOrderId: true } });
    expect(cases.map((c) => c.expenseOrderId), "ses cases non plus").toEqual([null, null]);
    expect(await prisma.carePecBc.findUniqueOrThrow({ where: { id: bc }, select: { expenseOrderId: true, paiementDemandeLe: true, paiementDemandeParId: true, factureDocumentId: true } }))
      .toEqual({ expenseOrderId: null, paiementDemandeLe: null, paiementDemandeParId: null, factureDocumentId: null });
    // Rejouée, elle n'a plus rien à annuler : rien n'est écrit deux fois.
    expect(await annulerLesOrdresNonReglesDeLaDemande("CONGRESS_INTERNATIONAL", congres, { acteurId: u.dir, motif: "annulée" })).toEqual({ annules: [], restent: [], phrase: null });
  }, 60_000);

  it("UN ÉVÉNEMENT PASSÉ À « ANNULÉ » emporte l'ordre en attente de son poste", async () => {
    const ev = (await prisma.event.create({
      data: { name: `${RUN} Salon`, type: "CONGRESS", scope: "NATIONAL", format: "PRESENTIAL", city: "Alger", startDate: new Date("2026-12-20T09:00:00Z"), requesterId: u.kam, createdById: u.kam },
      select: { id: true },
    })).id;
    demandes.push(ev);
    const emis = await ordre({ sourceType: "EVENT", sourceId: ev, requestedById: u.pm });
    const stand = (await prisma.adProItem.create({
      data: { eventId: ev, label: `${RUN} stand du salon`, status: "APPROVED", amountGranted: 10_000, orderStage: "ISSUED", orderRequestedAt: new Date(), orderRequestedById: u.pm, expenseOrderId: emis.id },
    })).id;

    await comme("dir");
    const r = await updateEvent(fd({
      id: ev, name: `${RUN} Salon`, type: "CONGRESS", scope: "NATIONAL", format: "PRESENTIAL", startDate: "2026-12-20", city: "Alger",
      doctor: `${RUN} Dr`, product: `${RUN} Produit`, status: "CANCELLED",
    }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(r.ok && r.message).toBe(`Événement annulé — 1 ordre non réglé annulé (${emis.reference}).`);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ev } })).status).toBe("CANCELLED");
    expect(await statut(emis.id)).toBe("CANCELLED");
    expect(await poste(stand)).toEqual({ expenseOrderId: null, orderStage: "DIRECTION_OK" });
    expect((await prisma.notification.findMany({ where: { userId: u.pm, title: "Ordre de dépense annulé", link: { contains: ev } } })).length).toBe(1);
  }, 60_000);
});
