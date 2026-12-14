import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/utils";
import { dernierMoisPch } from "@/lib/ventes-pch/requetes";
import { realiseParDelegue, type VenteEtablissement } from "./objectifs-vente";

/**
 * LES OBJECTIFS DE VENTE — la part base de données (lot 8 du plan CRM & délégués, 12/2026). Les règles sont dans
 * `objectifs-vente.ts`.
 *
 * Le réalisé se calcule ici, à chaque lecture, depuis les lignes de ventes PCH importées : un nouvel import le change
 * aussitôt (un import qui remplace une période en efface d'abord les lignes — `ventes-pch/service.ts`).
 */

/** Qui couvre quel établissement : les délégués des secteurs ACTIFS qui le contiennent — TOUS, pour un partage juste. */
export async function couvertureDesEtablissements(): Promise<Map<string, string[]>> {
  const liens = await prisma.salesSectorInstitution.findMany({
    where: { sector: { isActive: true } },
    select: { institutionId: true, sector: { select: { reps: { select: { repId: true } } } } },
  });
  const couverture = new Map<string, string[]>();
  for (const l of liens) {
    const deja = couverture.get(l.institutionId) ?? [];
    couverture.set(l.institutionId, [...new Set([...deja, ...l.sector.reps.map((r) => r.repId)])]);
  }
  return couverture;
}

/** Les ventes livrées d'un mois, valorisées (quantité livrée × prix de vente), par établissement. */
export async function ventesLivreesDuMois(annee: number, mois: number): Promise<VenteEtablissement[]> {
  const lignes = await prisma.$queryRaw<{ institutionId: string; valeur: Prisma.Decimal | number | null }[]>(Prisma.sql`
    SELECT "institutionId", SUM("qteLivree" * "prixVente") AS valeur
    FROM "PchVenteLigne"
    WHERE "mois" = make_date(${annee}::int, ${mois}::int, 1)
      AND "institutionId" IS NOT NULL AND "qteLivree" > 0 AND "prixVente" IS NOT NULL
    GROUP BY "institutionId"`);
  return lignes.map((l) => ({ institutionId: l.institutionId, valeur: toNumber(l.valeur) }));
}

export interface LigneObjectif {
  repId: string;
  nom: string;
  /** Nul : pas de cible fixée ce mois. */
  cible: number | null;
  realise: number;
}

/** Les délégués donnés (`null` = tous ceux qui ont un profil de force de vente), leur cible et leur réalisé du mois. */
export async function objectifsDuMois(repIds: readonly string[] | null, annee: number, mois: number): Promise<{ lignes: LigneObjectif[]; dernierMoisVentes: string | null }> {
  const profils = await prisma.salesRepProfile.findMany({
    where: repIds ? { repId: { in: [...repIds] } } : {},
    select: { repId: true },
  });
  const ids = profils.map((p) => p.repId);
  if (ids.length === 0) return { lignes: [], dernierMoisVentes: await dernierMoisPch() };
  const [personnes, cibles, ventes, couverture, dernierMoisVentes] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, isActive: true }, select: { id: true, name: true } }),
    prisma.objectifVente.findMany({ where: { repId: { in: ids }, annee, mois }, select: { repId: true, cibleDzd: true } }),
    ventesLivreesDuMois(annee, mois),
    couvertureDesEtablissements(),
    dernierMoisPch(),
  ]);
  const realise = realiseParDelegue(ventes, couverture);
  const cibleDe = new Map(cibles.map((c) => [c.repId, toNumber(c.cibleDzd)]));
  const lignes = personnes
    .map((p) => ({ repId: p.id, nom: p.name ?? "Délégué", cible: cibleDe.has(p.id) ? cibleDe.get(p.id)! : null, realise: realise.get(p.id) ?? 0 }))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
  return { lignes, dernierMoisVentes };
}
