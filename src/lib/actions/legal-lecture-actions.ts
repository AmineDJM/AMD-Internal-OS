"use server";

import { requireUser } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { validateDocumentUpload } from "@/lib/storage";
import { getAppSettings } from "@/lib/settings";
import { getBlob } from "@/lib/drive-storage";
import { resolveDriveAccess, canViewDrive } from "@/lib/drive";
import { fdStr } from "@/lib/actions/types";
import { lireDocumentLegal, type ResultatLectureDocument } from "@/lib/pieces-lues/document-legal";
import { companyScopedWhere } from "@/lib/company";
import { legalReaderWhere, legalViewScope, legalKindVisible } from "@/lib/lecteurs/legal";
import { LEGAL_DOC_KIND } from "@/lib/labels/juridique";
import { empreintesAVerifier, type DocumentDejaConnu } from "@/lib/legal/doublons-de-depot";

/**
 * CES FICHIERS SONT-ILS DÉJÀ DANS LEGAL ? — vérifié AVANT de lire, sur les empreintes SHA-256 calculées dans le navigateur
 * (le fichier ne part pas pour rien). Une empreinte est connue quand le même contenu est la pièce jointe d'un document
 * Legal, ou le fichier du Drive qu'un document Legal référence. Seuls les documents que la personne peut OUVRIR sont
 * rendus — les mêmes portes que la fiche (`legal/[id]/page.tsx`) : entité, lecteurs désignés, nature visible.
 */
export async function documentsLegauxDejaConnus(
  brutes: unknown[],
): Promise<{ ok: true; connus: Record<string, DocumentDejaConnu[]> } | { ok: false; error: string }> {
  const user = await requireUser();
  if (!userCan(user, "LEGAL", "CREATE") && !userCan(user, "FINANCES", "CREATE")) return { ok: false, error: "Non autorisé." };
  const empreintes = empreintesAVerifier(Array.isArray(brutes) ? brutes : []);
  const connus: Record<string, DocumentDejaConnu[]> = {};
  if (empreintes.length === 0) return { ok: true, connus };

  const portee = legalViewScope({
    onLegal: userCan(user, "LEGAL", "VIEW"),
    onFinances: userCan(user, "FINANCES", "VIEW"),
    onBonsDeCommande: userCan(user, "PURCHASE_ORDERS", "VIEW"),
  });
  if (portee === "NONE") return { ok: true, connus };

  const blobs = await prisma.fileBlob.findMany({ where: { sha256: { in: empreintes } }, select: { id: true, sha256: true } });
  if (blobs.length === 0) return { ok: true, connus };
  const shaDuBlob = new Map(blobs.map((b) => [b.id, b.sha256]));
  const blobIds = [...shaDuBlob.keys()];

  // Les deux chemins d'un fichier vers un document Legal : sa pièce jointe (Document → StoredFile), ou le Drive.
  const [stockes, versions] = await Promise.all([
    prisma.storedFile.findMany({ where: { blobId: { in: blobIds } }, select: { key: true, blobId: true } }),
    prisma.fileVersion.findMany({ where: { blobId: { in: blobIds } }, select: { nodeId: true, blobId: true } }),
  ]);
  const shaDeCle = new Map(stockes.map((s) => [s.key, shaDuBlob.get(s.blobId)!]));
  const pieces = shaDeCle.size > 0
    ? await prisma.document.findMany({
      where: { entityType: "LEGAL_DOCUMENT", fileKey: { in: [...shaDeCle.keys()] } },
      select: { entityId: true, fileKey: true },
    })
    : [];
  const shasDuDocument = new Map<string, Set<string>>();
  const relier = (docId: string, sha: string | undefined) => {
    if (!sha) return;
    shasDuDocument.set(docId, (shasDuDocument.get(docId) ?? new Set()).add(sha));
  };
  for (const p of pieces) relier(p.entityId, p.fileKey ? shaDeCle.get(p.fileKey) : undefined);
  const shaDuNoeud = new Map<string, Set<string>>();
  for (const v of versions) {
    const sha = shaDuBlob.get(v.blobId);
    if (sha) shaDuNoeud.set(v.nodeId, (shaDuNoeud.get(v.nodeId) ?? new Set()).add(sha));
  }
  if (shasDuDocument.size === 0 && shaDuNoeud.size === 0) return { ok: true, connus };

  const lecteurs = legalReaderWhere({ viewerId: user.id, isSuperAdmin: user.role === "SUPER_ADMIN" });
  const visibles = await prisma.legalDocument.findMany({
    where: await companyScopedWhere(user.id, {
      AND: [
        { OR: [{ id: { in: [...shasDuDocument.keys()] } }, { driveNodeId: { in: [...shaDuNoeud.keys()] } }] },
        ...(lecteurs ? [lecteurs] : []),
      ],
    }),
    select: { id: true, title: true, kind: true, createdAt: true, driveNodeId: true, createdBy: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  for (const d of visibles) {
    if (!legalKindVisible(portee, d.kind)) continue;
    const shas = new Set([...(shasDuDocument.get(d.id) ?? []), ...(d.driveNodeId ? shaDuNoeud.get(d.driveNodeId) ?? [] : [])]);
    for (const sha of shas) {
      (connus[sha] ??= []).push({
        id: d.id, titre: d.title, nature: LEGAL_DOC_KIND[d.kind] ?? d.kind,
        deposeLe: d.createdAt.toISOString(), deposePar: d.createdBy?.name ?? null,
      });
    }
  }
  return { ok: true, connus };
}

/**
 * LIRE LA PIÈCE D'UN NOUVEAU DOCUMENT LEGAL — le premier geste de « Nouveau document » et de « Nouvelle facture ».
 *
 * La lecture PROPOSE ce que le formulaire montrera ; elle n'écrit rien — ni document, ni pièce jointe. La porte est
 * celle de la création : qui ne peut pas déclarer un document dans Legal (ou une facture aux Finances) ne fait pas lire
 * de pièce ici. Le fichier vient du formulaire (`fichier`) ou du Drive (`driveNodeId`) — et dans ce cas, la porte du
 * Drive est revérifiée : un identifiant venu d'un champ ne se croit pas sur parole.
 *
 * `confidentiel=1` : la personne l'a dit AVANT la lecture — rien ne sort de l'ERP (`lireDocumentLegal`).
 */
export async function lireDocumentLegalPourSaisie(formData: FormData): Promise<ResultatLectureDocument> {
  const user = await requireUser();
  if (!userCan(user, "LEGAL", "CREATE") && !userCan(user, "FINANCES", "CREATE")) return { ok: false, error: "Non autorisé." };
  const confidentielle = fdStr(formData, "confidentiel") === "1";
  const natureImposee = fdStr(formData, "nature") === "INVOICE" ? "INVOICE" : null;

  const fichier = formData.get("fichier");
  if (fichier instanceof File && fichier.size > 0) {
    const invalide = validateDocumentUpload(fichier.name, fichier.size, (await getAppSettings()).maxUploadMb);
    if (invalide) return { ok: false, error: `« ${fichier.name} » : ${invalide}` };
    return lireDocumentLegal({ user, octets: Buffer.from(await fichier.arrayBuffer()), nomFichier: fichier.name, confidentielle, natureImposee });
  }

  const driveNodeId = fdStr(formData, "driveNodeId");
  if (!driveNodeId) return { ok: false, error: "Choisissez la pièce à lire." };
  const node = await prisma.driveNode.findUnique({
    where: { id: driveNodeId },
    select: { name: true, type: true, isTrashed: true, versions: { orderBy: { version: "desc" }, take: 1, select: { blobId: true } } },
  });
  if (!node || node.isTrashed) return { ok: false, error: "Ce fichier n'existe plus dans le Drive." };
  if (!canViewDrive(await resolveDriveAccess(user, driveNodeId))) return { ok: false, error: "Vous n'avez pas accès à ce fichier du Drive." };
  // UN DOSSIER SE RÉFÉRENCE, il ne se lit pas : le formulaire s'ouvre vide, le lien du Drive y reste.
  if (node.type !== "FILE") return { ok: false, error: "Un dossier du Drive ne se lit pas : il sera référencé tel quel. Complétez le formulaire." };
  const blobId = node.versions[0]?.blobId;
  const octets = blobId ? await getBlob(blobId) : null;
  if (!octets) return { ok: false, error: "Le contenu de ce fichier du Drive est introuvable." };
  return lireDocumentLegal({ user, octets, nomFichier: node.name, confidentielle, natureImposee });
}
