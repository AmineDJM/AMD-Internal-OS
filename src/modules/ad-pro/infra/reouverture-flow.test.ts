import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR,
}));

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { attendreBloques, poserBarriere } from "@/lib/actions/internes/bancs-concurrents";
import { getAccess } from "@/lib/rbac";
import { createAdProOtherRequest, closeAdProOtherRequest, rouvrirAutreDemande } from "../actions-autres";
import { createCongressRequest } from "../actions-congres";
import { addCareBeneficiary, decideCareBeneficiary, marquerPriseEnChargeRealisee, rouvrirPriseEnCharge, sendCareToFinance } from "../actions-prise-en-charge";
import { addAdProItem } from "../actions-postes";
import { requestConsultingValidation, decideConsultingContract, closeConsultingContract, rouvrirContratConsulting } from "@/lib/actions/consulting-actions";
import { seuilAdProEnVigueur } from "../api";
import { REFUS_MOTIF_REOUVERTURE, REFUS_REOUVERTURE_CONCURRENTE } from "../domaine/reouverture";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * ROUVRIR UNE DEMANDE VALIDÉE ET CLÔTURÉE — par les VRAIS points d'entrée (Direction, 06/12/2026).
 *
 * « Quand une demande est validée et clôturée, elle peut être réouverte par la Direction Marketing. » Le sponsoring avait le
 * geste (`sponsoring-cloture-flow`) ; ce banc le joue pour chaque autre nature qui a une clôture : la demande « autre »
 * (« Terminée »), la prise en charge nationale et internationale (« Marquer réalisée »), le contrat de consulting (« Arrivé à
 * terme »). Pour chacune, la même suite :
 *
 *   · validée puis CLÔTURÉE par son geste d'écran ;
 *   · le DEMANDEUR est refusé — et c'est un membre de la Direction Marketing : « jamais l'auteur » ne se lit pas sur le rôle ;
 *   · un motif MANQUANT est refusé, et la demande reste close ;
 *   · une AUTRE Direction Marketing rouvre : l'état d'AVANT la clôture revient, audit et avis au demandeur ;
 *   · refermée par son geste, deux réouvertures FORCÉES À SE CROISER n'écrivent qu'une fois (§118.164e).
 *
 * Les acteurs n'ont pas la vue globale (§118.104) : un Super Admin rendrait vraies, quoi qu'il arrive, les gardes qu'on
 * mesure. Il ne sert qu'au DÉCOR d'une prise en charge (accorder une personne). Un seul raccourci de décor, nommé à sa place :
 * les cases d'une prise en charge posées « réglées », comme `care-realisee-flow` — le circuit d'achat n'est pas ce qu'on mesure.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

// Un suffixe PAR RUN : un banc à étiquette fixe ne survit pas à un run interrompu (§118.136).
const TAG = "__rouvrir__";
const RUN = `${TAG}${Date.now().toString(36)}`;
const DEBUT = new Date(Date.now() - 1_000);

const fd = (champs: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(champs)) f.set(k, v);
  return f;
};
const ok = (r: { ok: boolean; error?: string }) => expect(r.ok, r.error ?? "").toBe(true);

const ROLES = { dm1: "PRODUCT_MANAGER", dm2: "PRODUCT_MANAGER", sa: "SUPER_ADMIN", gm: "GENERAL_MANAGER" } as const satisfies Record<string, UserRole>;
type Qui = keyof typeof ROLES;
const u = {} as Record<Qui, string>;

async function comme(qui: Qui): Promise<CurrentUser> {
  const id = u[qui];
  const access = await getAccess(id, ROLES[qui]);
  const x = await prisma.user.findUniqueOrThrow({ where: { id } });
  ACTOR = { id, name: x.name, email: x.email, role: ROLES[qui], secondaryRole: null, access, mustChangePassword: false };
  return ACTOR;
}

/** Les avis « rouverte » reçus par le demandeur (dm1) qui mènent à CETTE demande — par lien causal, jamais un compte global (§118.92). */
const avisDeReouverture = (id: string, titre: string) =>
  prisma.notification.count({ where: { userId: u.dm1, title: titre, link: { contains: id }, createdAt: { gte: DEBUT } } });

/**
 * Deux gestes FORCÉS à se croiser : le verrou SHARE arrête toute écriture de la table sans arrêter les lectures — chacun
 * lit « close », puis les deux écritures partent ensemble. Sans l'écriture conditionnelle, la seconde passerait aussi.
 */
async function croises<T>(table: string, a: () => Promise<T>, b: () => Promise<T>): Promise<[T, T]> {
  let pa!: Promise<T>, pb!: Promise<T>;
  await prisma.$transaction(async (tx) => {
    await poserBarriere(tx, table);
    pa = a();
    pb = b();
    await attendreBloques(tx, table, 2);
  }, { timeout: 20_000 });
  return [await pa, await pb];
}

/** Les deux issues d'un croisement : une réouverture, un refus qui dit qu'un autre geste est passé. */
function uneSeuleFois(issues: { ok: boolean; error?: string }[]) {
  expect(issues.filter((r) => r.ok), JSON.stringify(issues)).toHaveLength(1);
  expect(issues.find((r) => !r.ok)?.error).toBe(REFUS_REOUVERTURE_CONCURRENTE);
}

suite("Rouvrir une demande validée et clôturée — la Direction Marketing, par les vraies actions (06/12/2026)", () => {
  beforeAll(async () => {
    const cles = Object.keys(ROLES) as Qui[];
    const comptes = await Promise.all(cles.map((k) => prisma.user.create({
      data: { name: `${RUN}${k}`, email: `${RUN}${k}@t.dz`, role: ROLES[k], passwordHash: "x" },
    })));
    cles.forEach((k, i) => { u[k] = comptes[i]!.id; });
  }, 60_000);

  afterAll(async () => {
    const ids = Object.values(u).filter(Boolean);
    const autres = (await prisma.adProOtherRequest.findMany({ where: { title: { startsWith: RUN } }, select: { id: true } }).catch(() => [])).map((r) => r.id);
    const nationaux = await prisma.congressNational.findMany({ where: { name: { startsWith: RUN } }, select: { id: true, careReservationDossierId: true } }).catch(() => []);
    const internationaux = await prisma.congressInternational.findMany({ where: { name: { startsWith: RUN } }, select: { id: true, careReservationDossierId: true } }).catch(() => []);
    const contrats = (await prisma.consultingContract.findMany({ where: { reference: { startsWith: RUN } }, select: { id: true } }).catch(() => [])).map((c) => c.id);
    const pec = [...nationaux, ...internationaux];
    const demandes = [...autres, ...pec.map((p) => p.id), ...contrats];

    const postes = (await prisma.adProItem.findMany({ where: { otherRequestId: { in: autres } }, select: { id: true } }).catch(() => [])).map((p) => p.id);
    await prisma.documentRequest.deleteMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: postes } } }).catch(() => {});
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => {});
    await prisma.adProGateVisa.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => {});
    await prisma.workflowStepEvent.deleteMany({ where: { instance: { entityId: { in: demandes } } } }).catch(() => {});
    await prisma.workflowInstance.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => {});
    await prisma.medicalInfoDeclaration.deleteMany({ where: { sourceId: { in: demandes } } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { sourceId: { in: demandes } } }).catch(() => {});
    await prisma.careQuote.deleteMany({ where: { OR: [{ congressNationalId: { in: nationaux.map((n) => n.id) } }, { congressInternationalId: { in: internationaux.map((n) => n.id) } }] } }).catch(() => {});
    await prisma.consultingTask.deleteMany({ where: { contractId: { in: contrats } } }).catch(() => {});
    // Les avis de RÔLE (« Prise en charge à régler ») partent à tous les porteurs de la base partagée : retirés par leur lien
    // ou leur corps, bornés à ce run.
    for (const id of demandes) await prisma.notification.deleteMany({ where: { link: { contains: id }, createdAt: { gte: DEBUT } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { body: { contains: RUN } }] } }).catch(() => {});
    await prisma.comment.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...demandes, ...postes] } }, { actorId: { in: ids } }] } }).catch(() => {});
    await prisma.adProOtherRequest.deleteMany({ where: { id: { in: autres } } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: { in: nationaux.map((n) => n.id) } } }).catch(() => {});
    await prisma.congressInternational.deleteMany({ where: { id: { in: internationaux.map((n) => n.id) } } }).catch(() => {});
    await prisma.dossier.deleteMany({ where: { id: { in: pec.map((p) => p.careReservationDossierId).filter((v): v is string => Boolean(v)) } } }).catch(() => {});
    await prisma.consultingContract.deleteMany({ where: { id: { in: contrats } } }).catch(() => {});
    await prisma.userAccess.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    ACTOR = null;
  }, 120_000);

  // ───────────────────────────── La demande « autre » : « Terminée » ─────────────────────────────

  it("DEMANDE « AUTRE » — terminée, rouverte par une autre Direction Marketing : prévalidée de nouveau, ses postes se reprennent", async () => {
    await comme("dm1");
    const cree = await createAdProOtherRequest(undefined, fd({ title: `${RUN} Abonnement revue`, description: "Un an d'abonnement", amount: "120000" }));
    ok(cree);
    const id = cree.id!;
    const statut = async () => (await prisma.adProOtherRequest.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
    expect(await statut(), "PRÉMISSE : la demande de la Direction Marketing est prévalidée d'office (27/10/2026)").toBe("APPROVED");
    ok(await closeAdProOtherRequest(fd({ id, cancel: "0" })));
    expect(await statut()).toBe("DONE");

    // Terminée, elle arrête ses postes — et le refus NOMME désormais le remède (§118.63).
    const avant = await addAdProItem(undefined, fd({ parent: "AD_PRO_OTHER", parentId: id, kind: "SERVICE", label: `${RUN} Numéro hors-série`, amountEstimated: "15000" }));
    expect(avant.ok === false ? avant.error : "ajouté").toMatch(/marquée terminée.*« Rouvrir la demande »/);

    // Le DEMANDEUR — Direction Marketing lui-même — ne rouvre pas sa propre demande.
    const parLAuteur = await rouvrirAutreDemande(fd({ id, reason: "Je la reprends" }));
    expect(parLAuteur.ok === false ? parLAuteur.error : "rouverte").toMatch(/revient à la Direction Marketing \(ou au Super Admin\) — jamais à son auteur/);
    expect(await statut()).toBe("DONE");

    // Une autre Direction Marketing : sans motif, rien.
    await comme("dm2");
    const sansMotif = await rouvrirAutreDemande(fd({ id }));
    expect(sansMotif.ok === false ? sansMotif.error : "rouverte").toBe(REFUS_MOTIF_REOUVERTURE);
    expect(await statut()).toBe("DONE");

    // Avec son motif : l'état d'avant la clôture revient.
    ok(await rouvrirAutreDemande(fd({ id, reason: "Le numéro hors-série a été oublié" })));
    expect(await statut(), "prévalidée, l'état d'avant « Terminée »").toBe("APPROVED");
    expect(await prisma.auditLog.count({ where: { entityId: id, actorId: u.dm2, summary: { contains: "Demande rouverte" } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: id, summary: { contains: "motif : Le numéro hors-série a été oublié" } } })).toBe(1);
    expect(await avisDeReouverture(id, "Demande rouverte"), "le demandeur l'apprend, avec le motif").toBe(1);

    // Rouverte, ses postes se reprennent.
    await comme("dm1");
    ok(await addAdProItem(undefined, fd({ parent: "AD_PRO_OTHER", parentId: id, kind: "SERVICE", label: `${RUN} Numéro hors-série`, amountEstimated: "15000" })));

    // « Terminée » la referme ; deux réouvertures croisées n'écrivent qu'une fois.
    ok(await closeAdProOtherRequest(fd({ id, cancel: "0" })));
    await comme("dm2");
    const issues = await croises("AdProOtherRequest",
      () => rouvrirAutreDemande(fd({ id, reason: "Facture rectificative" })),
      () => rouvrirAutreDemande(fd({ id, reason: "Facture rectificative" })));
    uneSeuleFois(issues);
    expect(await statut()).toBe("APPROVED");
    expect(await prisma.auditLog.count({ where: { entityId: id, actorId: u.dm2, summary: { contains: "Demande rouverte" } } }), "un seul audit de plus").toBe(2);
    expect(await avisDeReouverture(id, "Demande rouverte"), "un seul avis de plus").toBe(2);
  }, 120_000);

  it("DEMANDE « AUTRE » — une ANNULATION ne se rouvre pas : elle est définitive", async () => {
    await comme("dm1");
    const cree = await createAdProOtherRequest(undefined, fd({ title: `${RUN} Projet reporté`, description: "Annulée", amount: "50000" }));
    ok(cree);
    ok(await closeAdProOtherRequest(fd({ id: cree.id!, cancel: "1", note: "Projet reporté à 2027." })));
    await comme("dm2");
    const r = await rouvrirAutreDemande(fd({ id: cree.id!, reason: "On relance" }));
    expect(r.ok === false ? r.error : "rouverte").toMatch(/annulation est définitive/);
    expect((await prisma.adProOtherRequest.findUniqueOrThrow({ where: { id: cree.id! } })).status).toBe("CANCELLED");
  }, 60_000);

  // ───────────────────────── La prise en charge : « Marquer réalisée » ─────────────────────────

  for (const scope of ["NATIONAL", "INTERNATIONAL"] as const) {
    it(`PRISE EN CHARGE ${scope === "NATIONAL" ? "NATIONALE" : "INTERNATIONALE"} — réalisée, rouverte : validée de nouveau, « Marquer réalisée » la referme`, async () => {
      const nom = `${RUN} PEC ${scope}`;
      await comme("dm1");
      const cree = await createCongressRequest(undefined, fd(scope === "NATIONAL"
        ? { type: "NATIONAL", name: nom, date: "2026-11-10", endDate: "2026-11-11" }
        : { type: "INTL", name: nom, startDate: "2026-11-10", endDate: "2026-11-12", country: "France" }));
      ok(cree);
      const id = cree.id!;
      const lire = () => scope === "NATIONAL"
        ? prisma.congressNational.findUniqueOrThrow({ where: { id }, select: { requestStatus: true, status: true } })
        : prisma.congressInternational.findUniqueOrThrow({ where: { id }, select: { requestStatus: true, status: true } });
      expect(await lire(), "PRÉMISSE : prévalidée d'office, validée comme le circuit l'écrit").toEqual({ requestStatus: "APPROVED", status: "VALIDATED" });

      // Un professionnel accordé, ses cases réglées (DÉCOR), le dossier transmis aux Finances : « Marquer réalisée » s'ouvre.
      const pers = await addCareBeneficiary(undefined, fd({ scope, requestId: id, lastName: `${RUN}Orateur` }));
      ok(pers);
      await comme("sa");
      ok(await decideCareBeneficiary(undefined, fd({ id: pers.id!, decision: "APPROVED" })));
      await prisma.careCell.updateMany({
        where: { beneficiary: scope === "NATIONAL" ? { congressNationalId: id } : { congressInternationalId: id } },
        data: { status: "SETTLED" },
      });
      ok(await sendCareToFinance(undefined, fd({ scope, requestId: id })));
      await comme("dm1");
      ok(await marquerPriseEnChargeRealisee(undefined, fd({ scope, requestId: id })));
      expect(await lire()).toEqual({ requestStatus: "COMPLETED", status: "COMPLETED" });

      // Le DEMANDEUR — qui a pu la marquer réalisée — ne la rouvre pas.
      const parLAuteur = await rouvrirPriseEnCharge(fd({ scope, requestId: id, reason: "Un billet à changer" }));
      expect(parLAuteur.ok === false ? parLAuteur.error : "rouverte").toMatch(/jamais à son auteur/);
      await comme("dm2");
      const sansMotif = await rouvrirPriseEnCharge(fd({ scope, requestId: id }));
      expect(sansMotif.ok === false ? sansMotif.error : "rouverte").toBe(REFUS_MOTIF_REOUVERTURE);
      expect((await lire()).requestStatus).toBe("COMPLETED");

      ok(await rouvrirPriseEnCharge(fd({ scope, requestId: id, reason: "Un billet à changer après l'événement" })));
      expect(await lire(), "l'état d'avant la clôture : validée").toEqual({ requestStatus: "APPROVED", status: "VALIDATED" });
      const trace = await prisma.auditLog.findFirst({ where: { entityId: id, actorId: u.dm2, field: "requestStatus", newValue: "APPROVED" }, select: { oldValue: true, summary: true } });
      expect(trace?.oldValue).toBe("COMPLETED");
      expect(trace?.summary).toMatch(/rouverte .* motif : Un billet à changer après l'événement$/);
      expect(await avisDeReouverture(id, "Prise en charge rouverte")).toBe(1);

      // Pas une impasse : l'envoi aux Finances reste tracé, et « Marquer réalisée » la referme.
      await comme("dm1");
      ok(await marquerPriseEnChargeRealisee(undefined, fd({ scope, requestId: id })));
      await comme("dm2");
      const issues = await croises(scope === "NATIONAL" ? "CongressNational" : "CongressInternational",
        () => rouvrirPriseEnCharge(fd({ scope, requestId: id, reason: "Facture de l'hôtel corrigée" })),
        () => rouvrirPriseEnCharge(fd({ scope, requestId: id, reason: "Facture de l'hôtel corrigée" })));
      uneSeuleFois(issues);
      expect((await lire()).requestStatus).toBe("APPROVED");
      expect(await prisma.auditLog.count({ where: { entityId: id, actorId: u.dm2, field: "requestStatus", newValue: "APPROVED" } }), "un seul audit de plus").toBe(2);
      expect(await avisDeReouverture(id, "Prise en charge rouverte"), "un seul avis de plus").toBe(2);
    }, 120_000);
  }

  // ───────────────────────── Le contrat de consulting : « Arrivé à terme » ─────────────────────────

  it("CONTRAT DE CONSULTING — arrivé à terme, rouvert : en cours de nouveau, à la même date de fin ; annulé, il ne se rouvre pas", async () => {
    const seuil = await seuilAdProEnVigueur();
    // Sous la porte du centre : le centre n'a pas à viser, et ce n'est pas ce qu'on mesure.
    const montant = seuil != null ? Math.max(1, Math.floor(seuil / 10)) : 1_000;
    const fin = new Date("2026-11-30T00:00:00Z");
    const creer = async (suffixe: string) => (await prisma.consultingContract.create({
      data: {
        reference: `${RUN}${suffixe}`, title: `${RUN} Audit ${suffixe}`, counterparty: `${RUN} cabinet`, amount: montant,
        startDate: new Date("2026-09-01T00:00:00Z"), endDate: fin, status: "DRAFT", requesterId: u.dm1, createdById: u.dm1,
      },
      select: { id: true },
    })).id;
    const id = await creer("C1");
    const statut = async () => (await prisma.consultingContract.findUniqueOrThrow({ where: { id }, select: { status: true, endDate: true } }));
    // Soumis par son porteur (la Direction Marketing), validé par le Directeur Général désigné, puis arrivé à terme.
    await comme("dm1");
    ok(await requestConsultingValidation(fd({ id, validatorId: u.gm })));
    await comme("gm");
    ok(await decideConsultingContract(fd({ id, decision: "VALIDER" })));
    await comme("dm1");
    ok(await closeConsultingContract(fd({ id, cancel: "0" })));
    expect((await statut()).status).toBe("EXPIRED");

    // Le PORTEUR — Direction Marketing lui-même — ne rouvre pas son contrat.
    const parLePorteur = await rouvrirContratConsulting(fd({ id, reason: "La mission continue" }));
    expect(parLePorteur.ok === false ? parLePorteur.error : "rouvert").toMatch(/jamais à son auteur/);
    await comme("dm2");
    const sansMotif = await rouvrirContratConsulting(fd({ id }));
    expect(sansMotif.ok === false ? sansMotif.error : "rouvert").toBe(REFUS_MOTIF_REOUVERTURE);
    expect((await statut()).status).toBe("EXPIRED");

    ok(await rouvrirContratConsulting(fd({ id, reason: "Le rapport final n'est pas encore livré" })));
    const rouvert = await statut();
    expect(rouvert.status, "en cours, l'état d'avant « Arrivé à terme »").toBe("ACTIVE");
    expect(rouvert.endDate?.toISOString(), "sa fin ne bouge pas : « Prolonger » est le geste qui la repousse").toBe(fin.toISOString());
    expect(await prisma.auditLog.count({ where: { entityId: id, actorId: u.dm2, summary: { contains: "Contrat rouvert" } } })).toBe(1);
    expect(await avisDeReouverture(id, "Contrat de consulting rouvert")).toBe(1);

    // « Arrivé à terme » le referme ; deux réouvertures croisées n'écrivent qu'une fois.
    await comme("dm1");
    ok(await closeConsultingContract(fd({ id, cancel: "0" })));
    await comme("dm2");
    const issues = await croises("ConsultingContract",
      () => rouvrirContratConsulting(fd({ id, reason: "Avenant en cours de signature" })),
      () => rouvrirContratConsulting(fd({ id, reason: "Avenant en cours de signature" })));
    uneSeuleFois(issues);
    expect((await statut()).status).toBe("ACTIVE");
    expect(await prisma.auditLog.count({ where: { entityId: id, actorId: u.dm2, summary: { contains: "Contrat rouvert" } } }), "un seul audit de plus").toBe(2);
    expect(await avisDeReouverture(id, "Contrat de consulting rouvert"), "un seul avis de plus").toBe(2);

    // Une annulation est définitive : le contrat ROMPU ne se rouvre pas.
    await comme("dm1");
    ok(await closeConsultingContract(fd({ id, cancel: "1", note: "Le cabinet a cessé son activité." })));
    await comme("dm2");
    const rompu = await rouvrirContratConsulting(fd({ id, reason: "On reprend" }));
    expect(rompu.ok === false ? rompu.error : "rouvert").toMatch(/annulation est définitive/);
    expect((await statut()).status).toBe("CANCELLED");
  }, 120_000);
});

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE GESTE EST À LA VUE — sur chaque fiche qui a une clôture, et une seule fois.
 *
 * Le « Rouvrir la demande » du sponsoring vivait dans le panneau de la clôture, monté dans « Détails du circuit », replié
 * par défaut : la Direction Marketing devant un sponsoring clôturé ne le voyait pas. Chaque fiche monte désormais le même
 * composant (`RouvrirLaDemande`), hors du circuit replié ; le panneau de la clôture n'en garde pas de seconde copie.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
describe("« Rouvrir la demande » — le même geste, à la vue, sur les cinq fiches", () => {
  const FICHES: [fichier: string, nature: string][] = [
    ["src/app/(app)/sponsoring/[id]/page.tsx", "SPONSORING"],
    ["src/app/(app)/ad-pro/autres/[id]/page.tsx", "AD_PRO_OTHER"],
    ["src/app/(app)/congress-national/[id]/page.tsx", "CONGRESS_NATIONAL"],
    ["src/app/(app)/congress-international/[id]/page.tsx", "CONGRESS_INTERNATIONAL"],
    ["src/app/(app)/consulting/[id]/page.tsx", "CONSULTING_CONTRACT"],
  ];

  it("chaque fiche monte `RouvrirLaDemande` pour sa nature, hors de la barre d'étapes repliée", () => {
    for (const [fichier, nature] of FICHES) {
      const source = readFileSync(fichier, "utf8");
      expect(source, fichier).toMatch(new RegExp(`<RouvrirLaDemande[\\s\\S]{0,80}nature="${nature}"`));
      // Pas dans « Détails du circuit » (le `details` de la barre d'étapes, jusqu'à la carte « À vous ») : ni le composant, ni
      // la variable qui le porte. Le contrat de consulting n'a pas de barre : son geste est dans la colonne des gestes.
      const details = source.indexOf("details={(");
      if (details < 0) continue;
      const replie = source.slice(details, source.indexOf("<CarteAVous", details));
      expect(replie, `${fichier} : le geste est monté dans la barre repliée`).not.toMatch(/RouvrirLaDemande|\breouverture\b/);
    }
  });

  it("le panneau de la clôture du sponsoring ne porte plus de second « Rouvrir »", () => {
    const panneau = readFileSync("src/app/(app)/sponsoring/[id]/closure-panel.tsx", "utf8");
    expect(panneau).not.toContain("rouvrirSponsoring");
    expect(panneau).toContain("cloturerSponsoring");
  });
});
