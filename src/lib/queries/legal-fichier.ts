import { prisma } from "@/lib/prisma";
import { userCan, type SessionUser } from "@/lib/rbac";
import { companyScopedWhere } from "@/lib/company";
import { legalReaderWhere } from "@/lib/lecteurs/legal";
import { legalViewScope, legalKindVisible } from "@/lib/legal/invoices";
import { canAccessEntity } from "@/lib/entity-access";
import { fichiersEmis, type FormatNoeud } from "@/lib/legal/fichiers-emis";
import type { SpecDocumentCommercial } from "@/lib/artifact/factory/commercial";

/**
 * QUI PEUT LIRE CETTE PIÈCE LEGAL ? — la porte de la FICHE, rejouée pour son fichier (§118.152).
 *
 * Deux portes, et ce sont celles qui existent déjà :
 *   • celle de l'écran Legal : la portée (`legalViewScope` — le registre entier pour Legal, les
 *     seules factures et bons de commande pour les Finances, les seuls bons de commande pour le
 *     module « Bons de commande », §118.176), la société, les lecteurs désignés ;
 *   • celle de l'ENREGISTREMENT (`canAccessEntity`), qui ouvre en lecture les pièces nées d'un
 *     dossier de matériel promotionnel à ceux qui ouvrent le dossier, et les devis, bons de
 *     commande et factures d'une demande Ad & Pro à qui la TRANCHE (§118.185).
 * Aucune troisième règle : le fichier suit la pièce, et une pièce que la fiche refuse, son fichier
 * le refuse aussi.
 */
export async function peutLireLaPieceLegale(user: SessionUser, doc: { id: string; kind: string }): Promise<boolean> {
  const portee = legalViewScope({
    onLegal: userCan(user, "LEGAL", "VIEW"),
    onFinances: userCan(user, "FINANCES", "VIEW"),
    onBonsDeCommande: userCan(user, "PURCHASE_ORDERS", "VIEW"),
  });
  if (portee !== "NONE" && legalKindVisible(portee, doc.kind)) {
    const readerScope = legalReaderWhere({ viewerId: user.id, isSuperAdmin: user.role === "SUPER_ADMIN" });
    const trouve = await prisma.legalDocument.findFirst({
      where: await companyScopedWhere(user.id, { AND: [{ id: doc.id }, ...(readerScope ? [readerScope] : [])] }),
      select: { id: true },
    });
    if (trouve) return true;
  }
  return canAccessEntity(user, "LEGAL_DOCUMENT", doc.id, "VIEW");
}

/**
 * LE FICHIER ÉMIS D'UNE PIÈCE, pour qui peut lire la pièce — `null` sinon, ou s'il n'existe pas.
 *
 * Seuls les fichiers que la FABRIQUE a produits passent ici (`fichiersEmis`) : un fichier du Drive
 * rattaché à la main garde la porte du Drive. Un refus et une absence rendent la même chose —
 * dire qu'une pièce existe, c'est déjà en dire trop.
 */
export async function fichierEmisDeLaPiece(user: SessionUser, legalDocumentId: string, format: FormatNoeud): Promise<{ nodeId: string } | null> {
  const doc = await prisma.legalDocument.findUnique({ where: { id: legalDocumentId }, select: { id: true, kind: true, custom: true } });
  if (!doc) return null;
  const nodeId = fichiersEmis(doc.custom)[format];
  if (!nodeId) return null;
  if (!(await peutLireLaPieceLegale(user, doc))) return null;
  return { nodeId };
}

/** Les étapes des copies SIGNÉES d'un BC : la complète (Finances, ou la copie signée déposée), puis celle de la seule Direction Marketing. */
const ETAPES_SIGNEES = ["BC_SIGNE", "BC_SIGNE_DM"] as const;

/**
 * LA COPIE SIGNÉE D'UNE PIÈCE, quand elle existe — celle que « PDF » doit ouvrir (recette du 01/12/2026 : « j'ouvre le BC signé
 * et je ne le trouve pas signé »). Signer en ligne DÉPOSE un nouveau PDF (sceau incrusté, `signer-bc.ts`) à côté du PDF de la
 * fabrique, qui reste vierge ; le lien « PDF » servait toujours ce dernier. La plus avancée l'emporte : la copie complète
 * (`BC_SIGNE` — Finances en ligne, ou copie signée déposée), sinon celle de la Direction Marketing (`BC_SIGNE_DM`), la plus
 * récente de son étape. À appeler APRÈS la porte de la pièce (`fichierEmisDeLaPiece`) : elle ne vérifie rien.
 */
export async function copieSigneeDeLaPiece(legalDocumentId: string): Promise<{ id: string; nom: string; fileKey: string; mime: string | null; taille: number | null } | null> {
  const copies = await prisma.document.findMany({
    where: { entityType: "LEGAL_DOCUMENT", entityId: legalDocumentId, stepKey: { in: [...ETAPES_SIGNEES] }, fileKey: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, fileKey: true, mimeType: true, sizeBytes: true, stepKey: true },
  });
  const c = ETAPES_SIGNEES.map((e) => copies.find((d) => d.stepKey === e)).find(Boolean);
  return c?.fileKey ? { id: c.id, nom: c.name, fileKey: c.fileKey, mime: c.mimeType, taille: c.sizeBytes ?? null } : null;
}

/**
 * LA SPÉCIFICATION D'UNE PIÈCE ÉMISE, pour qui peut lire la pièce — de quoi RENDRE son classeur Excel à la demande
 * (« générer le BC sur Excel »). Même porte que le fichier Word ou PDF (`peutLireLaPieceLegale`) : le classeur dit
 * exactement ce que dit la pièce, il ne publie rien de plus. `null` — refus comme absence — pour une pièce que la
 * fabrique n'a pas émise (un fichier déposé à la main n'a pas de spécification), ou que la personne ne lit pas.
 */
export async function specDeLaPieceEmise(user: SessionUser, legalDocumentId: string): Promise<SpecDocumentCommercial | null> {
  const doc = await prisma.legalDocument.findUnique({ where: { id: legalDocumentId }, select: { id: true, kind: true, custom: true } });
  if (!doc) return null;
  const spec = (doc.custom as { fabrique?: { spec?: unknown } } | null | undefined)?.fabrique?.spec;
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) return null;
  const s = spec as Partial<SpecDocumentCommercial>;
  if (typeof s.numero !== "string" || !Array.isArray(s.lignes) || !s.tiers || !s.emetteur) return null;
  if (!(await peutLireLaPieceLegale(user, doc))) return null;
  return s as SpecDocumentCommercial;
}
