import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/utils";
import type { FaitsDossierDetaille, PosteARegler } from "../../domaine/prise-en-charge/dossier-detaille";

/**
 * PRISE EN CHARGE — CE QUE LE CIRCUIT D'AVANT A LAISSÉ, ET LES POSTES À RÉGLER (Direction, 06/12/2026).
 *
 * Deux lectures, en lot, pour les règles pures de `domaine/prise-en-charge/dossier-detaille.ts` : les faits qui disent qu'une
 * prise en charge a commencé dans le circuit d'avant (la fiche garde alors son « Dossier détaillé »), et ses postes tels que
 * « Marquer réalisée » les juge (la règle de la barre d'étapes, `postesTousRegles`). La fiche et l'action lisent ici la MÊME
 * chose : l'écran ne propose jamais un geste que l'action refuserait.
 */

type Perimetre = "NATIONAL" | "INTERNATIONAL";

const parent = (scope: Perimetre, id: string) => (scope === "NATIONAL" ? { congressNationalId: id } : { congressInternationalId: id });
const num = (v: unknown) => (v == null ? null : toNumber(v));

/** Les faits du circuit d'avant : devis, BC numérotés, chiffrage ouvert, postes de groupe, prestations engagées. */
export async function faitsDuDossierDetaille(scope: Perimetre, requestId: string): Promise<FaitsDossierDetaille> {
  const where = parent(scope, requestId);
  const [devis, bcs, chiffragesOuverts, postesDeGroupe, prestations] = await Promise.all([
    prisma.careQuote.count({ where }),
    prisma.carePecBc.count({ where }),
    prisma.careChiffrage.count({ where: { ...where, etat: { in: ["A_PRENDRE", "EN_COURS"] } } }),
    prisma.careGroupPoste.count({ where }),
    prisma.careCell.findMany({
      where: { kind: "SERVICE", beneficiary: where },
      select: {
        amount: true, amountDzd: true, montantValideDzd: true, chiffreLe: true, quoteId: true, expenseOrderId: true,
        _count: { select: { lignesBc: true } },
      },
    }),
  ]);
  return {
    devis, bcs, chiffragesOuverts, postesDeGroupe,
    prestations: prestations.map((c) => ({
      amount: num(c.amount), amountDzd: num(c.amountDzd), montantValideDzd: num(c.montantValideDzd), chiffreLe: c.chiffreLe,
      quoteId: c.quoteId, expenseOrderId: c.expenseOrderId, lignesBc: c._count.lignesBc,
    })),
  };
}

/**
 * LES POSTES DE LA PRISE EN CHARGE, tels que « Marquer réalisée » les juge — les mêmes faits que la ligne du poste et la
 * barre d'étapes : son état, sa nature, son ordre de dépense (payé ?), un poste historique, les articles d'un poste de stock.
 */
export async function postesPourLaRealisation(scope: Perimetre, requestId: string): Promise<PosteARegler[]> {
  const postes = await prisma.adProItem.findMany({
    where: parent(scope, requestId),
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { label: true, status: true, kind: true, expenseOrderId: true, montantPayeHistorique: true, stockLines: { select: { statut: true } } },
  });
  const ordres = postes.map((p) => p.expenseOrderId).filter((x): x is string => Boolean(x));
  const statutDe = new Map(
    (ordres.length ? await prisma.expenseOrder.findMany({ where: { id: { in: ordres } }, select: { id: true, status: true } }) : [])
      .map((o) => [o.id, String(o.status)]),
  );
  return postes.map((p) => {
    const statut = p.expenseOrderId ? statutDe.get(p.expenseOrderId) : undefined;
    return {
      label: p.label, status: p.status, kind: p.kind,
      expenseOrder: statut ? { status: statut } : null,
      historique: p.montantPayeHistorique != null ? { montant: toNumber(p.montantPayeHistorique) } : null,
      lignesStock: p.stockLines.map((l) => ({ statut: String(l.statut) })),
    };
  });
}
