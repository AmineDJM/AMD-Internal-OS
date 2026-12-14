import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, requireModule: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { fixerObjectifVente } from "@/lib/actions/objectifs-vente-actions";
import { objectifsDuMois } from "./objectifs-vente-donnees";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__lot8objectifs__";
// UN MOIS À L'ÉCART de toute vente réelle : le réalisé de ce mois ne vient que de ce banc.
const ANNEE = 2099, MOIS = 6;

async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  const access = await getAccess(id, u.role as SessionUser["role"]);
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], secondaryRole: u.secondaryRole as SessionUser["role"] | null, access, mustChangePassword: false } as CurrentUser;
}
const form = (fields: Record<string, string>): FormData => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};

/**
 * LES OBJECTIFS DE VENTE (lot 8 du plan CRM & délégués) — par la vraie action et la vraie base : le réalisé tiré des
 * ventes PCH importées, partagé à parts égales quand deux délégués couvrent un établissement ; la cible fixée par le
 * superviseur de la BU, refusée à un délégué ; un montant illisible refusé ; 0 retire l'objectif.
 */
suite("Force de vente — les objectifs de vente (lot 8)", () => {
  const ids: Record<string, string> = {};

  async function nettoyer() {
    const users = await prisma.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } });
    const uids = users.map((u) => u.id);
    await prisma.pchVenteImport.deleteMany({ where: { empreinte: { startsWith: TAG } } });
    if (uids.length) {
      await prisma.objectifVente.deleteMany({ where: { repId: { in: uids } } });
      await prisma.salesRepProfile.deleteMany({ where: { repId: { in: uids } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: uids } } }).catch(() => undefined);
    }
    await prisma.businessUnit.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.medicalInstitution.deleteMany({ where: { name: { startsWith: TAG } } });
    await retirerComptesEtSemis({ where: { id: { in: uids } } });
  }

  beforeAll(async () => {
    await nettoyer();
    const faire = (nom: string, role: string) =>
      prisma.user.create({ data: { name: `${TAG}${nom}`, email: `${TAG}${nom}@t.dz`, role: role as never, passwordHash: "x" } });
    const [kam1, kam2, sup] = await Promise.all([faire("kam1", "MEDICAL_DELEGATE"), faire("kam2", "MEDICAL_DELEGATE"), faire("sup", "NATIONAL_SALES")]);
    Object.assign(ids, { kam1: kam1.id, kam2: kam2.id, sup: sup.id });
    const bu = await prisma.businessUnit.create({ data: { name: `${TAG}Cardio`, supervisorId: sup.id }, select: { id: true } });
    await prisma.salesRepProfile.createMany({ data: [{ repId: kam1.id, businessUnitId: bu.id }, { repId: kam2.id, businessUnitId: bu.id }] });
    const [chu, clinique] = await Promise.all([
      prisma.medicalInstitution.create({ data: { name: `${TAG}CHU` }, select: { id: true } }),
      prisma.medicalInstitution.create({ data: { name: `${TAG}Clinique` }, select: { id: true } }),
    ]);
    // Le CHU est couvert par les DEUX délégués (secteur partagé) ; la clinique par le premier seulement.
    await prisma.salesSector.create({ data: { name: `${TAG}Alger partagé`, businessUnitId: bu.id, institutions: { create: [{ institutionId: chu.id }] }, reps: { create: [{ repId: kam1.id }, { repId: kam2.id }] } } });
    await prisma.salesSector.create({ data: { name: `${TAG}Kam1`, businessUnitId: bu.id, repId: kam1.id, institutions: { create: [{ institutionId: clinique.id }] }, reps: { create: [{ repId: kam1.id }] } } });
    const imp = await prisma.pchVenteImport.create({ data: { nature: "VENTES_DR", nomFichier: `${TAG}.xlsx`, empreinte: `${TAG}1`, taille: 1, fichier: Buffer.from("x") }, select: { id: true } });
    const ligne = (n: number, institutionId: string, qteLivree: number, prixVente: number | null, statut = "LIVREE") => ({
      importId: imp.id, ligneSource: n, dr: "ALGER", mois: new Date(Date.UTC(ANNEE, MOIS - 1, 1)), client: "c", clientCle: `c${n}`, dci: "x",
      institutionId, qteLivree, prixVente, statut,
    });
    await prisma.pchVenteLigne.createMany({ data: [
      ligne(1, chu.id, 10, 1000),     // 10 000 DZD au CHU, partagés : 5 000 chacun
      ligne(2, clinique.id, 3, 1000), // 3 000 DZD à la clinique, au premier seulement
      ligne(3, clinique.id, 0, 1000, "NON_SERVIE"), // une demande non servie ne compte pas
      ligne(4, chu.id, 5, null),      // une ligne sans prix ne compte pas
    ] });
  });
  afterAll(async () => { ACTOR = null; await nettoyer(); });

  const ligneDe = async (repId: string) => (await objectifsDuMois([ids.kam1!, ids.kam2!], ANNEE, MOIS)).lignes.find((l) => l.repId === repId)!;

  it("le réalisé : les ventes livrées de ses établissements, celles d'un établissement partagé divisées à parts égales", async () => {
    expect(await ligneDe(ids.kam1!)).toMatchObject({ cible: null, realise: 8000 });
    expect(await ligneDe(ids.kam2!)).toMatchObject({ cible: null, realise: 5000 });
  });

  it("le superviseur de la BU fixe la cible ; une nouvelle saisie la remplace", async () => {
    ACTOR = await actorFor(ids.sup!);
    const r = await fixerObjectifVente(form({ repId: ids.kam1!, mois: `${ANNEE}-0${MOIS}`, cible: "10 000" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect((await ligneDe(ids.kam1!)).cible).toBe(10_000);
    await fixerObjectifVente(form({ repId: ids.kam1!, mois: `${ANNEE}-0${MOIS}`, cible: "12 500" }));
    expect((await ligneDe(ids.kam1!)).cible).toBe(12_500);
    expect(await prisma.objectifVente.count({ where: { repId: ids.kam1!, annee: ANNEE, mois: MOIS } })).toBe(1);
  });

  it("un délégué ne fixe pas un objectif — ni le sien, ni celui d'un collègue", async () => {
    ACTOR = await actorFor(ids.kam2!);
    const r = await fixerObjectifVente(form({ repId: ids.kam1!, mois: `${ANNEE}-0${MOIS}`, cible: "1" }));
    expect(r.ok).toBe(false);
    const soi = await fixerObjectifVente(form({ repId: ids.kam2!, mois: `${ANNEE}-0${MOIS}`, cible: "1" }));
    expect(soi.ok).toBe(false);
    expect((await ligneDe(ids.kam1!)).cible).toBe(12_500);
  });

  it("un montant illisible est refusé, avec un exemple ; 0 retire l'objectif", async () => {
    ACTOR = await actorFor(ids.sup!);
    const r = await fixerObjectifVente(form({ repId: ids.kam2!, mois: `${ANNEE}-0${MOIS}`, cible: "beaucoup" }));
    expect(r.ok ? "" : r.error).toMatch(/1 200 000/);
    expect((await fixerObjectifVente(form({ repId: ids.kam1!, mois: `${ANNEE}-0${MOIS}`, cible: "0" }))).ok).toBe(true);
    expect((await ligneDe(ids.kam1!)).cible).toBe(0);
  });
});
