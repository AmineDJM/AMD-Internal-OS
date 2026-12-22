import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * LA FICHE D'UNE DEMANDE RH (20/12/2026) — `lireDemandeRh` ouvre une demande de TOUT statut et de tout âge, mais dans le
 * MÊME périmètre que la file (`clauseSalariesVisibles`) : une RH d'Alpha ne lit pas la demande d'un salarié de Beta, pas
 * même refusée ou annulée. L'historique se lit dans le journal (lignes rattachées à la demande) et dans les dates que la
 * demande porte ; une décision prise désormais (accorder un congé) y est rattachée par son id.
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }), headers: () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { lireDemandeRh } from "@/modules/rh/api";
import { decideHrLeave } from "@/modules/rh/actions-documents";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zdemrhfiche${Date.now()}`;
const ids = { A: "", B: "", rhA: "", rhB: "", salarieB: "", doc: "", refusee: "", annulee: "", conge: "" };
const acteurs: Record<"A" | "B", CurrentUser | null> = { A: null, B: null };
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

async function rh(nom: string, companyId: string): Promise<CurrentUser> {
  const u = await prisma.user.create({ data: { name: `${TAG} ${nom}`, email: `${TAG}${nom}@t.dz`, role: "COORDINATOR", passwordHash: "x" } });
  await prisma.employee.create({ data: { fullName: `${TAG} ${nom}`, companyId, userId: u.id, isActive: true } });
  await prisma.userAccess.create({ data: { userId: u.id, module: "HR_REQUESTS", canView: true, canUpdate: true, scope: "ALL" } });
  return { id: u.id, name: u.name, email: u.email, role: "COORDINATOR", secondaryRole: null, access: await getAccess(u.id, "COORDINATOR") } as unknown as CurrentUser;
}

suite("Demandes RH — la fiche d'une demande (lireDemandeRh)", () => {
  beforeAll(async () => {
    [ids.A, ids.B] = (await Promise.all(["Alpha", "Beta"].map((n) => prisma.company.create({ data: { name: `${TAG}${n}` } })))).map((c) => c.id);
    [acteurs.A, acteurs.B] = await Promise.all([rh("rha", ids.A), rh("rhb", ids.B)]);
    ids.rhA = acteurs.A!.id; ids.rhB = acteurs.B!.id;
    const salarie = await prisma.user.create({ data: { name: `${TAG} salarie`, email: `${TAG}salarie@t.dz`, role: "COORDINATOR", passwordHash: "x" } });
    ids.salarieB = (await prisma.employee.create({ data: { fullName: `${TAG} salarié B`, position: "Délégué", companyId: ids.B, userId: salarie.id, isActive: true } })).id;
    const ancienne = new Date("2025-03-01T09:00:00Z");
    const [doc, refusee, annulee, conge] = await Promise.all([
      prisma.hrDocumentRequest.create({ data: { employeeId: ids.salarieB, type: "WORK_CERTIFICATE", details: "Pour la banque" } }),
      prisma.hrDocumentRequest.create({ data: { employeeId: ids.salarieB, type: "SALARY_STATEMENT", status: "REJECTED", hrNote: "Hors délai", createdAt: ancienne, handledAt: ancienne, handledById: ids.rhB } }),
      prisma.hrDocumentRequest.create({ data: { employeeId: ids.salarieB, type: "WORK_CERTIFICATE", status: "CANCELLED", createdAt: ancienne } }),
      prisma.hrDocumentRequest.create({ data: { employeeId: ids.salarieB, type: "SPECIAL_LEAVE", periodStart: new Date("2027-01-04"), periodEnd: new Date("2027-01-05"), periodDays: 2 } }),
    ]);
    Object.assign(ids, { doc: doc.id, refusee: refusee.id, annulee: annulee.id, conge: conge.id });
    await prisma.auditLog.create({ data: { actorId: ids.rhB, action: "UPDATE", module: "RH", entityType: "HR_REQUEST", entityId: doc.id, field: "status", oldValue: "PENDING", newValue: "IN_PROGRESS", summary: `${TAG} prise en charge` } });
    await prisma.comment.create({ data: { entityType: "HR_REQUEST", entityId: doc.id, body: `${TAG} bonjour`, authorId: ids.rhB } });
  }, 60_000);

  afterAll(async () => {
    const users = [ids.rhA, ids.rhB];
    const demandes = [ids.doc, ids.refusee, ids.annulee, ids.conge];
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: users } }, { body: { contains: TAG } }] } }).catch(() => undefined);
    await prisma.hrDocumentRequest.deleteMany({ where: { employeeId: ids.salarieB } }).catch(() => undefined);
    await prisma.comment.deleteMany({ where: { entityId: { in: demandes } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: demandes } }] } }).catch(() => undefined);
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: TAG } } }).catch(() => undefined);
    await prisma.userAccess.deleteMany({ where: { userId: { in: users } } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => undefined);
    await prisma.company.deleteMany({ where: { id: { in: [ids.A, ids.B] } } }).catch(() => undefined);
  }, 60_000);

  it("hors périmètre : une RH d'une autre société ne lit rien, quel que soit le statut", async () => {
    for (const id of [ids.doc, ids.refusee, ids.annulee, ids.conge]) {
      expect(await lireDemandeRh(ids.rhA, id)).toBeNull();
    }
    expect(await lireDemandeRh(ids.rhB, "inexistante")).toBeNull();
    expect(await lireDemandeRh(ids.rhB, "")).toBeNull();
  });

  it("dans le périmètre : la demande, le salarié, la société, les pièces, le fil et le journal", async () => {
    const d = await lireDemandeRh(ids.rhB, ids.doc);
    expect(d).not.toBeNull();
    expect(d!.employeeName).toBe(`${TAG} salarié B`);
    expect(d!.employeePosition).toBe("Délégué");
    expect(d!.employeeCompany).toBe(`${TAG}Beta`);
    expect(d!.details).toBe("Pour la banque");
    expect(d!.fulfilment).toBeNull();
    expect(d!.comments.map((c) => c.body)).toEqual([`${TAG} bonjour`]);
    const textes = d!.historique.map((e) => e.texte);
    expect(textes[0]).toBe("Demande déposée");
    expect(textes).toContain(`${TAG} prise en charge`);
    expect(d!.historique.find((e) => e.texte === `${TAG} prise en charge`)?.par).toBe(`${TAG} rhb`);
  });

  it("tous statuts et tous âges : refusée et annulée de 2025 s'ouvrent, l'historique dit ce qu'il ne sait pas", async () => {
    const refusee = await lireDemandeRh(ids.rhB, ids.refusee);
    expect(refusee?.status).toBe("REJECTED");
    expect(refusee?.hrNote).toBe("Hors délai");
    expect(refusee?.handledByName).toBe(`${TAG} rhb`);
    // Aucun changement de statut au journal : la date de traitement portée par la demande en tient lieu.
    expect(refusee?.historique.some((e) => e.texte === "Traitée par les RH" && e.source === "demande")).toBe(true);
    expect(refusee?.manques.some((m) => m.includes("20/12/2026"))).toBe(true);
    expect((await lireDemandeRh(ids.rhB, ids.annulee))?.status).toBe("CANCELLED");
  });

  it("une décision prise désormais est rattachée à la demande dans le journal (accord d'un congé)", async () => {
    ACTOR = acteurs.B;
    expect((await decideHrLeave(form({ id: ids.conge, decision: "APPROVE" }))).ok).toBe(true);
    const d = await lireDemandeRh(ids.rhB, ids.conge);
    expect(d?.status).toBe("APPROVED");
    const accord = d?.historique.find((e) => e.source === "journal" && e.texte.includes("accordée"));
    expect(accord?.par).toBe(`${TAG} rhb`);
    // Un événement, une ligne : la date de traitement que l'accord a posée n'est pas reprise à côté de sa ligne d'audit.
    expect(d?.historique.some((e) => e.texte === "Traitée par les RH")).toBe(false);
    expect(d?.manques).toEqual([]);
  });
});
