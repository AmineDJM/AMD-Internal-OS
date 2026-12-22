import type { EntityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { PAYMENT_PIECE_KIND } from "@/lib/labels/finance";
import {
  etatQuestion, natureAffichee, phraseJustification, phraseRelances, EVT_QUESTION, EVT_RAPPEL, EVT_REPONSE, type EtatQuestion,
} from "../../domaine/banque-paiements";
import { LIBELLE_NATURE_JUSTIFICATIF } from "../../domaine/justificatif";
import { KINDS_QUESTION } from "../questions-finances";
import { justificatifsAvecFichier } from "../justificatif";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CE QUE MONTRE LE PANNEAU D'UNE LIGNE DE « BANQUE & PAIEMENTS » — le justificatif, le RIB, les échanges.
 *
 * Tout vient du DOSSIER COMPAGNON de l'ordre (ses pièces, son fil) et des pièces jointes à l'ordre lui-même : un seul
 * fil, celui que le demandeur lit sur sa demande. LE JUSTIFICATIF se lit AUSSI là où le circuit le range (le poste Ad &
 * Pro, le BC de prise en charge, la facture Legal…), par la lecture de la naissance et du règlement (`lireJustificatifs`) :
 * une ligne ne dit plus « sans justificatif » d'un ordre que le centre a autorisé pièce en main (recette 01/12/2026).
 * Le RIB est celui de l'annuaire (`CompanyContact.rib`) quand UN seul
 * contact porte le nom exact du bénéficiaire — deux homonymes, et l'on ne choisit pas à la place des Finances.
 *
 * Chargé pour les lignes de l'onglet ouvert seulement, en une poignée de lectures quel que soit leur nombre.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface PieceVue {
  documentId: string;
  nom: string;
  mime: string | null;
  /** « Facture », « Devis »… — la nature déclarée de la pièce. */
  nature: string;
}

export interface MessageFil {
  id: string;
  auteur: string;
  /** ISO. */
  at: string;
  /** « Question des Finances », « Réponse », « Relance »… */
  genre: string;
  message: string | null;
  /** Écrit par les Finances (à droite) ou par le demandeur (à gauche). */
  deFinances: boolean;
}

export interface DossierDeLigne {
  dossierId: string | null;
  dossierRef: string | null;
  demandeur: string | null;
  justificatif: PieceVue | null;
  autresPieces: PieceVue[];
  /** « Facture — F-0912.pdf », « Déclaration validée — la fiche d'origine elle-même », ou « sans justificatif ». */
  justification: string;
  /** Justifié en amont SANS fichier à ouvrir (déclaration validée, demande signée…) : la phrase ; sinon `null`. */
  justifieSansFichier: string | null;
  fil: MessageFil[];
  question: EtatQuestion | null;
  /** « Relancé 2 fois par le demandeur — dernière relance le … », ou rien. */
  relances: string | null;
  rib: string | null;
}

/** Ce qui fait foi d'abord : la facture, puis ce qui en tient lieu. */
const PRIORITE = ["INVOICE", "PROOF", "QUOTE", "PURCHASE_ORDER", "CONTRACT", "DELIVERY_NOTE", "OTHER"];

const GENRE: Record<string, string> = {
  COMMENT: "Message", [EVT_QUESTION]: "Question des Finances", [EVT_REPONSE]: "Réponse", [EVT_RAPPEL]: "Rappel",
  NUDGE: "Relance", URGENT: "Urgence signalée",
};
const KINDS_FIL = [...new Set([...KINDS_QUESTION, "NUDGE", "URGENT"])];

export async function chargerDossiersDesLignes(
  ordres: readonly { id: string; beneficiary: string | null; sourceType?: string | null; sourceId?: string | null }[],
): Promise<Map<string, DossierDeLigne>> {
  const out = new Map<string, DossierDeLigne>();
  if (ordres.length === 0) return out;
  const ids = ordres.map((o) => o.id);
  const beneficiaires = [...new Set(ordres.map((o) => o.beneficiary?.trim()).filter((b): b is string => Boolean(b)))];

  const [dossiers, docsOrdres, contacts, charges, amont] = await Promise.all([
    prisma.paymentRequest.findMany({
      where: { expenseOrderId: { in: ids } },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, reference: true, requesterId: true, expenseOrderId: true,
        pieces: { where: { replacedBy: { is: null } }, orderBy: { position: "asc" }, select: { documentId: true, kind: true } },
      },
    }),
    prisma.document.findMany({
      where: { entityType: "EXPENSE_ORDER", entityId: { in: ids } },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, mimeType: true, entityId: true },
    }),
    beneficiaires.length === 0 ? Promise.resolve([]) : prisma.companyContact.findMany({
      where: { isActive: true, rib: { not: null }, OR: beneficiaires.map((b) => ({ name: { equals: b, mode: "insensitive" as const } })) },
      select: { name: true, rib: true },
    }),
    // Une échéance de charge fixe porte le RIB du bénéficiaire saisi avec la charge (Informations de la société).
    prisma.echeanceChargeFixe.findMany({ where: { expenseOrderId: { in: ids } }, select: { expenseOrderId: true, charge: { select: { rib: true } } } }),
    // Le justificatif là où le circuit le range — la même lecture que la naissance de l'ordre et son règlement.
    justificatifsAvecFichier(ordres.map((o) => ({ id: o.id, sourceType: o.sourceType ?? null, sourceId: o.sourceId ?? null }))),
  ]);
  const bcPec = await piecesDesBcPec(ids);
  const ribDeLaCharge = new Map(charges.filter((c) => c.charge.rib).map((c) => [c.expenseOrderId as string, c.charge.rib as string]));
  // Le premier dossier de chaque ordre : celui qu'il a ouvert en naissant.
  const dossierDe = new Map<string, (typeof dossiers)[number]>();
  for (const d of dossiers) if (d.expenseOrderId && !dossierDe.has(d.expenseOrderId)) dossierDe.set(d.expenseOrderId, d);
  const dossierIds = [...dossierDe.values()].map((d) => d.id);

  const [docsPieces, events] = await Promise.all([
    prisma.document.findMany({
      where: { id: { in: [...dossierDe.values()].flatMap((d) => d.pieces.map((p) => p.documentId)) } },
      select: { id: true, name: true, mimeType: true },
    }),
    dossierIds.length === 0 ? Promise.resolve([]) : prisma.paymentRequestEvent.findMany({
      where: { requestId: { in: dossierIds }, kind: { in: KINDS_FIL } },
      orderBy: { at: "asc" },
      select: { id: true, requestId: true, kind: true, actorId: true, message: true, at: true },
    }),
  ]);
  const acteurs = [...new Set([...events.map((e) => e.actorId), ...dossierIds.map((id) => dossiers.find((d) => d.id === id)?.requesterId ?? null)].filter((a): a is string => Boolean(a)))];
  const noms = new Map((await prisma.user.findMany({ where: { id: { in: acteurs } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const docParId = new Map(docsPieces.map((d) => [d.id, d]));
  const ribParNom = new Map<string, string[]>();
  for (const c of contacts) ribParNom.set(c.name.trim().toLowerCase(), [...(ribParNom.get(c.name.trim().toLowerCase()) ?? []), c.rib!]);

  for (const o of ordres) {
    const d = dossierDe.get(o.id) ?? null;
    const pieces: (PieceVue & { rang: number })[] = (d?.pieces ?? []).flatMap((p) => {
      const doc = docParId.get(p.documentId);
      if (!doc) return [];
      return [{ documentId: doc.id, nom: doc.name, mime: doc.mimeType, nature: PAYMENT_PIECE_KIND[p.kind] ?? "Pièce", rang: PRIORITE.indexOf(p.kind) }];
    });
    for (const doc of docsOrdres.filter((x) => x.entityId === o.id)) {
      pieces.push({ documentId: doc.id, nom: doc.name, mime: doc.mimeType, nature: "Pièce de l'ordre", rang: PRIORITE.length });
    }
    // LA PIÈCE EN AMONT (le poste, le BC de prise en charge, la facture Legal) : rangée selon sa nature, juste APRÈS une
    // pièce de même nature déposée au dossier (jointe pour ce paiement-ci) — et jamais deux fois le même fichier.
    const j = amont.get(o.id);
    const fichierAmont = j?.fichier ?? null;
    if (j && fichierAmont && !pieces.some((p) => p.documentId === fichierAmont.documentId)) {
      const r = j.nature ? PRIORITE.indexOf(j.nature) : -1;
      pieces.push({
        documentId: fichierAmont.documentId, nom: fichierAmont.nom, mime: fichierAmont.mime,
        nature: j.nature ? natureAffichee(LIBELLE_NATURE_JUSTIFICATIF[j.nature]) : "Pièce",
        rang: (r >= 0 ? r : PRIORITE.indexOf("PROOF")) + 0.5,
      });
    }
    // LE BC DE PRISE EN CHARGE QUE CET ORDRE PAIE (recette du 20/12/2026) : le BC signé, puis le billet ou la confirmation
    // de chaque ligne — ce qui justifie le paiement se voit dans le panneau, après la facture.
    for (const x of bcPec.get(o.id) ?? []) {
      if (!pieces.some((p) => p.documentId === x.documentId)) pieces.push({ ...x, rang: PRIORITE.length + (x.nature === NATURE_BC_SIGNE ? 1 : 2) });
    }
    const triees = [...pieces].sort((a, b) => a.rang - b.rang);
    const principal = triees[0] ?? null;
    const sesEvents = d ? events.filter((e) => e.requestId === d.id) : [];
    const lecture = d ? etatQuestion(sesEvents, d.requesterId) : null;
    const ribs = o.beneficiary ? [...new Set(ribParNom.get(o.beneficiary.trim().toLowerCase()) ?? [])] : [];
    out.set(o.id, {
      dossierId: d?.id ?? null,
      dossierRef: d?.reference ?? null,
      demandeur: d ? noms.get(d.requesterId) ?? null : null,
      justificatif: principal ? { documentId: principal.documentId, nom: principal.nom, mime: principal.mime, nature: principal.nature } : null,
      autresPieces: triees.slice(1).map((p) => ({ documentId: p.documentId, nom: p.nom, mime: p.mime, nature: p.nature })),
      justification: phraseJustification(principal, j),
      justifieSansFichier: !principal && j?.present ? phraseJustification(null, j) : null,
      fil: sesEvents.filter((e) => e.kind !== "REPONSE_LUE").slice(-30).map((e) => ({
        id: e.id, auteur: e.actorId ? noms.get(e.actorId) ?? "Utilisateur" : "Rappel automatique", at: e.at.toISOString(),
        genre: GENRE[e.kind] ?? e.kind, message: e.message, deFinances: Boolean(d && e.actorId && e.actorId !== d.requesterId) || e.kind === EVT_RAPPEL,
      })),
      question: lecture?.etat ?? null,
      relances: d ? phraseRelances(sesEvents.filter((e) => (e.kind === "NUDGE" || e.kind === "URGENT") && e.actorId === d.requesterId).map((e) => e.at)) : null,
      rib: ribDeLaCharge.get(o.id) ?? (ribs.length === 1 ? ribs[0] : null),
    });
  }
  return out;
}

const NATURE_BC_SIGNE = "Bon de commande signé";
const NATURE_ACHAT = "Billet / confirmation";
const NATURE_DEVIS = "Devis";
/** Le dernier visa du BC fait foi : la copie signée des Finances, à défaut celle de la Direction Marketing. */
const ETAPES_BC_SIGNE = ["BC_SIGNE", "BC_SIGNE_DM"];

/**
 * LES PIÈCES D'UN BC DE PRISE EN CHARGE, PAR ORDRE QUI LE PAIE (recette du 20/12/2026) — rangées là où le circuit d'achat
 * les dépose : sur la DEMANDE (type du congrès, `stepKey` = la case de la ligne) pour les billets et confirmations — et
 * le devis du chiffrage, nommé « Devis » —, sur le
 * document Legal du BC (`stepKey` BC_SIGNE / BC_SIGNE_DM) pour les copies signées. La facture, elle, est déjà le
 * justificatif (`justificatifsAvecFichier`). Le droit de les ouvrir : `peutLirePieceDuBcAPayer` (entity-access).
 */
async function piecesDesBcPec(ordreIds: readonly string[]): Promise<Map<string, PieceVue[]>> {
  const out = new Map<string, PieceVue[]>();
  const bcs = await prisma.carePecBc.findMany({
    where: { expenseOrderId: { in: [...ordreIds] } },
    select: { expenseOrderId: true, legalDocumentId: true, congressNationalId: true, congressInternationalId: true, lignes: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { cellId: true } } },
  });
  if (bcs.length === 0) return out;
  const parDemande = bcs.map((b) => ({
    entityType: (b.congressNationalId ? "CONGRESS_NATIONAL" : "CONGRESS_INTERNATIONAL") as EntityType,
    entityId: (b.congressNationalId ?? b.congressInternationalId) as string,
    stepKey: { in: b.lignes.map((l) => l.cellId) },
  })).filter((w) => w.entityId && w.stepKey.in.length > 0);
  const legaux = bcs.map((b) => b.legalDocumentId).filter((x): x is string => Boolean(x));
  const docs = await prisma.document.findMany({
    where: { OR: [...parDemande, ...(legaux.length ? [{ entityType: "LEGAL_DOCUMENT" as EntityType, entityId: { in: legaux }, stepKey: { in: ETAPES_BC_SIGNE } }] : [])] },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, mimeType: true, entityType: true, entityId: true, stepKey: true, category: true },
  });
  for (const b of bcs) {
    const demande = b.congressNationalId ?? b.congressInternationalId;
    const signes = docs.filter((d) => d.entityType === "LEGAL_DOCUMENT" && d.entityId === b.legalDocumentId);
    const signe = signes.filter((d) => d.stepKey === "BC_SIGNE").at(-1) ?? signes.filter((d) => d.stepKey === "BC_SIGNE_DM").at(-1);
    const rang = new Map(b.lignes.map((l, i) => [l.cellId, i]));
    const achats = docs
      .filter((d) => d.entityType !== "LEGAL_DOCUMENT" && d.entityId === demande && d.stepKey != null && rang.has(d.stepKey))
      // Ligne par ligne ; dans une ligne, le billet / la confirmation avant le devis (tri stable : l'ordre des dépôts).
      .sort((x, y) => (rang.get(x.stepKey!) ?? 0) - (rang.get(y.stepKey!) ?? 0) || Number(x.category === "QUOTE") - Number(y.category === "QUOTE"));
    out.set(b.expenseOrderId!, [
      ...(signe ? [{ documentId: signe.id, nom: signe.name, mime: signe.mimeType, nature: NATURE_BC_SIGNE }] : []),
      // La case porte aussi le devis reçu au CHIFFRAGE (`category: "QUOTE"`, même `stepKey`) : il se nomme « Devis » — il
      // justifie le prix, pas l'achat — et ne passe jamais pour un billet ou une confirmation.
      ...achats.map((d) => ({ documentId: d.id, nom: d.name, mime: d.mimeType, nature: d.category === "QUOTE" ? NATURE_DEVIS : NATURE_ACHAT })),
    ]);
  }
  return out;
}
