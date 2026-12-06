import type { EntityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasGlobalView, type SessionUser } from "@/lib/rbac";
import { quiCloture, type FaitsCloturant, type QuiCloture } from "../domaine/cloture-sponsoring";
import { estDirectionMarketingPoste } from "../domaine/validation-poste";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA RÉOUVERTURE, CÔTÉ SERVEUR — ce que la règle pure (`domaine/reouverture.ts`) ne peut pas lire seule.
 *
 * Deux lectures, partagées par les actions de réouverture ET par les fiches qui montrent le geste : une
 * fiche qui lirait « qui peut rouvrir » à sa façon proposerait un bouton que l'action refuse (§118.5).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/**
 * QUI TIENT LA RÉOUVERTURE DE CETTE DEMANDE — lu sur le parcours GELÉ de son instance, comme la clôture du
 * sponsoring (`quiClotureLaDemande`) : la borne `final` (demande de la Direction Marketing née avant le
 * 27/10/2026) la donne à la Direction ; sinon, et sans instance, à la Direction Marketing.
 */
export async function quiRouvreLaDemande(entityType: EntityType, entityId: string): Promise<QuiCloture> {
  const instance = await prisma.workflowInstance.findUnique({
    where: { entityType_entityId: { entityType, entityId } },
    select: { finalSlug: true },
  });
  return quiCloture(instance?.finalSlug ?? null);
}

/**
 * LES FAITS DE LA PERSONNE QUI VEUT ROUVRIR — `auteurs` : le demandeur, et le créateur quand la nature le
 * distingue (un contrat de consulting garde les deux). La Direction Marketing se lit par la même lecture que
 * l'acceptation des postes (`estDirectionMarketingPoste` : rôle principal ou secondaire).
 */
export function faitsDeReouverture(user: SessionUser, auteurs: readonly (string | null | undefined)[]): FaitsCloturant {
  return {
    estSuperAdmin: user.role === "SUPER_ADMIN",
    porteLeRoleQuiTranche: estDirectionMarketingPoste(user),
    aLaVueGlobale: hasGlobalView(user),
    estLeDemandeur: auteurs.some((a) => a != null && a === user.id),
  };
}
