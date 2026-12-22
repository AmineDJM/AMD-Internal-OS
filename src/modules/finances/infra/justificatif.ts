import type { DocumentCategory, EntityType, LegalDocKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { statutApresJustificatif, type CentralStatus } from "../domaine/authorization";
import {
  KINDS_JUSTIFIANTS, LIBELLE_LIEU_JUSTIFICATIF, LIBELLE_NATURE_JUSTIFICATIF, NATURE_DE_CATEGORIE, NATURE_DE_PIECE_LEGAL,
  natureAcceptee, regleDeJustificatif, type LieuJustificatif, type NatureJustificatif,
} from "../domaine/justificatif";
import { annoncerAuCentre } from "./relance-destinataires";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * OÙ EST LE JUSTIFICATIF D'UN ORDRE ? — une lecture, en lot, selon `JUSTIFICATIF_DE_SOURCE`.
 *
 * Lue à la NAISSANCE de l'ordre (`createExpenseOrder` : l'ordre entre au centre, ou attend sa pièce), à chaque pièce
 * déposée (`libererLesOrdresJustifies` : l'ordre qui attendait entre seul au centre), par le centre (`justificatifsDesOrdres`
 * : l'alerte « sans justificatif » des ordres d'avant la règle) et au règlement. Une seule lecture pour les quatre :
 * deux lectures du même fait divergent toujours (§118.5).
 *
 * Les lectures sont EN LOT — une poignée de requêtes, quel que soit le nombre d'ordres.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface OrdreAJustifier { id: string; sourceType: string | null; sourceId: string | null }

/** Ce que l'appelant SAIT à la naissance, avant que ses liens vers l'ordre soient posés. */
export interface IndiceDeJustificatif {
  /** La déclaration d'information médicale validée dont la validation émet l'ordre. */
  declarationId?: string | null;
  /** Un fichier déjà rangé ailleurs qui justifie la dépense (le PDF du devis retenu d'une prise en charge). */
  documentId?: string | null;
}

export interface JustificatifLu {
  present: boolean;
  nature: NatureJustificatif | null;
  lieu: LieuJustificatif | null;
  /** « facture — pièce du dossier de paiement » ; « sans justificatif ». */
  libelle: string;
  /**
   * LE FICHIER qui justifie, quand le justificatif en est un (une déclaration validée, une demande signée par la session
   * du salarié n'en ont pas). C'est lui que « Banque & paiements » ouvre : la pièce là où le circuit la range — le poste,
   * le BC de prise en charge, la facture Legal —, pas seulement celles jointes à l'ordre (recette 01/12/2026).
   */
  documentId: string | null;
}

/** Le fichier du justificatif, nommé — lu sur demande (`justificatifsAvecFichier`) : la naissance d'un ordre n'en a pas besoin. */
export interface FichierJustificatif { documentId: string; nom: string; mime: string | null }

const ABSENT: JustificatifLu = { present: false, nature: null, lieu: null, libelle: "sans justificatif", documentId: null };
const CATEGORIES_JUSTIFIANTES = Object.keys(NATURE_DE_CATEGORIE) as DocumentCategory[];
/** Les pièces du registre qui peuvent justifier un paiement : facture, devis (pro forma comprise), BC, contrat. */
const KINDS_DU_REGISTRE = Object.keys(NATURE_DE_PIECE_LEGAL) as LegalDocKind[];
/** Les pièces du registre, de celle qui fait foi d'abord : la facture, puis ce qui en tient lieu. */
const RANG_PIECE_LEGAL: readonly string[] = ["INVOICE", "QUOTE", "PURCHASE_ORDER", "CONTRACT", "AGREEMENT", "AMENDMENT"];

export async function lireJustificatifs(
  ordres: readonly OrdreAJustifier[], indices: ReadonlyMap<string, IndiceDeJustificatif> = new Map(),
): Promise<Map<string, JustificatifLu>> {
  const out = new Map<string, JustificatifLu>(ordres.map((o) => [o.id, ABSENT]));
  if (ordres.length === 0) return out;
  const parId = new Map(ordres.map((o) => [o.id, o]));
  const regle = (id: string) => regleDeJustificatif(parId.get(id)?.sourceType);
  /** Pose le justificatif d'un ordre s'il est accepté par la règle de SON origine, à CE lieu — avec son fichier s'il en a un. */
  const poser = (
    id: string | null | undefined, nature: NatureJustificatif | null | undefined, lieu: LieuJustificatif, sansFiltreNature = false,
    documentId: string | null = null,
  ) => {
    if (!id || !nature || out.get(id)?.present) return;
    const r = regle(id);
    if (!r.lieux.includes(lieu) || (!sansFiltreNature && !natureAcceptee(r, nature))) return;
    out.set(id, { present: true, nature, lieu, libelle: `${LIBELLE_NATURE_JUSTIFICATIF[nature]} — ${LIBELLE_LIEU_JUSTIFICATIF[lieu]}`, documentId });
  };

  const ids = ordres.map((o) => o.id);
  const fiches = ordres.filter((o) => o.sourceType && o.sourceId) as (OrdreAJustifier & { sourceType: string; sourceId: string })[];
  const sourcesDe = (t: string) => fiches.filter((o) => o.sourceType === t).map((o) => o.sourceId);
  const ordresDeLaFiche = (t: string, i: string) => fiches.filter((o) => o.sourceType === t && o.sourceId === i).map((o) => o.id);
  const declarationsIndiquees = [...indices.entries()].filter(([, v]) => v.declarationId).map(([k, v]) => [k, v.declarationId as string] as const);
  const documentsIndiques = [...indices.entries()].filter(([, v]) => v.documentId).map(([k, v]) => [k, v.documentId as string] as const);

  const [docsOrdre, dossiers, docsFiche, postes, registre, sourcesLegal, validees, avances, declarations, devisPec, docsIndiques, bcsPec] = await Promise.all([
    prisma.document.findMany({ where: { entityType: "EXPENSE_ORDER", entityId: { in: ids }, category: { in: CATEGORIES_JUSTIFIANTES } }, select: { id: true, entityId: true, category: true } }),
    prisma.paymentRequest.findMany({
      where: { OR: [{ expenseOrderId: { in: ids } }, { id: { in: sourcesDe("PAYMENT_REQUEST") } }] },
      select: { id: true, expenseOrderId: true, entityType: true },
    }),
    fiches.length
      ? prisma.document.findMany({
          where: { OR: fiches.map((f) => ({ entityType: f.sourceType as EntityType, entityId: f.sourceId })) },
          select: { id: true, entityType: true, entityId: true, category: true },
        })
      : Promise.resolve([]),
    // Le POSTE Ad & Pro qui a émis l'ordre : ses fichiers (plus bas) et SES PIÈCES DU REGISTRE (§118.204) — la pro forma
    // d'un poste payé en direct, le devis retenu, le BC, la facture. Un devis non retenu, une pièce annulée ne justifient
    // pas ce paiement (la même lecture d'« annulée » que la carte du poste, `pieces-poste.ts`).
    prisma.adProItem.findMany({
      where: { expenseOrderId: { in: ids } },
      select: {
        id: true, expenseOrderId: true,
        pieces: {
          where: { nonRetenuAt: null, legalDocument: { kind: { in: KINDS_DU_REGISTRE }, status: { not: "CANCELLED" }, cancelledAt: null } },
          orderBy: { createdAt: "asc" }, select: { legalDocument: { select: { id: true, kind: true } } },
        },
      },
    }),
    prisma.legalDocument.findMany({
      where: {
        kind: { in: KINDS_DU_REGISTRE }, status: { not: "CANCELLED" },
        OR: [{ expenseOrderId: { in: ids } }, ...fiches.map((f) => ({ sourceType: f.sourceType as EntityType, sourceId: f.sourceId }))],
      },
      select: { id: true, kind: true, expenseOrderId: true, sourceType: true, sourceId: true },
    }),
    prisma.legalDocument.findMany({ where: { id: { in: sourcesDe("LEGAL_DOCUMENT") }, status: { not: "CANCELLED" } }, select: { id: true, kind: true } }),
    prisma.validationRequest.findMany({
      where: { entityType: "ADMIN_REQUEST", entityId: { in: sourcesDe("ADMIN_REQUEST") }, status: "APPROVED", documentId: { not: null } },
      select: { entityId: true, documentId: true },
    }),
    prisma.salaryAdvance.findMany({ where: { id: { in: sourcesDe("SALARY_ADVANCE") } }, select: { id: true, createdById: true, employee: { select: { userId: true } } } }),
    prisma.medicalInfoDeclaration.findMany({
      where: { status: "VALIDATED", OR: [{ expenseOrderId: { in: ids } }, { id: { in: declarationsIndiquees.map(([, d]) => d) } }] },
      select: { id: true, expenseOrderId: true },
    }),
    prisma.careQuote.findMany({ where: { expenseOrderId: { in: ids }, documentId: { not: null } }, select: { expenseOrderId: true, documentId: true } }),
    documentsIndiques.length
      ? prisma.document.findMany({ where: { id: { in: documentsIndiques.map(([, d]) => d) } }, select: { id: true, category: true } })
      : Promise.resolve([]),
    // LA FACTURE D'UN BC DE PRISE EN CHARGE, jointe à « Demander le paiement » (`demanderPaiementBcPec`) : rangée sur la
    // fiche du congrès, elle est désignée par le BC que l'ordre paie — c'est elle, et non une autre facture du congrès.
    prisma.carePecBc.findMany({ where: { expenseOrderId: { in: ids }, factureDocumentId: { not: null } }, select: { expenseOrderId: true, factureDocumentId: true } }),
  ]);

  // 1. Un fichier joint à l'ORDRE : il y a été joint comme son justificatif — quelle que soit l'origine.
  for (const d of docsOrdre) poser(d.entityId, NATURE_DE_CATEGORIE[d.category], "DOCUMENT_ORDRE", true, d.id);

  // 2. Les pièces du DOSSIER de paiement (compagnon, ou demande de paiement source) — et le bon de versement.
  const ordresDuDossier = new Map<string, string[]>();
  for (const d of dossiers) {
    const lies = [...(d.expenseOrderId && parId.has(d.expenseOrderId) ? [d.expenseOrderId] : []), ...ordresDeLaFiche("PAYMENT_REQUEST", d.id)];
    ordresDuDossier.set(d.id, [...new Set(lies)]);
    // Le BON DE VERSEMENT (`isBonDeVersement`) : validé en amont, exempté de pièce — il est son propre justificatif.
    if (d.entityType === "MEDICAL_INFO_DECLARATION") for (const o of ordresDeLaFiche("PAYMENT_REQUEST", d.id)) poser(o, "BON_DE_VERSEMENT", "SOURCE");
  }
  const pieces = ordresDuDossier.size
    ? await prisma.paymentPiece.findMany({
        where: { requestId: { in: [...ordresDuDossier.keys()] }, status: { not: "REJECTED" }, kind: { in: KINDS_JUSTIFIANTS as never[] } },
        select: { requestId: true, kind: true, documentId: true },
      })
    : [];
  for (const p of pieces) for (const o of ordresDuDossier.get(p.requestId) ?? []) poser(o, p.kind as NatureJustificatif, "PIECE_DOSSIER", false, p.documentId);

  // Les fichiers des pièces du registre (Legal) : rattachées à l'ordre, à son poste ou à sa fiche, ou source de l'ordre. Une
  // ligne de registre sans fichier ne prouve rien (la règle de `facture-ordre.ts`) ; sauf la source, qui EST le justificatif.
  const piecesDesPostes = postes.flatMap((p) => p.pieces.map((x) => ({ ordreId: p.expenseOrderId as string, id: x.legalDocument.id, kind: x.legalDocument.kind })));
  const legauxLus = [...new Set([...registre.map((r) => r.id), ...sourcesLegal.map((l) => l.id), ...piecesDesPostes.map((p) => p.id)])];
  const fichiersLegaux = legauxLus.length
    ? await prisma.document.findMany({
        where: { entityType: "LEGAL_DOCUMENT", entityId: { in: legauxLus } },
        orderBy: { createdAt: "asc" }, select: { id: true, entityId: true },
      })
    : [];
  const fichierLegal = new Map<string, string>();
  for (const f of fichiersLegaux) if (!fichierLegal.has(f.entityId)) fichierLegal.set(f.entityId, f.id);
  const rangLegal = (k: string) => { const i = RANG_PIECE_LEGAL.indexOf(k); return i < 0 ? RANG_PIECE_LEGAL.length : i; };
  const registreTrie = [...registre].sort((a, b) => rangLegal(a.kind) - rangLegal(b.kind));

  // 3. LES PIÈCES DE CET ORDRE-CI, d'abord : celles qui le désignent lui (la facture du poste dont il est né, celle du BC
  //    de prise en charge qu'il paie, le devis retenu…). Une pièce de la FICHE (étape 4) peut appartenir à un autre poste
  //    ou à un autre BC de la même demande : elle prouve qu'il existe une pièce, elle ne dit pas laquelle est la sienne —
  //    « Banque & paiements » ouvrait alors un fichier voisin, ou rien (recette 01/12/2026).
  for (const r of registreTrie) {
    const fichier = fichierLegal.get(r.id);
    if (fichier && r.expenseOrderId && parId.has(r.expenseOrderId)) poser(r.expenseOrderId, NATURE_DE_PIECE_LEGAL[r.kind], "REGISTRE", false, fichier);
  }
  for (const b of bcsPec) poser(b.expenseOrderId, "INVOICE", "PIECE_SOURCE", false, b.factureDocumentId);
  // LES PIÈCES DU REGISTRE DU POSTE dont l'ordre est né — la facture d'abord, puis ce qui en tient lieu. La pro forma d'un
  // poste payé EN DIRECT (« Joindre la proforma et demander le paiement ») est rattachée au POSTE, jamais à l'ordre (seule
  // une facture l'est) : sans cette lecture, un fichier général de la FICHE (étape 4) passait devant elle — la note de
  // présentation de la demande pour l'abonnement d'AUT-2026-002 (OD-2026-058), le cahier des charges du stand pour le
  // sponsoring direct d'un événement (OD-2026-051) — et « Banque & paiements » l'ouvrait comme la pièce du paiement
  // (recette 03/12/2026). Lues AVANT les fichiers du poste : ce sont les pièces que le circuit tient pour lui.
  for (const p of [...piecesDesPostes].sort((a, b) => rangLegal(a.kind) - rangLegal(b.kind))) {
    const fichier = fichierLegal.get(p.id);
    if (fichier && parId.has(p.ordreId)) poser(p.ordreId, NATURE_DE_PIECE_LEGAL[p.kind], "REGISTRE", false, fichier);
  }
  const ordreDuPoste = new Map(postes.map((p) => [p.id, p.expenseOrderId as string]));
  if (ordreDuPoste.size) {
    const docsPostes = await prisma.document.findMany({
      where: { entityType: "AD_PRO_ITEM", entityId: { in: [...ordreDuPoste.keys()] }, category: { in: CATEGORIES_JUSTIFIANTES } },
      select: { id: true, entityId: true, category: true },
    });
    for (const d of docsPostes) poser(ordreDuPoste.get(d.entityId), NATURE_DE_CATEGORIE[d.category], "PIECE_SOURCE", false, d.id);
  }
  for (const q of devisPec) poser(q.expenseOrderId, "QUOTE", "PIECE_SOURCE", false, q.documentId);
  for (const [o, doc] of documentsIndiques) {
    const d = docsIndiques.find((x) => x.id === doc);
    if (d) poser(o, NATURE_DE_CATEGORIE[d.category] ?? "QUOTE", "PIECE_SOURCE", true, d.id);
  }

  // 4. Les fichiers de la FICHE d'origine, et les pièces du registre rattachées à la fiche.
  for (const d of docsFiche) {
    for (const o of ordresDeLaFiche(d.entityType, d.entityId)) {
      const toutCompte = regle(o).toutFichierDeLaSource === true;
      poser(o, NATURE_DE_CATEGORIE[d.category] ?? (toutCompte ? "PROOF" : null), "PIECE_SOURCE", toutCompte, d.id);
    }
  }
  for (const r of registreTrie) {
    const fichier = fichierLegal.get(r.id);
    if (fichier && r.sourceType && r.sourceId) for (const o of ordresDeLaFiche(r.sourceType, r.sourceId)) poser(o, NATURE_DE_PIECE_LEGAL[r.kind], "REGISTRE", false, fichier);
  }

  // 5. La SOURCE est le justificatif (la facture Legal envoyée au règlement : son fichier s'ouvre s'il en a un).
  for (const l of sourcesLegal) for (const o of ordresDeLaFiche("LEGAL_DOCUMENT", l.id)) poser(o, NATURE_DE_PIECE_LEGAL[l.kind], "SOURCE", false, fichierLegal.get(l.id) ?? null);
  for (const v of validees) for (const o of ordresDeLaFiche("ADMIN_REQUEST", v.entityId ?? "")) poser(o, "PIECE_VALIDEE", "SOURCE", false, v.documentId);
  // L'avance demandée par le salarié LUI-MÊME, depuis sa session : sa demande est signée de fait. Saisie par les RH pour
  // lui, il faut la demande signée scannée (un fichier de l'avance).
  for (const a of avances) {
    if (a.createdById && a.createdById === a.employee.userId) for (const o of ordresDeLaFiche("SALARY_ADVANCE", a.id)) poser(o, "DEMANDE_SIGNEE", "SOURCE");
  }
  for (const d of declarations) {
    if (d.expenseOrderId && parId.has(d.expenseOrderId)) poser(d.expenseOrderId, "DECLARATION", "SOURCE");
    for (const [o, decl] of declarationsIndiquees) if (decl === d.id) poser(o, "DECLARATION", "SOURCE");
  }
  return out;
}

/** L'ÉTAT DU JUSTIFICATIF DES ORDRES — pour le centre (alerte « sans justificatif »), le règlement, les écrans. */
export interface JustificatifDeLOrdre extends JustificatifLu {
  /** L'ordre est né sous la règle : sans justificatif, il ne se règle pas. Faux pour les ordres d'avant la bascule. */
  exige: boolean;
  /** L'ordre attend sa pièce AVANT le centre. */
  enAttente: boolean;
}

export async function justificatifsDesOrdres(ids: readonly string[]): Promise<Map<string, JustificatifDeLOrdre>> {
  const res = new Map<string, JustificatifDeLOrdre>();
  if (ids.length === 0) return res;
  const ordres = await prisma.expenseOrder.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, sourceType: true, sourceId: true, justificatifExige: true, centralStatus: true },
  });
  const lus = await lireJustificatifs(ordres);
  for (const o of ordres) {
    res.set(o.id, { ...(lus.get(o.id) ?? ABSENT), exige: o.justificatifExige, enAttente: o.centralStatus === "AWAITING_PROOF" });
  }
  return res;
}

/**
 * LE JUSTIFICATIF DES ORDRES, AVEC SON FICHIER NOMMÉ — pour un écran qui l'OUVRE (« Banque & paiements »). La même lecture
 * que la naissance et le règlement (`lireJustificatifs`, §118.5), plus une requête pour nommer les fichiers trouvés.
 */
export async function justificatifsAvecFichier(
  ordres: readonly OrdreAJustifier[],
): Promise<Map<string, JustificatifLu & { fichier: FichierJustificatif | null }>> {
  const lus = await lireJustificatifs(ordres);
  const docIds = [...new Set([...lus.values()].map((j) => j.documentId).filter((d): d is string => Boolean(d)))];
  const docs = docIds.length
    ? new Map((await prisma.document.findMany({ where: { id: { in: docIds } }, select: { id: true, name: true, mimeType: true } })).map((d) => [d.id, d] as const))
    : new Map<string, { id: string; name: string; mimeType: string | null }>();
  const out = new Map<string, JustificatifLu & { fichier: FichierJustificatif | null }>();
  for (const [id, j] of lus) {
    const d = j.documentId ? docs.get(j.documentId) : undefined;
    out.set(id, { ...j, fichier: d ? { documentId: d.id, nom: d.name, mime: d.mimeType } : null });
  }
  return out;
}

/**
 * LA PIÈCE EST JOINTE : L'ORDRE ENTRE AU CENTRE — seul, sans un second geste. Appelé après chaque pièce déposée (dossier de
 * paiement, fichier d'une fiche, du registre, de l'ordre) : relit les ordres qui attendent leur justificatif (peu nombreux,
 * index sur `centralStatus`) et fait entrer ceux qui l'ont désormais. L'écriture est CONDITIONNELLE (§118.151) — deux
 * dépôts simultanés n'annoncent l'ordre qu'une fois. Ne lève jamais : une pièce déposée ne doit pas échouer pour ça.
 */
export async function libererLesOrdresJustifies(acteurId?: string | null): Promise<number> {
  try {
    const attente = await prisma.expenseOrder.findMany({
      // Jamais la remise de caisse d'avance : elle ne passe plus par le centre (voie directe, Finances 22/12/2026) — un bon
      // joint après coup à une remise d'avant la règle ne l'y envoie pas ; elle reste à payer par les Finances.
      where: { centralStatus: "AWAITING_PROOF", status: "PENDING", pettyCashAllotment: { is: null } },
      select: { id: true, reference: true, label: true, amount: true, companyId: true, sourceType: true, sourceId: true, centralStatus: true, requestedById: true },
      take: 500,
    });
    if (attente.length === 0) return 0;
    const lus = await lireJustificatifs(attente);
    let entres = 0;
    for (const o of attente) {
      const j = lus.get(o.id);
      const suivant = statutApresJustificatif(o.centralStatus as CentralStatus, Boolean(j?.present));
      if (!suivant || !j) continue;
      const pris = await prisma.expenseOrder.updateMany({ where: { id: o.id, centralStatus: "AWAITING_PROOF", status: "PENDING" }, data: { centralStatus: suivant } });
      if (pris.count === 0) continue;
      entres += 1;
      await recordAudit({
        actorId: acteurId ?? null, action: "UPDATE", module: "Finances", entityType: "EXPENSE_ORDER", entityId: o.id,
        field: "centralStatus", oldValue: "AWAITING_PROOF", newValue: suivant,
        summary: `${o.reference} — justificatif joint (${j.libelle}) : l'ordre entre au centre de paiement`,
      });
      await annoncerAuCentre({
        id: o.id, sourceType: o.sourceType, sourceId: o.sourceId, requestedById: o.requestedById,
        reference: o.reference, label: o.label, amount: Number(o.amount), companyId: o.companyId,
      });
    }
    return entres;
  } catch (e) {
    console.error("[justificatif] entrée au centre non évaluée", e);
    return 0;
  }
}
