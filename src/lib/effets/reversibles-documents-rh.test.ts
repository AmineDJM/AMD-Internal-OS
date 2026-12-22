import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES GÉNÉRATEURS DU LOT B, RÉVERSIBLES (Direction, 20/12/2026) — `genererTitreOuAttestationConge` et
 * `genererConvocationEntretien` EXÉCUTÉES au clic de l'écran (journal des effets, `annulable.gesteId`), puis ANNULÉES (le
 * bouton « Annuler ») contre la base : la pièce générée (Word et PDF) est retirée, la demande retrouve son statut d'avant
 * (« soumise » pour le titre, « prête » pour l'entrevue confirmée), et plus rien n'attend de signature.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { annulerGeste } from "@/lib/effets/annulation";
import { genererConvocationEntretien, genererTitreOuAttestationConge } from "@/modules/rh/actions-generation-rh";
import { etatSignatureDemandeRh, tachesSignatureRh } from "@/modules/rh/api";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zdocrhrev${Date.now().toString(36)}`;
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], access: await getAccess(id, u.role), mustChangePassword: false } as CurrentUser;
}
const commun = (sigId: string) => ({
  reference: "", referenceSuggeree: "", civilite: "Madame", salarie: `KACI Lina ${TAG}`, poste: "Déléguée médicale", societe: `${TAG} Pharma`,
  societeSignature: `${TAG} Pharma`, signataireCivilite: "Madame", signataire: `Sara ${TAG}`, signataireFonction: "DRH", lieuSignature: "Alger",
  dateSignature: "2026-12-20", signataireId: sigId,
});

suite("titre de congé et convocation — exécuter, puis annuler", () => {
  let rhId = "", sigId = "", companyId = "", employeeId = "", titreId = "", entrevueId = "";

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"], name = `${TAG} ${n}`) => prisma.user.create({ data: { name, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    rhId = (await mk("rh", "DIRECTION")).id;
    sigId = (await mk("sig", "MEDICAL_DELEGATE", `Sara ${TAG}`)).id;
    await prisma.userAccess.create({ data: { userId: sigId, module: "HR_SIGNATURE", canView: true, canUpdate: true, scope: "ALL" } });
    companyId = (await prisma.company.create({ data: { name: `${TAG} Pharma` } })).id;
    employeeId = (await prisma.employee.create({ data: { fullName: `KACI Lina ${TAG}`, companyId } })).id;
    titreId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "LEAVE_TITLE" } })).id;
    entrevueId = (await prisma.hrDocumentRequest.create({
      data: { employeeId, type: "HR_INTERVIEW", details: "Mon évolution", status: "READY", meetingAt: new Date("2027-01-05T09:30:00Z"), meetingConfirmedAt: new Date() },
    })).id;
    ACTOR = await actorFor(rhId);
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const comptes = [rhId, sigId];
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: comptes } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityType: "HR_REQUEST", entityId: { in: [titreId, entrevueId] } }, { entityType: "EMPLOYEE", entityId: employeeId }, { actorId: { in: comptes } }] } }).catch(() => undefined);
    await prisma.documentReference.deleteMany({ where: { companyId } }).catch(() => undefined);
    await prisma.documentSequence.deleteMany({ where: { companyId } }).catch(() => undefined);
    await prisma.employeeDocument.deleteMany({ where: { employeeId } }).catch(() => undefined);
    await prisma.hrDocumentRequest.deleteMany({ where: { id: { in: [titreId, entrevueId] } } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { id: employeeId } }).catch(() => undefined);
    await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => undefined);
  });

  it("genererTitreOuAttestationConge → annulé : la pièce retirée, la demande de nouveau « soumise », plus de signature attendue", async () => {
    const r = await genererTitreOuAttestationConge(fd({
      requestId: titreId, ...commun(sigId), typeConge: "congé annuel", du: "2026-12-01", au: "2026-12-15", jours: "15", dateReprise: "2026-12-16", solde: "", dateEmbauche: "",
    }));
    expect(r.ok, r.error).toBe(true);
    const gesteId = (r as { annulable?: { gesteId?: string } }).annulable?.gesteId;
    expect(gesteId, JSON.stringify(r)).toBeTruthy();
    const genere = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: titreId } });
    expect(genere.status).toBe("IN_PROGRESS");
    expect(await prisma.employeeDocument.count({ where: { employeeId } })).toBe(2);

    const a = await annulerGeste(gesteId!, ACTOR!);
    if ("refus" in a) throw new Error(a.refus);
    const apres = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: titreId }, include: { fulfilment: true } });
    expect(apres.status).toBe("PENDING");
    expect(apres.fulfilment).toBeNull();
    expect(await prisma.employeeDocument.count({ where: { employeeId } })).toBe(0);
    expect((await etatSignatureDemandeRh(titreId)).attente).toBeNull();
  }, 120_000);

  it("genererConvocationEntretien → annulé : l'entrevue confirmée redevient « prête », sans convocation", async () => {
    const r = await genererConvocationEntretien(fd({
      requestId: entrevueId, ...commun(sigId), dateEntretien: "2027-01-05", heureEntretien: "10:30", lieu: "Siège, Alger", objet: "Mon évolution",
    }));
    expect(r.ok, r.error).toBe(true);
    const gesteId = (r as { annulable?: { gesteId?: string } }).annulable?.gesteId;
    expect(gesteId, JSON.stringify(r)).toBeTruthy();
    // L'entrevue confirmée reste « prête » (revue, 22/12/2026) : la génération ne la rouvre pas.
    expect((await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: entrevueId } })).status).toBe("READY");
    expect((await etatSignatureDemandeRh(entrevueId)).attente?.signataireId).toBe(sigId);

    const a = await annulerGeste(gesteId!, ACTOR!);
    if ("refus" in a) throw new Error(a.refus);
    const apres = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: entrevueId }, include: { fulfilment: true } });
    expect(apres.status).toBe("READY");
    expect(apres.fulfilment).toBeNull();
    expect(await prisma.employeeDocument.count({ where: { employeeId } })).toBe(0);
    expect((await etatSignatureDemandeRh(entrevueId)).attente).toBeNull();
  }, 120_000);

  it("une RÉGÉNÉRATION annulée : la version précédente revient à la demande ET reste signable, par sa propre désignation", async () => {
    const saisie = () => fd({
      requestId: titreId, ...commun(sigId), typeConge: "congé annuel", du: "2026-12-01", au: "2026-12-15", jours: "15", dateReprise: "2026-12-16", solde: "", dateEmbauche: "",
    });
    const v1 = await genererTitreOuAttestationConge(saisie());
    expect(v1.ok, v1.error).toBe(true);
    const premiere = (await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: titreId }, include: { fulfilment: true } })).fulfilment?.id;
    expect(premiere).toBeTruthy();
    const v2 = await genererTitreOuAttestationConge(saisie());
    expect(v2.ok, v2.error).toBe(true);
    const gesteId = (v2 as { annulable?: { gesteId?: string } }).annulable?.gesteId;
    expect(gesteId, JSON.stringify(v2)).toBeTruthy();
    expect((await etatSignatureDemandeRh(titreId)).attente?.documentId).not.toBe(premiere);

    const a = await annulerGeste(gesteId!, ACTOR!);
    if ("refus" in a) throw new Error(a.refus);
    const apres = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: titreId }, include: { fulfilment: true } });
    expect(apres.fulfilment?.id).toBe(premiere);
    expect(apres.fulfilment?.visibleToEmployee).toBe(false);
    expect(apres.status).toBe("IN_PROGRESS");
    expect((await etatSignatureDemandeRh(titreId)).attente).toMatchObject({ signataireId: sigId, documentId: premiere });
    expect((await tachesSignatureRh(sigId)).map((t) => t.requestId)).toContain(titreId);
  }, 180_000);
});
