import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/utils";

/**
 * LA FICHE D'UNE PRISE EN CHARGE — ce qu'elle lit en plus du détail de la demande (`getCongressDetail`), des postes et du
 * dossier de prise en charge (Direction, 06/12/2026 : la fiche se lit comme celle d'un sponsoring).
 *
 *   • la demande : l'enveloppe d'un accord d'avant (`finalAmount`), l'état, le stand et le symposium annoncés, la dernière
 *     modification (traçabilité) ;
 *   • ses pièces générales, la liste des personnes actives (accompagnants, tierce personne), le rôle du demandeur ;
 *   • la Personne du référentiel derrière chaque professionnel et chaque fiche de poste (voyageur, hébergement) — ce que
 *     rapproche la couverture (`domaine/prise-en-charge/couverture.ts`).
 * Tout en lot : une requête par famille, jamais une par ligne.
 */

type Perimetre = "NATIONAL" | "INTERNATIONAL";

const aUnPlan = <T extends object>(d: T): d is T & { hasBooth: boolean; hasSymposium: boolean } => "hasBooth" in d && "hasSymposium" in d;

const ENTITE = { NATIONAL: "CONGRESS_NATIONAL", INTERNATIONAL: "CONGRESS_INTERNATIONAL" } as const;

export async function lireLaFichePec(scope: Perimetre, id: string, requesterId: string | null) {
  const [demande, documents, personnes, demandeur] = await Promise.all([
    scope === "NATIONAL"
      ? prisma.congressNational.findUnique({ where: { id }, select: { finalAmount: true, requestStatus: true, hasBooth: true, hasSymposium: true, updatedAt: true } })
      : prisma.congressInternational.findUnique({ where: { id }, select: { finalAmount: true, requestStatus: true, updatedAt: true } }),
    prisma.document.findMany({
      where: { entityType: ENTITE[scope], entityId: id },
      include: { uploadedBy: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    requesterId ? prisma.user.findUnique({ where: { id: requesterId }, select: { role: true } }) : Promise.resolve(null),
  ]);
  return {
    demande: demande ? {
      enveloppe: demande.finalAmount != null ? toNumber(demande.finalAmount) : null,
      requestStatus: demande.requestStatus,
      // Le stand et le symposium annoncés : la prise en charge NATIONALE seule les porte.
      plan: aUnPlan(demande) ? { hasBooth: demande.hasBooth, hasSymposium: demande.hasSymposium } : undefined,
      modifieeLe: demande.updatedAt,
    } : null,
    documents: documents.map((d) => ({
      id: d.id, name: d.name, category: d.category, version: d.version, sizeBytes: d.sizeBytes, confidentiality: d.confidentiality,
      uploadedBy: d.uploadedBy?.name ?? null, createdAt: d.createdAt.toISOString(), hasFile: Boolean(d.fileKey),
    })),
    personnes,
    roleDemandeur: demandeur?.role ?? null,
  };
}

/** Une personne d'une fiche de poste, telle que la couverture la rapproche. */
interface PersonneDeFiche { personneId: string | null; nom: string; prenom: string | null }

/**
 * LA PERSONNE DU RÉFÉRENTIEL derrière chaque professionnel (par identifiant) et les personnes des fiches de chaque poste
 * (voyageurs, hébergements — par poste). `null` : pas encore rapprochée ; la couverture se rabat alors sur le nom.
 */
export async function personnesDeLaPriseEnCharge(scope: Perimetre, id: string, itemIds: readonly string[]): Promise<{
  professionnel: Map<string, string | null>;
  fiches: Map<string, PersonneDeFiche[]>;
}> {
  const where = scope === "NATIONAL" ? { congressNationalId: id } : { congressInternationalId: id };
  const select = { itemId: true, personneId: true, nom: true, prenom: true } as const;
  const [pros, voyageurs, hebergements] = await Promise.all([
    prisma.careBeneficiary.findMany({ where, select: { id: true, personneId: true } }),
    itemIds.length ? prisma.adProVoyageur.findMany({ where: { itemId: { in: [...itemIds] } }, select, orderBy: { position: "asc" } }) : Promise.resolve([]),
    itemIds.length ? prisma.adProHebergement.findMany({ where: { itemId: { in: [...itemIds] } }, select, orderBy: { position: "asc" } }) : Promise.resolve([]),
  ]);
  const fiches = new Map<string, PersonneDeFiche[]>();
  for (const f of [...voyageurs, ...hebergements]) {
    fiches.set(f.itemId, [...(fiches.get(f.itemId) ?? []), { personneId: f.personneId, nom: f.nom, prenom: f.prenom }]);
  }
  return { professionnel: new Map(pros.map((p) => [p.id, p.personneId])), fiches };
}
