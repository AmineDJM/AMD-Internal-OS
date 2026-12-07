/**
 * LA LECTURE DU TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — le contrat est dans
 * `domaine/prise-en-charge/tableau.ts`. Serveur seulement (Prisma).
 *
 * ÉBAUCHE : renvoie `null` (la fiche garde alors son affichage d'avant) tant que la lecture n'est pas écrite.
 */
import type { SessionUser } from "@/lib/rbac";
import type { TableauPec } from "../../domaine/prise-en-charge/tableau";

export async function chargerTableauPec(
  _user: SessionUser,
  _entityType: "CONGRESS_NATIONAL" | "CONGRESS_INTERNATIONAL",
  _entityId: string,
): Promise<TableauPec | null> {
  return null;
}
