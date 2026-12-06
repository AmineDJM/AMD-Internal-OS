import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { addAdProComment, marquerDiscussionLue } from "../actions-discussion";
import { etatDeLaDiscussion } from "./discussion-lecture";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__bulle${Date.now().toString(36)}__`;

async function actorFor(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}

/**
 * LA BULLE DE DISCUSSION ET SA PASTILLE (Direction, 06/12/2026) — par les VRAIES actions : un message des autres allume
 * la pastille, l'ouverture de la bulle l'éteint, ses propres messages ne la rallument jamais, et une personne hors du
 * dossier ne peut rien marquer.
 */
suite("Ad & Pro — la bulle de discussion : le point rouge des nouveaux messages", () => {
  let aId = "", bId = "", etrangerId = "", demandeId = "";
  const fd = (champs: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(champs)) f.set(k, v); return f; };
  const ecrire = async (qui: string, body: string) => {
    ACTOR = await actorFor(qui, "DIRECTION");
    const r = await addAdProComment(fd({ entityType: "SPONSORING", entityId: demandeId, body: `${TAG}${body}` }));
    expect(r.ok, r.ok === false ? r.error : "").toBe(true);
  };

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"]) =>
      prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    aId = (await mk("a", "DIRECTION")).id;
    bId = (await mk("b", "DIRECTION")).id;
    etrangerId = (await mk("etranger", "LOGISTICS_MANAGER")).id;
    demandeId = (await prisma.sponsoringRequest.create({
      data: { reference: `${TAG}SPO-1`, institution: `${TAG}Asso`, type: "Congrès", requesterId: aId },
      select: { id: true },
    })).id;
  });

  afterAll(async () => {
    await prisma.discussionLecture.deleteMany({ where: { entityId: demandeId } }).catch(() => {});
    await prisma.comment.deleteMany({ where: { entityId: demandeId } }).catch(() => {});
    await prisma.sponsoringRequest.deleteMany({ where: { reference: { startsWith: TAG } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
    await prisma.$disconnect().catch(() => {});
  });

  it("un message des AUTRES allume la pastille ; ses propres messages, jamais", async () => {
    await ecrire(aId, "Le programme est arrivé.");
    expect(await etatDeLaDiscussion(bId, "SPONSORING", demandeId)).toEqual({ total: 1, nonLus: 1 });
    expect(await etatDeLaDiscussion(aId, "SPONSORING", demandeId), "son propre message n'est pas « nouveau » pour lui").toEqual({ total: 1, nonLus: 0 });
  });

  it("ouvrir la bulle l'éteint — un nouveau message la rallume, un seul", async () => {
    ACTOR = await actorFor(bId, "DIRECTION");
    expect((await marquerDiscussionLue(fd({ entityType: "SPONSORING", entityId: demandeId }))).ok).toBe(true);
    expect((await etatDeLaDiscussion(bId, "SPONSORING", demandeId)).nonLus).toBe(0);
    // Deux ouvertures n'écrivent qu'une marque (une ligne par personne et par fil).
    expect((await marquerDiscussionLue(fd({ entityType: "SPONSORING", entityId: demandeId }))).ok).toBe(true);
    expect(await prisma.discussionLecture.count({ where: { userId: bId, entityId: demandeId } })).toBe(1);
    await new Promise((r) => setTimeout(r, 5));
    await ecrire(aId, "Le devis du traiteur aussi.");
    expect(await etatDeLaDiscussion(bId, "SPONSORING", demandeId)).toEqual({ total: 2, nonLus: 1 });
    // Sa réponse ne rallume pas SA pastille.
    await ecrire(bId, "Merci, je regarde.");
    expect((await etatDeLaDiscussion(bId, "SPONSORING", demandeId)).nonLus).toBe(1);
  });

  it("une personne HORS du dossier ne marque rien — et une nature hors du pôle est refusée", async () => {
    ACTOR = await actorFor(etrangerId, "LOGISTICS_MANAGER");
    const r = await marquerDiscussionLue(fd({ entityType: "SPONSORING", entityId: demandeId }));
    expect(r.ok).toBe(false);
    expect(await prisma.discussionLecture.count({ where: { userId: etrangerId } })).toBe(0);
    ACTOR = await actorFor(aId, "DIRECTION");
    expect((await marquerDiscussionLue(fd({ entityType: "REGULATORY_PRODUCT", entityId: demandeId }))).ok).toBe(false);
  });
});
