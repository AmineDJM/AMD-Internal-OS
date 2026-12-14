import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { createCongressRequest } from "./actions-congres";
import { addCareBeneficiary, decideCareBeneficiary, marquerPriseEnChargeRealisee, sendCareToFinance } from "./actions-prise-en-charge";
import { ENVOI_FINANCES_CHAMP, envoiAuxFinances } from "./infra/prise-en-charge/realisation";
import { faitsDuDossierDetaille } from "./infra/prise-en-charge/dossier-detaille";
import { peutMarquerRealisee } from "./domaine/prise-en-charge/fiches";
import { dossierDetaille, REFUS_TABLEAU_VIDE } from "./domaine/prise-en-charge/dossier-detaille";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « RÉALISÉ » N'EST PLUS POSÉ PAR L'IMPORT SEUL (Direction, 27/10).
 *
 * `COMPLETED` n'avait aucun geste : seul l'import historique l'écrivait. « Marquer réalisée » le pose — le
 * demandeur ou la Direction Marketing, avec trace d'audit. Par les VRAIES actions.
 *
 * SOLDÉE, SELON SON CIRCUIT (Direction, 06/12/2026) : un dossier détaillé (circuit d'avant) se marque réalisé APRÈS
 * l'envoi aux Finances, comme avant ; une prise en charge en postes, quand CHAQUE poste est réglé — payé ou refusé.
 * LE TABLEAU (Direction, 14/12/2026) : quand il répond — pour quiconque voit la fiche —, il décide seul : chaque case payée
 * ou refusée, chaque poste réglé (`tableau-pec-realisee-flow.test.ts`). Un envoi aux Finances déjà tracé suffit toujours.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__pecrealisee__${Date.now()}`;

async function actorFor(id: string, role: UserRole): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, secondaryRole: null, access, mustChangePassword: false };
}
const fdOf = (o: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, v);
  return fd;
};

describe("peutMarquerRealisee — la règle pure", () => {
  it("le demandeur, la Direction Marketing (rôle principal ou secondaire), le Super Admin — personne d'autre", () => {
    expect(peutMarquerRealisee({ id: "a", roles: ["MEDICAL_DELEGATE"] }, { requesterId: "a" })).toBe(true);
    expect(peutMarquerRealisee({ id: "b", roles: ["COORDINATOR", "PRODUCT_MANAGER"] }, { requesterId: "a" })).toBe(true);
    expect(peutMarquerRealisee({ id: "c", roles: ["SUPER_ADMIN"] }, { requesterId: "a" })).toBe(true);
    expect(peutMarquerRealisee({ id: "d", roles: ["DIRECTION_ASSISTANT"] }, { requesterId: "a" })).toBe(false);
    expect(peutMarquerRealisee({ id: "d", roles: ["COORDINATOR"] }, { requesterId: null })).toBe(false);
  });
});

suite("Prise en charge, dossier détaillé (circuit d'avant) — « Marquer réalisée » après l'envoi aux Finances", () => {
  let pmId = "", saId = "", horsId = "", natId = "";
  let PM: CurrentUser, SA: CurrentUser, HORS: CurrentUser;

  beforeAll(async () => {
    const mk = (n: string, role: UserRole) =>
      prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    const [pm, sa, hors] = await Promise.all([mk("dm", "PRODUCT_MANAGER"), mk("sa", "SUPER_ADMIN"), mk("hors", "COORDINATOR")]);
    pmId = pm.id; saId = sa.id; horsId = hors.id;
    PM = await actorFor(pmId, "PRODUCT_MANAGER");
    SA = await actorFor(saId, "SUPER_ADMIN");
    HORS = await actorFor(horsId, "COORDINATOR");

    ACTOR = PM;
    const nat = await createCongressRequest(undefined, fdOf({ type: "NATIONAL", name: `${TAG}Nat`, date: "2026-11-10", endDate: "2026-11-11" }));
    expect(nat.ok, nat.ok ? "" : nat.error).toBe(true);
    natId = nat.ok ? nat.id! : "";
    const pers = await addCareBeneficiary(undefined, fdOf({ scope: "NATIONAL", requestId: natId, lastName: `${TAG}Orateur` }));
    expect(pers.ok, pers.ok ? "" : pers.error).toBe(true);
    ACTOR = SA;
    const dec = await decideCareBeneficiary(undefined, fdOf({ id: pers.id!, decision: "APPROVED" }));
    expect(dec.ok, dec.ok ? "" : dec.error).toBe(true);
    // UN DOSSIER DÉTAILLÉ (DÉCOR) : une prestation chiffrée sur la fiche du professionnel — la prise en charge a commencé
    // dans le circuit d'avant, et c'est lui que « Transmettre aux Finances » solde (Direction, 06/12/2026).
    await prisma.careCell.create({ data: { beneficiaryId: pers.id!, kind: "SERVICE", serviceKind: "HOTEL", label: `${TAG}Hôtel`, amountDzd: 30_000 } });
    expect(dossierDetaille(await faitsDuDossierDetaille("NATIONAL", natId)), "PRÉMISSE : le dossier détaillé est actif").toBe(true);
    // Le dossier est COMPLET (tout est réglé) et la Direction a validé l'événement.
    await prisma.careCell.updateMany({ where: { beneficiary: { congressNationalId: natId } }, data: { status: "SETTLED" } });
    await prisma.congressNational.update({ where: { id: natId }, data: { requestStatus: "APPROVED" } });
  }, 60_000);

  afterAll(async () => {
    const sujets = (await prisma.congressNational.findMany({ where: { id: natId }, select: { careReservationDossierId: true } }).catch(() => []))
      .map((s) => s.careReservationDossierId).filter((v): v is string => Boolean(v));
    await prisma.careQuote.deleteMany({ where: { congressNationalId: natId } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: natId } }).catch(() => {});
    await prisma.dossier.deleteMany({ where: { id: { in: sujets } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ user: { email: { startsWith: TAG } } }, { body: { contains: TAG } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: [pmId, saId, horsId] } }, { entityId: natId }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
    ACTOR = null;
  });

  // LE TABLEAU (Direction, 14/12/2026) : la fiche le montre, et « Transmettre aux Finances » n'y est plus — sans envoi, la
  // prise en charge se juge sur ses cases. « Validé » du circuit d'avant (SETTLED) n'est ni payé ni refusé : la case attend.
  it("NON ENVOYÉE aux Finances : le demandeur est refusé tant qu'une case du tableau attend — le refus la nomme ; le statut ne bouge pas", async () => {
    expect(await envoiAuxFinances("NATIONAL", natId)).toBeNull();
    ACTOR = PM;
    const r = await marquerPriseEnChargeRealisee(undefined, fdOf({ scope: "NATIONAL", requestId: natId }));
    expect(r.ok === false && r.error).toBe(`Tout n'est pas réglé — « ${TAG}Hôtel » (${TAG}Orateur, à valider) : une prise en charge se marque réalisée quand chaque case du tableau est payée ou refusée.`);
    const d = await prisma.congressNational.findUniqueOrThrow({ where: { id: natId }, select: { requestStatus: true } });
    expect(d.requestStatus).toBe("APPROVED");
  });

  it("l'envoi aux Finances laisse sa trace relisible — deux clics simultanés n'envoient qu'une fois (recette 03/12/2026)", async () => {
    ACTOR = SA;
    const [a, b] = await Promise.all([
      sendCareToFinance(undefined, fdOf({ scope: "NATIONAL", requestId: natId })),
      sendCareToFinance(undefined, fdOf({ scope: "NATIONAL", requestId: natId })),
    ]);
    expect([a, b].filter((r) => r.ok), JSON.stringify([a, b])).toHaveLength(1);
    expect(await envoiAuxFinances("NATIONAL", natId)).toBeInstanceOf(Date);
  });

  // RECETTE 03/12/2026 — « Transmettre aux Finances » restait cliquable après l'envoi : chaque clic prévenait les Finances.
  it("UNE SEULE FOIS : un second envoi — fût-ce deux clics simultanés — est refusé, sans nouvelle trace ni nouvel avis", async () => {
    ACTOR = SA;
    const avis = () => prisma.notification.count({ where: { title: "Prise en charge transmise aux Finances", body: { contains: TAG } } });
    const avant = await avis();
    const [a, b] = await Promise.all([
      sendCareToFinance(undefined, fdOf({ scope: "NATIONAL", requestId: natId })),
      sendCareToFinance(undefined, fdOf({ scope: "NATIONAL", requestId: natId })),
    ]);
    for (const r of [a, b]) expect(r.ok === false && r.error).toMatch(/^Ce dossier est déjà transmis aux Finances \(le .+\) : les Finances sont prévenues, rien n'est renvoyé\.$/);
    expect(await prisma.auditLog.count({ where: { entityId: natId, field: ENVOI_FINANCES_CHAMP } }), "une seule trace d'envoi").toBe(1);
    expect(await avis(), "le demandeur n'est pas prévenu une seconde fois").toBe(avant);
  });

  it("une personne étrangère au circuit est refusée, même après l'envoi", async () => {
    ACTOR = HORS;
    const r = await marquerPriseEnChargeRealisee(undefined, fdOf({ scope: "NATIONAL", requestId: natId }));
    expect(r.ok === false && r.error).toMatch(/demandeur ou la Direction Marketing/);
  });

  it("ENVOYÉE : le demandeur la marque réalisée → COMPLETED, avec trace d'audit ; un second clic est refusé", async () => {
    ACTOR = PM;
    const r = await marquerPriseEnChargeRealisee(undefined, fdOf({ scope: "NATIONAL", requestId: natId }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const d = await prisma.congressNational.findUniqueOrThrow({ where: { id: natId }, select: { requestStatus: true, status: true } });
    expect(d.requestStatus).toBe("COMPLETED");
    expect(d.status).toBe("COMPLETED");
    const trace = await prisma.auditLog.findFirst({ where: { entityId: natId, field: "requestStatus", newValue: "COMPLETED" }, select: { actorId: true, oldValue: true } });
    expect(trace).toEqual({ actorId: pmId, oldValue: "APPROVED" });

    const encore = await marquerPriseEnChargeRealisee(undefined, fdOf({ scope: "NATIONAL", requestId: natId }));
    expect(encore.ok === false && encore.error).toMatch(/déjà marquée réalisée/);
  });
});

/**
 * LA PRISE EN CHARGE EN POSTES (Direction, 06/12/2026) — une demande neuve ne naît plus dans le circuit d'achat par BC
 * numérotés : elle se décrit par ses postes, comme un sponsoring, et « Marquer réalisée » attend que CHAQUE poste soit réglé
 * (payé ou refusé) — pas l'envoi aux Finances, que sa fiche ne porte plus.
 */
suite("Prise en charge en postes — « Marquer réalisée » quand chaque poste est réglé", () => {
  const T = `__pecpostes__${Date.now()}`;
  let dmId = "", pecId = "", ordreId = "";
  let DM: CurrentUser;
  const lire = () => prisma.congressNational.findUniqueOrThrow({ where: { id: pecId }, select: { requestStatus: true, status: true, circuitAchatAt: true } });
  const marquer = () => marquerPriseEnChargeRealisee(undefined, fdOf({ scope: "NATIONAL", requestId: pecId }));

  beforeAll(async () => {
    dmId = (await prisma.user.create({ data: { name: `${T}dm`, email: `${T}dm@t.dz`, role: "PRODUCT_MANAGER", passwordHash: "x" } })).id;
    DM = await actorFor(dmId, "PRODUCT_MANAGER");
    ACTOR = DM;
    const cree = await createCongressRequest(undefined, fdOf({ type: "NATIONAL", name: `${T}Congrès`, date: "2026-12-10", endDate: "2026-12-12" }));
    expect(cree.ok, cree.ok ? "" : cree.error).toBe(true);
    pecId = cree.ok ? cree.id! : "";
    // Un professionnel ACCEPTÉ par la Direction Marketing : ses pièces à fournir n'engagent rien — pas de dossier détaillé.
    const pro = await addCareBeneficiary(undefined, fdOf({ scope: "NATIONAL", requestId: pecId, lastName: `${T}Orateur` }));
    expect(pro.ok, pro.ok ? "" : pro.error).toBe(true);
    const dec = await decideCareBeneficiary(undefined, fdOf({ id: pro.id!, decision: "APPROVED" }));
    expect(dec.ok, dec.ok ? "" : dec.error).toBe(true);
    await prisma.congressNational.update({ where: { id: pecId }, data: { requestStatus: "APPROVED" } });
  }, 60_000);

  afterAll(async () => {
    await prisma.congressNational.deleteMany({ where: { id: pecId } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { reference: { startsWith: T } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ user: { email: { startsWith: T } } }, { body: { contains: T } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: dmId }, { entityId: pecId }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: T } } }).catch(() => {});
    ACTOR = null;
  });

  it("une prise en charge NEUVE ne naît plus dans le circuit d'achat — accepter un professionnel n'ouvre pas de dossier détaillé", async () => {
    expect((await lire()).circuitAchatAt).toBeNull();
    expect(dossierDetaille(await faitsDuDossierDetaille("NATIONAL", pecId))).toBe(false);
  });

  // LE TABLEAU (14/12/2026) : la fiche le montre à quiconque la voit, et elle n'ajoute plus de poste — sans case ni poste, le
  // refus renvoie au tableau, où l'on coche ce que la prise en charge couvre.
  it("aucune case ni aucun poste : refusée — ce n'est plus l'envoi aux Finances qu'elle attend, et le refus renvoie au tableau", async () => {
    ACTOR = DM;
    const r = await marquer();
    expect(r.ok === false && r.error).toBe(REFUS_TABLEAU_VIDE);
    expect((await lire()).requestStatus).toBe("APPROVED");
  });

  it("un poste accordé dont l'ordre de dépense n'est pas payé : refusée, en NOMMANT le poste", async () => {
    ordreId = (await prisma.expenseOrder.create({
      data: { reference: `${T}OD`, label: `${T} billetterie`, amount: 90_000, category: "EVENEMENT", sourceType: "CONGRESS_NATIONAL", sourceId: pecId },
    })).id;
    await prisma.adProItem.createMany({
      data: [
        { congressNationalId: pecId, kind: "TICKETING", label: `${T}Billetterie`, status: "APPROVED", amountGranted: 90_000, expenseOrderId: ordreId },
        { congressNationalId: pecId, kind: "OTHER", label: `${T}Frais de visa`, status: "REJECTED" },
      ],
    });
    ACTOR = DM;
    const r = await marquer();
    expect(r.ok === false && r.error).toBe(`Tous les postes ne sont pas réglés — « ${T}Billetterie » : une prise en charge se marque réalisée quand chaque poste est payé ou refusé.`);
    expect((await lire()).requestStatus).toBe("APPROVED");
  });

  it("chaque poste réglé (payé ou refusé) : réalisée SANS envoi aux Finances → COMPLETED, trace d'audit ; un second clic est refusé", async () => {
    await prisma.expenseOrder.update({ where: { id: ordreId }, data: { status: "PAID", paidDate: new Date() } });
    ACTOR = DM;
    const r = await marquer();
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await lire()).toMatchObject({ requestStatus: "COMPLETED", status: "COMPLETED" });
    expect(await envoiAuxFinances("NATIONAL", pecId), "aucun envoi aux Finances n'a été nécessaire").toBeNull();
    const trace = await prisma.auditLog.findFirst({ where: { entityId: pecId, field: "requestStatus", newValue: "COMPLETED" }, select: { actorId: true, summary: true } });
    expect(trace?.actorId).toBe(dmId);
    expect(trace?.summary).toContain("tous ses postes réglés");
    const encore = await marquer();
    expect(encore.ok === false && encore.error).toMatch(/déjà marquée réalisée/);
  });
});
