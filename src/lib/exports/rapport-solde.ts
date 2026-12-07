import type { CurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { readFileByKey } from "@/lib/storage";
import { toNumber } from "@/lib/utils";
import { etatRemise } from "@/lib/general-means/remise-centre";
import { estUneRallonge } from "@/lib/general-means/remettre";
import { natureDeLaDepense, partsParNature } from "@/lib/general-means/ecran";
import { peutLireRapportSolde, REFUS_RAPPORT_SOLDE } from "@/lib/general-means/droits-caisse";
import { jourDuRapport, modeleDuRapport, type BonDuRapport, type DepenseDuRapport, type PieceDuRapport } from "@/lib/general-means/rapport-solde";
import { libererPieces, lirePiece, rendreRapportSoldePdf, type PieceLue } from "@/lib/general-means/rapport-solde-pdf";
import { resolveGeneralMeansDepartment } from "@/lib/queries/general-means";
import { justificatifsDesOrdres } from "@/modules/finances/api";
import { estIdentifiant } from "@/lib/exports/filtres";
import { exporte, MIME_PDF, nomDeFichierSur, refusExport, type ResultatExport } from "@/lib/exports/types";

/**
 * LE RAPPORT RÉCAPITULATIF D'UNE CAISSE SOLDÉE (Super Admin, 07/12/2026) — partagé par
 * `/api/moyens-generaux/solde/[id]/rapport` (le lien de l'historique des remises, et celui qui suit « Solder la caisse »)
 * et l'Assistant IA (lot K7, décision 0037).
 *
 * La porte est `peutLireRapportSolde` — la détentrice des remises soldées, l'administration qui remet la caisse, les
 * Finances, la vue globale ; tout autre reçoit 403. Le rapport relit la fiche du solde (ses totaux FIGÉS), ses remises,
 * les dépenses payées dessus avec leurs pièces (`Document` DEPARTMENT_EXPENSE, lues au coffre) et le justificatif de
 * l'ordre de chaque remise — le bon de remise, lu comme le lisent le centre de paiement et les Finances
 * (`justificatifsDesOrdres`). Chaque téléchargement s'inscrit au journal.
 */
export interface DesignationSolde {
  /** L'identifiant du solde ; ou sa date (JJ/MM/AAAA, AAAA-MM-JJ) ; vide : le dernier solde de la caisse. */
  solde?: string | null;
}

/** Un jour d'Alger (UTC+1, sans heure d'été) lu dans une saisie — ses bornes en UTC ; `null` si ce n'est pas une date. */
function jourSaisi(t: string): { debut: Date; fin: Date } | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t) ?? null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t) ?? null;
  const [a, mo, j] = m ? [Number(m[3]), Number(m[2]), Number(m[1])] : iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [NaN, NaN, NaN];
  if (!Number.isInteger(a) || mo < 1 || mo > 12 || j < 1 || j > 31) return null;
  const debut = new Date(Date.UTC(a, mo - 1, j) - 3_600_000);
  return { debut, fin: new Date(debut.getTime() + 86_400_000) };
}

async function soldeDesigne(user: CurrentUser, d: DesignationSolde): Promise<string | null> {
  const t = d.solde?.trim() ?? "";
  if (t && estIdentifiant(t)) return t;
  const jour = t ? jourSaisi(t) : null;
  if (t && !jour) return null;
  const departementId = await resolveGeneralMeansDepartment(user);
  if (!departementId) return null;
  const s = await prisma.pettyCashSolde.findFirst({
    where: { departmentId: departementId, ...(jour ? { closedAt: { gte: jour.debut, lt: jour.fin } } : {}) },
    orderBy: { closedAt: "desc" }, select: { id: true },
  });
  return s?.id ?? null;
}

export async function exporterRapportSolde(user: CurrentUser, designation: DesignationSolde): Promise<ResultatExport> {
  const id = await soldeDesigne(user, designation);
  const solde = id
    ? await prisma.pettyCashSolde.findUnique({
        where: { id },
        select: {
          id: true, departmentId: true, closedAt: true, remitted: true, topUpAmount: true, received: true, spent: true,
          remaining: true, remittanceCount: true, expenseCount: true,
          closedBy: { select: { name: true } },
          department: { select: { name: true, company: { select: { name: true, shortName: true } } } },
          remittances: {
            select: {
              id: true, createdAt: true, amount: true, receivedAt: true, holderId: true, expenseOrderId: true, transactionId: true,
              holder: { select: { name: true } },
              expenseOrder: { select: { reference: true, label: true, status: true, centralStatus: true } },
            },
          },
        },
      })
    : null;
  if (!solde) return refusExport(404, "Aucun solde de caisse d'avance ne répond à cette désignation.");
  if (!peutLireRapportSolde(user, solde.remittances.map((r) => r.holderId))) return refusExport(403, REFUS_RAPPORT_SOLDE);

  const remiseIds = solde.remittances.map((r) => r.id);
  const depenses = await prisma.departmentBudgetExpense.findMany({
    where: { pettyCashId: { in: remiseIds } },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    select: { id: true, label: true, amount: true, date: true, notes: true, budgetCategoryId: true, lines: { select: { amount: true, budgetCategoryId: true } } },
  });
  const [documents, categories, justificatifs] = await Promise.all([
    depenses.length
      ? prisma.document.findMany({
          where: { entityType: "DEPARTMENT_EXPENSE", entityId: { in: depenses.map((e) => e.id) } },
          orderBy: { createdAt: "asc" }, select: { id: true, entityId: true, name: true, fileKey: true },
        })
      : Promise.resolve([]),
    prisma.budgetCategoryLine.findMany({
      where: { id: { in: [...new Set(depenses.flatMap((e) => [e.budgetCategoryId, ...e.lines.map((l) => l.budgetCategoryId)]).filter((x): x is string => Boolean(x)))] } },
      select: { id: true, name: true },
    }),
    justificatifsDesOrdres(solde.remittances.map((r) => r.expenseOrderId).filter((x): x is string => Boolean(x))),
  ]);
  // LE BON DE REMISE de chaque remise : le fichier qui justifie son ordre, là où le circuit l'a rangé.
  const bonsVoulus = solde.remittances.flatMap((r) => {
    const j = r.expenseOrderId ? justificatifs.get(r.expenseOrderId) : undefined;
    return j?.present && j.documentId ? [{ remiseId: r.id, documentId: j.documentId, nature: j.nature === "CASH_VOUCHER" ? "bon de remise" : j.libelle.split(" — ")[0] ?? "justificatif" }] : [];
  });
  const fichiersBons = bonsVoulus.length
    ? await prisma.document.findMany({ where: { id: { in: bonsVoulus.map((b) => b.documentId) } }, select: { id: true, name: true, fileKey: true } })
    : [];

  const pieces = new Map<string, PieceLue>();
  try {
    for (const d of [...documents, ...fichiersBons]) {
      if (pieces.has(d.id)) continue;
      const octets = d.fileKey ? await readFileByKey(d.fileKey).catch(() => null) : null;
      pieces.set(d.id, await lirePiece(octets, d.fileKey ? undefined : "fichier non enregistré (métadonnées seules)"));
    }
    const piece = (d: { id: string; name: string }): PieceDuRapport => {
      const p = pieces.get(d.id);
      return { documentId: d.id, nom: d.name, lisible: Boolean(p && p.genre !== "ILLISIBLE"), motif: p?.genre === "ILLISIBLE" ? p.motif : null };
    };
    const nom = new Map(categories.map((c) => [c.id, c.name]));
    const lignesDepenses: DepenseDuRapport[] = depenses.map((e) => {
      const lignes = e.lines.map((l) => ({ amount: toNumber(l.amount), budgetCategoryId: l.budgetCategoryId }));
      const amount = toNumber(e.amount);
      return {
        id: e.id, date: e.date.toISOString(), label: e.label, amount, notes: e.notes,
        nature: natureDeLaDepense({ budgetCategoryId: e.budgetCategoryId, lines: lignes }, nom),
        parts: partsParNature({ amount, budgetCategoryId: e.budgetCategoryId, lines: lignes }, nom),
        pieces: documents.filter((d) => d.entityId === e.id).map(piece),
      };
    });
    const bons: BonDuRapport[] = bonsVoulus.flatMap((b) => {
      const f = fichiersBons.find((x) => x.id === b.documentId);
      return f ? [{ remiseId: b.remiseId, nature: b.nature, piece: piece(f) }] : [];
    });

    const societe = solde.department.company ? solde.department.company.shortName || solde.department.company.name : null;
    const modele = modeleDuRapport({
      societe,
      departement: solde.department.name,
      solde: {
        id: solde.id, closedAt: solde.closedAt.toISOString(), closedBy: solde.closedBy?.name ?? null,
        remitted: toNumber(solde.remitted), topUpAmount: toNumber(solde.topUpAmount), received: toNumber(solde.received),
        spent: toNumber(solde.spent), remaining: toNumber(solde.remaining),
        remittanceCount: solde.remittanceCount, expenseCount: solde.expenseCount,
      },
      remises: solde.remittances.map((r) => ({
        id: r.id, remittedAt: r.createdAt.toISOString(), amount: toNumber(r.amount),
        rallonge: estUneRallonge(r.expenseOrder),
        centre: etatRemise({ aUnOrdre: Boolean(r.expenseOrderId), ordre: r.expenseOrder, transactionId: r.transactionId }),
        receivedAt: r.receivedAt ? r.receivedAt.toISOString() : null,
        reference: r.expenseOrder?.reference ?? null,
        holder: r.holder?.name ?? null,
      })),
      depenses: lignesDepenses,
      bons,
    });
    const pdf = await rendreRapportSoldePdf(modele, pieces);
    const jour = jourDuRapport(solde.closedAt.toISOString());
    const illisibles = modele.annexes.filter((a) => !a.lisible).length;
    await recordAudit({
      actorId: user.id, action: "EXPORT", module: "Budgets", entityType: "BUDGET", entityId: solde.departmentId,
      summary: `Rapport récapitulatif de la caisse d'avance soldée le ${jour} — ${modele.depenses.length} dépense(s), ${modele.annexes.length} pièce(s) en annexe${illisibles ? ` dont ${illisibles} illisible(s)` : ""}`,
    });
    return exporte(
      pdf, nomDeFichierSur(modele.nomDeFichier, "rapport-caisse-avance.pdf"), MIME_PDF,
      `le rapport récapitulatif de la caisse d'avance soldée le ${jour} (${modele.depenses.length} dépense(s), ${modele.annexes.length} pièce(s) en annexe)`,
    );
  } finally {
    libererPieces(pieces);
  }
}
