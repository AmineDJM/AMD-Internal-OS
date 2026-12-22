import type { HrRequestStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { notifyUser } from "@/lib/notify";
import { HR_REQUEST_TYPE } from "@/lib/labels";
import { sansBloquer } from "@/lib/journal";
import {
  CHAMP_DESIGNATION_SIGNATAIRE_RH, CHAMP_SIGNATURE_RH, ecrireDesignation, lireDesignation, lireSignaturePosee, statutAttendSignature,
  type DesignationSignataireRh, type EtatSignatureRh,
} from "../../domaine/signature-rh";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA REMISE APRÈS SIGNATURE (Direction, 20/12/2026) — ce que la GÉNÉRATION d'un document RH écrit, et ce qu'on en relit.
 *
 * Tout générateur (attestation de travail, ordre de mission, et les suivants : titre et attestation de congé, convocation)
 * passe par ici : son PDF est rattaché à la demande CACHÉ au salarié, la demande reste « en cours », et la personne qui
 * signera est désignée — une ligne du journal de la demande, écrite DANS la transaction qui rattache le PDF (sans
 * migration : `DesignationSignataireRh` en JSON dans `newValue`). Aucune notification au salarié : il n'apprend rien
 * avant la signature ; le signataire, lui, est prévenu (et la tâche paraît dans son « Aujourd'hui »).
 *
 * « En attente de signature » se LIT, jamais ne se stocke : la demande ouverte (« en attente » ou « en cours » — ou
 * l'entrevue confirmée, `statutAttendSignature`), une pièce rattachée et cachée au salarié, et la dernière désignation qui
 * vise CETTE pièce. Un document remplacé (régénéré, ou un scan déjà signé déposé à la main) n'attend plus personne.
 *
 * LA DÉSIGNATION SE CHERCHE PAR LA PIÈCE, PAS PAR LA DATE (revue, 22/12/2026) : une régénération annulée (« Annuler ») remet
 * la version précédente à la demande, mais le journal des effets ne retire pas les lignes d'audit — la désignation la plus
 * récente vise alors une pièce retirée. On retient donc la dernière désignation QUI VISE la pièce rattachée : la version
 * remise en place retrouve sa propre désignation, et reste signable.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** La dernière désignation (la plus récente d'abord) qui vise cette pièce ; `null` s'il n'y en a aucune. */
function designationDeLaPiece<T extends { newValue: string | null }>(lignes: readonly T[], documentId: string): { ligne: T; des: DesignationSignataireRh } | null {
  for (const ligne of lignes) {
    const des = lireDesignation(ligne.newValue);
    if (des && des.documentId === documentId) return { ligne, des };
  }
  return null;
}

/** Écrit la désignation, dans la transaction qui rattache le PDF à signer. */
export async function designerSignataireRh(
  tx: Prisma.TransactionClient,
  p: { acteurId: string; requestId: string; designation: DesignationSignataireRh; resume: string },
): Promise<void> {
  await tx.auditLog.create({
    data: {
      actorId: p.acteurId, action: "UPDATE", module: "RH", entityType: "HR_REQUEST", entityId: p.requestId,
      field: CHAMP_DESIGNATION_SIGNATAIRE_RH, newValue: ecrireDesignation(p.designation), summary: p.resume.slice(0, 500),
    },
  });
}

/** Prévient la personne désignée (pas le salarié). Ne lève jamais. */
export async function prevenirSignataireRh(p: { requestId: string; signataireId: string; acteurId: string; libelle: string; salarie: string }): Promise<void> {
  if (p.signataireId === p.acteurId) return;
  await notifyUser({
    userId: p.signataireId, type: "GENERIC",
    title: `À signer — ${p.libelle} de ${p.salarie}`,
    body: "Relisez le document, puis signez et cachetez-le en ligne : le salarié le reçoit une fois signé.",
    link: `/rh/demandes/${p.requestId}#signature`,
  }).catch(sansBloquer("signature-rh.prevenirSignataireRh.notifyUser"));
}

export interface SignatureEnAttente extends DesignationSignataireRh {
  requestId: string;
  type: string;
  status: HrRequestStatus;
  employeeId: string;
  employeeName: string;
  employeeUserId: string | null;
  document: { id: string; name: string; mime: string; blobId: string; category: string };
  depuis: Date;
}

/** La pièce de la demande attend-elle sa signature ? `null` sinon (rien à signer, déjà signée, remplacée, demande close). */
export async function signatureEnAttente(requestId: string): Promise<SignatureEnAttente | null> {
  const d = await prisma.hrDocumentRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, type: true, status: true, employeeId: true, employee: { select: { fullName: true, userId: true } },
      fulfilment: { select: { id: true, name: true, mime: true, blobId: true, category: true, visibleToEmployee: true } },
    },
  });
  if (!d?.fulfilment || d.fulfilment.visibleToEmployee || !statutAttendSignature(d.type, d.status)) return null;
  const lignes = await prisma.auditLog.findMany({
    where: { entityType: "HR_REQUEST", entityId: requestId, field: CHAMP_DESIGNATION_SIGNATAIRE_RH, newValue: { contains: JSON.stringify(d.fulfilment.id) } },
    orderBy: { createdAt: "desc" }, select: { newValue: true, createdAt: true }, take: 20,
  });
  const trouvee = designationDeLaPiece(lignes, d.fulfilment.id);
  if (!trouvee) return null;
  const { ligne, des } = trouvee;
  const f = d.fulfilment;
  const document = { id: f.id, name: f.name, mime: f.mime, blobId: f.blobId, category: f.category };
  return {
    ...des, requestId, type: d.type, status: d.status, employeeId: d.employeeId, employeeName: d.employee.fullName,
    employeeUserId: d.employee.userId, document, depuis: ligne.createdAt,
  };
}

/** Ce que la fiche de la demande dit de la signature (carte « Signature »). */
export async function etatSignatureDemandeRh(requestId: string): Promise<EtatSignatureRh> {
  const attente = await signatureEnAttente(requestId);
  if (attente) {
    return {
      attente: {
        signataireId: attente.signataireId, signataireNom: attente.signataireNom, signataireFonction: attente.signataireFonction,
        documentId: attente.document.id, documentNom: attente.document.name, depuis: attente.depuis.toISOString(),
      },
      signee: null,
    };
  }
  const [d, ligne] = await Promise.all([
    prisma.hrDocumentRequest.findUnique({ where: { id: requestId }, select: { fulfilment: { select: { id: true } } } }),
    prisma.auditLog.findFirst({ where: { entityType: "HR_REQUEST", entityId: requestId, field: CHAMP_SIGNATURE_RH }, orderBy: { createdAt: "desc" }, select: { newValue: true } }),
  ]);
  const s = lireSignaturePosee(ligne?.newValue);
  // La signature ne se dit que sur la pièce qu'elle a produite : un document remplacé depuis n'est plus « signé par ».
  const signee = s && d?.fulfilment?.id === s.documentSigneId
    ? { signataireId: s.signataireId, signataireNom: s.signataireNom, titre: s.titre, le: s.signedAt, empreinte: s.empreinteSigne }
    : null;
  return { attente: null, signee };
}

/** Une demande à signer, pour la file « Aujourd'hui » de la personne désignée. */
export interface TacheSignatureRh {
  requestId: string;
  titre: string;
  sousTitre: string;
  depuis: string;
}

/**
 * LES DOCUMENTS RH QUI ATTENDENT LA SIGNATURE DE CETTE PERSONNE — la personne DÉSIGNÉE seulement (le Super Admin peut
 * signer en suppléance, mais la tâche n'est pas la sienne). Lu sur les désignations récentes, puis vérifié pièce par pièce.
 */
export async function tachesSignatureRh(userId: string): Promise<TacheSignatureRh[]> {
  const lignes = await prisma.auditLog.findMany({
    where: { entityType: "HR_REQUEST", field: CHAMP_DESIGNATION_SIGNATAIRE_RH, newValue: { contains: `"signataireId":${JSON.stringify(userId)}` } },
    orderBy: { createdAt: "desc" }, select: { entityId: true }, take: 300,
  });
  const ids = [...new Set(lignes.map((l) => l.entityId).filter((x): x is string => Boolean(x)))].slice(0, 60);
  const taches: TacheSignatureRh[] = [];
  for (const id of ids) {
    const a = await signatureEnAttente(id);
    if (!a || a.signataireId !== userId) continue;
    const libelle = HR_REQUEST_TYPE[a.type] ?? a.type;
    taches.push({ requestId: id, titre: `Signer — ${libelle} de ${a.employeeName}`, sousTitre: a.document.name, depuis: a.depuis.toISOString() });
  }
  return taches;
}

/**
 * QUI DOIT SIGNER, POUR UN LOT DE DEMANDES — la file « Demandes RH » dit « À signer — <nom> » (Lot B, 20/12/2026). Même règle
 * que `signatureEnAttente`, en deux requêtes pour tout le lot : la demande ouverte, sa pièce cachée au salarié, et la DERNIÈRE
 * désignation qui vise cette pièce. Rend `requestId → nom du signataire` pour celles qui attendent.
 */
export async function nomsDesSignatairesEnAttente(
  demandes: readonly { id: string; type: string; status: HrRequestStatus; fulfilment: { id: string; visibleToEmployee: boolean } | null }[],
): Promise<Map<string, string>> {
  const candidates = demandes.filter((d) => d.fulfilment && !d.fulfilment.visibleToEmployee && statutAttendSignature(d.type, d.status));
  const out = new Map<string, string>();
  if (candidates.length === 0) return out;
  const lignes = await prisma.auditLog.findMany({
    where: { entityType: "HR_REQUEST", entityId: { in: candidates.map((d) => d.id) }, field: CHAMP_DESIGNATION_SIGNATAIRE_RH },
    orderBy: { createdAt: "desc" }, select: { entityId: true, newValue: true },
  });
  const parDemande = new Map<string, { newValue: string | null }[]>();
  for (const l of lignes) if (l.entityId) parDemande.set(l.entityId, [...(parDemande.get(l.entityId) ?? []), l]);
  for (const d of candidates) {
    const trouvee = d.fulfilment ? designationDeLaPiece(parDemande.get(d.id) ?? [], d.fulfilment.id) : null;
    if (trouvee) out.set(d.id, trouvee.des.signataireNom);
  }
  return out;
}

/**
 * LA DEMANDE QUE CETTE PERSONNE VIENT DE SIGNER (revue, 22/12/2026) — la fiche d'un signataire sans le module « Demandes
 * RH » : après sa signature, la pièce n'attend plus personne ; la page lui montre alors la signature posée au lieu de
 * « introuvable ». Rend le type et le salarié si la DERNIÈRE signature posée sur la pièce remise est la sienne, `null` sinon.
 */
export async function demandeSigneePar(requestId: string, userId: string): Promise<{ type: string; employeeName: string } | null> {
  const [d, ligne] = await Promise.all([
    prisma.hrDocumentRequest.findUnique({ where: { id: requestId }, select: { type: true, employee: { select: { fullName: true } }, fulfilment: { select: { id: true } } } }),
    prisma.auditLog.findFirst({ where: { entityType: "HR_REQUEST", entityId: requestId, field: CHAMP_SIGNATURE_RH }, orderBy: { createdAt: "desc" }, select: { newValue: true } }),
  ]);
  const s = lireSignaturePosee(ligne?.newValue);
  if (!d || !s || s.signataireId !== userId || d.fulfilment?.id !== s.documentSigneId) return null;
  return { type: d.type, employeeName: d.employee.fullName };
}
