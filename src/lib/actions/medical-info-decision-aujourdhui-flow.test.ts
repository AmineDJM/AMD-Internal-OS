import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { OBJET_DECISION_INFO_MED } from "@/lib/medical-info/decideur";
import { getActionCenter } from "@/lib/queries/action-center";
import { chargerAujourdhui } from "@/lib/queries/aujourdhui-espace";
import { grouperAFaire } from "@/lib/espace/a-faire";
import { requestDeclareDecision } from "./medical-info-actions";
import { decideValidation } from "./validation-actions";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « MON ESPACE / AUJOURD'HUI » — LA DÉCISION D'INFORMATION MÉDICALE PAR SON NOM (recette du 20/12/2026, PN20b).
 *
 * Le pharmacien soumet sa lecture (« déclarer à l'ANPP ») : la demande va au Directeur des Opérations. Yacine la cherchait
 * dans « Aujourd'hui » — elle y était, sous « 1 validation à faire », sans qu'il y reconnaisse l'information médicale. Joué
 * par les vraies actions et les vraies lectures (`requestDeclareDecision`, `getActionCenter`, `chargerAujourdhui`,
 * `grouperAFaire`, `decideValidation`) : le directeur lit « Décision d'information médicale à trancher », la ligne nomme le
 * dossier, dans « Aujourd'hui » ; une demande d'avant la nature (`objectType` vide, objet `MEDICAL_INFO_DECLARATION`) aussi ;
 * tranchée, elle s'en va ; le pharmacien ne la voit jamais chez lui. Le compteur des validations la compte toujours.
 *
 * D'autres bancs créent des Directeurs des Opérations et des dossiers le temps de leur passage : on vérifie que NOTRE ligne
 * est là, jamais qu'elle est la seule.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__midecaujd${Date.now()}__`;
const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const TITRE_1 = "Décision d'information médicale à trancher";
const TITRE_N = /^\d+ décisions d'information médicale à trancher$/;

async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  const access = await getAccess(id, u.role as SessionUser["role"]);
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], secondaryRole: null, access, mustChangePassword: false };
}

/** Les lignes de « À faire » qui nomment ce dossier : leur groupe, leur titre, et tout ce qu'elles disent. */
async function lignesDuDossier(userId: string, dossier: string) {
  const u = await actorFor(userId);
  const af = grouperAFaire((await chargerAujourdhui(u)).lots);
  return af.groupes.flatMap((g) => g.lignes
    .map((l) => ({ groupe: g.cle, titre: l.titre, texte: [l.titre, l.sousTitre ?? "", ...l.sousLignes.map((s) => `${s.titre} ${s.sousTitre ?? ""}`)].join(" | ") }))
    .filter((l) => l.texte.includes(dossier)));
}

suite("Information médicale — la décision du Directeur des Opérations, nommée dans « Aujourd'hui »", () => {
  let primId = "", odId = "";
  const label = { courant: `${TAG}Congrès de cardiologie`, ancien: `${TAG}Journée de pneumologie` };
  const decl = { courant: "", ancien: "" };

  async function nettoyer() {
    const comptes = (await prisma.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } })).map((u) => u.id);
    const ids = (await prisma.medicalInfoDeclaration.findMany({ where: { label: { startsWith: TAG } }, select: { id: true } })).map((d) => d.id);
    const demandes = (await prisma.validationRequest.findMany({ where: { OR: [{ entityType: "MEDICAL_INFO_DECLARATION", entityId: { in: ids } }, { requesterId: { in: comptes } }] }, select: { id: true } })).map((v) => v.id);
    await prisma.validationStep.deleteMany({ where: { requestId: { in: demandes } } }).catch(() => {});
    await prisma.user.updateMany({ where: { id: { in: comptes } }, data: { isActive: false } }).catch(() => {});
    // NOTRE directeur, actif pendant le banc, a aussi été saisi par les demandes des bancs voisins : ses étapes partent avec lui.
    await prisma.validationStep.deleteMany({ where: { validatorId: { in: comptes }, request: { objectType: OBJET_DECISION_INFO_MED } } }).catch(() => {});
    await prisma.validationRequest.deleteMany({ where: { id: { in: demandes } } }).catch(() => {});
    await prisma.comment.deleteMany({ where: { entityType: "MEDICAL_INFO_DECLARATION", entityId: { in: ids } } }).catch(() => {});
    await prisma.medicalInfoDeclaration.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    // Les autres Directeurs des Opérations actifs de la base ont été notifiés aussi : leurs avis nomment NOS dossiers.
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: comptes } }, { body: { contains: TAG } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: comptes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => {});
  }

  const dossier = async (l: string) => (await prisma.medicalInfoDeclaration.create({
    data: {
      reference: `DIM-2035-${Math.floor(Math.random() * 900000 + 100000)}`, sourceType: "EVENT",
      sourceId: `${TAG}src-${Math.random().toString(36).slice(2)}`, label: l, pharmacistId: primId,
    },
  })).id;
  const soumettre = async (id: string) => {
    ACTOR = await actorFor(primId);
    const r = await requestDeclareDecision(undefined, form({ id, intent: "DECLARE" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    return (await prisma.medicalInfoDeclaration.findUniqueOrThrow({ where: { id } })).declareValidationId!;
  };
  const etapeDe = async (requestId: string) => (await prisma.validationStep.findFirstOrThrow({ where: { requestId, validatorId: odId } })).id;

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"]) => prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } });
    const [prim, od] = await Promise.all([mk("prim", "MEDICAL_INFO_PHARMACIST"), mk("od", "OPERATIONS_DIRECTOR")]);
    primId = prim.id; odId = od.id;
    decl.courant = await dossier(label.courant);
    decl.ancien = await dossier(label.ancien);
  }, 120_000);
  afterAll(nettoyer, 120_000);

  it("le pharmacien soumet sa lecture : chez le directeur, une ligne « Information médicale — À trancher », même objet et même lien", async () => {
    const vId = await soumettre(decl.courant);
    const stepId = await etapeDe(vId);
    const centre = await getActionCenter(await actorFor(odId));
    const ligne = centre.items.find((i) => i.objet === `VALIDATION_REQUEST:${vId}`);
    expect(ligne).toMatchObject({
      key: `im-decision-${stepId}`, module: "Information médicale", statusLabel: "À trancher", kind: "validation",
      href: `/validations?focus=${stepId}#val-${stepId}`,
    });
    expect(ligne!.title).toContain(label.courant);
    expect(centre.items.some((i) => i.key === `val-${stepId}`), "plus de ligne « Validations » pour la même étape").toBe(false);
    // Le compteur des validations la compte toujours (genre `validation`).
    expect(centre.stats.validations).toBeGreaterThanOrEqual(1);
  });

  it("« Aujourd'hui » du directeur : le groupe nommé, la ligne nomme le dossier", async () => {
    const lignes = await lignesDuDossier(odId, label.courant);
    expect(lignes, JSON.stringify(lignes)).toHaveLength(1);
    expect(lignes[0]!.groupe).toBe("aujourdhui");
    expect(lignes[0]!.titre === TITRE_1 || TITRE_N.test(lignes[0]!.titre), lignes[0]!.titre).toBe(true);
  });

  it("une demande d'avant la nature (objet « déclaration », sans nature) se nomme de même", async () => {
    const vId = await soumettre(decl.ancien);
    await prisma.validationRequest.update({ where: { id: vId }, data: { objectType: null } });
    const stepId = await etapeDe(vId);
    const centre = await getActionCenter(await actorFor(odId));
    expect(centre.items.find((i) => i.objet === `VALIDATION_REQUEST:${vId}`)?.key).toBe(`im-decision-${stepId}`);
    const lignes = await lignesDuDossier(odId, label.ancien);
    expect(lignes.map((l) => l.groupe)).toEqual(["aujourdhui"]);
    expect(lignes[0]!.titre === TITRE_1 || TITRE_N.test(lignes[0]!.titre), lignes[0]!.titre).toBe(true);
  });

  it("le pharmacien ne la voit jamais chez lui", async () => {
    const centre = await getActionCenter(await actorFor(primId));
    expect(centre.items.filter((i) => i.key.startsWith("im-decision-"))).toEqual([]);
    for (const l of Object.values(label)) {
      const lignes = await lignesDuDossier(primId, l);
      expect(lignes.filter((x) => x.titre === TITRE_1 || TITRE_N.test(x.titre))).toEqual([]);
    }
  });

  it("le directeur tranche : la ligne s'en va de son « Aujourd'hui »", async () => {
    const vId = (await prisma.medicalInfoDeclaration.findUniqueOrThrow({ where: { id: decl.courant } })).declareValidationId!;
    ACTOR = await actorFor(odId);
    const r = await decideValidation(form({ stepId: await etapeDe(vId), decision: "APPROVED" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await lignesDuDossier(odId, label.courant)).toEqual([]);
    // L'autre décision, pas encore tranchée, reste.
    expect((await lignesDuDossier(odId, label.ancien)).map((l) => l.groupe)).toEqual(["aujourdhui"]);
  });
});
