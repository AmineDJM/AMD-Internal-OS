import { prisma } from "@/lib/prisma";
import { notifyModule, notifyRoles, notifyUser } from "@/lib/notify";
import { getAppSettings } from "@/lib/settings";
import { CHEMIN_CENTRE_DE_PAIEMENT, CHEMIN_MES_DEMANDES_DE_PAIEMENT, CHEMIN_PAIEMENTS_A_FAIRE, lienCentreDePaiement } from "@/lib/chemins/finances";
import type { EtatPaiement } from "../domaine/relance-paiement";
import { CENTRAL_AUTH_THRESHOLD_DZD, isHighValue } from "../domaine/authorization";
import { ENTITE_SANS } from "../domaine/entite-centre";
import { ecartesDeLAutorisation } from "../domaine/separation";
import { approbateursEnAmont } from "./approbateurs-amont";
import { phraseJustificatifAttendu, regleDeJustificatif, titreJoindreJustificatif } from "../domaine/justificatif";

/**
 * PRÉVENIR QUI A LA MAIN — la seule règle des destinataires d'une relance de paiement, lue par la relance unifiée
 * (`relancerPaiement`) ET par la relance du dossier (`nudgePaymentRequest`) (Direction, 14/10/2026) :
 *   • au CENTRE (la Direction générale : le Directeur Général et le Super Admin) tant qu'il n'a pas autorisé ;
 *   • au DEMANDEUR quand le dossier lui a été renvoyé ;
 *   • aux FINANCES sinon (et au destinataire nommé des demandes anciennes).
 * Prévenir les Finances d'un paiement encore au centre leur annonçait un travail qu'elles ne pouvaient pas commencer.
 *
 * Hors d'un fichier « use server » : envoyer des notifications n'est pas un geste d'écran. Rend « … prévenu(e)s ».
 */
export async function prevenirQuiALaMain(i: {
  etat: EtatPaiement; title: string; body: string; dossierId: string | null; recipientId: string | null; demandeurId: string | null; acteurId: string;
  /** L'ordre relancé au centre : ceux que la séparation des tâches écarte de l'autoriser ne sont pas relancés (R9). */
  ordre?: OrdreAnnonce | null;
}): Promise<string> {
  // Sans dossier, chacun vers SON écran — jamais le centre, qui n'ouvre qu'à la Direction générale (25/11/2026).
  const dossier = i.dossierId ? `/validations/paiements/${i.dossierId}` : null;
  if (i.etat === "CENTRE") {
    const sauf = i.ordre ? await ecartesDuCentre(i.ordre) : [];
    await notifyModule("PAYMENT_CENTRE", { type: "VALIDATION_REQUIRED", title: i.title, body: i.body, link: CHEMIN_CENTRE_DE_PAIEMENT }, { sauf });
    return "le centre de paiement est prévenu";
  }
  if (i.etat === "DEMANDEUR") {
    if (i.demandeurId && i.demandeurId !== i.acteurId) await notifyUser({ userId: i.demandeurId, type: "VALIDATION_REQUIRED", title: i.title, body: i.body, link: dossier ?? CHEMIN_MES_DEMANDES_DE_PAIEMENT });
    return "le demandeur est prévenu";
  }
  if (i.recipientId) await notifyUser({ userId: i.recipientId, type: "VALIDATION_REQUIRED", title: i.title, body: i.body, link: dossier ?? CHEMIN_MES_DEMANDES_DE_PAIEMENT });
  await notifyRoles(["FINANCE_BUDGET_MANAGER"], { type: "VALIDATION_REQUIRED", title: i.title, body: i.body, link: dossier ?? CHEMIN_PAIEMENTS_A_FAIRE });
  return "les Finances sont prévenues";
}

/** Ce qui désigne un ordre pour la séparation des tâches : son demandeur, et sa source (où se lisent ses approbations). */
export interface OrdreAnnonce { id: string; sourceType: string | null; sourceId: string | null; requestedById: string | null }

/**
 * QUI, AU CENTRE, NE RECEVRA PAS L'ANNONCE : ceux que la séparation des tâches écarte de l'autoriser (`ecartesDeLAutorisation`,
 * la règle même de `decidePayment` — réglage, approbateurs en amont, Super Admin exempté). Ne lève jamais : faute de pouvoir
 * le lire, l'annonce part à tous, comme avant.
 */
export async function ecartesDuCentre(o: OrdreAnnonce): Promise<string[]> {
  try {
    const active = (await getAppSettings()).separationTachesPaiement;
    if (!active) return [];
    const enAmont = await approbateursEnAmont({ id: o.id, sourceType: o.sourceType, sourceId: o.sourceId });
    const candidats = [...new Set([o.requestedById, ...enAmont].filter((x): x is string => Boolean(x)))];
    if (candidats.length === 0) return [];
    const superAdmins = (await prisma.user.findMany({ where: { id: { in: candidats }, role: "SUPER_ADMIN" }, select: { id: true } })).map((u) => u.id);
    return ecartesDeLAutorisation({ requestedById: o.requestedById, centralDecidedById: null, approbateursEnAmont: enAmont }, active, superAdmins);
  } catch {
    return [];
  }
}

/**
 * L'ANNONCE AU CENTRE — un ordre y entre : à sa naissance justifiée, ou à sa pièce jointe. Les Finances, elles, n'en savent
 * rien. Pas à qui ne pourra pas l'autoriser (recette du 06/12/2026, R9) : le siège restant l'autorise.
 */
export async function annoncerAuCentre(o: OrdreAnnonce & { reference: string; label: string; amount: number; companyId: string | null }): Promise<void> {
  const money = `${o.amount.toLocaleString("fr-FR")} DZD`;
  const sauf = await ecartesDuCentre(o);
  await notifyModule("PAYMENT_CENTRE", {
    type: "VALIDATION_REQUIRED",
    title: "Autorisation de paiement demandée",
    body: `${o.reference} — ${o.label} (${money}${isHighValue(o.amount) ? `, au-dessus de ${CENTRAL_AUTH_THRESHOLD_DZD.toLocaleString("fr-FR")} DZD` : ""})`,
    // L'entité où l'ordre attend : le centre n'a plus qu'une file par entité.
    link: lienCentreDePaiement(o.companyId ?? ENTITE_SANS),
  }, { sauf });
}

/** LA DEMANDE DE PIÈCE — au service qui la détient (le demandeur de l'ordre : les RH pour la paie, les Moyens généraux pour la caisse…). */
export async function demanderLeJustificatif(o: {
  reference: string; label: string; sourceType: string | null; sourceId: string | null; requestedById: string | null; lien: string;
}): Promise<void> {
  const body = `${regleDeJustificatif(o.sourceType).service} : ${phraseJustificatifAttendu(o.sourceType)}`;
  if (o.requestedById) await notifyUser({ userId: o.requestedById, type: "VALIDATION_REQUIRED", title: titreJoindreJustificatif(o), body, link: o.lien });
  // L'achat du secrétariat : l'ordre porte le nom du valideur, la pièce est chez l'assistante qui tient la demande.
  if (o.sourceType === "ADMIN_REQUEST" && o.sourceId) {
    const d = await prisma.administrativeRequest.findUnique({ where: { id: o.sourceId }, select: { assignedToId: true } }).catch(() => null);
    if (d?.assignedToId && d.assignedToId !== o.requestedById) {
      await notifyUser({ userId: d.assignedToId, type: "VALIDATION_REQUIRED", title: titreJoindreJustificatif(o), body, link: `/demandes/${o.sourceId}` });
    }
  }
}
