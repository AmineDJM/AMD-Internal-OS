import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, requireModule: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { resolveRepScope } from "@/lib/sfe";
import { ajouterVisiteImprevue, rapporterVisite } from "@/modules/visite-medicale/actions-visites";
import { trancherCoordonneesEtablissement } from "@/modules/visite-medicale/actions-relecture";
import { chargerRapportARelire, effacerPositionsAnciennes } from "@/modules/visite-medicale/api";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__vm6pointage__";
// LE CHU (coordonnées réalistes) et deux positions : sur place (≈ 40 m) et à l'autre bout d'Alger (≈ 9 km).
const CHU = { lat: 36.7601, lng: 3.0525 };
const SUR_PLACE = { lat: 36.7605, lng: 3.0525 };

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
const pos = (p: { lat: number; lng: number }, precision = "20") => ({ positionLat: String(p.lat), positionLng: String(p.lng), positionPrecision: precision, positionLe: new Date().toISOString() });

/**
 * LE POINTAGE À LA VISITE (lot 6 du plan CRM & délégués) — par les vraies actions et la vraie base : la position prise à
 * l'envoi, « sans position » quand elle manque, la proposition de coordonnées de l'établissement et sa validation par le
 * superviseur, la distance qu'il lit (jamais les coordonnées), et l'effacement au bout de 12 mois.
 */
suite("Visite médicale — le pointage à la visite (lot 6)", () => {
  const ids: Record<string, string> = {};
  let produit = "", message = "", doc = "", docSansEtab = "", etab = "", vUne = "";

  async function nettoyer() {
    const users = await prisma.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } });
    const uids = users.map((u) => u.id);
    if (uids.length) {
      await prisma.medicalVisit.deleteMany({ where: { delegateId: { in: uids } } });
      await prisma.salesRepProfile.deleteMany({ where: { repId: { in: uids } } });
      await prisma.notification.deleteMany({ where: { userId: { in: uids } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: uids } } }).catch(() => undefined);
    }
    await prisma.medicalDoctor.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.medicalInstitution.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.businessUnit.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.promoProduct.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.product.deleteMany({ where: { code: { startsWith: TAG } } });
    await retirerComptesEtSemis({ where: { id: { in: uids } } });
  }

  beforeAll(async () => {
    await nettoyer();
    const faire = (nom: string, role: string) =>
      prisma.user.create({ data: { name: `${TAG}${nom}`, email: `${TAG}${nom}@t.dz`, role: role as never, passwordHash: "x" } });
    const [kam, sup] = await Promise.all([faire("kam", "MEDICAL_DELEGATE"), faire("sup", "NATIONAL_SALES")]);
    Object.assign(ids, { kam: kam.id, sup: sup.id });
    const bu = await prisma.businessUnit.create({ data: { name: `${TAG}Oncologie`, supervisorId: sup.id }, select: { id: true } });
    await prisma.salesRepProfile.create({ data: { repId: kam.id, businessUnitId: bu.id } });
    produit = (await prisma.product.create({ data: { code: `${TAG}P1`, canonicalName: `${TAG}Nivolex`, dci: `${TAG}nivolumab`, identityKey: `${TAG}nivo` } as never, select: { id: true } })).id;
    await prisma.promoProduct.create({ data: { name: `${TAG}Nivolex`, businessUnitId: bu.id, productId: produit } });
    message = (await prisma.promoMessage.create({ data: { title: `${TAG}Message`, businessUnitId: bu.id }, select: { id: true } })).id;
    etab = (await prisma.medicalInstitution.create({ data: { name: `${TAG}CHU Mustapha`, wilaya: "Alger" }, select: { id: true } })).id;
    doc = (await prisma.medicalDoctor.create({ data: { name: `${TAG}Dr Achour`, delegateId: kam.id, wilaya: "Alger", institutionId: etab }, select: { id: true } })).id;
    docSansEtab = (await prisma.medicalDoctor.create({ data: { name: `${TAG}Dr Benali`, delegateId: kam.id, wilaya: "Alger" }, select: { id: true } })).id;
  });
  afterAll(async () => { ACTOR = null; await nettoyer(); });

  const visite = (id: string) => prisma.medicalVisit.findUniqueOrThrow({ where: { id }, select: { positionLat: true, positionLng: true, positionPrecisionM: true, positionLe: true } });
  const etablissement = () => prisma.medicalInstitution.findUniqueOrThrow({ where: { id: etab }, select: { latitude: true, longitude: true, coordonneesOrigine: true, propositionLat: true, propositionVisitId: true } });
  const base = () => ({ productId: produit, messageId: message });

  it("SANS POSITION (refus, échec, téléphone sans GPS) : la visite est enregistrée quand même, sans position", async () => {
    ACTOR = await actorFor(ids.kam!);
    const r = await ajouterVisiteImprevue(form({ ...base(), doctorId: docSansEtab, report: `${TAG}vu sans position` }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await visite(r.ok ? r.id! : "")).toEqual({ positionLat: null, positionLng: null, positionPrecisionM: null, positionLe: null });
  });

  it("une visite envoyée porte SA position — et le premier pointage précis PROPOSE celle de l'établissement", async () => {
    ACTOR = await actorFor(ids.kam!);
    const r = await ajouterVisiteImprevue(form({ ...base(), ...pos(SUR_PLACE), doctorId: doc, report: `${TAG}vu au CHU` }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    vUne = r.ok ? r.id! : "";
    expect(await visite(vUne)).toMatchObject({ positionLat: SUR_PLACE.lat, positionLng: SUR_PLACE.lng, positionPrecisionM: 20 });
    expect(await etablissement()).toMatchObject({ latitude: null, propositionLat: SUR_PLACE.lat, propositionVisitId: vUne });
  });

  it("un second pointage ne remplace pas la proposition qui attend", async () => {
    ACTOR = await actorFor(ids.kam!);
    const r = await ajouterVisiteImprevue(form({ ...base(), ...pos(CHU), doctorId: doc, report: `${TAG}revu au CHU` }));
    expect(r.ok).toBe(true);
    expect((await etablissement()).propositionVisitId).toBe(vUne);
  });

  it("le superviseur lit « position prise — l'établissement n'a pas encore de coordonnées », puis VALIDE la proposition", async () => {
    ACTOR = await actorFor(ids.sup!);
    const scope = await resolveRepScope(ACTOR);
    const avant = await chargerRapportARelire(ACTOR as SessionUser, scope, vUne);
    expect(avant?.pointage).toBe("position prise — l'établissement n'a pas encore de coordonnées");
    expect(avant?.propositionAValider).toBe(true);
    // Jamais les coordonnées : l'objet rendu à l'écran ne les porte pas.
    expect(JSON.stringify(avant)).not.toContain(String(SUR_PLACE.lat));

    const refus = await trancherCoordonneesEtablissement(form({ visitId: vUne, decision: "n'importe" }));
    expect(refus.ok).toBe(false);
    const r = await trancherCoordonneesEtablissement(form({ visitId: vUne, decision: "valider" }));
    expect(r.ok, r.ok ? "" : r.error).toBe(true);
    expect(await etablissement()).toMatchObject({ latitude: SUR_PLACE.lat, longitude: SUR_PLACE.lng, coordonneesOrigine: "POINTAGE_VALIDE", propositionLat: null, propositionVisitId: null });

    const apres = await chargerRapportARelire(ACTOR as SessionUser, scope, vUne);
    expect(apres?.pointage).toBe("à 10 m de l'établissement");
    expect(apres?.propositionAValider).toBe(false);
  });

  it("le délégué ne valide pas lui-même la position de l'établissement", async () => {
    ACTOR = await actorFor(ids.kam!);
    await prisma.medicalInstitution.update({ where: { id: etab }, data: { latitude: null, longitude: null, propositionLat: 1, propositionLng: 1, propositionVisitId: vUne } });
    const r = await trancherCoordonneesEtablissement(form({ visitId: vUne, decision: "valider" }));
    expect(r.ok).toBe(false);
    expect((await etablissement()).latitude).toBeNull();
    // Le superviseur ÉCARTE : la proposition s'efface, l'établissement reste sans coordonnées.
    ACTOR = await actorFor(ids.sup!);
    const e = await trancherCoordonneesEtablissement(form({ visitId: vUne, decision: "ecarter" }));
    expect(e.ok, e.ok ? "" : e.error).toBe(true);
    expect(await etablissement()).toMatchObject({ latitude: null, propositionLat: null, propositionVisitId: null });
  });

  it("12 MOIS : les positions plus anciennes s'effacent, la visite reste", async () => {
    await prisma.medicalVisit.update({ where: { id: vUne }, data: { positionLe: new Date(Date.now() - 400 * 86_400_000) } });
    await effacerPositionsAnciennes();
    expect(await visite(vUne)).toEqual({ positionLat: null, positionLng: null, positionPrecisionM: null, positionLe: null });
    expect(await prisma.medicalVisit.count({ where: { id: vUne } })).toBe(1);
  });

  it("une correction du rapport ne prend ni ne change la position (elle dirait où le délégué corrige)", async () => {
    ACTOR = await actorFor(ids.kam!);
    const r = await ajouterVisiteImprevue(form({ ...base(), ...pos(SUR_PLACE), doctorId: docSansEtab, report: `${TAG}premier envoi` }));
    expect(r.ok).toBe(true);
    const id = r.ok ? r.id! : "";
    const loin = { lat: 35.6971, lng: -0.6308 };
    const c = await rapporterVisite(form({ ...base(), ...pos(loin), visitId: id, report: `${TAG}premier envoi, corrigé` }));
    expect(c.ok, c.ok ? "" : c.error).toBe(true);
    expect((await visite(id)).positionLat).toBe(SUR_PLACE.lat);
  });
});
