import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { regardDuTableau } from "../../domaine/prise-en-charge/tableau-etats";
import type { RegardTableau } from "../../domaine/prise-en-charge/tableau";
import { type Scope, SPEC, parentWhere } from "./actions-commun";
import { pilotePriseEnCharge, tientLesMontantsDe } from "../requetes/achats-pec";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU D'UNE PRISE EN CHARGE — LE SOCLE SERVEUR COMMUN À LA LECTURE ET AUX GESTES (Direction, 07/12/2026).
 *
 * Le périmètre lu depuis le type d'entité, le REGARD (qui voit quoi, qui fait quoi : la même règle pour l'écran et pour
 * l'action), et la ligne « Pour le groupe », créée au premier usage. Aucune porte n'exporte ces aides : la lecture
 * (`infra/requetes/tableau-pec.ts`) et les gestes (`actions-prise-en-charge-tableau.ts`) les importent en relatif.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */

export type EntiteTableau = "CONGRESS_NATIONAL" | "CONGRESS_INTERNATIONAL";

/** Le type d'entité lu d'une saisie — `null` s'il n'est pas celui d'une prise en charge. */
export function lireEntite(v: string | null | undefined): EntiteTableau | null {
  return v === "CONGRESS_NATIONAL" || v === "CONGRESS_INTERNATIONAL" ? v : null;
}

export const scopeDe = (t: EntiteTableau): Scope => (t === "CONGRESS_NATIONAL" ? "NATIONAL" : "INTERNATIONAL");

/** Le nom de la ligne du groupe (décision 4). */
export const NOM_LIGNE_GROUPE = "Pour le groupe";
/** Le jeton de la ligne du groupe dans une saisie (`beneficiaireId`), tant qu'elle n'existe pas. */
export const JETON_GROUPE = "GROUPE";

/**
 * LE REGARD D'UNE PERSONNE SUR LE TABLEAU — Direction Marketing (son rôle et sa fiche) ou Super Admin ; l'assistante de
 * direction sollicitée (qui tient les montants) ; le délégué demandeur (sans montants) ; un autre lecteur de la fiche.
 * `null` : la fiche ne lui est pas ouverte.
 */
export async function regardSurLaPec(user: SessionUser, scope: Scope, requestId: string, requesterId: string | null): Promise<RegardTableau | null> {
  const direction = await pilotePriseEnCharge(user, scope, requestId);
  if (direction) return "DIRECTION";
  const assistante = await tientLesMontantsDe(user, scope, requestId);
  const demandeur = requesterId != null && requesterId === user.id;
  const lecteur = assistante || demandeur ? false : await canAccessEntity(user, SPEC[scope].module, requestId, "VIEW");
  return regardDuTableau({ direction, assistante, demandeur, lecteur });
}

/** DÉPOSER UNE PIÈCE SUR LA DEMANDE — la porte « UPLOAD » de toujours (celle de `deposerPiecePriseEnCharge`), pour les pièces
 *  d'un professionnel jointes depuis la fenêtre d'une case. */
export function peutDeposerSurLaPec(user: SessionUser, scope: Scope, requestId: string): Promise<boolean> {
  return canAccessEntity(user, SPEC[scope].module, requestId, "UPLOAD");
}

/**
 * LA LIGNE « POUR LE GROUPE » — celle qui existe, sinon créée (accordée : elle n'attend aucune décision), sous le verrou
 * de la demande : deux premières cases du groupe cochées ensemble n'ouvrent pas deux lignes.
 */
export async function ligneDuGroupe(scope: Scope, requestId: string, userId: string): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pec-ligne-groupe'), hashtext(${requestId}))`;
    const deja = await tx.careBeneficiary.findFirst({ where: { ...parentWhere(scope, requestId), estGroupe: true }, select: { id: true } });
    if (deja) return deja.id;
    const dernier = await tx.careBeneficiary.findFirst({ where: parentWhere(scope, requestId), orderBy: { position: "desc" }, select: { position: true } });
    const b = await tx.careBeneficiary.create({
      data: {
        ...parentWhere(scope, requestId), estGroupe: true, lastName: NOM_LIGNE_GROUPE, jobTitle: "Dépenses non nominatives",
        status: "APPROVED", decidedById: userId, decidedAt: new Date(), position: (dernier?.position ?? 0) + 1000,
        createdById: userId, updatedById: userId,
      },
      select: { id: true },
    });
    return b.id;
  });
}
