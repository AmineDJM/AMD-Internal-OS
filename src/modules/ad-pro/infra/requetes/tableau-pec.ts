/**
 * LA LECTURE DU TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — le contrat est dans
 * `domaine/prise-en-charge/tableau.ts`, les règles pures dans `domaine/prise-en-charge/tableau-etats.ts`. Serveur seulement
 * (Prisma).
 *
 * Tout se lit EN LOT (une requête par famille, jamais une par case) : les lignes et leurs cases, les pièces (`CareQuote`) et
 * ce qu'elles couvrent, les lignes de BC, les ordres de dépense, les postes d'avant le tableau. Le REGARD décide de ce qui
 * part à l'écran : le délégué demandeur ne reçoit ni montants, ni fournisseurs, ni pièces (`totaux: null`).
 */
import type { CareBeneficiaryStatus, CongressRequestStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { userCan, type SessionUser } from "@/lib/rbac";
import { toNumber } from "@/lib/utils";
import { ancrePoste, CHEMIN_CENTRE_AD_PRO } from "@/lib/chemins/ad-pro";
import { CHEMIN_BONS_DE_COMMANDE } from "@/lib/chemins/bons-de-commande";
import { CHEMIN_CENTRE_DE_PAIEMENT, CHEMIN_PAIEMENTS_A_FAIRE } from "@/lib/chemins/finances";
import { sitsOnPaymentCentre } from "@/modules/finances/partage";
import { etatsDesBC } from "@/lib/bons-de-commande/etat";
import { lienFichierEmis } from "@/lib/lecteurs/fichiers-emis";
import { siegeAuCentreAdPro } from "../../domaine/centre";
import { ITEM_STATUS_LABELS } from "../../domaine/postes";
import { beneficiaryName, beneficiarySubtitle } from "../../domaine/prise-en-charge/regles";
import { etapeDuCircuitBc, phraseCircuitBc, type EtapeCircuitBc, type FaitsCircuitBc } from "../../domaine/prise-en-charge/achats";
import {
  colonneDuKind, colonnesDe, voieDeLaColonne,
  type ActeursDeLaPec, type BcVue, type BudgetDuTableau, type CaseVue, type ChampsCase, type EtatPiece, type LigneVue, type PieceVue, type PosteHistorique, type RegardTableau,
  type TableauPec, type TypePiece,
} from "../../domaine/prise-en-charge/tableau";
import {
  attendLaValidation, caseEngagee, colonneDuPosteHistorique, detailsDeLaCase, etatDeLaCase, gestesDeLaCase, libelleDeLaCase, lireChampsJson,
  lireRepasCompris, lireRepasDeLaCase, piecesDuProfessionnel, totalDeLaLigne, totauxDesCases, voitLesMontants, type FaitsLigneCase, type FaitsPieceCase,
} from "../../domaine/prise-en-charge/tableau-etats";
import { fichiersDeLaCase } from "../../domaine/prise-en-charge/pieces";
import { type Scope, parentWhere } from "../prise-en-charge/actions-commun";
import { lignesDesPostes } from "../prise-en-charge/achats";
import { demandePrevalidee } from "../prise-en-charge/engagement";
import { libelleDeLaCategorie, regardSurLaPec, scopeDe, travailleSurLaPec, NOM_LIGNE_GROUPE, type EntiteTableau } from "../prise-en-charge/tableau";
import { adProBudgetOptions } from "./postes";

const num = (v: unknown): number | null => (v == null ? null : toNumber(v as never));
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const TYPES_PIECE: readonly TypePiece[] = ["DEVIS", "PRO_FORMA", "RECU", "FACTURE"];
const typePieceLu = (v: string): TypePiece => (TYPES_PIECE.includes(v as TypePiece) ? (v as TypePiece) : "DEVIS");
/** Une demande close ne prend plus de geste. */
const CLOSES: CongressRequestStatus[] = ["REJECTED", "CANCELLED", "COMPLETED"];

/** Ce qu'on lit d'une case du tableau. */
const CASE_SELECT = {
  id: true, beneficiaryId: true, serviceKind: true, label: true, notes: true, status: true, amountDzd: true, montantValideDzd: true, valideLe: true,
  caseValideeLe: true, quoteId: true, expenseOrderId: true, issuedDocumentId: true, dateStart: true, dateEnd: true, trajet: true, transport: true,
  fromCity: true, toCity: true, hotelName: true, city: true, roomType: true, repasCompris: true, repas: true, requestedById: true,
  timeStart: true, address: true, champs: true,
  // Le brouillon de BC qui la retient (recette du 20/12/2026, PN12).
  brouillonBc: { select: { brouillonId: true } },
} as const;

async function lireDemande(scope: Scope, id: string) {
  const sel = { id: true, name: true, requesterId: true, requestStatus: true, budgetCategoryId: true, productManagerId: true, careReservationDossierId: true } as const;
  return scope === "NATIONAL"
    ? prisma.congressNational.findUnique({ where: { id }, select: sel })
    : prisma.congressInternational.findUnique({ where: { id }, select: sel });
}

/**
 * LE BUDGET DE LA PRISE EN CHARGE TEL QUE L'ÉCRAN LE LIT (décision 12, 08/12/2026) — rien pour le délégué ; la catégorie
 * choisie et son chemin pour les autres ; le menu (les catégories que la règle accepte pour CETTE demande, comme « Choisir le
 * budget » des postes) seulement pour la Direction qui choisit, et seulement quand on le demande : les gestes relisent le
 * tableau sans menu.
 */
async function budgetDuTableau(
  user: SessionUser, entityType: EntiteTableau, entityId: string, regard: RegardTableau, categoryId: string | null, menu: boolean,
): Promise<BudgetDuTableau | null> {
  if (regard === "DEMANDEUR") return null;
  const [options, libelle] = await Promise.all([
    menu ? adProBudgetOptions(user, { nature: entityType, id: entityId }) : Promise.resolve([]),
    categoryId ? libelleDeLaCategorie(categoryId) : Promise.resolve(null),
  ]);
  return {
    categoryId,
    // Le chemin du menu quand la catégorie y est (la société s'y lit), sinon celui de la base.
    libelle: (categoryId ? options.find((o) => o.id === categoryId)?.label : null) ?? libelle,
    options: options.map((o) => ({ id: o.id, libelle: o.label })),
  };
}

/**
 * QUI AGIT (13/12/2026) — la Direction Marketing référente de la demande et l'assistante responsable du sujet de la prise en
 * charge, par leur nom : la prochaine étape de chaque case les nomme. « Sollicitée » dès que ce sujet existe — le lien que lit
 * la porte des devis (`solliciteePourLesDevis`).
 */
async function acteursDeLaPec(req: { productManagerId: string | null; careReservationDossierId: string | null }): Promise<ActeursDeLaPec> {
  const [pm, sujet] = await Promise.all([
    req.productManagerId ? prisma.user.findUnique({ where: { id: req.productManagerId }, select: { name: true } }) : Promise.resolve(null),
    req.careReservationDossierId
      ? prisma.dossier.findUnique({ where: { id: req.careReservationDossierId }, select: { assignedTo: { select: { name: true } } } })
      : Promise.resolve(null),
  ]);
  return { direction: pm?.name ?? null, assistante: sujet?.assignedTo?.name ?? null, assistanteSollicitee: sujet != null };
}

/**
 * LES ÉCRANS DES SERVICES (13/12/2026) — le centre Ad & Pro (visa d'un BC au-dessus du seuil), les bons de commande (signature
 * des Finances), le centre de paiement puis les paiements à faire (règlement) : la prochaine étape d'une case y renvoie,
 * seulement pour qui peut les ouvrir (les gardes de leurs pages).
 */
function ecransDesServices(user: SessionUser): NonNullable<TableauPec["ecrans"]> {
  const out: NonNullable<TableauPec["ecrans"]> = {};
  if (userCan(user, "AD_PRO_CENTRE", "VIEW") && siegeAuCentreAdPro(user)) out.VISER_BC = { href: CHEMIN_CENTRE_AD_PRO, libelle: "Ouvrir le centre Ad & Pro" };
  if (userCan(user, "PURCHASE_ORDERS", "VIEW")) out.SIGNER_BC_FINANCES = { href: CHEMIN_BONS_DE_COMMANDE, libelle: "Ouvrir les bons de commande" };
  if (sitsOnPaymentCentre(user)) out.REGLER = { href: CHEMIN_CENTRE_DE_PAIEMENT, libelle: "Ouvrir le centre de paiement" };
  else if (userCan(user, "FINANCES_BANQUE", "VIEW")) out.REGLER = { href: CHEMIN_PAIEMENTS_A_FAIRE, libelle: "Ouvrir les paiements à faire" };
  return out;
}

/** LE TABLEAU — `null` si la demande n'existe pas ou si sa fiche n'est pas ouverte à cette personne. `optionsBudget` : lire aussi
 *  le menu du budget (la fiche, pour la Direction). */
export async function chargerTableauPec(
  user: SessionUser, entityType: EntiteTableau, entityId: string, lecture: { optionsBudget?: boolean } = {},
): Promise<TableauPec | null> {
  const scope = scopeDe(entityType);
  const req = await lireDemande(scope, entityId);
  if (!req) return null;
  const regard = await regardSurLaPec(user, scope, entityId, req.requesterId);
  if (!regard) return null;
  const montants = voitLesMontants(regard);
  // « TOUT LE MONDE CRÉE, LA DIRECTION MARKETING PRÉ-VALIDE » (08/12/2026) : qui travaille sur la demande coche et complète.
  const editeur = await travailleSurLaPec(user, scope, entityId, regard);
  const ouverte = !CLOSES.includes(req.requestStatus);
  const internationale = scope === "INTERNATIONAL";

  const choisitLeBudget = regard === "DIRECTION" && ouverte;
  const [rows, quotes, bcs, items, prevalidee, budget, acteurs] = await Promise.all([
    prisma.careBeneficiary.findMany({
      where: parentWhere(scope, entityId),
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      select: {
        id: true, doctorId: true, firstName: true, lastName: true, jobTitle: true, institution: true, status: true, decisionNote: true, estGroupe: true,
        cells: { where: { kind: "SERVICE" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: CASE_SELECT },
      },
    }),
    prisma.careQuote.findMany({
      where: parentWhere(scope, entityId), orderBy: { createdAt: "asc" },
      select: { id: true, supplier: true, fournisseurId: true, reference: true, amountDzd: true, status: true, documentId: true, expenseOrderId: true, typePiece: true, accepteeDOffice: true, cells: { select: { cellId: true } } },
    }),
    prisma.carePecBc.findMany({ where: parentWhere(scope, entityId), orderBy: { numero: "asc" }, select: { id: true, numero: true, fournisseur: true, legalDocumentId: true, expenseOrderId: true } }),
    prisma.adProItem.findMany({
      where: scope === "NATIONAL" ? { congressNationalId: entityId } : { congressInternationalId: entityId },
      orderBy: { createdAt: "asc" }, select: { id: true, kind: true, label: true, amountEstimated: true, amountGranted: true, status: true },
    }),
    demandePrevalidee(scope, entityId),
    budgetDuTableau(user, entityType, entityId, regard, req.budgetCategoryId, choisitLeBudget && lecture.optionsBudget === true),
    acteursDeLaPec(req),
  ]);

  const cellIds = rows.flatMap((r) => r.cells.map((c) => c.id));
  const docIds = rows.map((r) => r.doctorId).filter((x): x is string => Boolean(x));
  const legalIds = bcs.map((b) => b.legalDocumentId).filter((x): x is string => Boolean(x));
  // LES PIÈCES DE CHAQUE PROFESSIONNEL (passeport, lettre d'invitation) : ses cases PIÈCE et leurs fichiers.
  const casesPieces = await prisma.careCell.findMany({
    where: { beneficiaryId: { in: rows.filter((r) => !r.estGroupe).map((r) => r.id) }, kind: "DOCUMENT" },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, beneficiaryId: true, label: true, status: true, documentId: true },
  });
  const docsPieces = casesPieces.length ? await prisma.document.findMany({
    where: { entityType, entityId, OR: [{ stepKey: { in: casesPieces.map((c) => c.id) } }, { id: { in: casesPieces.map((c) => c.documentId).filter((x): x is string => Boolean(x)) } }] },
    orderBy: { createdAt: "asc" }, select: { id: true, name: true, stepKey: true },
  }) : [];
  const fichiersDeLaPiece = (caseId: string) => {
    const c = casesPieces.find((x) => x.id === caseId);
    return c ? fichiersDeLaCase(c, docsPieces).map((d) => ({ documentId: d.id, nom: d.name, url: `/api/documents/${d.id}` })) : [];
  };
  const auteursIds = [...new Set(rows.flatMap((r) => r.cells.map((c) => c.requestedById)).filter((x): x is string => Boolean(x)))];
  const [lignes, docs, fichiers, etats, sigsDm, docsBc, auteurs] = await Promise.all([
    lignesDesPostes(cellIds),
    docIds.length ? prisma.medicalDoctor.findMany({ where: { id: { in: docIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
    montants ? prisma.document.findMany({ where: { id: { in: quotes.map((q) => q.documentId).filter((x): x is string => Boolean(x)) } }, select: { id: true, name: true } }) : Promise.resolve([]),
    etatsDesBC(legalIds),
    legalIds.length ? prisma.signatureBC.findMany({ where: { legalDocumentId: { in: legalIds }, qualite: "DIRECTION_MARKETING" }, select: { legalDocumentId: true } }) : Promise.resolve([]),
    legalIds.length ? prisma.legalDocument.findMany({ where: { id: { in: legalIds } }, select: { id: true, custom: true } }) : Promise.resolve([]),
    // QUI A COCHÉ chaque case — la fenêtre d'une case « À valider » le dit.
    auteursIds.length ? prisma.user.findMany({ where: { id: { in: auteursIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ]);
  const nomAuteur = new Map(auteurs.map((a) => [a.id, a.name]));
  // LES ORDRES DE DÉPENSE : ceux des cases, des pièces et des BC — un ordre annulé ne compte pas.
  const ordreIds = [...new Set([
    ...rows.flatMap((r) => r.cells.map((c) => c.expenseOrderId)), ...quotes.map((q) => q.expenseOrderId), ...bcs.map((b) => b.expenseOrderId),
  ].filter((x): x is string => Boolean(x)))];
  const ordres = ordreIds.length ? await prisma.expenseOrder.findMany({ where: { id: { in: ordreIds } }, select: { id: true, status: true } }) : [];
  const statutOrdre = new Map(ordres.map((o) => [o.id, o.status as string]));
  const ordreVivant = (id: string | null) => Boolean(id && statutOrdre.has(id) && statutOrdre.get(id) !== "CANCELLED");
  const ordrePaye = (id: string | null) => Boolean(id && statutOrdre.get(id) === "PAID");

  const nomDe = new Map(docs.map((d) => [d.id, d.name]));
  const fichierDe = new Map(fichiers.map((f) => [f.id, f.name]));
  const bcDe = new Map(bcs.map((b) => [b.id, b]));
  // L'ÉTAPE DE CHAQUE BC (circuit des BC), lue avant les cases : chacune porte celle de son BC — sans montant, le délégué la
  // lit aussi (la prochaine étape de la case la nomme, 13/12/2026).
  const dmSigne = new Set(sigsDm.map((s) => s.legalDocumentId));
  const lignesParBc = new Map<string, { cellId: string; statut: string; montant: number }[]>();
  for (const ls of lignes.values()) for (const l of ls) lignesParBc.set(l.bcId, [...(lignesParBc.get(l.bcId) ?? []), { cellId: l.cellId, statut: l.statut, montant: l.montantAchatDzd ?? l.montantDzd }]);
  const faitsDuBc = new Map<string, FaitsCircuitBc>(bcs.map((b) => {
    const e = b.legalDocumentId ? etats.get(b.legalDocumentId) : undefined;
    return [b.id, {
      annule: Boolean(e?.annule), signeDm: Boolean(b.legalDocumentId && dmSigne.has(b.legalDocumentId)), etapeBc: e?.etape ?? "HORS_CIRCUIT",
      lignesActives: (lignesParBc.get(b.id) ?? []).filter((l) => l.statut === "ACTIVE").length, paiementDemande: b.expenseOrderId != null, paye: ordrePaye(b.expenseOrderId),
    }];
  }));
  const etapeDuBc = (id: string): EtapeCircuitBc | null => { const f = faitsDuBc.get(id); return f ? etapeDuCircuitBc(f) : null; };
  const piecesDeLaCase = new Map<string, typeof quotes>();
  for (const q of quotes) for (const { cellId } of q.cells) piecesDeLaCase.set(cellId, [...(piecesDeLaCase.get(cellId) ?? []), q]);

  // ── Les cases ──
  const cases: CaseVue[] = [];
  const engageeParCase = new Map<string, boolean>();
  const lignesDeLaRow = new Map<string, CaseVue[]>();
  let aValider = 0;
  for (const r of rows) {
    const vues: CaseVue[] = [];
    for (const c of r.cells) {
      const kind = c.serviceKind ?? "OTHER";
      const colonne = colonneDuKind(kind);
      const ls = lignes.get(c.id) ?? [];
      const pieces = piecesDeLaCase.get(c.id) ?? [];
      const faitsPieces: FaitsPieceCase[] = pieces.map((q) => ({ statut: q.status, paiementDemande: ordreVivant(q.expenseOrderId), payee: ordrePaye(q.expenseOrderId) }));
      const faitsLignes: FaitsLigneCase[] = ls.map((l) => {
        const ordre = bcDe.get(l.bcId)?.expenseOrderId ?? null;
        return { statut: l.statut, paiementDemande: ordreVivant(ordre), payee: ordrePaye(ordre) };
      });
      const etat = etatDeLaCase({
        statutLigne: r.status, estGroupe: r.estGroupe, retiree: c.status === "WAIVED", validee: c.caseValideeLe != null || c.valideLe != null,
        pieces: faitsPieces, lignesBc: faitsLignes, billetDepose: c.issuedDocumentId != null,
        ordre: ordreVivant(c.expenseOrderId) ? { payee: ordrePaye(c.expenseOrderId) } : null,
        prixValide: c.montantValideDzd != null && c.caseValideeLe == null,
      });
      if (attendLaValidation(etat, { statut: r.status, estGroupe: r.estGroupe })) aValider += 1;
      const vivantes = ls.filter((l) => l.statut === "ACTIVE" || l.statut === "ACHETEE");
      const montantBc = vivantes.length ? vivantes.reduce((s, l) => s + Math.round((l.montantAchatDzd ?? l.montantDzd) * 100), 0) / 100 : null;
      const acceptee = pieces.find((q) => q.status === "ACCEPTED");
      const enAttente = pieces.find((q) => q.status === "PENDING");
      const derniereLigne = vivantes[vivantes.length - 1];
      const bc = derniereLigne ? bcDe.get(derniereLigne.bcId) ?? null : null;
      const champs: ChampsCase = {
        libelle: c.label, dateDebut: iso(c.dateStart), dateFin: iso(c.dateEnd), villeDepart: c.fromCity, villeArrivee: c.toCity,
        transport: c.transport, trajet: c.trajet, hotel: c.hotelName, ville: c.city, chambre: c.roomType, notes: c.notes,
        heureDebut: c.timeStart, adresse: c.address, ...lireChampsJson(c.champs),
      };
      const repasCompris = colonne === "HOTELLERIE" ? lireRepasCompris(c.repasCompris) : [];
      const repas = colonne === "REPAS" ? lireRepasDeLaCase(c.repas) : null;
      const vue: CaseVue = {
        id: c.id, beneficiaireId: r.id, colonne, kind, libelle: libelleDeLaCase(colonne, champs), etat, validee: c.caseValideeLe != null || c.valideLe != null,
        montantDzd: montants ? montantBc ?? num(c.montantValideDzd) ?? num(c.amountDzd) : null,
        fournisseur: montants ? acceptee?.supplier ?? bc?.fournisseur ?? enAttente?.supplier ?? null : null,
        // La fiche de la pièce acceptée (20/12/2026) : « Préparer le BC » regroupe par elle.
        fournisseurId: montants ? acceptee?.fournisseurId ?? null : null,
        voie: voieDeLaColonne(colonne),
        details: detailsDeLaCase(colonne, champs, repasCompris, repas), champs, repasCompris, repas,
        piecesIds: montants ? pieces.filter((q) => q.status !== "REJECTED").map((q) => q.id) : [],
        bc: bc ? { id: bc.id, numero: bc.numero } : null,
        brouillonBc: c.brouillonBc ? { id: c.brouillonBc.brouillonId } : null,
        etapeBc: bc ? etapeDuBc(bc.id) : null,
        billetDepose: c.issuedDocumentId != null,
        peut: gestesDeLaCase(regard, etat, editeur),
        cocheePar: c.requestedById ? nomAuteur.get(c.requestedById) ?? null : null,
      };
      // Hors Direction, chacun retire SES cases pas encore validées (une case sans auteur, d'avant : le délégué demandeur) ;
      // celles d'un autre, non.
      const sienne = c.requestedById ? c.requestedById === user.id : regard === "DEMANDEUR";
      if (regard !== "DIRECTION" && !sienne) vue.peut = { ...vue.peut, retirer: false };
      if (!ouverte) vue.peut = { modifier: false, retirer: false };
      engageeParCase.set(c.id, caseEngagee(etat) || pieces.some((q) => q.status !== "REJECTED"));
      vues.push(vue);
    }
    lignesDeLaRow.set(r.id, vues);
    cases.push(...vues);
  }

  // ── Les lignes : les professionnels dans l'ordre de la liste, puis le groupe ──
  const dirige = regard === "DIRECTION";
  // Tous ceux qui travaillent sur la demande cochent et ajoutent un professionnel ; la Direction pré-valide (08/12/2026).
  const cochent = ouverte && editeur;
  const versLigne = (r: (typeof rows)[number]): LigneVue => {
    const vues = lignesDeLaRow.get(r.id) ?? [];
    const tenue = r.cells.some((c) => engageeParCase.get(c.id));
    const statut: CareBeneficiaryStatus = r.status;
    const ident = { ...r, doctorName: r.doctorId ? nomDe.get(r.doctorId) ?? null : null };
    return {
      beneficiaireId: r.id,
      nom: r.estGroupe ? NOM_LIGNE_GROUPE : beneficiaryName(ident),
      qualite: r.estGroupe ? "Dépenses non nominatives" : beneficiarySubtitle(ident) || null,
      statut, estGroupe: r.estGroupe,
      motif: statut === "REJECTED" || statut === "WITHDRAWN" ? r.decisionNote ?? null : null,
      totalDzd: montants && !r.estGroupe ? totalDeLaLigne(vues) : null,
      peut: {
        accepter: ouverte && dirige && !r.estGroupe && (statut === "PROPOSED" || statut === "REJECTED"),
        refuser: ouverte && dirige && !r.estGroupe && (statut === "PROPOSED" || statut === "APPROVED") && !tenue,
        retirer: ouverte && !r.estGroupe && statut === "PROPOSED" && !tenue && (dirige || regard === "DEMANDEUR"),
        cocher: cochent && (r.estGroupe || statut === "PROPOSED" || statut === "APPROVED"),
      },
      // Ceux qui complètent une case joignent les pièces du professionnel, tant que sa ligne vit et la demande est ouverte.
      ...(r.estGroupe ? {} : {
        pieces: piecesDuProfessionnel(
          casesPieces.filter((c) => c.beneficiaryId === r.id), fichiersDeLaPiece,
          ouverte && editeur && (statut === "PROPOSED" || statut === "APPROVED"),
        ),
      }),
    };
  };
  const lignesVues = [...rows.filter((r) => !r.estGroupe), ...rows.filter((r) => r.estGroupe)].map(versLigne);

  // ── Les pièces (jamais pour le délégué demandeur) ──
  const colonneDeLaCase = new Map(cases.map((c) => [c.id, c]));
  const piecesVues: PieceVue[] = montants ? quotes.map((q) => {
    const couvertes = q.cells.map((x) => colonneDeLaCase.get(x.cellId)).filter((x): x is CaseVue => Boolean(x));
    const etat: EtatPiece = q.status === "PENDING" ? "A_ACCEPTER" : q.status === "REJECTED" ? "REFUSEE"
      : ordrePaye(q.expenseOrderId) ? "PAYEE" : ordreVivant(q.expenseOrderId) ? "PAIEMENT_DEMANDE" : "ACCEPTEE";
    const directe = couvertes.length > 0 && couvertes.every((c) => c.voie === "DIRECT");
    const tenue = couvertes.some((c) => caseEngagee(c.etat));
    return {
      id: q.id, type: typePieceLu(q.typePiece), fournisseur: q.supplier, fournisseurId: q.fournisseurId, reference: q.reference, montantDzd: num(q.amountDzd), etat,
      casesIds: q.cells.map((x) => x.cellId),
      fichier: q.documentId ? { documentId: q.documentId, nom: fichierDe.get(q.documentId) ?? "Pièce", url: `/api/documents/${q.documentId}` } : null,
      deposeeParLaDirection: q.accepteeDOffice,
      peut: {
        accepter: ouverte && dirige && q.status === "PENDING",
        refuser: ouverte && dirige && (q.status === "PENDING" || (q.status === "ACCEPTED" && !q.expenseOrderId && !tenue)),
        demanderPaiement: ouverte && (dirige || regard === "ASSISTANTE") && etat === "ACCEPTEE" && directe && couvertes.some((c) => c.etat === "ACCEPTEE"),
      },
    };
  }) : [];

  // ── Les bons de commande : leur étape (circuit des BC, lue plus haut), leur PDF ──
  const aPdf = new Set(docsBc.filter((d) => Boolean((d.custom as { fabrique?: { pdf?: { nodeId?: string } } } | null)?.fabrique?.pdf?.nodeId)).map((d) => d.id));
  const bcsVues: BcVue[] = montants ? bcs.map((b) => {
    const ls = lignesParBc.get(b.id) ?? [];
    const faits = faitsDuBc.get(b.id)!;
    const vivantes = ls.filter((l) => l.statut !== "RETIREE_AVANT_ACHAT");
    return {
      id: b.id, numero: b.numero, fournisseur: b.fournisseur,
      montantDzd: Math.round(vivantes.reduce((s, l) => s + l.montant * 100, 0)) / 100,
      etat: phraseCircuitBc(faits), casesIds: ls.map((l) => l.cellId),
      pdfUrl: b.legalDocumentId && aPdf.has(b.legalDocumentId) ? lienFichierEmis(b.legalDocumentId, "pdf") : null,
    };
  }) : [];

  // ── Les postes d'avant le tableau, rangés dans la ligne du groupe sous leur colonne (décision 10) ──
  const postesHistoriques: PosteHistorique[] = items.map((i) => ({
    id: i.id, libelle: i.label, colonne: colonneDuPosteHistorique(i.kind, i.label),
    montantDzd: montants ? num(i.amountGranted) ?? num(i.amountEstimated) : null,
    etat: ITEM_STATUS_LABELS[i.status].label, ancre: ancrePoste(i.id),
  }));

  const engage = ouverte && prevalidee;
  return {
    entite: { type: entityType, id: entityId },
    internationale,
    regard,
    colonnes: colonnesDe(internationale),
    lignes: lignesVues,
    cases,
    pieces: piecesVues,
    bcs: bcsVues,
    postesHistoriques,
    totaux: montants ? totauxDesCases(cases) : null,
    budget,
    peut: {
      ajouterProfessionnel: cochent,
      cocher: cochent,
      validerCases: dirige && engage && aValider > 0,
      joindrePiece: engage && (dirige || regard === "ASSISTANTE"),
      demanderDevis: dirige && engage,
      preparerBc: dirige && engage,
      demanderPaiement: ouverte && (dirige || regard === "ASSISTANTE"),
      choisirBudget: choisitLeBudget,
    },
    aValider,
    acteurs,
    prevalidee,
    ecrans: ecransDesServices(user),
  };
}
