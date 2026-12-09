import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « PURGER TOUTE LA RECETTE », sur la base (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde
 * rien : on repart à zéro »).
 *
 * On sème une recette : un Super Admin, dans la peau de Leila, crée un sponsoring (dont le BC, signé, naît hors journal),
 * une notification (déjà lue, et que « Défaire la recette » avait suivie d'un rectificatif), un sponsoring aussitôt disparu
 * (une notification y mène encore), une demande de paiement qui désigne un ORDRE DE DÉPENSE RÉEL — et il modifie un
 * sponsoring réel. À côté, un sponsoring créé normalement. La purge retire ce qui est né de la recette, et rien d'autre ;
 * elle GARDE la demande qui désigne l'ordre réel, en le nommant ; la clôture remet le sponsoring réel ; « Rétablir » recrée
 * tout ce qui est parti.
 *
 * La base locale peut porter d'autres gestes « Agir comme » : la purge ne s'applique ici qu'à NOS fiches (`purgerCesFiches`),
 * et la clôture comme le rétablissement — qui portent sur toute la base — ne se jouent que si rien d'autre n'est ouvert.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }), headers: () => new Headers() }));
let ACTEUR: CurrentUser | null = null;
let REEL: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTEUR, getCurrentUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR,
  getUtilisateurReel: async () => REEL,
}));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { RELATIONS } from "@/lib/suppression/lot";
import { cloreLaRecette, purgerLaRecette, retablirLaPurge } from "@/lib/actions/impersonation-actions";
import { gestesDeRecette } from "./agir-comme-liste";
import { bilanVide, enfantsDabord, lireLaRecette, planifier, purgerCesFiches, type Ligne, type PlanAPurger } from "./purge-de-recette";
import type { CibleDePurge } from "./recette-a-defaire";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
/** Ce que la base porte déjà d'ouvert : la clôture et le rétablissement, qui portent sur toute la base, ne s'y jouent pas. */
const dejaOuverts = dbOk
  ? await prisma.assistantGesteJournal.count({ where: { OR: [{ parVueExacteId: { not: null } }, { origine: "purge-recette" }], annuleLe: null } })
  : 0;
const suite = dbOk ? describe : describe.skip;

const TAG = `zpurgetout${Date.now().toString(36)}`;
const fd = (o: Record<string, string> = {}) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const ids = {
  sa: "", leila: "", reel: "", spoNee: "", bcNee: "", notifNee: "", rectif: "", orpheline: "", partie: `c${TAG}partie`, odReel: "", payNee: "", spoReelle: "",
  dossierNe: "", dossierReel: "", geste: "",
};

async function compte(id: string, role: CurrentUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, secondaryRole: null, access: await getAccess(id, role), mustChangePassword: false };
}
const present = async () => ({
  spoNee: await prisma.sponsoringRequest.count({ where: { id: ids.spoNee } }),
  bcNee: await prisma.legalDocument.count({ where: { id: ids.bcNee } }),
  notifNee: await prisma.notification.count({ where: { id: ids.notifNee } }),
  rectif: await prisma.notification.count({ where: { id: ids.rectif } }),
  orpheline: await prisma.notification.count({ where: { id: ids.orpheline } }),
  payNee: await prisma.paymentRequest.count({ where: { id: ids.payNee } }),
  odReel: await prisma.expenseOrder.count({ where: { id: ids.odReel } }),
  spoReelle: await prisma.sponsoringRequest.count({ where: { id: ids.spoReelle } }),
  dossierNe: await prisma.legalFolder.count({ where: { id: ids.dossierNe } }),
  dossierReel: await prisma.legalFolder.count({ where: { id: ids.dossierReel } }),
});
const TOUT = { spoNee: 1, bcNee: 1, notifNee: 1, rectif: 1, orpheline: 1, payNee: 1, odReel: 1, spoReelle: 1, dossierNe: 1, dossierReel: 1 };

describe("les enfants d'abord — l'ordre de suppression d'un lot", () => {
  const ligne = (modele: string, id: string, donnees: Record<string, unknown> = {}): Ligne => ({ modele, id, donnees: { id, ...donnees } });

  it("une ligne qui en désigne une autre du lot par une clé du schéma part AVANT elle, quel que soit l'ordre lu", () => {
    const r = RELATIONS.find((x) => x.parent !== x.enfant)!;
    const parent = ligne(r.parent, "p1");
    const enfant = ligne(r.enfant, "e1", { [r.champ]: "p1" });
    expect(enfantsDabord([parent, enfant])?.map((l) => l.id)).toEqual(["e1", "p1"]);
    expect(enfantsDabord([enfant, parent])?.map((l) => l.id)).toEqual(["e1", "p1"]);
    expect(enfantsDabord([])).toEqual([]);
  });

  it("des lignes qui se désignent en boucle n'ont pas d'ordre : `null`, jamais un ordre deviné", () => {
    const r = RELATIONS.find((x) => x.parent === x.enfant);
    if (!r) return;
    const a = ligne(r.enfant, "a", { [r.champ]: "b" });
    const b = ligne(r.enfant, "b", { [r.champ]: "a" });
    expect(enfantsDabord([a, b])).toBeNull();
  });
});

suite("purger toute la recette — ce qui est né en « Agir comme » part, et rien d'autre ; tout se rétablit", () => {
  beforeAll(async () => {
    const [sa, leila, reel] = await Promise.all([
      prisma.user.create({ data: { name: `${TAG} Djalil`, email: `${TAG}sa@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" } }),
      prisma.user.create({ data: { name: `${TAG} Leila`, email: `${TAG}leila@t.dz`, role: "MEDICAL_DELEGATE", passwordHash: "x" } }),
      prisma.user.create({ data: { name: `${TAG} Redouane`, email: `${TAG}reel@t.dz`, role: "MEDICAL_DELEGATE", passwordHash: "x" } }),
    ]);
    Object.assign(ids, { sa: sa.id, leila: leila.id, reel: reel.id });
    const [spoNee, spoReelle] = await Promise.all([
      prisma.sponsoringRequest.create({ data: { reference: `${TAG}-SPO-NEE`, institution: `${TAG} CHU`, type: "ASSOCIATION", requesterId: leila.id } }),
      prisma.sponsoringRequest.create({ data: { reference: `${TAG}-SPO-REEL`, institution: `${TAG} CHU modifié en test`, type: "ASSOCIATION", requesterId: leila.id } }),
    ]);
    // Le BC de la demande de test, SIGNÉ : né hors journal (il désigne la demande par son couple type/identifiant).
    const bcNee = await prisma.legalDocument.create({
      data: { kind: "PURCHASE_ORDER", sourceType: "SPONSORING", sourceId: spoNee.id, signedById: sa.id, signedAt: new Date(), title: `${TAG} BC de la recette`, reference: `${TAG}-BC-NEE` },
    });
    const odReel = await prisma.expenseOrder.create({ data: { reference: `${TAG}-OD-REEL`, label: `${TAG} ordre réel`, amount: 100 } });
    const payNee = await prisma.paymentRequest.create({
      data: { reference: `${TAG}-PAY-NEE`, title: `${TAG} paiement de test`, amount: 100, payee: "Test", requesterId: leila.id, expenseOrderId: odReel.id },
    });
    const titreNee = `${TAG} notification de test`;
    const [notifNee, rectif, orpheline] = await Promise.all([
      prisma.notification.create({ data: { userId: reel.id, title: titreNee, isRead: true } }),
      prisma.notification.create({ data: { userId: reel.id, title: `Rectificatif — ${titreNee}` } }),
      prisma.notification.create({ data: { userId: reel.id, title: `${TAG} mène à une fiche disparue`, link: `/sponsoring/${ids.partie}` } }),
    ]);
    // Un dossier juridique créé pendant la recette (« Sponsorings ») où l'on a RANGÉ depuis le dossier d'une vraie demande.
    const dossierNe = await prisma.legalFolder.create({ data: { name: `${TAG} Sponsorings` } });
    const dossierReel = await prisma.legalFolder.create({ data: { name: `${TAG} SPO-REEL`, parentId: dossierNe.id } });
    Object.assign(ids, {
      spoNee: spoNee.id, spoReelle: spoReelle.id, bcNee: bcNee.id, odReel: odReel.id, payNee: payNee.id, notifNee: notifNee.id, rectif: rectif.id,
      orpheline: orpheline.id, dossierNe: dossierNe.id, dossierReel: dossierReel.id,
    });

    // LE JOURNAL, tel que les gestes l'écrivent : le Super Admin dans la peau de Leila crée, et modifie le sponsoring RÉEL.
    const cree = (ordre: number, modele: string, enregistrementId: string, apres?: Record<string, unknown>) =>
      ({ ordre, type: "ECRITURE", modele, operation: "CREATE", enregistrementId, ...(apres ? { apres } : {}) });
    const g = await prisma.assistantGesteJournal.create({
      data: {
        principalId: leila.id, parVueExacteId: sa.id, origine: "vue-exacte", capaciteId: "vue-exacte:/sponsoring/nouveau",
        libelle: `Action sur /sponsoring/nouveau — en tant que ${TAG} Leila`, resultat: "FAIT",
        effets: {
          create: [
            cree(0, "SponsoringRequest", spoNee.id),
            cree(1, "Notification", notifNee.id, { id: notifNee.id, userId: reel.id, title: titreNee }),
            cree(2, "SponsoringRequest", ids.partie),
            cree(3, "PaymentRequest", payNee.id),
            cree(5, "LegalFolder", dossierNe.id),
            {
              ordre: 4, type: "ECRITURE", modele: "SponsoringRequest", operation: "UPDATE", enregistrementId: spoReelle.id,
              avant: { id: spoReelle.id, institution: `${TAG} CHU` }, apres: { id: spoReelle.id, institution: `${TAG} CHU modifié en test` }, champs: ["institution"],
            },
          ],
        },
      },
    });
    ids.geste = g.id;
    // Le sponsoring créé NORMALEMENT (Leila, à son écran) : jamais de la recette.
    await prisma.assistantGesteJournal.create({
      data: {
        principalId: leila.id, origine: "ecran", capaciteId: "sponsoring-actions:createSponsoring", libelle: `${TAG} Demande de sponsoring créée`, resultat: "FAIT",
        effets: { create: [cree(0, "SponsoringRequest", spoReelle.id)] },
      },
    });
  }, 60_000);

  afterAll(async () => {
    ACTEUR = null;
    REEL = null;
    const ok = <T>(p: Promise<T>) => p.catch(() => null);
    await ok(prisma.paymentRequest.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.expenseOrder.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.legalDocument.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.sponsoringRequest.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.legalFolder.deleteMany({ where: { name: { startsWith: TAG } } }));
    await ok(prisma.notification.deleteMany({ where: { userId: ids.reel } }));
    await ok(prisma.auditLog.deleteMany({ where: { actorId: ids.sa } }));
    await ok(retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }));
  }, 60_000);

  it("l'APERÇU dit ce qui partirait et ce qui reste, en nommant le dossier réel — rien n'est écrit", async () => {
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    ACTEUR = REEL;
    const r = await purgerLaRecette(fd({ mode: "apercu" }));
    expect(r.ok, r.error).toBe(true);
    expect(r.bilan?.gardees.some((g) => g.includes(`${TAG}-OD-REEL`) && g.includes("dossier réel"))).toBe(true);
    expect(await present()).toEqual(TOUT);
    expect(await prisma.assistantGesteJournal.count({ where: { principalId: ids.sa, origine: "purge-recette" } })).toBe(0);
  });

  it("refusée à qui n'est pas Super Admin, et au Super Admin sous une vue — rien ne part", async () => {
    REEL = await compte(ids.leila, "MEDICAL_DELEGATE");
    expect((await purgerLaRecette(fd({ mode: "purger" }))).error).toMatch(/Réservé au Super Admin/);
    expect((await cloreLaRecette(fd())).error).toMatch(/Réservé au Super Admin/);
    expect((await retablirLaPurge()).error).toMatch(/Réservé au Super Admin/);
    REEL = { ...(await compte(ids.sa, "SUPER_ADMIN")), visualise: { id: ids.leila, name: `${TAG} Leila` } } as CurrentUser;
    expect((await purgerLaRecette(fd({ mode: "purger" }))).error).toMatch(/Quittez d'abord la vue/);
    expect(await present()).toEqual(TOUT);
  });

  let lot: { c: CibleDePurge; p: PlanAPurger }[] = [];
  it("les cibles : la fiche née, la notification née, son rectificatif, la notification orpheline — jamais le sponsoring réel", async () => {
    const etat = await lireLaRecette();
    const nature = (id: string) => etat.cibles.find((c) => c.id === id)?.nature ?? null;
    expect({
      spoNee: nature(ids.spoNee), notifNee: nature(ids.notifNee), rectif: nature(ids.rectif), orpheline: nature(ids.orpheline), payNee: nature(ids.payNee),
      spoReelle: nature(ids.spoReelle), odReel: nature(ids.odReel), bcNee: nature(ids.bcNee),
    }).toEqual({ spoNee: "NEE", notifNee: "NEE", rectif: "RECTIFICATIF", orpheline: "NOTIFICATION", payNee: "NEE", spoReelle: null, odReel: null, bcNee: null });
    expect(etat.nees.has(`SponsoringRequest:${ids.partie}`)).toBe(true);

    const ctx = { cibles: new Set(etat.cibles.map((c) => `${c.modele}:${c.id}`)), nees: etat.nees, debut: etat.debut! };
    const nos = etat.cibles.filter((c) => [ids.spoNee, ids.notifNee, ids.rectif, ids.orpheline, ids.payNee, ids.dossierNe].includes(c.id));
    const plans = await Promise.all(nos.map(async (c) => ({ c, p: await planifier(c, ctx) })));
    const garde = plans.find((x) => x.c.id === ids.payNee)!.p;
    expect(garde).toMatchObject({ issue: "GARDEE" });
    expect(garde.issue === "GARDEE" && garde.raison).toMatch(new RegExp(`${TAG}-OD-REEL.*dossier réel`));
    // Le dossier juridique de la recette où l'on a rangé le dossier d'une vraie demande : gardé, en nommant ce qu'il range.
    const dossier = plans.find((x) => x.c.id === ids.dossierNe)!.p;
    expect(dossier.issue === "GARDEE" && dossier.raison).toMatch(new RegExp(`${TAG} SPO-REEL.*rangé\\(e\\) dedans`));
    lot = plans.filter((x): x is { c: CibleDePurge; p: PlanAPurger } => x.p.issue === "PURGER");
    expect(lot.map((x) => x.c.id).sort()).toEqual([ids.spoNee, ids.notifNee, ids.rectif, ids.orpheline].sort());
    // Le BC (signé) part AVEC la demande : il n'existe que par elle — et le fait est nommé, sans rien retenir.
    const spo = lot.find((x) => x.c.id === ids.spoNee)!.p;
    expect(spo.lignes.map((l) => l.id)).toEqual(expect.arrayContaining([ids.spoNee, ids.bcNee]));
    expect(spo.faits.length).toBeGreaterThan(0);
  });

  it("la purge retire ces fiches sous un geste JOURNALISÉ (chaque ligne y garde sa valeur) ; le réel et la fiche gardée restent", async () => {
    const sa = await compte(ids.sa, "SUPER_ADMIN");
    ACTEUR = sa;
    const bilan = bilanVide();
    await purgerCesFiches(sa, lot, bilan);
    expect(bilan.echecs).toEqual([]);
    expect(bilan.purgees).toBe(4);
    expect(await present()).toEqual({ ...TOUT, spoNee: 0, bcNee: 0, notifNee: 0, rectif: 0, orpheline: 0 });
    const g = await prisma.assistantGesteJournal.findFirst({ where: { principalId: ids.sa, origine: "purge-recette" }, include: { effets: true } });
    expect(g?.parVueExacteId).toBeNull();
    const supprimees = g?.effets.filter((e) => e.operation === "DELETE") ?? [];
    expect(supprimees.map((e) => e.enregistrementId)).toEqual(expect.arrayContaining([ids.spoNee, ids.bcNee, ids.notifNee, ids.rectif, ids.orpheline]));
    expect(supprimees.every((e) => e.avant && !e.cascade), "chaque ligne au journal, rien parti en cascade hors du journal").toBe(true);
    // « Défaire la recette » ne reprend jamais une purge (elle ne se défait que par « Rétablir la purge »).
    expect((await gestesDeRecette([ids.sa])).some((x) => x.id === g?.id)).toBe(false);
  });

  it.runIf(dejaOuverts === 0)("la CLÔTURE referme le geste « Agir comme » : le sponsoring réel est remis, la fiche gardée reste telle quelle", async () => {
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    const r = await cloreLaRecette(fd());
    expect(r.ok, r.error).toBe(true);
    expect(r.bilan?.refus).toEqual([]);
    expect((await prisma.assistantGesteJournal.findUnique({ where: { id: ids.geste } }))?.annuleLe).not.toBeNull();
    expect((await prisma.sponsoringRequest.findUnique({ where: { id: ids.spoReelle } }))?.institution).toBe(`${TAG} CHU`);
    expect(await prisma.paymentRequest.count({ where: { id: ids.payNee } })).toBe(1);
  });

  it.runIf(dejaOuverts === 0)("RÉTABLIR LA PURGE recrée tout ce qui était parti, à l'identique", async () => {
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    const r = await retablirLaPurge();
    expect(r.ok, r.error).toBe(true);
    expect(r.bilan).toMatchObject({ retablies: 1, restantes: 0, refus: [] });
    expect(await present()).toEqual(TOUT);
    expect((await prisma.legalDocument.findUnique({ where: { id: ids.bcNee } }))?.signedById).toBe(ids.sa);
  });
});
