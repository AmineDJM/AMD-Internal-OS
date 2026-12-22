import { prisma } from "@/lib/prisma";
import { nextFinanceRef } from "./next-ref";
import { compteDeLEcriture } from "./comptes";
import { solderLeDossierCompagnon } from "./compagnon-regle";
import { blockedReason, canDisburse, remiseVersable, type CentralStatus } from "../domaine/authorization";
import { refusVersementRemise } from "../domaine/separation";
import { getAppSettings } from "@/lib/settings";
import { notifyUser } from "@/lib/notify";
import { recordAudit } from "@/lib/audit";
import { lienRemiseCaisse } from "@/lib/chemins/moyens-generaux";
import { estUneRallonge } from "@/lib/general-means/remettre";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE PAIEMENT D'UNE REMISE DE CAISSE D'AVANCE PAR LES FINANCES — l'argent sort de la banque ; il
 * n'entre dans la caisse qu'à la confirmation du caissier (Super Admin, 24/11/2026).
 *
 * « Quand les Finances marquent payé, ET que le caissier confirme la réception, c'est à ce moment-là
 * que la somme compte dans la caisse. »
 *
 * La règle du 28/10/2026 (l'autorisation du centre valait versement, la remise entrait en main sans
 * confirmation) est RETIRÉE : autorisée, la remise rejoint la file des Finances comme tout ordre.
 * Quand elles la marquent payée (`settleExpenseOrder`), dans la même transaction : l'ordre passe
 * « réglé », l'écriture de trésorerie se pose (sortie en liquide, non classée — la remise est un
 * changement de tiroir, chaque achat sur la caisse s'impute ensuite à son budget). La remise, elle,
 * reste « à confirmer » (`ALLOTTED`) : hors du solde tant que le caissier n'a pas confirmé l'avoir en
 * main (`confirmPettyCashReceipt`). Il en est prévenu ici.
 *
 * Une remise de nouveau payée après un « non payé » (l'annulation du paiement par les Finances) se
 * reconfirme : l'argent reçu la première fois n'est plus celui qui vient de partir.
 *
 * LA RALLONGE (Direction, 06/12/2026) compte dans la caisse depuis son accord : son paiement ne fait que
 * régulariser le dossier. Elle n'est ni remise « à confirmer », ni annoncée au caissier comme une somme à
 * confirmer — il apprend seulement que son dossier est réglé, et le solde ne bouge pas.
 *
 * LA VOIE DIRECTE (Finances, 22/12/2026) : la remise ne passe plus par le centre et n'attend plus son bon de remise.
 * Saisie par quelqu'un qui tient « Payer » (Banque & paiements), elle est versée DANS LE MÊME GESTE, par cette même
 * fonction (`petty-cash-actions.ts`) ; sinon elle attend dans « Paiements à faire ». Une remise née avant la règle « en
 * attente du justificatif » se verse aussi (`remiseVersable`) : rien ne reste bloqué faute d'un bon. Ce versement n'est
 * pas soumis à la séparation des tâches « qui demande ne règle pas » : la remise saisie par les Finances EST leur
 * paiement — c'est la décision du 22/12/2026, et elle ne vaut que pour la caisse d'avance. Mais la détentrice ne se
 * verse jamais sa propre remise, et qui l'a autorisée au centre ne la règle pas (`refusVersementRemise`) : sa
 * confirmation reste un second regard. Ce verrou est ICI, dans le seul écrivain — tous les chemins y passent.
 *
 * UN SEUL ÉCRIVAIN DU VERSEMENT D'UNE REMISE (§118.5). L'écriture est conditionnelle sur ce qui a été
 * lu (statut, autorisation, montant, bénéficiaire) : deux appels simultanés ne versent qu'une fois,
 * et un ordre annulé ou révisé entre-temps ne verse rien.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type VersementRemise =
  /** `rallonge` : la remise d'une rallonge — déjà comptée dans la caisse, rien n'y est à confirmer. */
  | { ok: true; dejaVersee: boolean; montant: number; departement: string; rallonge: boolean }
  | { ok: false; error: string };

/**
 * Verse la remise portée par cet ordre — ou rend `null` quand l'ordre ne porte pas de remise de
 * caisse d'avance (l'appelant suit alors son chemin ordinaire).
 */
export async function verserLaRemise(args: {
  orderId: string;
  acteurId: string;
  /** Le compte « payé depuis » choisi par les Finances ; à défaut, le compte principal de l'entité. */
  compteId?: string | null;
  /** L'acteur est le Super Admin (le compte réel) : la séparation des tâches ne s'applique pas à lui. */
  superAdmin?: boolean;
}): Promise<VersementRemise | null> {
  const remise = await prisma.pettyCashAllotment.findUnique({
    where: { expenseOrderId: args.orderId },
    select: { id: true, holderId: true, amount: true, departmentId: true, department: { select: { name: true } } },
  });
  if (!remise) return null;
  const montant = Number(remise.amount);
  const departement = remise.department.name;

  const order = await prisma.expenseOrder.findUnique({
    where: { id: args.orderId },
    select: { id: true, reference: true, label: true, amount: true, beneficiary: true, category: true, status: true, centralStatus: true, centralDecidedById: true, companyId: true },
  });
  if (!order) return { ok: false, error: "Ordre introuvable." };
  const rallonge = estUneRallonge(order);
  if (order.status === "PAID") return { ok: true, dejaVersee: true, montant, departement, rallonge };
  if (order.status !== "PENDING") return { ok: false, error: "Cet ordre a été annulé." };
  // LE VERROU (`canDisburse`), élargi à la seule remise de caisse restée « en attente du justificatif » (22/12/2026).
  const centre = order.centralStatus as CentralStatus;
  if (!canDisburse(centre) && !remiseVersable(centre)) {
    return { ok: false, error: blockedReason(centre) ?? "Ce paiement n'est pas autorisé." };
  }
  // LA DÉTENTRICE NE SE VERSE PAS SA REMISE ; QUI L'A AUTORISÉE AU CENTRE NE LA RÈGLE PAS (séparation des tâches).
  const separation = refusVersementRemise(
    { holderId: remise.holderId, centralDecidedById: order.centralDecidedById }, args.acteurId,
    (await getAppSettings()).separationTachesPaiement, args.superAdmin === true,
  );
  if (separation) return { ok: false, error: separation };

  const reference = await nextFinanceRef();
  const compte = await compteDeLEcriture({ compteId: args.compteId ?? null, compte: "Banque", societeId: order.companyId });
  const maintenant = new Date();
  const verse = await prisma.$transaction(async (tx) => {
    const reserve = await tx.expenseOrder.updateMany({
      where: { id: order.id, status: "PENDING", centralStatus: order.centralStatus, amount: order.amount, beneficiary: order.beneficiary },
      data: { status: "PAID", paidById: args.acteurId, paidDate: maintenant },
    });
    if (reserve.count === 0) return false;
    const ecriture = await tx.financeTransaction.create({
      data: {
        reference, date: maintenant, direction: "OUT",
        category: order.category, label: order.label, amount: order.amount,
        // L'argent sort de la banque en LIQUIDE pour la caisse ; il ne se classe pas au budget.
        method: "CASH", account: "Banque", counterparty: order.beneficiary,
        status: "SETTLED", budgetCategoryId: null, createdById: args.acteurId,
        companyId: order.companyId, treasuryAccountId: compte,
      },
    });
    await tx.expenseOrder.update({ where: { id: order.id }, data: { transactionId: ecriture.id } });
    await tx.pettyCashAllotment.update({ where: { id: remise.id }, data: { transactionId: ecriture.id } });
    // PAYÉE ≠ REÇUE : la remise reste à confirmer par le caissier. Seule une remise confirmée puis
    // « non payée » (paiement défait) repasse à confirmer — la première payée l'est déjà. Une rallonge
    // n'a rien à confirmer : elle est comptée depuis son accord, son état ne bouge pas.
    if (!rallonge) {
      await tx.pettyCashAllotment.updateMany({
        where: { id: remise.id, status: "RECEIVED" },
        data: { status: "ALLOTTED", receivedAt: null },
      });
    }
    return true;
  });
  if (!verse) {
    const relu = await prisma.expenseOrder.findUnique({ where: { id: order.id }, select: { status: true } });
    if (relu?.status === "PAID") return { ok: true, dejaVersee: true, montant, departement, rallonge };
    return { ok: false, error: "Cet ordre a changé pendant le versement (annulé, révisé, ou son autorisation a bougé) : rien n'a été versé." };
  }

  await solderLeDossierCompagnon(order.id, order.reference, args.acteurId);
  if (remise.holderId) {
    // QUI A VERSÉ, ET QUAND (22/12/2026) : « versée par … le …, à confirmer par vous » — la phrase dit le fait.
    const payeur = (await prisma.user.findUnique({ where: { id: args.acteurId }, select: { name: true } }))?.name ?? "les Finances";
    const verse = `versés par ${payeur} (Finances) le ${maintenant.toLocaleDateString("fr-FR")}`;
    await notifyUser(rallonge
      ? {
          userId: remise.holderId, type: "GENERIC", title: "Rallonge de caisse payée par les Finances",
          body: `${montant.toLocaleString("fr-FR")} DZD de rallonge ${verse} pour la caisse ${departement} : ils y comptaient déjà depuis l'accord — rien à confirmer, le dossier est réglé.`,
          link: lienRemiseCaisse(remise.id),
        }
      : {
          userId: remise.holderId, type: "VALIDATION_REQUIRED", title: "Caisse d'avance payée — confirmez la réception",
          body: `${montant.toLocaleString("fr-FR")} DZD ${verse} pour la caisse ${departement} : confirmez les avoir reçus, ils compteront alors dans la caisse.`,
          link: lienRemiseCaisse(remise.id),
        });
  }
  await recordAudit({
    actorId: args.acteurId, action: "UPDATE", module: "Budgets", entityType: "BUDGET", entityId: remise.departmentId,
    summary: rallonge
      ? `Caisse d'avance — rallonge de ${montant} DZD payée par les Finances (${order.reference}), déjà comptée dans la caisse depuis son accord`
      : `Caisse d'avance — remise de ${montant} DZD payée par les Finances (${order.reference}), à confirmer par le caissier`,
  });
  return { ok: true, dejaVersee: false, montant, departement, rallonge };
}
