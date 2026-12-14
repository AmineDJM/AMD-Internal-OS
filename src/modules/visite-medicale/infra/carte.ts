import { prisma } from "@/lib/prisma";
import { regrouperParEtablissement, tonDuStatut, type EntreeCarte, type PointCarte, type TonPoint } from "../domaine/carte";
import { lirePointage, phrasePointage } from "../domaine/pointage";

/**
 * LA CARTE — la part base de données (lot 7 du plan CRM & délégués, 12/2026). Les règles sont dans `domaine/carte.ts`.
 *
 * Ce qui part vers le navigateur : des établissements (leurs coordonnées VALIDÉES), des noms, des états, et la distance
 * du pointage déjà rédigée. Jamais la position d'un délégué : elle sert au calcul, ici, et s'arrête ici.
 */

/** Une visite ou un médecin du délégué, dans l'ordre de « Ma journée » (numéro), à épingler sur son établissement. */
export interface AEpingler {
  doctorId: string;
  numero: number | null;
  ligne: string;
  ton: TonPoint;
}

/** LA CARTE DU DÉLÉGUÉ : les médecins donnés, épinglés sur leur établissement — un point par établissement. */
export async function carteDesPraticiens(entrees: readonly AEpingler[]): Promise<{ points: PointCarte[]; sansPosition: number }> {
  const ids = [...new Set(entrees.map((e) => e.doctorId))];
  const medecins = ids.length === 0 ? [] : await prisma.medicalDoctor.findMany({
    where: { id: { in: ids } },
    select: { id: true, institutionRef: { select: { id: true, name: true, latitude: true, longitude: true } } },
  });
  const parId = new Map(medecins.map((m) => [m.id, m.institutionRef]));
  return regrouperParEtablissement(entrees.map((e): EntreeCarte => {
    const etab = parId.get(e.doctorId) ?? null;
    return { etablissementId: etab?.id ?? null, etablissement: etab?.name ?? null, lat: etab?.latitude ?? null, lng: etab?.longitude ?? null, numero: e.numero, ligne: e.ligne, ton: e.ton };
  }));
}

const LIBELLE_STATUT: Record<string, string> = { COMPLETED: "faite", PLANNED: "à faire", CANCELLED: "annulée", POSTPONED: "reportée" };

/** Au plus : une journée d'une grande équipe tient largement dedans ; au-delà, la carte ne serait plus lisible. */
const VISITES_MAX = 600;

/**
 * LA CARTE DE L'ÉQUIPE pour un jour : les établissements où l'équipe avait une visite ce jour-là, coloriés par état.
 * La portée est celle de la force de vente (`resolveRepScope`) : un superviseur voit ses délégués, la Direction tous.
 */
export async function chargerCarteEquipe(scope: { repIds: string[] | null }, jour: Date): Promise<{ points: PointCarte[]; sansPosition: number; total: number; tronque: boolean }> {
  const debut = new Date(jour.getFullYear(), jour.getMonth(), jour.getDate());
  const fin = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate() + 1);
  if (scope.repIds && scope.repIds.length === 0) return { points: [], sansPosition: 0, total: 0, tronque: false };
  const visites = await prisma.medicalVisit.findMany({
    where: {
      date: { gte: debut, lt: fin },
      delegateId: scope.repIds ? { in: scope.repIds } : { not: null },
      doctorId: { not: null },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    take: VISITES_MAX + 1,
    select: {
      status: true, positionLat: true, positionLng: true,
      delegate: { select: { name: true } },
      doctor: { select: { name: true, institutionRef: { select: { id: true, name: true, latitude: true, longitude: true } } } },
    },
  });
  const tronque = visites.length > VISITES_MAX;
  const gardees = visites.slice(0, VISITES_MAX);
  const { points, sansPosition } = regrouperParEtablissement(gardees.map((v): EntreeCarte => {
    const etab = v.doctor?.institutionRef ?? null;
    const morceaux = [`${v.delegate?.name ?? "Délégué"} — ${v.doctor?.name ?? "Médecin"}`, LIBELLE_STATUT[v.status] ?? v.status.toLowerCase()];
    if (v.status === "COMPLETED") {
      morceaux.push(phrasePointage(lirePointage({ lat: v.positionLat, lng: v.positionLng }, etab ? { lat: etab.latitude, lng: etab.longitude } : null)));
    }
    return {
      etablissementId: etab?.id ?? null, etablissement: etab?.name ?? null, lat: etab?.latitude ?? null, lng: etab?.longitude ?? null,
      numero: null, ligne: morceaux.join(" · "), ton: tonDuStatut(v.status),
    };
  }));
  return { points, sansPosition, total: gardees.length, tronque };
}
