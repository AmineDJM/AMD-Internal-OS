import { prisma } from "@/lib/prisma";
import { bilan, type BilanTexte } from "@/lib/taches-de-fond/executer";
import { limiteConservation, proposeCoordonnees, type Position } from "../domaine/pointage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE POINTAGE À LA VISITE — la part BASE DE DONNÉES (lot 6 du plan CRM & délégués, 12/2026).
 *
 * Les règles sont dans `domaine/pointage.ts`. Ici : écrire la position d'une visite, proposer les coordonnées d'un
 * établissement qui n'en a pas, les valider ou les écarter (le superviseur), et effacer les positions de plus de 12 mois.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Les champs de la visite qui portent la position (rien si elle manque : « sans position »). */
export function donneesPosition(p: Position | null) {
  return p ? { positionLat: p.lat, positionLng: p.lng, positionPrecisionM: p.precisionM, positionLe: p.le } : {};
}

/**
 * LE PREMIER POINTAGE PROPOSE les coordonnées de l'établissement du praticien — seulement s'il n'en a ni validées ni en
 * attente, et si la position est assez précise. L'écriture est CONDITIONNELLE : deux délégués qui pointent en même temps
 * ne se marchent pas dessus (le premier gagne). Best-effort : ne lève jamais (la visite est déjà enregistrée).
 */
export async function proposerCoordonneesSiPremier(visitId: string, doctorId: string, p: Position | null): Promise<boolean> {
  if (!p) return false;
  const doc = await prisma.medicalDoctor.findUnique({
    where: { id: doctorId },
    select: { institutionRef: { select: { id: true, latitude: true, longitude: true, propositionLat: true } } },
  });
  const e = doc?.institutionRef ?? null;
  if (!e || !proposeCoordonnees(p, { lat: e.latitude, lng: e.longitude, propositionLat: e.propositionLat })) return false;
  const r = await prisma.medicalInstitution.updateMany({
    where: { id: e.id, latitude: null, propositionLat: null },
    data: { propositionLat: p.lat, propositionLng: p.lng, propositionPrecisionM: p.precisionM, propositionLe: p.le, propositionVisitId: visitId },
  });
  return r.count === 1;
}

/**
 * LE SUPERVISEUR TRANCHE la proposition : VALIDER pose les coordonnées de l'établissement (origine POINTAGE_VALIDE) ;
 * ÉCARTER efface la proposition — le prochain pointage précis en proposera une autre. Conditionnel : une proposition déjà
 * traitée (par un autre, entre-temps) ne se retraite pas.
 */
export async function trancherPropositionCoordonnees(
  institutionId: string, decision: "valider" | "ecarter", parId: string, maintenant = new Date(),
): Promise<boolean> {
  const e = await prisma.medicalInstitution.findUnique({
    where: { id: institutionId }, select: { propositionLat: true, propositionLng: true, latitude: true },
  });
  if (!e || e.propositionLat === null || e.propositionLng === null || e.latitude !== null) return false;
  const effacer = { propositionLat: null, propositionLng: null, propositionPrecisionM: null, propositionLe: null, propositionVisitId: null };
  const r = await prisma.medicalInstitution.updateMany({
    where: { id: institutionId, latitude: null, propositionLat: e.propositionLat },
    data: decision === "valider"
      ? { ...effacer, latitude: e.propositionLat, longitude: e.propositionLng, coordonneesOrigine: "POINTAGE_VALIDE", coordonneesValideesLe: maintenant, coordonneesValideesParId: parId }
      : effacer,
  });
  return r.count === 1;
}

/** LA RÉTENTION (12 mois) : les positions plus anciennes sont effacées des visites ; la visite reste. */
export async function effacerPositionsAnciennes(maintenant = new Date()): Promise<BilanTexte> {
  const r = await prisma.medicalVisit.updateMany({
    where: { positionLe: { lt: limiteConservation(maintenant) } },
    data: { positionLat: null, positionLng: null, positionPrecisionM: null, positionLe: null },
  });
  return bilan(`${r.count} position(s) de plus de 12 mois effacée(s)`);
}
