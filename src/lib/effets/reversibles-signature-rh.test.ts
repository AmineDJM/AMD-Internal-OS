import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA SIGNATURE EN LIGNE D'UN DOCUMENT RH, RÉVERSIBLE (Direction, 20/12/2026) — `signerDocumentRh` EXÉCUTÉE au clic de l'écran
 * (journal des effets, `annulable.gesteId`), puis ANNULÉE (le bouton « Annuler ») contre la base : la demande revient « en
 * cours », la pièce non signée lui est rattachée de nouveau, cachée au salarié, la pièce signée est retirée — et le document
 * attend de nouveau sa signature. Le Super Admin la repose alors, en suppléance de la signataire désignée.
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
import { deposerVisuel } from "@/lib/signature-en-ligne/visuels";
import { genererOrdreDeMission } from "@/modules/rh/actions-documents";
import { signerDocumentRh } from "@/modules/rh/actions-signature-rh";
import { etatSignatureDemandeRh } from "@/modules/rh/api";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zsigrhrev${Date.now().toString(36)}`;
const MDP = "banc-signature-rh";
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const png = (couleur: string) => sharp({ create: { width: 300, height: 150, channels: 4, background: couleur } }).png().toBuffer();
async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], access: await getAccess(id, u.role), mustChangePassword: false } as CurrentUser;
}

suite("signature RH en ligne — exécuter, puis annuler", () => {
  let rhId = "", sigId = "", adminId = "", companyId = "", employeeId = "", requestId = "";

  beforeAll(async () => {
    const hash = await bcrypt.hash(MDP, 4);
    const mk = (n: string, role: SessionUser["role"], name = `${TAG} ${n}`) => prisma.user.create({ data: { name, email: `${TAG}${n}@t.dz`, role, passwordHash: hash } });
    rhId = (await mk("rh", "DIRECTION")).id;
    sigId = (await mk("sig", "MEDICAL_DELEGATE", `Sara ${TAG}`)).id;
    adminId = (await mk("admin", "SUPER_ADMIN", `Admin ${TAG}`)).id;
    await prisma.userAccess.create({ data: { userId: sigId, module: "HR_SIGNATURE", canView: true, canUpdate: true, scope: "ALL" } });
    companyId = (await prisma.company.create({ data: { name: `${TAG} Pharma` } })).id;
    employeeId = (await prisma.employee.create({ data: { fullName: `Lina ${TAG}`, companyId } })).id;
    requestId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "MISSION_ORDER" } })).id;
    for (const userId of [sigId, adminId]) {
      expect(await deposerVisuel(userId, "SIGNATURE", new File([await png("#1d4ed8")], "s.png", { type: "image/png" }))).toBeNull();
      expect(await deposerVisuel(userId, "CACHET", new File([await png("#b91c1c")], "c.png", { type: "image/png" }))).toBeNull();
    }
    ACTOR = await actorFor(rhId);
    const f = fd({
      requestId, dateEmission: "2026-12-20", reference: `777/DPG/2026`, entreprise: `${TAG} Pharma`, adresse: "Alger", collaborateur: `Lina ${TAG}`,
      fonction: "Déléguée", objet: "de visiter les pharmacies", destination: "Blida", transport: "Véhicule de service", signataireId: sigId, signataireFonction: "DRH",
    });
    f.append("dateDepart", "2026-12-22"); f.append("dateRetour", "2026-12-22");
    const g = await genererOrdreDeMission(f);
    expect(g.ok, g.error).toBe(true);
  }, 90_000);

  afterAll(async () => {
    ACTOR = null;
    const comptes = [rhId, sigId, adminId];
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: comptes } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityType: "HR_REQUEST", entityId: requestId }, { entityType: "EMPLOYEE", entityId: employeeId }, { actorId: { in: comptes } }] } }).catch(() => undefined);
    await prisma.signatureVisuelle.deleteMany({ where: { userId: { in: comptes } } }).catch(() => undefined);
    await prisma.employeeDocument.deleteMany({ where: { employeeId } }).catch(() => undefined);
    await prisma.hrDocumentRequest.deleteMany({ where: { id: requestId } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { id: employeeId } }).catch(() => undefined);
    await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => undefined);
  });

  it("signerDocumentRh → annulé : la demande en cours, la pièce non signée rattachée et cachée, la pièce signée retirée", async () => {
    const avant = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(avant.status).toBe("IN_PROGRESS");
    ACTOR = await actorFor(sigId);
    const r = await signerDocumentRh(fd({ requestId, lu: "oui", motDePasse: MDP }));
    expect(r.ok, r.error).toBe(true);
    const gesteId = (r as { annulable?: { gesteId?: string } }).annulable?.gesteId;
    expect(gesteId, JSON.stringify(r)).toBeTruthy();
    const signe = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(signe.status).toBe("READY");
    const signeId = signe.fulfilment!.id;

    const a = await annulerGeste(gesteId!, ACTOR);
    if ("refus" in a) throw new Error(a.refus);
    const apres = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(apres.status).toBe("IN_PROGRESS");
    expect(apres.fulfilment?.id).toBe(avant.fulfilment!.id);
    expect(apres.fulfilment?.visibleToEmployee).toBe(false);
    expect(await prisma.employeeDocument.count({ where: { id: signeId } })).toBe(0);
    expect((await etatSignatureDemandeRh(requestId)).attente?.signataireId).toBe(sigId);
  }, 90_000);

  it("le Super Admin la signe ensuite EN SUPPLÉANCE de la signataire désignée", async () => {
    ACTOR = await actorFor(adminId);
    const r = await signerDocumentRh(fd({ requestId, lu: "oui", motDePasse: MDP }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toMatch(new RegExp(`en suppléance de Sara ${TAG}`));
    const etat = await etatSignatureDemandeRh(requestId);
    expect(etat.signee?.titre).toBe(`Super Admin, en suppléance de Sara ${TAG}`);
  }, 90_000);
});
