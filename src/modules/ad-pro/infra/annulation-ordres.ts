import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { lienDemandeAdPro, PARENT_COLONNE, PARENT_ENTITE, type AdProParent } from "@/lib/chemins/ad-pro";
import { annulerOrdreNonRegle } from "@/modules/finances/api";
import { PARENTS, prevenirDuPoste } from "./postes/commun";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UNE DEMANDE QUI MEURT EMPORTE SES ORDRES NON RÉGLÉS (Direction, 08/12/2026 : « yes cancel the unpaid orders too »).
 *
 * Annulée ou refusée, une demande Ad & Pro laissait ses ordres de dépense VIVANTS : au centre de paiement et chez les
 * Finances, qui pouvaient encore les régler, et « en circuit » au Budget Marketing. Retirer UN poste faisait déjà le
 * bon geste (`annulerOrdrePoste`) ; c'est le même, pour toute la demande :
 *   • chaque ordre NON RÉGLÉ de la demande passe par l'écrivain commun (`annulerOrdreNonRegle`, conditionnel : un
 *     règlement survenu entre-temps ne se défait pas) ;
 *   • ce qui le portait le lâche : sa facture est annulée (§118.204), le poste revient à l'étape d'avant l'émission,
 *     la pièce payée directement, ses cases et le BC de prise en charge reviennent à « paiement à demander » — la
 *     facture du BC, un document reçu du fournisseur, reste dans les pièces (comme à l'annulation du geste, K10c) ;
 *   • qui avait demandé le paiement est prévenu (jamais l'auteur du geste).
 * Un ordre RÉGLÉ reste, et ce n'est pas une erreur : l'argent est parti, la demande meurt quand même, et la phrase le
 * dit. L'appelant n'appelle qu'APRÈS avoir écrit la mort de la demande — une annulation qui a perdu la course
 * n'emporte rien.
 *
 * LES ORDRES DE LA DEMANDE, lus comme le budget les lit (`depensesDesPostes`) : ceux qui la désignent comme source,
 * l'ordre global d'un accord d'avant les postes, l'ordre de chaque poste, ceux qui désignent un poste, ceux des
 * factures de ses postes, et — prise en charge — ceux de ses pièces, cases et BC.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface AnnulationDesOrdres {
  /** Les références des ordres non réglés annulés à l'instant. */
  annules: string[];
  /** Les références des ordres déjà réglés : ils restent. */
  restent: string[];
  /** « 2 ordres non réglés annulés (OD-…, OD-…) ; OD-… déjà réglé reste. » — `null` quand la demande n'avait aucun ordre vivant. */
  phrase: string | null;
}

/** La phrase du bilan, pour le message et l'audit de l'appelant. */
function phraseDesOrdres(annules: readonly string[], restent: readonly string[]): string | null {
  const morceaux: string[] = [];
  if (annules.length === 1) morceaux.push(`1 ordre non réglé annulé (${annules[0]})`);
  else if (annules.length > 1) morceaux.push(`${annules.length} ordres non réglés annulés (${annules.join(", ")})`);
  if (restent.length === 1) morceaux.push(`${restent[0]} déjà réglé reste`);
  else if (restent.length > 1) morceaux.push(`${restent.join(", ")} déjà réglés restent`);
  return morceaux.length ? `${morceaux.join(" ; ")}.` : null;
}

/** L'ordre GLOBAL d'un accord d'avant les postes (ancien circuit, information médicale) — une « autre » demande n'en a pas. */
async function ordreGlobal(parent: AdProParent, id: string): Promise<string | null> {
  const select = { expenseOrderId: true } as const;
  if (parent === "SPONSORING") return (await prisma.sponsoringRequest.findUnique({ where: { id }, select }))?.expenseOrderId ?? null;
  if (parent === "CONGRESS_NATIONAL") return (await prisma.congressNational.findUnique({ where: { id }, select }))?.expenseOrderId ?? null;
  if (parent === "CONGRESS_INTERNATIONAL") return (await prisma.congressInternational.findUnique({ where: { id }, select }))?.expenseOrderId ?? null;
  if (parent === "EVENT") return (await prisma.event.findUnique({ where: { id }, select }))?.expenseOrderId ?? null;
  return null;
}

/** La prise en charge d'un congrès : sa colonne sur les pièces, les cases (par la personne) et les BC. */
const priseEnCharge = (parent: AdProParent, id: string) =>
  parent === "CONGRESS_NATIONAL" ? { congressNationalId: id } : parent === "CONGRESS_INTERNATIONAL" ? { congressInternationalId: id } : null;

/**
 * `motif` dit ce qui est arrivé à la demande, sans elle : « annulée — <motif> », « refusée — <motif> ». Il suit
 * « demande « <réf> » » à l'historique de chaque ordre, et la notification de qui avait demandé le paiement.
 */
export async function annulerLesOrdresNonReglesDeLaDemande(
  parent: AdProParent,
  id: string,
  opts: { acteurId: string; motif: string },
): Promise<AnnulationDesOrdres> {
  const postes = await prisma.adProItem.findMany({
    where: { [PARENT_COLONNE[parent]]: id },
    select: { id: true, expenseOrderId: true, orderRequestedById: true },
  });
  const posteIds = postes.map((p) => p.id);
  const pec = priseEnCharge(parent, id);
  const [pieces, demandesBc, global, devis, cases, bcs] = await Promise.all([
    posteIds.length
      ? prisma.adProItemPiece.findMany({ where: { itemId: { in: posteIds }, nature: { in: ["BON_DE_COMMANDE", "FACTURE"] } }, select: { legalDocumentId: true } })
      : [],
    posteIds.length
      ? prisma.documentRequest.findMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: posteIds }, legalDocumentId: { not: null } }, select: { legalDocumentId: true } })
      : [],
    ordreGlobal(parent, id),
    pec ? prisma.careQuote.findMany({ where: { ...pec, expenseOrderId: { not: null } }, select: { expenseOrderId: true } }) : [],
    pec ? prisma.careCell.findMany({ where: { beneficiary: pec, expenseOrderId: { not: null } }, select: { expenseOrderId: true } }) : [],
    pec ? prisma.carePecBc.findMany({ where: { ...pec, expenseOrderId: { not: null } }, select: { expenseOrderId: true } }) : [],
  ]);
  const docIds = [...new Set([...pieces.map((p) => p.legalDocumentId), ...demandesBc.map((d) => d.legalDocumentId as string)])];
  const factures = docIds.length
    ? await prisma.legalDocument.findMany({
        where: { kind: "INVOICE", status: { not: "CANCELLED" }, expenseOrderId: { not: null }, OR: [{ chainFromId: { in: docIds } }, { id: { in: docIds } }] },
        select: { expenseOrderId: true },
      })
    : [];
  const lies = [global, ...postes.map((p) => p.expenseOrderId), ...factures.map((f) => f.expenseOrderId), ...devis.map((d) => d.expenseOrderId), ...cases.map((c) => c.expenseOrderId), ...bcs.map((b) => b.expenseOrderId)]
    .filter((x): x is string => Boolean(x));
  const ordres = await prisma.expenseOrder.findMany({
    where: {
      status: { not: "CANCELLED" },
      OR: [
        { sourceType: PARENT_ENTITE[parent], sourceId: id },
        ...(posteIds.length ? [{ sourceType: "AD_PRO_ITEM" as const, sourceId: { in: posteIds } }] : []),
        ...(lies.length ? [{ id: { in: [...new Set(lies)] } }] : []),
      ],
    },
    select: { id: true, reference: true, status: true, requestedById: true },
    orderBy: [{ createdAt: "asc" }, { reference: "asc" }],
  });
  if (ordres.length === 0) return { annules: [], restent: [], phrase: null };

  const info = await PARENTS[parent].load(id);
  const motif = `demande « ${info?.ref ?? id} » ${opts.motif}`;
  const annules: string[] = [];
  const restent: string[] = [];
  const aPrevenir = new Map<string, string[]>();
  for (const o of ordres) {
    if (o.status === "PAID") { restent.push(o.reference); continue; }
    const annulation = await annulerOrdreNonRegle(o.id, { acteurId: opts.acteurId, motif });
    // Réglé entre la lecture et l'annulation : il reste, comme un ordre lu réglé.
    if (!annulation.ok) { restent.push(o.reference); continue; }
    if (!annulation.annule) continue;
    annules.push(o.reference);
    const surLePoste = postes.find((p) => p.expenseOrderId === o.id);
    // LA FACTURE QUI A DEMANDÉ CE PAIEMENT part avec lui (§118.204) — elle reste lisible, annulée, sur le poste.
    await prisma.legalDocument.updateMany({ where: { kind: "INVOICE", expenseOrderId: o.id, status: { not: "CANCELLED" } }, data: { status: "CANCELLED", updatedById: opts.acteurId } });
    // Le poste revient à l'étape d'avant l'émission : visé s'il avait une demande de BC, sinon sans BC (`annulerOrdrePoste`).
    if (posteIds.length) {
      await prisma.adProItem.updateMany({ where: { id: { in: posteIds }, expenseOrderId: o.id, orderRequestedAt: { not: null } }, data: { expenseOrderId: null, orderStage: "DIRECTION_OK", updatedById: opts.acteurId } });
      await prisma.adProItem.updateMany({ where: { id: { in: posteIds }, expenseOrderId: o.id }, data: { expenseOrderId: null, orderStage: "NONE", updatedById: opts.acteurId } });
    }
    if (pec) {
      await prisma.careQuote.updateMany({ where: { ...pec, expenseOrderId: o.id }, data: { expenseOrderId: null } });
      await prisma.careCell.updateMany({ where: { beneficiary: pec, expenseOrderId: o.id }, data: { expenseOrderId: null } });
      await prisma.carePecBc.updateMany({ where: { ...pec, expenseOrderId: o.id }, data: { expenseOrderId: null, paiementDemandeLe: null, paiementDemandeParId: null, factureDocumentId: null } });
    }
    const qui = surLePoste?.orderRequestedById ?? o.requestedById ?? info?.requesterId ?? null;
    if (qui && qui !== opts.acteurId) aPrevenir.set(qui, [...(aPrevenir.get(qui) ?? []), o.reference]);
  }
  for (const [userId, refs] of aPrevenir) {
    await prevenirDuPoste({
      userId,
      title: refs.length > 1 ? "Ordres de dépense annulés" : "Ordre de dépense annulé",
      body: `${info?.ref ?? "Demande Ad & Pro"} — demande ${opts.motif} : ${refs.join(", ")} ${refs.length > 1 ? "annulés" : "annulé"}, plus rien à payer.`,
      link: lienDemandeAdPro(parent, id),
    });
  }
  if (annules.length) {
    revalidatePath("/finances/paiements-a-faire");
    revalidatePath("/centre-de-paiement");
  }
  return { annules, restent, phrase: phraseDesOrdres(annules, restent) };
}
