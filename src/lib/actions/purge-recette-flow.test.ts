import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA PURGE DE RECETTE, par les VRAIES portes (Direction, 06/12/2026).
 *
 * « Défaire la recette » a laissé des demandes Ad & Pro nées des tests, que « Supprimer la demande » refuse : leur BC
 * a été signé par les Finances pendant la recette, en « Agir comme ». On sème deux sponsorings au BC signé — l'un né d'un
 * geste « Agir comme » au journal, l'autre d'un geste ordinaire — puis on appelle `superAdminDelete`,
 * `purgerDemandeDeRecette` et `restoreDeletedRecord`, exactement ce que déclenchent les boutons.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }), headers: () => new Headers() }));
/** `requireUser` (suppression, restauration) et `getUtilisateurReel` (la purge : l'identité RÉELLE, jamais la vue). */
let ACTEUR: CurrentUser | null = null;
let REEL: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTEUR, getCurrentUser: async () => ACTEUR, requireUserAuNomDeLaVue: async () => ACTEUR,
  getUtilisateurReel: async () => REEL,
}));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { demandesNeesDeLaRecette } from "@/lib/actions/internes/demandes-de-recette";
import { REFUS_PURGE_NON_NEE, REFUS_PURGE_RESERVEE, REFUS_PURGE_SOUS_VUE } from "@/lib/effets/recette-a-defaire";
import { getAccess } from "@/lib/rbac";
import { purgerDemandeDeRecette, restoreDeletedRecord, superAdminDelete } from "./admin-delete-actions";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zpurgerecette${Date.now().toString(36)}`;
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const ids = { sa: "", amine: "", leila: "", nee: "", bcNee: "", normale: "", bcNormale: "" };

async function compte(id: string, role: CurrentUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, secondaryRole: null, access: await getAccess(id, role), mustChangePassword: false };
}
const purger = (id: string) => purgerDemandeDeRecette(fd({ kind: "SPONSORING", id }));
const encoreLa = async () => ({
  nee: await prisma.sponsoringRequest.count({ where: { id: ids.nee } }), bcNee: await prisma.legalDocument.count({ where: { id: ids.bcNee } }),
  normale: await prisma.sponsoringRequest.count({ where: { id: ids.normale } }), bcNormale: await prisma.legalDocument.count({ where: { id: ids.bcNormale } }),
});
const TOUT_LA = { nee: 1, bcNee: 1, normale: 1, bcNormale: 1 };

suite("purge de recette — une demande NÉE d'un geste « Agir comme » part à la corbeille, BC signé compris ; elle seule", () => {
  beforeAll(async () => {
    const [sa, amine, leila] = await Promise.all([
      prisma.user.create({ data: { name: `${TAG} Djalil`, email: `${TAG}sa@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" } }),
      prisma.user.create({ data: { name: `${TAG} Amine`, email: `${TAG}amine@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" } }),
      prisma.user.create({ data: { name: `${TAG} Leila`, email: `${TAG}leila@t.dz`, role: "MEDICAL_DELEGATE", passwordHash: "x" } }),
    ]);
    Object.assign(ids, { sa: sa.id, amine: amine.id, leila: leila.id });
    const [nee, normale] = await Promise.all([
      prisma.sponsoringRequest.create({ data: { reference: `${TAG}-SPO-NEE`, institution: `${TAG} CHU`, type: "ASSOCIATION", requesterId: leila.id } }),
      prisma.sponsoringRequest.create({ data: { reference: `${TAG}-SPO-REEL`, institution: `${TAG} CHU`, type: "ASSOCIATION", requesterId: leila.id } }),
    ]);
    // Le BC de chacune, SIGNÉ PAR LES FINANCES : le fait qui retient la suppression ordinaire (`faitIrreversible`).
    const signe = { kind: "PURCHASE_ORDER" as const, sourceType: "SPONSORING" as const, signedById: sa.id, signedAt: new Date() };
    const [bcNee, bcNormale] = await Promise.all([
      prisma.legalDocument.create({ data: { ...signe, title: `${TAG} BC de la recette`, reference: `${TAG}-BC-NEE`, sourceId: nee.id } }),
      prisma.legalDocument.create({ data: { ...signe, title: `${TAG} BC réel`, reference: `${TAG}-BC-REEL`, sourceId: normale.id } }),
    ]);
    Object.assign(ids, { nee: nee.id, bcNee: bcNee.id, normale: normale.id, bcNormale: bcNormale.id });
    // LE JOURNAL, tel que les gestes l'écrivent : la première créée par Amine dans la peau de Leila (« Agir comme ») ; la
    // seconde par un geste ordinaire de Leila, à son écran.
    const creation = (enregistrementId: string) => ({ create: [{ ordre: 0, type: "ECRITURE", modele: "SponsoringRequest", operation: "CREATE", enregistrementId }] });
    await Promise.all([
      prisma.assistantGesteJournal.create({
        data: {
          principalId: leila.id, parVueExacteId: amine.id, origine: "vue-exacte", capaciteId: "vue-exacte:/sponsoring/nouveau",
          libelle: `Action sur /sponsoring/nouveau — en tant que ${TAG} Leila`, resultat: "FAIT", effets: creation(nee.id),
        },
      }),
      prisma.assistantGesteJournal.create({
        data: {
          principalId: leila.id, origine: "ecran", capaciteId: "sponsoring-actions:createSponsoring",
          libelle: `${TAG} Demande de sponsoring créée`, resultat: "FAIT", effets: creation(normale.id),
        },
      }),
    ]);
  }, 60_000);

  afterAll(async () => {
    ACTEUR = null;
    REEL = null;
    const ok = <T>(p: Promise<T>) => p.catch(() => null);
    await ok(prisma.legalDocument.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.sponsoringRequest.deleteMany({ where: { reference: { startsWith: TAG } } }));
    await ok(prisma.deletedRecord.deleteMany({ where: { sourceId: { in: [ids.nee, ids.normale].filter(Boolean) } } }));
    await ok(prisma.auditLog.deleteMany({ where: { actorId: ids.sa } }));
    await ok(retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }));
  }, 60_000);

  it("PRÉMISSE — la suppression ordinaire refuse la demande née de la recette : son BC est signé par les Finances", async () => {
    ACTEUR = await compte(ids.sa, "SUPER_ADMIN");
    const r = await superAdminDelete(fd({ kind: "SPONSORING", id: ids.nee }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/signée par les Finances/);
    expect(await encoreLa()).toEqual(TOUT_LA);
  });

  it("la page liste la demande née de la recette — en tant que qui, par quel Super Admin — et jamais la demande réelle", async () => {
    const liste = await demandesNeesDeLaRecette();
    const nee = liste.find((d) => d.id === ids.nee);
    expect(nee).toMatchObject({ kind: "SPONSORING", personne: `${TAG} Leila`, superAdmin: `${TAG} Amine` });
    expect(nee?.nom).toContain(`${TAG}-SPO-NEE`);
    expect(liste.some((d) => d.id === ids.normale), "une demande née d'un geste ordinaire n'est pas de la recette").toBe(false);
  });

  it("refusée à qui n'est pas Super Admin, au Super Admin sous « Agir comme », et hors des demandes Ad & Pro — rien ne part", async () => {
    REEL = await compte(ids.leila, "MEDICAL_DELEGATE");
    expect((await purger(ids.nee)).error).toBe(REFUS_PURGE_RESERVEE);
    // Sous « Agir comme », l'identité RÉELLE est le Super Admin — avec la personne qu'il visualise : la purge se fait en son nom.
    REEL = { ...(await compte(ids.sa, "SUPER_ADMIN")), visualise: { id: ids.leila, name: `${TAG} Leila` } };
    expect((await purger(ids.nee)).error).toBe(REFUS_PURGE_SOUS_VUE);
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    expect((await purgerDemandeDeRecette(fd({ kind: "LEGAL_DOCUMENT", id: ids.bcNee }))).error).toBe("Élément invalide.");
    expect(await encoreLa()).toEqual(TOUT_LA);
  });

  it("une demande créée normalement est refusée, même porteuse du même BC signé — rien ne part", async () => {
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    const r = await purger(ids.normale);
    expect(r.ok).toBe(false);
    expect(r.error).toBe(REFUS_PURGE_NON_NEE);
    expect(await encoreLa()).toEqual(TOUT_LA);
  });

  let recId = "";
  it("la demande née de la recette part à la corbeille AVEC son BC signé — la trace et la corbeille disent la purge et nomment le fait", async () => {
    REEL = await compte(ids.sa, "SUPER_ADMIN");
    const r = await purger(ids.nee);
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(/signée par les Finances/);
    expect(await encoreLa(), "la demande et son BC partent ; la demande réelle reste").toEqual({ nee: 0, bcNee: 0, normale: 1, bcNormale: 1 });

    const rec = await prisma.deletedRecord.findFirstOrThrow({ where: { kind: "SPONSORING", sourceId: ids.nee, restoredAt: null } });
    recId = rec.id;
    expect(rec.deletedById).toBe(ids.sa);
    const lot = rec.lot as { lignes: { modele: string; donnees: { id?: string } }[]; motif?: string };
    expect(lot.lignes.some((l) => l.modele === "LegalDocument" && l.donnees.id === ids.bcNee), "le BC signé est dans le MÊME lot").toBe(true);
    expect(lot.motif).toMatch(/^Purge de recette \(Agir comme\) — passé outre : la pièce .*signée par les Finances/);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { actorId: ids.sa, action: "DELETE", entityId: ids.nee } });
    expect(audit.summary).toMatch(/^Purge de recette \(Agir comme\) — /);
    expect(audit.summary).toContain(`créée en « Agir comme » par ${TAG} Amine en tant que ${TAG} Leila`);
    expect(audit.summary).toContain(`purgée par ${TAG} Djalil`);
    expect(audit.summary).toMatch(/passé outre : la pièce .*a été signée par les Finances/);
    expect((await demandesNeesDeLaRecette()).some((d) => d.id === ids.nee), "partie, elle quitte la liste").toBe(false);
  });

  it("la restauration ordinaire de la corbeille rend la demande ET son BC signé, à l'identique", async () => {
    ACTEUR = await compte(ids.sa, "SUPER_ADMIN");
    const r = await restoreDeletedRecord(fd({ id: recId }));
    expect(r.ok, r.error).toBe(true);
    expect(await encoreLa()).toEqual(TOUT_LA);
    const bc = await prisma.legalDocument.findUniqueOrThrow({ where: { id: ids.bcNee } });
    expect({ signe: bc.signedById, demande: bc.sourceId }).toEqual({ signe: ids.sa, demande: ids.nee });
    expect((await prisma.deletedRecord.findUniqueOrThrow({ where: { id: recId } })).restoredAt).not.toBeNull();
  });

  it("la règle de tous ne bouge pas : la suppression ordinaire refuse toujours la demande au BC signé", async () => {
    ACTEUR = await compte(ids.sa, "SUPER_ADMIN");
    const r = await superAdminDelete(fd({ kind: "SPONSORING", id: ids.nee }));
    expect(r.error).toMatch(/signée par les Finances/);
    expect(await encoreLa()).toEqual(TOUT_LA);
  });
});
