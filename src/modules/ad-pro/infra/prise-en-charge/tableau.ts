import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { regardDuTableau } from "../../domaine/prise-en-charge/tableau-etats";
import type { RegardTableau } from "../../domaine/prise-en-charge/tableau";
import { type Scope, SPEC, canEdit, parentWhere } from "./actions-commun";
import { prevenirLaDirectionMarketing } from "./achats";
import { pilotePriseEnCharge, tientLesMontantsDe } from "../requetes/achats-pec";
import { refusCategoriePourLaDemande } from "../categorie-budgetaire-serveur";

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

/**
 * QUI TRAVAILLE SUR LE TABLEAU (Direction, 08/12/2026) — « tout le monde crée, la Direction Marketing pré-valide » : la
 * Direction Marketing, l'assistante sollicitée, le délégué demandeur, et tout autre lecteur qui peut MODIFIER la demande (le
 * droit du module et la fiche ouverte en écriture — la porte d'avant de `addCareBeneficiary`). Ils ajoutent un professionnel,
 * cochent et complètent les cases ; les autres lecteurs restent en lecture.
 */
export async function travailleSurLaPec(user: SessionUser, scope: Scope, requestId: string, regard: RegardTableau | null): Promise<boolean> {
  if (!regard) return false;
  if (regard !== "LECTURE") return true;
  return canEdit(user, scope) && canAccessEntity(user, SPEC[scope].module, requestId, "UPDATE");
}

/**
 * PRÉVENIR LA DIRECTION MARKETING QU'UN AJOUT ATTEND SA PRÉ-VALIDATION — sa fiche nommément (`productManagerId`), sinon son
 * rôle (`prevenirLaDirectionMarketing`). `regrouper` : pas de second avis tant que le premier (même titre, même fiche) n'est
 * pas lu — dix cases cochées d'affilée font UN avis, pas dix.
 */
export async function prevenirLaDirectionAValider(scope: Scope, requestId: string, avis: { title: string; body: string }, auteurId: string, regrouper = false): Promise<void> {
  const link = `${SPEC[scope].path}/${requestId}`;
  const pm = scope === "NATIONAL"
    ? await prisma.congressNational.findUnique({ where: { id: requestId }, select: { productManagerId: true } })
    : await prisma.congressInternational.findUnique({ where: { id: requestId }, select: { productManagerId: true } });
  if (regrouper) {
    // TOUJOURS PAR UN INDEX (la table compte des millions d'avis) : les non lus de la Direction de la fiche
    // (`[userId, isRead, createdAt]`), sinon ceux du jour (`[createdAt]`) quand l'avis part au rôle.
    const nominatif = pm?.productManagerId && pm.productManagerId !== auteurId ? pm.productManagerId : null;
    const deja = await prisma.notification.count({
      where: { ...(nominatif ? { userId: nominatif } : { createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) } }), isRead: false, title: avis.title, link },
    });
    if (deja > 0) return;
  }
  await prevenirLaDirectionMarketing(pm ?? {}, { ...avis, link }, auteurId);
}

// ───────────────────────────── Le budget de la prise en charge (Direction, 08/12/2026) ─────────────────────────────

/** « UN budget par demande, choisi une fois par la Direction Marketing, modifiable par colonne si besoin » : sans lui, un BC ou
 *  un paiement du tableau n'était imputé à aucun budget. Les deux gestes le refusent désormais. */
export const REFUS_SANS_BUDGET = "Choisissez d'abord le budget de la prise en charge (en tête du tableau) : chaque BC et chaque paiement y est imputé.";

/** La catégorie budgétaire choisie pour la prise en charge (`budgetCategoryId` de la demande) — `null` tant qu'aucune. */
export async function budgetDeLaPec(scope: Scope, requestId: string): Promise<string | null> {
  const r = scope === "NATIONAL"
    ? await prisma.congressNational.findUnique({ where: { id: requestId }, select: { budgetCategoryId: true } })
    : await prisma.congressInternational.findUnique({ where: { id: requestId }, select: { budgetCategoryId: true } });
  return r?.budgetCategoryId ?? null;
}

/** Le chemin d'une catégorie, comme le lisent les menus (« Ad & Pro 2026 › Prise en charge internationale ») — `null` si elle
 *  n'existe plus (enveloppe mise à la corbeille). */
export async function libelleDeLaCategorie(id: string): Promise<string | null> {
  const c = await prisma.budgetCategoryLine.findUnique({
    where: { id }, select: { name: true, envelope: { select: { name: true } }, parent: { select: { name: true } } },
  });
  return c ? [c.envelope.name, c.parent?.name, c.name].filter(Boolean).join(" › ") : null;
}

/**
 * LE BUDGET D'UN BC OU D'UN PAIEMENT DU TABLEAU — celui choisi pour CE BC ou CE paiement (`choisi`, la saisie : « modifiable
 * par colonne si besoin », la Direction Marketing seulement), sinon celui de la prise en charge ; aucun → `REFUS_SANS_BUDGET`.
 * L'un comme l'autre repasse la règle de la catégorie (nature, exercice, Business Unit, enveloppe active) : un budget choisi
 * hier dans une enveloppe désactivée depuis est refusé, avec la phrase de la règle.
 */
export async function budgetDuBcOuDuPaiement(
  choisi: string | null, scope: Scope, requestId: string, regard: RegardTableau,
): Promise<{ ok: true; id: string; libelle: string } | { ok: false; error: string }> {
  const deLaPec = await budgetDeLaPec(scope, requestId);
  if (choisi && choisi !== deLaPec && regard !== "DIRECTION") {
    return { ok: false, error: "Seule la Direction Marketing impute un BC ou un paiement à un autre budget que celui de la prise en charge." };
  }
  const id = choisi ?? deLaPec;
  if (!id) return { ok: false, error: REFUS_SANS_BUDGET };
  const refus = await refusCategoriePourLaDemande(id, SPEC[scope].module, requestId);
  if (refus) return { ok: false, error: refus };
  return { ok: true, id, libelle: (await libelleDeLaCategorie(id)) ?? "catégorie budgétaire" };
}

/** LE BUDGET DE REPLI D'UN BC NÉ SANS CATÉGORIE (avant le 08/12/2026), à la demande de son paiement — celui de la prise en
 *  charge si la règle l'accepte encore, sinon `null` (l'attribution d'office du moteur). Jamais un refus : le BC est signé. */
export async function budgetDeRepliDuBc(scope: Scope, requestId: string): Promise<string | null> {
  const id = await budgetDeLaPec(scope, requestId);
  if (!id) return null;
  return (await refusCategoriePourLaDemande(id, SPEC[scope].module, requestId)) ? null : id;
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
