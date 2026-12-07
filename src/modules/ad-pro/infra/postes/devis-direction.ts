import type { SessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { suitSansDetails } from "../../domaine/suivi-delegue";
import { loadItem, peutTrancherSur } from "./commun";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE DEVIS DE L'AGENCE D'UNE FICHE DE VOYAGE, ET QUI L'ACCEPTE (Direction, 07/12/2026).
 *
 * Le délégué envoie ses fiches (billet, hôtel) à l'assistante ; elle joint le devis de l'agence par la demande de pièce du poste
 * (`joindreDevisAgence`). L'accepter, c'est voir son montant : le délégué suit SANS les montants (`suitSansDetails`), il ne
 * l'accepte donc pas — la Direction Marketing (ou le Super Admin) le fait, quelle que soit la personne qui a envoyé la fiche.
 * Le devis qu'elle joint elle-même est accepté d'office (« quand Assia ajoute le devis, il est accepté »).
 *
 * Module SERVEUR (base) — ouvert hors du module par `api.ts`.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** La personne qui regarde tient-elle la Direction Marketing de la demande de ce poste (ou le Super Admin) ? */
export async function laDirectionMarketingDuPoste(user: SessionUser, itemId: string): Promise<boolean> {
  const found = await loadItem(itemId, user);
  if (!found || found.historique) return false;
  return (await peutTrancherSur(user, found.owner)).marketing;
}

/**
 * À QUI LE DEVIS DE L'AGENCE EST DEMANDÉ (la demande de pièce, `askedById`) — celui qui a envoyé la fiche, comme avant ; s'il suit
 * sans les montants (le délégué), la Direction Marketing qui a validé la création du poste : c'est elle qui l'accepte.
 * `delegue` : le demandeur de la fiche ne lit ni le montant ni l'agence retenue.
 */
export async function accepteurDuDevisAgence(itemId: string, demandeurId: string): Promise<{ id: string; delegue: boolean }> {
  const demandeur = await prisma.user.findUnique({ where: { id: demandeurId }, select: { role: true, secondaryRole: true } });
  if (!suitSansDetails(demandeur)) return { id: demandeurId, delegue: false };
  const poste = await prisma.adProItem.findUnique({ where: { id: itemId }, select: { creationValideeParId: true } });
  return { id: poste?.creationValideeParId && poste.creationValideeParId !== demandeurId ? poste.creationValideeParId : demandeurId, delegue: true };
}

/**
 * QUI TRANCHE LE DEVIS DE L'AGENCE D'UNE FICHE (la demande de pièce que `devisRef` désigne) — `null` : ce n'est pas un tel devis
 * (la règle ordinaire des demandes de pièce s'applique). Le délégué, jamais (il ne lit pas les montants) ; celui à qui il est
 * demandé, le Super Admin, la Direction Marketing de la demande du poste, oui.
 */
export async function peutTrancherLeDevisAgence(
  user: SessionUser, req: { id: string; entityType: string; entityId: string; kind: string; askedById: string },
): Promise<boolean | null> {
  if (req.entityType !== "AD_PRO_ITEM" || req.kind !== "QUOTE") return null;
  if ((await prisma.demandeReservation.count({ where: { devisRef: req.id } })) === 0) return null;
  if (suitSansDetails(user)) return false;
  if (req.askedById === user.id || user.role === "SUPER_ADMIN") return true;
  return laDirectionMarketingDuPoste(user, req.entityId);
}
