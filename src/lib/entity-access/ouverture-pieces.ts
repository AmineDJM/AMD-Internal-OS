import type { Confidentiality, EntityType } from "@prisma/client";
import { canAccessEntity } from "@/lib/entity-access";
import { peutLirePasseportDuSujet, peutLirePieceDePriseEnCharge, peutLireFichierDuPosteConfie } from "@/modules/ad-pro/api";
import { hasGlobalView, userCan, type SessionUser } from "@/lib/rbac";
import { voitLesSalaires } from "@/lib/hr/confidentialite";
import { entitePermisePourFiche } from "@/lib/company";
import { managesReports } from "@/lib/queries/field-reports";
import { prisma } from "@/lib/prisma";
import { EVENT_SOURCES } from "@/lib/medical-info/circuits";
import { ETAPE_DECLARATION_PARTAGEE } from "@/lib/medical-info/etape-ad-pro-partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * QUI PEUT OUVRIR CETTE PIÈCE — les règles des routes qui SERVENT un fichier, sorties de leur route pour
 * avoir deux lecteurs : la route elle-même, et la recherche de la bibliothèque (J1), qui ne doit rendre
 * QUE ce que la personne pourrait ouvrir (`src/modules/bibliotheque/infra/acces.ts`). Une règle, un
 * endroit (§118.5) : la route et la recherche appellent la même fonction, aucune ne la recopie.
 *
 * Les règles déjà nommées ailleurs restent où elles sont : `resolveDriveAccess` (Drive),
 * `canAccessConversation` (messagerie), `canViewMeeting` (réunions), `canReadFeedback` (retours),
 * `peutVoirBilan` (KPI).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/**
 * UNE PIÈCE « CONFIDENTIELLE » N'EST PLUS QU'UNE ÉTIQUETTE (audit Drive du 24/11, F9) : elle s'ouvre à qui l'a déposée,
 * aux lecteurs désignés de son objet (Legal : lecteurs nommés ; pharmacovigilance : participants du cas), et à qui peut
 * MODIFIER l'objet. Lire l'objet ne suffit plus. Les autres niveaux gardent les portes ordinaires.
 */
export async function peutOuvrirPieceConfidentielle(
  user: SessionUser,
  doc: { entityType: EntityType; entityId: string; uploadedById: string | null },
): Promise<boolean> {
  if (doc.uploadedById === user.id) return true;
  if (doc.entityType === "LEGAL_DOCUMENT"
    && (await prisma.legalDocumentReader.count({ where: { documentId: doc.entityId, userId: user.id } })) > 0) return true;
  if (doc.entityType === "PHARMACOVIGILANCE_CASE"
    && (await prisma.pharmacovigilanceParticipant.count({ where: { caseId: doc.entityId, userId: user.id } })) > 0) return true;
  return canAccessEntity(user, doc.entityType, doc.entityId, "UPDATE");
}

/** Un `Document` de module (`/api/documents/[id]`) : l'entité, ou les deux portes étroites d'Ad & Pro. */
export async function peutOuvrirDocument(
  user: SessionUser,
  doc: { id: string; entityType: EntityType; entityId: string; stepKey: string | null; confidentiality?: Confidentiality; uploadedById?: string | null },
): Promise<boolean> {
  // La confidentialité se lit en base quand l'appelant ne l'a pas chargée : une porte qui l'ignorerait faute de champ
  // rouvrirait ce que F9 ferme.
  const niveau = doc.confidentiality !== undefined && doc.uploadedById !== undefined
    ? { confidentiality: doc.confidentiality, uploadedById: doc.uploadedById }
    : await prisma.document.findUnique({ where: { id: doc.id }, select: { confidentiality: true, uploadedById: true } });
  if (niveau?.confidentiality === "CONFIDENTIAL") return peutOuvrirPieceConfidentielle(user, { ...doc, uploadedById: niveau.uploadedById });
  // Le passeport d'un voyageur s'ouvre aussi à qui réserve son billet (audit 360°, I10) — une porte
  // ÉTROITE, à la pièce près : voir `peutLirePasseportDuSujet`.
  // Même porte pour un congrès (passeports, billets émis, vouchers, livrets de séjour) : `peutLirePieceDePriseEnCharge`.
  return (await canAccessEntity(user, doc.entityType, doc.entityId, "VIEW"))
    || (await peutLirePasseportDuSujet(user.id, doc))
    || (await peutLirePieceDePriseEnCharge(user, doc))
    // Les fichiers d'un poste (fil, BAT, réception, pièces jointes) s'ouvrent aussi à l'assistante qui le prospecte (23/11/2026).
    || (await peutLireFichierDuPosteConfie(user, doc))
    || (await peutLirePieceDeDemande(user, doc))
    || (await peutLirePieceDuBcAPayer(user, doc))
    || (await peutLireSaPieceLegal(user, doc))
    || (await peutLireDeclarationDeLaDemande(user, doc));
}

/**
 * UNE DÉCLARATION D'INFORMATION SCIENTIFIQUE PARTAGÉE (Direction, 09/11/2026 : « l'option télécharger pour les
 * déclarations, dans le cas où les KAM en auraient besoin ») — un fichier déposé COMME déclaration depuis la carte de
 * l'étape (`stepKey` « declaration ») s'ouvre à qui ouvre la demande Ad & Pro qu'il déclare. Porte ÉTROITE : ce fichier-là,
 * jamais le dossier d'information médicale, ni ses autres pièces.
 */
async function peutLireDeclarationDeLaDemande(
  user: SessionUser, doc: { entityType: EntityType; entityId: string; stepKey: string | null },
): Promise<boolean> {
  if (doc.entityType !== "MEDICAL_INFO_DECLARATION" || doc.stepKey !== ETAPE_DECLARATION_PARTAGEE) return false;
  const decl = await prisma.medicalInfoDeclaration.findUnique({ where: { id: doc.entityId }, select: { sourceType: true, sourceId: true } });
  if (!decl || !EVENT_SOURCES.includes(decl.sourceType)) return false;
  return canAccessEntity(user, decl.sourceType, decl.sourceId, "VIEW");
}

/**
 * LE DÉPOSANT D'UN DOCUMENT LEGAL (Direction, 08/11/2026) : « qui a déposé un fichier voit son fichier quand il entre
 * dans le document ». Un fichier déposé dans Legal sans en avoir le module — la facture d'une demande de paiement, le
 * devis d'un poste, un document créé puis restreint à d'autres lecteurs — répondait « Accès refusé » à celui-là même qui
 * l'avait déposé. `CREATEUR` : il a créé le document (il en voit tous les fichiers) ; `DEPOSANT` : il y a déposé au moins
 * un fichier (il voit les siens). `null` : ni l'un ni l'autre. La fiche complète, elle, garde ses portes.
 */
export async function deposantDuDocumentLegal(userId: string, legalDocumentId: string): Promise<"CREATEUR" | "DEPOSANT" | null> {
  if ((await prisma.legalDocument.count({ where: { id: legalDocumentId, createdById: userId } })) > 0) return "CREATEUR";
  const depose = await prisma.document.count({ where: { entityType: "LEGAL_DOCUMENT", entityId: legalDocumentId, uploadedById: userId } });
  return depose > 0 ? "DEPOSANT" : null;
}

/** Un fichier d'un document Legal s'ouvre à qui l'a déposé, et à qui a créé le document. */
async function peutLireSaPieceLegal(user: SessionUser, doc: { id: string; entityType: EntityType; entityId: string }): Promise<boolean> {
  if (doc.entityType !== "LEGAL_DOCUMENT") return false;
  const piece = await prisma.document.findUnique({ where: { id: doc.id }, select: { uploadedById: true } });
  if (piece?.uploadedById === user.id) return true;
  return (await prisma.legalDocument.count({ where: { id: doc.entityId, createdById: user.id } })) > 0;
}

/**
 * UNE PIÈCE LEGAL JOINTE À UNE DEMANDE DE PAIEMENT (Direction, 04/11/2026) s'ouvre à qui voit la demande : le demandeur l'a
 * choisie dans le registre qu'il voyait (`internes/paiement/pieces-legal.ts`), et le centre de paiement comme les Finances
 * doivent la lire pour payer — sans recevoir pour autant le registre Legal. Porte ÉTROITE : ce fichier-là, par la demande
 * qui le porte, jamais le document Legal entier.
 */
async function peutLirePieceDeDemande(user: SessionUser, doc: { id: string; entityType: EntityType }): Promise<boolean> {
  if (doc.entityType !== "LEGAL_DOCUMENT") return false;
  const pieces = await prisma.paymentPiece.findMany({ where: { documentId: doc.id }, select: { requestId: true }, take: 20 });
  for (const p of pieces) if (await canAccessEntity(user, "PAYMENT_REQUEST", p.requestId, "VIEW")) return true;
  return false;
}

/**
 * LES PIÈCES DU BC DE PRISE EN CHARGE QU'UN ORDRE DE DÉPENSE PAIE (recette du 20/12/2026) — la facture, le BC signé, le
 * billet ou la confirmation de chaque ligne (et le devis du chiffrage, rangé sur la même case) — s'ouvrent à qui voit
 * cet ordre (Finances, centre de paiement, demandeur : `canAccessEntity(EXPENSE_ORDER, VIEW)`) : on paie pièces en main, sans recevoir la prise en charge entière. Porte
 * ÉTROITE : ces fichiers-là, rangés où le circuit d'achat les dépose (`stepKey` = une case du BC, `BC_PEC:<bc>`, ou la copie
 * signée sur le document Legal du BC), et seulement une fois le paiement demandé.
 */
async function peutLirePieceDuBcAPayer(user: SessionUser, doc: { id: string; entityType: EntityType; entityId: string; stepKey: string | null }): Promise<boolean> {
  let bcs: { expenseOrderId: string | null }[] = [];
  if (doc.entityType === "LEGAL_DOCUMENT") {
    if (doc.stepKey !== "BC_SIGNE" && doc.stepKey !== "BC_SIGNE_DM") return false;
    bcs = await prisma.carePecBc.findMany({ where: { legalDocumentId: doc.entityId, expenseOrderId: { not: null } }, select: { expenseOrderId: true } });
  } else if (doc.entityType === "CONGRESS_NATIONAL" || doc.entityType === "CONGRESS_INTERNATIONAL") {
    if (!doc.stepKey) return false;
    const parent = doc.entityType === "CONGRESS_NATIONAL" ? { congressNationalId: doc.entityId } : { congressInternationalId: doc.entityId };
    bcs = await prisma.carePecBc.findMany({
      where: {
        ...parent, expenseOrderId: { not: null },
        OR: [{ factureDocumentId: doc.id }, { lignes: { some: { cellId: doc.stepKey } } }, ...(doc.stepKey.startsWith("BC_PEC:") ? [{ id: doc.stepKey.slice("BC_PEC:".length) }] : [])],
      },
      select: { expenseOrderId: true },
      take: 20,
    });
  } else return false;
  for (const b of bcs) if (b.expenseOrderId && (await canAccessEntity(user, "EXPENSE_ORDER", b.expenseOrderId, "VIEW"))) return true;
  return false;
}

/** La pièce jointe d'un message de SUJET (`/api/dossiers/message-attachment/[id]`). */
export function peutOuvrirPieceDeSujet(
  user: SessionUser,
  dossier: { createdById: string | null; assignedToId: string | null; participantIds: string[] },
): boolean {
  if (!userCan(user, "DOSSIERS", "VIEW")) return false;
  return hasGlobalView(user.role) || dossier.createdById === user.id || dossier.assignedToId === user.id || dossier.participantIds.includes(user.id);
}

/**
 * Un document du dossier RH (`/api/rh/document/[id]`). Un bulletin, un contrat, une pièce d'identité : la
 * LECTURE du module ne suffit pas (audit 360°, S5) — il faut GÉRER les RH (`voitLesSalaires`), et dans une
 * société permise (S6). L'employé garde ses propres pièces marquées visibles.
 */
export async function peutOuvrirDocumentRh(
  user: SessionUser,
  doc: { visibleToEmployee: boolean; employee: { userId: string | null; companyId: string | null } },
): Promise<boolean> {
  const isOwner = doc.employee.userId === user.id && doc.visibleToEmployee;
  return isOwner || (voitLesSalaires(user) && (await entitePermisePourFiche(user.id, doc.employee.companyId)));
}

/** Une pièce (ou le vocal) d'un rapport terrain (`/api/field-reports/attachment/[id]`). */
export function peutOuvrirPieceDeRapport(user: SessionUser, report: { delegateId: string | null }): boolean {
  // Garde sur le module RAPPORTS TERRAIN (et non « Promotion médicale ») depuis leur séparation.
  if (!userCan(user, "FIELD_REPORTS", "VIEW")) return false;
  return managesReports(user) || report.delegateId === user.id;
}
