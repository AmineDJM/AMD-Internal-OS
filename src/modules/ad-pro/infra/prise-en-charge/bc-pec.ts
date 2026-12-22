import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/lib/session";
import { toNumber } from "@/lib/utils";
import { recordAudit } from "@/lib/audit";
import { sansBloquer } from "@/lib/journal";
import { moneyEntityOf } from "@/lib/company";
import { aiguillerBC } from "@/lib/bons-de-commande/aiguillage";
import { reserveDeLAiguillage } from "@/lib/bons-de-commande/regle";
import { appliquerCorrections, type CorrectionsBc } from "@/lib/bons-de-commande/brouillon";
import { emettreDocumentDrive, type DemandeDocument } from "@/platform/ia/artifact/factory";
import type { PartieCommerciale } from "@/lib/artifact/factory/commercial";
import { detailDuPoste, nomCourtDuPoste, resteAMettreEnBc } from "../../domaine/prise-en-charge/achats";
import { beneficiaryName } from "../../domaine/prise-en-charge/regles";
import { montantLisible } from "../../domaine/prise-en-charge/fiches";
import { lignesDuBrouillonPec, objetDuBcPec, objetEffectifDuBcPec, type PosteDuBrouillon, type SurchargesLignes } from "../../domaine/prise-en-charge/bc-brouillon";
import { type Scope, SPEC, CELL_FICHE_SELECT, parentWhere, versCellRow } from "./actions-commun";
import { lignesDesPostes } from "./achats";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BC NUMÉROTÉ D'UNE PRISE EN CHARGE (Super Admin, 24/11/2026) — et, depuis la recette du 20/12/2026 (PN12), le BROUILLON
 * qui le précède (`bc-pec-brouillon.ts`).
 *
 * Tout ce qui est VALIDÉ par la Direction Marketing et pas encore couvert par un BC (le complément d'un prix relevé
 * au-delà de la marge compris) part dans le BC n°k suivant : un vrai `LegalDocument` PURCHASE_ORDER composé par la
 * FABRIQUE des pièces commerciales (numérotation, Word, PDF — jamais un second générateur), une ligne par poste.
 *
 * « Préparer le BC » (le tableau) et « Lancer les achats » (le circuit d'avant) ne numérotent plus : ils retiennent les cases
 * dans un brouillon, relu et corrigé par la Direction Marketing ; « Confirmer le BC » appelle `emettreBcPec`. Une case retenue
 * par un brouillon n'entre ni dans un autre brouillon ni dans un autre BC (`horsDesAutresBrouillons`).
 *
 * Le BC naît RETENU (`prevalidation`) : aucun centre ne le voit avant la signature de la Direction Marketing — c'est elle
 * qui le libère vers le centre Ad & Pro (`libererVersLeCentre`), puis les Finances le signent. Les lignes du BC sont écrites
 * sous le verrou de la demande, APRÈS avoir relu ce qui reste à mettre en BC : deux lancements simultanés ne mettent pas
 * deux fois le même poste dans deux BC (le second annule sa pièce et le dit).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface PosteAMettreEnBc { cellId: string; nom: string; libelle: string; montant: number }

/** `brouillonId` : relire AUSSI les cases que CE brouillon retient (sa propre confirmation, son aperçu). */
export interface OptionsDesBrouillons { brouillonId?: string | null }

/** Une case retenue par un AUTRE brouillon ne se relit pas comme « à mettre en BC » (recette du 20/12/2026, PN12). */
const horsDesAutresBrouillons = (o?: OptionsDesBrouillons) =>
  o?.brouillonId ? { OR: [{ brouillonBc: { is: null } }, { brouillonBc: { is: { brouillonId: o.brouillonId } } }] } : { brouillonBc: { is: null } };

/** Ce qui partirait au prochain BC : postes des professionnels ACCORDÉS, validés, et pas encore (entièrement) en BC. */
export async function postesAMettreEnBc(scope: Scope, requestId: string, opts?: OptionsDesBrouillons): Promise<PosteAMettreEnBc[]> {
  const personnes = await prisma.careBeneficiary.findMany({
    where: { ...parentWhere(scope, requestId), status: "APPROVED" },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: {
      doctorId: true, firstName: true, lastName: true,
      cells: {
        // Un poste déjà engagé par le circuit d'avant (devis accepté, ordre émis) n'entre jamais dans un BC : il serait payé deux fois.
        where: { kind: "SERVICE", status: { not: "WAIVED" }, expenseOrderId: null, quoteId: null, montantValideDzd: { not: null }, ...horsDesAutresBrouillons(opts) },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: { ...CELL_FICHE_SELECT, montantValideDzd: true },
      },
    },
  });
  const docIds = personnes.map((p) => p.doctorId).filter((x): x is string => Boolean(x));
  const docs = docIds.length ? await prisma.medicalDoctor.findMany({ where: { id: { in: docIds } }, select: { id: true, name: true } }) : [];
  const nomDe = new Map(docs.map((d) => [d.id, d.name]));
  const lignes = await lignesDesPostes(personnes.flatMap((p) => p.cells.map((c) => c.id)));
  const out: PosteAMettreEnBc[] = [];
  for (const p of personnes) {
    const nom = beneficiaryName({ ...p, doctorName: p.doctorId ? nomDe.get(p.doctorId) ?? null : null });
    for (const c of p.cells) {
      const deja = lignes.get(c.id) ?? [];
      const reste = resteAMettreEnBc(c.montantValideDzd != null ? toNumber(c.montantValideDzd) : null, deja);
      if (reste <= 0) continue;
      const row = versCellRow(c);
      const complement = deja.some((l) => l.statut === "ACTIVE" || l.statut === "ACHETEE");
      out.push({ cellId: c.id, nom, libelle: `${nom} — ${nomCourtDuPoste(c.serviceKind)}${complement ? " (complément)" : ""} : ${detailDuPoste(row)}`, montant: reste });
    }
  }
  return out;
}

/** La société qui paie : celle de la demande, sinon l'entité du demandeur. */
export async function societeDeLaDemande(req: { companyId: string | null; requesterId: string | null }): Promise<string | null> {
  return req.companyId ?? (req.requesterId ? await moneyEntityOf(req.requesterId) : null);
}
export const REFUS_SANS_SOCIETE = "La demande n'est rattachée à aucune société : corrigez-la (l'entité qui paie) avant de lancer les achats.";

export type ResultatLancement =
  | { ok: true; bcId: string; numero: number; reference: string; total: number; lignes: number; reserve: string | null }
  | { ok: false; error: string };

/** Ce que le brouillon confirmé apporte à la pièce : ses corrections (hors montants), ses lignes réécrites, le numéro choisi. */
export interface BrouillonAEmettre { id: string; corrections: CorrectionsBc | null; surcharges: SurchargesLignes; numeroChoisi: string | null }

/**
 * LA DEMANDE DE LA FABRIQUE POUR LE BC D'UNE PRISE EN CHARGE — la MÊME pour l'aperçu du brouillon et pour l'émission (recette du
 * 20/12/2026, PN12) : deux compositions finiraient par diverger sur un champ. Une ligne par case, au montant de la case (TTC
 * saisi par l'assistante : la TVA n'est jamais devinée) ; les corrections du brouillon l'emportent, champ par champ, SAUF ce
 * qui toucherait aux montants (TVA par défaut, remise globale, taxes) — et la pièce naît toujours RETENUE.
 */
export function demandeDuBcPec(i: {
  societe: string; tiers: PartieCommerciale; postes: readonly PosteDuBrouillon[]; nom: string; numero: number;
  brouillon?: Pick<BrouillonAEmettre, "corrections" | "surcharges" | "numeroChoisi"> | null;
}): DemandeDocument {
  const base: DemandeDocument = {
    type: "BON_DE_COMMANDE",
    societe: i.societe,
    tiers: i.tiers,
    lignes: lignesDuBrouillonPec(i.postes, i.brouillon?.surcharges),
    // MONTANTS TTC SAISIS PAR L'ASSISTANTE : la TVA n'est jamais devinée — elle est dans le prix chiffré.
    tvaDefaut: 0,
    objet: objetDuBcPec(i.nom, i.numero),
    dossier: `Ad & Pro/${i.nom}`,
    // RETENU jusqu'à la signature de la Direction Marketing : c'est elle qui l'adresse au centre Ad & Pro.
    prevalidation: true,
  };
  const c = i.brouillon?.corrections;
  if (!c) return base;
  const sansMontants: CorrectionsBc = { ...c };
  delete sansMontants.tvaDefaut; delete sansMontants.remiseGlobale; delete sansMontants.taxes;
  const corrigee = appliquerCorrections(base, sansMontants);
  return {
    // L'objet par défaut renvoyé par le composeur (le rang PRÉVU à l'aperçu) suit le rang RÉEL de l'émission (20/12/2026).
    ...corrigee, objet: objetEffectifDuBcPec(i.nom, i.numero, corrigee.objet), tvaDefaut: 0, lignes: base.lignes, prevalidation: true, dossier: base.dossier,
    ...(i.brouillon?.numeroChoisi ? { numeroChoisi: i.brouillon.numeroChoisi } : {}),
  };
}

/** Le rang du prochain BC de la demande (BC n°k) — prévu, jamais réservé. */
export async function prochainNumeroBcPec(scope: Scope, requestId: string): Promise<number> {
  const dernier = await prisma.carePecBc.findFirst({ where: parentWhere(scope, requestId), orderBy: { numero: "desc" }, select: { numero: true } });
  return (dernier?.numero ?? 0) + 1;
}

/**
 * COMPOSER ET ÉCRIRE LE BC n°k D'UNE LISTE DE POSTES — le seul écrivain des BC de prise en charge (« Confirmer le BC » d'un
 * brouillon, né du tableau ou de « Lancer les achats ») : la fabrique des pièces commerciales compose la pièce (numéro, Word,
 * PDF), RETENUE jusqu'à la signature de la Direction Marketing ; puis les lignes s'écrivent sous le verrou de la demande, APRÈS
 * relecture (`relire` rend exactement les mêmes postes, aux mêmes montants) — sinon la pièce passe ANNULÉE et rien n'est
 * lancé. Le brouillon confirmé s'efface dans la MÊME transaction que les lignes : ses cases passent du brouillon au BC d'un
 * seul geste. L'appelant a vérifié le droit, l'engagement, la porte du DG et la société, et tient la file de la demande
 * (`enSerie("pec-achats:<id>")`).
 */
export async function emettreBcPec(
  user: CurrentUser, scope: Scope, requestId: string,
  i: {
    req: { name: string }; societe: string; fournisseur: string; budgetCategoryId: string | null; postes: PosteAMettreEnBc[];
    relire: () => Promise<PosteAMettreEnBc[]>; delegation: (numero: number) => string;
    /** Le bloc fournisseur imprimé — la fiche d'annuaire de la pièce (`tiersDuFournisseurPec`, 20/12/2026) ; défaut : le nom seul. */
    tiers?: PartieCommerciale;
    /** Le brouillon confirmé (PN12) : ses corrections composent la pièce, et il s'efface avec l'écriture des lignes. */
    brouillon?: BrouillonAEmettre | null;
  },
): Promise<ResultatLancement> {
  const { req, postes } = i;
  const numero = await prochainNumeroBcPec(scope, requestId);
  const demande = demandeDuBcPec({ societe: i.societe, tiers: i.tiers ?? { nom: i.fournisseur }, postes, nom: req.name, numero, brouillon: i.brouillon });
  const emis = await emettreDocumentDrive(user, demande, { source: { type: SPEC[scope].module, id: requestId }, delegation: i.delegation(numero) });
  if (!emis.ok) return { ok: false, error: `Le BC n°${numero} n'a pas pu être composé : ${emis.motif}` };

  // LES LIGNES, SOUS LE VERROU DE LA DEMANDE, APRÈS RELECTURE : ce qui a été composé est ce qui reste à mettre en BC.
  const ecrit = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pec-achats'), hashtext(${requestId}))`;
    const relus = await i.relire();
    const pareil = relus.length === postes.length && relus.every((r, k) => r.cellId === postes[k]!.cellId && r.montant === postes[k]!.montant);
    if (!pareil) return null;
    // LE BROUILLON CONFIRMÉ S'EFFACE ICI : déjà supprimé (un autre onglet, un autre clic), rien ne s'écrit.
    if (i.brouillon && (await tx.carePecBcBrouillon.deleteMany({ where: { id: i.brouillon.id } })).count === 0) return null;
    const bc = await tx.carePecBc.create({
      data: { ...parentWhere(scope, requestId), numero, legalDocumentId: emis.legalDocumentId, fournisseur: i.fournisseur, budgetCategoryId: i.budgetCategoryId, creeParId: user.id },
      select: { id: true },
    });
    await tx.carePecBcLigne.createMany({ data: postes.map((p) => ({ bcId: bc.id, cellId: p.cellId, libelle: p.libelle, montantDzd: p.montant })) });
    return bc;
  }).catch((e) => { console.error("[pec-achats] écriture des lignes du BC impossible", e); return null; });
  if (!ecrit) {
    // La pièce numérotée ne s'efface pas : elle passe ANNULÉE, son numéro reste consommé.
    await prisma.legalDocument.update({ where: { id: emis.legalDocumentId }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelReason: "Lancement des achats concurrent : les postes avaient changé." } })
      .catch(sansBloquer("pec-achats.emettreBcPec.annulation"));
    return { ok: false, error: "Les montants ou les postes à mettre en BC viennent de changer : rien n'a été lancé — rechargez la page et relancez." };
  }
  const total = Math.round(postes.reduce((s, p) => s + p.montant * 100, 0)) / 100;
  await recordAudit({
    actorId: user.id, action: "CREATE", module: SPEC[scope].module, entityType: SPEC[scope].module, entityId: requestId,
    summary: `BC n°${numero} (${emis.reference}) lancé — ${postes.length} poste(s), ${montantLisible(total)} : ${postes.map((p) => `${p.libelle} = ${montantLisible(p.montant)}`).join(" ; ")}.`,
  }).catch(sansBloquer("pec-achats.emettreBcPec.recordAudit"));
  return { ok: true, bcId: ecrit.id, numero, reference: emis.reference, total, lignes: postes.length, reserve: null };
}

/**
 * LES POSTES DU TABLEAU QUI PARTENT EN BC (07/12/2026) — parmi `cellIds` : billets et hôtel (colonnes BC), la pièce qui les
 * couvre ACCEPTÉE (montant validé, `quoteId`), sur une ligne accordée (ou celle du groupe), sans ordre de dépense, pas encore
 * entièrement dans un BC, ni retenus par un autre brouillon. Dans l'ordre de `cellIds` ; la relecture du verrou relit la même chose.
 */
export async function postesDuTableauPourBc(scope: Scope, requestId: string, cellIds: readonly string[], opts?: OptionsDesBrouillons): Promise<PosteAMettreEnBc[]> {
  if (cellIds.length === 0) return [];
  const cells = await prisma.careCell.findMany({
    where: {
      id: { in: [...cellIds] }, kind: "SERVICE", serviceKind: { in: ["TICKET", "HOTEL"] }, status: { not: "WAIVED" }, expenseOrderId: null,
      quoteId: { not: null }, montantValideDzd: { not: null }, beneficiary: { ...parentWhere(scope, requestId), status: "APPROVED" },
      ...horsDesAutresBrouillons(opts),
    },
    select: { ...CELL_FICHE_SELECT, montantValideDzd: true, beneficiary: { select: { doctorId: true, firstName: true, lastName: true, estGroupe: true } } },
  });
  const docIds = cells.map((c) => c.beneficiary.doctorId).filter((x): x is string => Boolean(x));
  const docs = docIds.length ? await prisma.medicalDoctor.findMany({ where: { id: { in: docIds } }, select: { id: true, name: true } }) : [];
  const nomDe = new Map(docs.map((d) => [d.id, d.name]));
  const lignes = await lignesDesPostes(cells.map((c) => c.id));
  const parId = new Map(cells.map((c) => [c.id, c]));
  const out: PosteAMettreEnBc[] = [];
  for (const id of cellIds) {
    const c = parId.get(id);
    if (!c) continue;
    const reste = resteAMettreEnBc(c.montantValideDzd != null ? toNumber(c.montantValideDzd) : null, lignes.get(c.id) ?? []);
    if (reste <= 0) continue;
    const b = c.beneficiary;
    const nom = b.estGroupe ? "Pour le groupe" : beneficiaryName({ ...b, doctorName: b.doctorId ? nomDe.get(b.doctorId) ?? null : null });
    out.push({ cellId: c.id, nom, libelle: `${nom} — ${nomCourtDuPoste(c.serviceKind)} : ${detailDuPoste(versCellRow(c))}`, montant: reste });
  }
  return out;
}

/**
 * LIBÉRER LE BC VERS LE CENTRE — après la signature de la Direction Marketing : la retenue est levée (écriture
 * conditionnelle) et l'aiguillage ordinaire l'adresse au centre Ad & Pro (au-dessus du seuil des BC) ou aux Finances.
 */
export async function libererVersLeCentre(legalDocumentId: string, acteurId: string): Promise<string | null> {
  await prisma.legalDocument.updateMany({ where: { id: legalDocumentId, bcPrevalidationAt: { not: null } }, data: { bcPrevalidationAt: null, bcPrevalidationRequestId: null } });
  const a = await aiguillerBC(legalDocumentId, { acteurId });
  return reserveDeLAiguillage(a);
}
