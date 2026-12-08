import { prisma } from "@/lib/prisma";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BUDGET DU POSTE QU'UN ORDRE PAIE (audit budget, 08/12/2026).
 *
 * Un ordre sans catégorie qui paie un poste Ad & Pro accordé — la facture du poste réglée depuis Legal, l'ordre demandé
 * depuis la fiche avant que le budget soit choisi — était ENGAGÉ sur la catégorie du poste (`budget-sources.ts`), puis
 * CONSOMMÉ ailleurs : le règlement le classait par l'attribution automatique (le module de sa source) ou par le choix
 * des Finances. Le même dinar se lisait dans deux budgets. La catégorie du poste — celle que la Direction Marketing a
 * choisie — est donc celle de l'ordre qui n'en porte aucune : au règlement, sur l'écran des paiements et dans l'engagé.
 *
 * Les liens sont ceux que lit `depensesDesPostes` (le sens inverse) : l'ordre du poste (`AdProItem.expenseOrderId`),
 * l'ordre qui le désigne (`sourceType = AD_PRO_ITEM`), l'ordre d'une facture du poste (la facture, ou le BC dont elle
 * découle, est une pièce du poste ou une demande de BC du poste). Seuls les postes accordés et imputés répondent.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
export async function budgetsDesPostesDesOrdres(
  ordres: readonly { id: string; sourceType: string | null; sourceId: string | null }[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ordres.length === 0) return out;
  const ids = ordres.map((o) => o.id);
  const sources = [...new Set(ordres.filter((o) => o.sourceType === "AD_PRO_ITEM" && o.sourceId).map((o) => o.sourceId as string))];
  const imputes = { status: "APPROVED" as const, budgetCategoryId: { not: null } };
  const [parOrdre, parSource, factures] = await Promise.all([
    prisma.adProItem.findMany({ where: { expenseOrderId: { in: ids }, ...imputes }, select: { expenseOrderId: true, budgetCategoryId: true } }),
    sources.length ? prisma.adProItem.findMany({ where: { id: { in: sources }, ...imputes }, select: { id: true, budgetCategoryId: true } }) : Promise.resolve([]),
    prisma.legalDocument.findMany({ where: { expenseOrderId: { in: ids }, kind: "INVOICE" }, select: { id: true, chainFromId: true, expenseOrderId: true } }),
  ]);
  for (const p of parOrdre) if (p.expenseOrderId && p.budgetCategoryId && !out.has(p.expenseOrderId)) out.set(p.expenseOrderId, p.budgetCategoryId);
  const duPosteSource = new Map(parSource.map((p) => [p.id, p.budgetCategoryId as string]));
  for (const o of ordres) {
    const cat = o.sourceType === "AD_PRO_ITEM" && o.sourceId ? duPosteSource.get(o.sourceId) : undefined;
    if (cat && !out.has(o.id)) out.set(o.id, cat);
  }
  const restantes = factures.filter((f) => f.expenseOrderId && !out.has(f.expenseOrderId));
  if (restantes.length === 0) return out;
  const docIds = [...new Set(restantes.flatMap((f) => [f.id, ...(f.chainFromId ? [f.chainFromId] : [])]))];
  const [pieces, demandes] = await Promise.all([
    prisma.adProItemPiece.findMany({ where: { legalDocumentId: { in: docIds }, nature: { in: ["BON_DE_COMMANDE", "FACTURE"] } }, select: { legalDocumentId: true, itemId: true } }),
    prisma.documentRequest.findMany({ where: { entityType: "AD_PRO_ITEM", legalDocumentId: { in: docIds } }, select: { legalDocumentId: true, entityId: true } }),
  ]);
  const posteDuDoc = new Map<string, string>();
  for (const l of [...pieces.map((p) => ({ doc: p.legalDocumentId, poste: p.itemId })), ...demandes.map((d) => ({ doc: d.legalDocumentId as string, poste: d.entityId }))]) {
    if (!posteDuDoc.has(l.doc)) posteDuDoc.set(l.doc, l.poste);
  }
  const posteIds = [...new Set(posteDuDoc.values())];
  const postes = posteIds.length ? await prisma.adProItem.findMany({ where: { id: { in: posteIds }, ...imputes }, select: { id: true, budgetCategoryId: true } }) : [];
  const categorieDuPoste = new Map(postes.map((p) => [p.id, p.budgetCategoryId as string]));
  for (const f of restantes) {
    const poste = posteDuDoc.get(f.id) ?? (f.chainFromId ? posteDuDoc.get(f.chainFromId) : undefined);
    const cat = poste ? categorieDuPoste.get(poste) : undefined;
    if (cat && f.expenseOrderId && !out.has(f.expenseOrderId)) out.set(f.expenseOrderId, cat);
  }
  return out;
}
