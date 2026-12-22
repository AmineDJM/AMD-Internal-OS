import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import {
  genererConvocationEntretien, genererTitreOuAttestationConge, preparerConvocationEntretien, preparerTitreOuAttestationConge,
} from "@/modules/rh/actions-generation-rh";
import sharp from "sharp";
import { deposerVisuel } from "@/lib/signature-en-ligne/visuels";
import { refusAnnulationDemandeRh } from "@/lib/annulations/regles";
import { etatSignatureDemandeRh, getHrRequestQueue, getHrRequestsPretes, lireDemandeRh } from "@/modules/rh/api";
import { signerDocumentDemandeRh } from "../signature-rh/signer";
import { REFUS_ENTREVUE_NON_CONFIRMEE } from "./convocation-depot";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zdocrh${Date.now().toString(36)}`;
async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], access: await getAccess(id, u.role), mustChangePassword: false } as CurrentUser;
}
const form = (o: Record<string, string>): FormData => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES GÉNÉRATEURS DU LOT B (20/12/2026), PAR LES VRAIS POINTS D'ENTRÉE — titre de congé, attestation de congé, convocation.
 *
 * Préparer : prérempli par la fiche (poste, embauche), le DERNIER congé annuel accordé (période, jours, reprise au
 * lendemain, solde de la fiche), la société et son siège, la date confirmée de l'entrevue (à Alger), le signataire désigné.
 * Générer : la référence au registre NNN/DG/AAAA, le PDF rattaché CACHÉ au salarié, la demande « en cours », la signataire
 * désignée — la file dit « À signer — <nom> ». Refusé : ce qui manque, l'entrevue non confirmée, une demande hors périmètre.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Titre / attestation de congé et convocation — préparés, générés, à signer", () => {
  let rhId = "", sigId = "", delegueId = "", companyId = "", autreCompanyId = "", employeeId = "", rhEmpId = "", sigEmpId = "", autreEmpId = "";
  let titreId = "", attestationId = "", entrevueId = "", entrevueNonConfirmeeId = "", horsPerimetreId = "", leaveId = "", dossierArchiveId = "";

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"], name = `${TAG} ${n}`) => prisma.user.create({ data: { name, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    rhId = (await mk("rh", "DIRECTION")).id;
    delegueId = (await mk("delegue", "MEDICAL_DELEGATE")).id;
    sigId = (await mk("sig", "DIRECTION", `BELHADJ Sara ${TAG}`)).id;
    await prisma.userAccess.create({ data: { userId: sigId, module: "HR_SIGNATURE", canView: true, canUpdate: true, scope: "ALL" } });
    companyId = (await prisma.company.create({
      data: {
        name: `${TAG} Pharma`,
        legalIdentity: { create: { legalName: `${TAG} PHARMA`, legalForm: "SARL", managerName: "SAIDI Karim", managerTitle: "Gérant", headOffice: "12 rue Didouche Mourad, Alger" } },
        documentProfile: { create: { settings: { registreDG: true } } },
      },
    })).id;
    autreCompanyId = (await prisma.company.create({ data: { name: `${TAG} Autre` } })).id;
    rhEmpId = (await prisma.employee.create({ data: { fullName: `${TAG} RH`, companyId, userId: rhId } })).id;
    sigEmpId = (await prisma.employee.create({ data: { fullName: `BELHADJ Sara ${TAG}`, position: "DRH", companyId, userId: sigId } })).id;
    employeeId = (await prisma.employee.create({
      data: { fullName: `KACI Lina ${TAG}`, position: "Déléguée médicale", hireDate: new Date("2025-07-01T00:00:00Z"), companyId, leaveBalanceDays: 7.5 },
    })).id;
    autreEmpId = (await prisma.employee.create({ data: { fullName: `${TAG} Ailleurs`, companyId: autreCompanyId } })).id;
    await prisma.leaveRequest.create({ data: { employeeId, type: "ANNUAL", startDate: new Date("2026-07-01T00:00:00Z"), endDate: new Date("2026-07-10T00:00:00Z"), days: 10, status: "APPROVED" } });
    leaveId = (await prisma.leaveRequest.create({ data: { employeeId, type: "ANNUAL", startDate: new Date("2026-12-01T00:00:00Z"), endDate: new Date("2026-12-15T00:00:00Z"), days: 15, status: "APPROVED" } })).id;
    titreId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "LEAVE_TITLE", details: "Pour mon voyage" } })).id;
    attestationId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "LEAVE_CERTIFICATE" } })).id;
    entrevueId = (await prisma.hrDocumentRequest.create({
      data: { employeeId, type: "HR_INTERVIEW", details: "Point sur mon évolution", status: "READY", meetingAt: new Date("2027-01-05T09:30:00Z"), meetingConfirmedAt: new Date() },
    })).id;
    entrevueNonConfirmeeId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "HR_INTERVIEW", meetingAt: new Date("2027-01-06T09:00:00Z") } })).id;
    horsPerimetreId = (await prisma.hrDocumentRequest.create({ data: { employeeId: autreEmpId, type: "LEAVE_TITLE" } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const reqs = [titreId, attestationId, entrevueId, entrevueNonConfirmeeId, horsPerimetreId].filter(Boolean);
    const emps = [employeeId, rhEmpId, sigEmpId, autreEmpId].filter(Boolean);
    const comptes = [rhId, sigId, delegueId].filter(Boolean);
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: comptes } } }).catch(() => undefined);
    if (dossierArchiveId) {
      await prisma.hrDocumentRequest.updateMany({ where: { id: entrevueId }, data: { archivedNodeId: null } }).catch(() => undefined);
      await prisma.driveNode.deleteMany({ where: { parentId: dossierArchiveId } }).catch(() => undefined);
      await prisma.driveNode.deleteMany({ where: { id: dossierArchiveId } }).catch(() => undefined);
    }
    await prisma.signatureVisuelle.deleteMany({ where: { userId: { in: comptes } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityType: "HR_REQUEST", entityId: { in: reqs } }, { entityType: "EMPLOYEE", entityId: { in: emps } }, { actorId: { in: comptes } }] } }).catch(() => undefined);
    await prisma.documentReference.deleteMany({ where: { companyId: { in: [companyId, autreCompanyId] } } }).catch(() => undefined);
    await prisma.documentSequence.deleteMany({ where: { companyId: { in: [companyId, autreCompanyId] } } }).catch(() => undefined);
    await prisma.employeeDocument.deleteMany({ where: { employeeId: { in: emps } } }).catch(() => undefined);
    await prisma.hrDocumentRequest.deleteMany({ where: { id: { in: reqs } } }).catch(() => undefined);
    await prisma.leaveRequest.deleteMany({ where: { employeeId } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { id: { in: emps } } }).catch(() => undefined);
    await prisma.company.deleteMany({ where: { id: { in: [companyId, autreCompanyId] } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => undefined);
  });

  it("la porte : sans « Modifier » sur les demandes RH, rien ; hors périmètre, la demande est introuvable", async () => {
    ACTOR = await actorFor(delegueId);
    expect(await preparerTitreOuAttestationConge(form({ requestId: titreId }))).toEqual({ ok: false, error: "Non autorisé." });
    expect((await genererConvocationEntretien(form({ requestId: entrevueId }))).error).toBe("Non autorisé.");
    ACTOR = await actorFor(rhId);
    expect(await preparerTitreOuAttestationConge(form({ requestId: horsPerimetreId }))).toEqual({ ok: false, error: "Demande introuvable." });
    expect((await genererTitreOuAttestationConge(form({ requestId: horsPerimetreId }))).error).toBe("Demande introuvable.");
    expect(await preparerTitreOuAttestationConge(form({ requestId: entrevueId }))).toMatchObject({ ok: false, error: "Cette demande n'est ni un titre ni une attestation de congé." });
  }, 60_000);

  it("le titre : prérempli par la fiche et le dernier congé annuel accordé, puis généré — caché, en cours, à signer par la DRH", async () => {
    ACTOR = await actorFor(rhId);
    const p = await preparerTitreOuAttestationConge(form({ requestId: titreId }));
    if (!p.ok) throw new Error(p.error);
    expect(p.congeId).toBe(leaveId);
    expect(p.conges).toHaveLength(2);
    expect(p.champs).toMatchObject({
      salarie: `KACI Lina ${TAG}`, poste: "Déléguée médicale", dateEmbauche: "2025-07-01", typeConge: "congé annuel",
      du: "2026-12-01", au: "2026-12-15", jours: "15", dateReprise: "2026-12-16", solde: "7,5", signataire: `BELHADJ Sara ${TAG}`,
    });
    // L'ancien congé n'est pas le dernier annuel : son solde ne se devine pas.
    expect(p.conges[1].champs.solde).toBe("");
    expect(p.signataireId).toBe(sigId);

    // Ce qui manque est dit, rien n'est écrit.
    const manque = await genererTitreOuAttestationConge(form({ requestId: titreId, ...p.champs, civilite: "Madame", du: "", signataireId: sigId }));
    expect(manque.ok).toBe(false);
    expect(manque.error).toMatch(/^Pour générer le titre de congé, indiquez la période du congé/);
    expect(await prisma.employeeDocument.count({ where: { employeeId } })).toBe(0);

    const r = await genererTitreOuAttestationConge(form({ requestId: titreId, ...p.champs, civilite: "Madame", reference: "", referenceSuggeree: "", signataireId: sigId }));
    expect(r.ok, r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: titreId }, include: { fulfilment: true } });
    expect(d.status).toBe("IN_PROGRESS");
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
    expect(d.fulfilment?.mime).toBe("application/pdf");
    expect(d.fulfilment?.name).toMatch(/^Titre de congé \d{3}-DG-\d{4} — KACI Lina/);
    expect((await etatSignatureDemandeRh(titreId)).attente?.signataireId).toBe(sigId);
    // La file : « À signer — <nom> ».
    const file = await getHrRequestQueue({ id: employeeId });
    expect(file.find((x) => x.id === titreId)?.aSignerPar).toBe(`BELHADJ Sara ${TAG}`);
    expect(file.find((x) => x.id === attestationId)?.aSignerPar ?? null).toBeNull();
  }, 120_000);

  it("l'attestation de congé : même circuit, son propre registre", async () => {
    ACTOR = await actorFor(rhId);
    const p = await preparerTitreOuAttestationConge(form({ requestId: attestationId }));
    if (!p.ok) throw new Error(p.error);
    expect(p.nature).toBe("ATTESTATION");
    const r = await genererTitreOuAttestationConge(form({ requestId: attestationId, ...p.champs, civilite: "Madame", signataireId: sigId }));
    expect(r.ok, r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: attestationId }, include: { fulfilment: true } });
    expect(d.status).toBe("IN_PROGRESS");
    expect(d.fulfilment?.name).toMatch(/^Attestation de congé /);
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
  }, 120_000);

  it("la convocation : refusée tant que l'entrevue n'est pas confirmée ; préremplie par la date (Alger), le siège, l'objet ; générée", async () => {
    ACTOR = await actorFor(rhId);
    expect(await preparerConvocationEntretien(form({ requestId: entrevueNonConfirmeeId }))).toEqual({ ok: false, error: REFUS_ENTREVUE_NON_CONFIRMEE });
    expect((await genererConvocationEntretien(form({ requestId: entrevueNonConfirmeeId }))).error).toBe(REFUS_ENTREVUE_NON_CONFIRMEE);

    const p = await preparerConvocationEntretien(form({ requestId: entrevueId }));
    if (!p.ok) throw new Error(p.error);
    expect(p.champs).toMatchObject({
      dateEntretien: "2027-01-05", heureEntretien: "10:30", lieu: "12 rue Didouche Mourad, Alger", objet: "Point sur mon évolution", signataire: `BELHADJ Sara ${TAG}`,
    });
    const r = await genererConvocationEntretien(form({ requestId: entrevueId, ...p.champs, signataireId: sigId }));
    expect(r.ok, r.error).toBe(true);
    // L'entrevue confirmée RESTE « prête » (revue, 22/12/2026) : la règle des statuts ne la rouvre pas, le salarié ne peut
    // pas l'annuler ; la convocation attend sa signature quand même.
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: entrevueId }, include: { fulfilment: true } });
    expect(d.status).toBe("READY");
    expect(refusAnnulationDemandeRh(d.status)).not.toBeNull();
    expect(d.fulfilment?.name).toMatch(/^Convocation à un entretien /);
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
    expect((await etatSignatureDemandeRh(entrevueId)).attente?.signataireId).toBe(sigId);
    // Le filtre « Prêtes » et la fiche disent « À signer — <nom> ».
    expect((await getHrRequestsPretes({ id: employeeId })).find((x) => x.id === entrevueId)?.aSignerPar).toBe(`BELHADJ Sara ${TAG}`);
    expect((await lireDemandeRh(rhId, entrevueId))?.aSignerPar).toBe(`BELHADJ Sara ${TAG}`);
  }, 120_000);

  it("la convocation signée : remise au salarié, l'entrevue toujours « prête », et jointe au dossier déjà archivé à la confirmation", async () => {
    // L'archive faite à la confirmation de l'entrevue (un dossier du Drive des RH).
    dossierArchiveId = (await prisma.driveNode.create({ data: { name: `${TAG} entrevue`, type: "FOLDER", ownerId: rhId, createdById: rhId } })).id;
    await prisma.hrDocumentRequest.update({ where: { id: entrevueId }, data: { archivedNodeId: dossierArchiveId } });
    const png = (c: string) => sharp({ create: { width: 300, height: 150, channels: 4, background: c } }).png().toBuffer();
    expect(await deposerVisuel(sigId, "SIGNATURE", new File([await png("#1d4ed8")], "signature.png", { type: "image/png" }))).toBeNull();
    expect(await deposerVisuel(sigId, "CACHET", new File([await png("#b91c1c")], "cachet.png", { type: "image/png" }))).toBeNull();
    const r = await signerDocumentDemandeRh({ requestId: entrevueId, user: { id: sigId, name: `BELHADJ Sara ${TAG}`, estSuperAdmin: false, aLeDroit: true }, ip: null });
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: entrevueId }, include: { fulfilment: true } });
    expect(d.status).toBe("READY");
    expect(d.fulfilment?.visibleToEmployee).toBe(true);
    expect(d.fulfilment?.name).toMatch(/\(signé\)\.pdf$/);
    const archivee = await prisma.driveNode.findMany({ where: { parentId: dossierArchiveId, type: "FILE" }, select: { name: true } });
    expect(archivee.map((n) => n.name)).toEqual([d.fulfilment!.name]);
  }, 120_000);
});
