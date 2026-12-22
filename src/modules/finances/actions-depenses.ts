"use server";

import type { SponsoringStatus } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { userCan, hasGlobalView } from "@/lib/rbac";
import { ENTITY_MODULE, moduleDeLEntite } from "@/lib/entity-access";
import { ouvrirPourEcrire } from "@/lib/queries/porte-ecriture";
import {
  refusSeparationDesTaches, ordreAFacture, nextFinanceRef, canDisburse, blockedReason, type CentralStatus,
  checkDeferral, budgetGate, dossierHrefByOrder, compteDeLEcriture, verserLaRemise, solderLeDossierCompagnon,
  solderVirementPaie, STATUTS_SOLDES_PAR_UN_REGLEMENT, lireSaisieReglement, noteDeReference, justificatifsDesOrdres, REFUS_REGLEMENT_SANS_JUSTIFICATIF,
  constaterRetenueAuReglement, marquerRetenuesReversees, ordreHorsBudget, retenuesRegleesParLesOrdres, budgetsDesPostesDesOrdres,
} from "@/modules/finances/api";
import { refusSurReserve } from "./domaine/charges-fixes";
import { pickAutoCategory } from "@/lib/budget/auto-category";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { notifyUser, notifyRoles } from "@/lib/notify";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { lienOrdreAPayer } from "@/lib/chemins/finances";
import { cloreLeDossierPromoSiSolde, dossierPromoDeLaFacture } from "@/lib/promo-cloture";
import { validateUpload } from "@/lib/storage";
import { getAppSettings } from "@/lib/settings";
import { natureDeLOrdreBv, LIBELLE_NATURE_BV } from "@/lib/regulatory/bv-circuit";
import { ordresBvAvecQuittance, deposerQuittanceBv, cocherPaiementBv } from "@/lib/regulatory/bv-reglement";
import { sansBloquer } from "@/lib/journal";
import { annulable } from "@/lib/effets/ecran";

/**
 * OÙ ENVOYER LE DEMANDEUR D'UN ORDRE — le dossier qui l'a émis (sa demande, ses pièces), qu'il peut
 * ouvrir ; à défaut seulement, la ligne de l'ordre dans « Paiements à faire ».
 */
async function lienDuDossierDeLOrdre(orderId: string): Promise<string> {
  const dossier = await dossierHrefByOrder([orderId]).then((m) => m.get(orderId)).catch(sansBloquer("expense-actions.lienDuDossierDeLOrdre.dossierHrefByOrder"));
  return dossier ?? lienOrdreAPayer(orderId);
}

/** Comptable settles an ordre de dépense → generates the treasury OUT entry and marks the source paid. */
export async function settleExpenseOrder(formData: FormData): Promise<ActionResult> { return annulable("expense-actions:settleExpenseOrder", "Régler un ordre de dépense", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Ordre introuvable." };
  // LA PORTE DE L'ORDRE (audit 27/10, SA-11 / ARGENT-08) : le droit Finances ET la société de l'ordre.
  const porte = await ouvrirPourEcrire(user, "EXPENSE_ORDER", id, "UPDATE");
  if (!porte.ok) return porte;
  const order = await prisma.expenseOrder.findUnique({ where: { id } });
  if (!order) return { ok: false, error: "Ordre introuvable." };
  if (order.status === "PAID") return { ok: true };
  if (order.status !== "PENDING") return { ok: false, error: "Cet ordre a été annulé." };

  // LA SAISIE DU PANNEAU « PAYER » (Super Admin, 24/11/2026) : la date (pas dans le futur), le mode, la référence du
  // virement ou du chèque. Champs absents = aujourd'hui, virement, sans référence — le geste d'avant, inchangé.
  const lue = lireSaisieReglement({ date: fdStr(formData, "date"), mode: fdStr(formData, "mode"), reference: fdStr(formData, "reference") });
  if (!lue.ok) return { ok: false, error: lue.error };
  const saisie = lue.saisie;

  // ── UNE REMISE DE CAISSE D'AVANCE N'EST PAS UNE DÉPENSE (§118.176) ─────────────────────────
  //
  // Ce qu'elle paie est un CHANGEMENT DE TIROIR : l'argent quitte la banque pour la caisse, et chaque
  // achat fait ensuite sur la caisse s'impute à SON budget. Elle arrive ici sans centre ni bon de remise
  // (voie directe, Finances 22/12/2026) ; payée, elle est écrite par son seul écrivain
  // (`finances/infra/verser-remise.ts`), sans classement, en liquide — qui tient lui-même son verrou
  // (`remiseVersable`) — et attend la confirmation du caissier pour compter dans la caisse. Elle passe AVANT
  // « qui demande ne règle pas » : la remise saisie par les Finances est leur paiement (22/12/2026), et celle
  // restée « en attente du justificatif » d'avant la règle se verse ici comme au panneau de la caisse. Sa propre
  // séparation (la détentrice ne se la verse pas ; qui l'a autorisée au centre ne la règle pas) est tenue par
  // l'écrivain lui-même (`refusVersementRemise`).
  const versementRemise = await verserLaRemise({ orderId: order.id, acteurId: user.id, compteId: fdStr(formData, "treasuryAccountId"), superAdmin: user.role === "SUPER_ADMIN" });
  if (versementRemise) {
    if (!versementRemise.ok) return { ok: false, error: versementRemise.error };
    // La remise sort en LIQUIDE par son seul écrivain ; la date et la référence saisies s'y reportent ensuite.
    if (!versementRemise.dejaVersee && (saisie.reference || !saisie.duJour)) {
      const regle = await prisma.expenseOrder.findUnique({ where: { id: order.id }, select: { transactionId: true } });
      if (regle?.transactionId) {
        await prisma.financeTransaction.update({ where: { id: regle.transactionId }, data: { date: saisie.date, notes: noteDeReference(saisie.reference) } });
        await prisma.expenseOrder.update({ where: { id: order.id }, data: { paidDate: saisie.date } });
      }
    }
    if (order.requestedById && order.requestedById !== user.id && !versementRemise.dejaVersee) {
      await notifyUser({
        userId: order.requestedById, type: "GENERIC", title: "Ordre de dépense réglé",
        body: `${order.reference} — ${order.label}`, link: await lienDuDossierDeLOrdre(order.id),
      });
    }
    revalidatePath("/finances");
    revalidatePath("/finances/paiements-a-faire");
    revalidatePath("/moyens-generaux");
    // LA RALLONGE compte dans la caisse depuis son accord (Direction, 06/12/2026) : son paiement régularise le dossier.
    return {
      ok: true,
      message: versementRemise.dejaVersee ? undefined
        : versementRemise.rallonge
          ? `Payé : ${versementRemise.montant.toLocaleString("fr-FR")} DZD de rallonge pour la caisse d'avance ${versementRemise.departement} — ils y comptaient déjà depuis l'accord : rien à confirmer, le dossier est réglé.`
          : `Payé : ${versementRemise.montant.toLocaleString("fr-FR")} DZD pour la caisse d'avance ${versementRemise.departement} — ils y compteront quand le caissier en aura confirmé la réception.`,
    };
  }

  // QUI DEMANDE OU AUTORISE NE RÈGLE PAS (audit 27/10, ARGENT-06) — réglage du Super Admin, actif par défaut.
  const separation = refusSeparationDesTaches("REGLER", order, user.id, (await getAppSettings()).separationTachesPaiement, user.role === "SUPER_ADMIN");
  if (separation) return { ok: false, error: separation };

  // LE VERROU DU CENTRE DE PAIEMENT — la dernière porte avant que l'argent sorte.
  //
  // C'est ici, et pas dans un écran, que la règle tient : quelle que soit la façon dont on arrive
  // à cet ordre, AUCUN décaissement ne s'exécute sans l'autorisation du centre de paiement — quel
  // que soit son montant. Le message dit POURQUOI — « non autorisé » seul ferait ouvrir un ticket.
  if (!canDisburse(order.centralStatus as CentralStatus)) {
    return { ok: false, error: blockedReason(order.centralStatus as CentralStatus) ?? "Ce paiement n'est pas autorisé." };
  }

  // Facture obligatoire pour les dépenses événementielles : la facture doit être là avant de
  // régler — à l'ordre, au dossier source, au poste, au dossier compagnon ou au registre Legal. La
  // règle vit dans `finance/facture-ordre.ts`, lue aussi par l'écran et par l'intelligence
  // financière (§118.185, audit 360° I6) : trois écritures de la même question divergeaient.
  if (order.requiresInvoice && !(await ordreAFacture({ id: order.id, sourceType: order.sourceType, sourceId: order.sourceId }))) {
    return { ok: false, error: "Facture obligatoire : joignez la facture à l'ordre, à son dossier ou à la fiche d'origine (ou enregistrez-la dans Legal) avant de régler, ou demandez-la au demandeur." };
  }
  // LE JUSTIFICATIF, POUR TOUT AUTRE ORDRE NÉ SOUS LA RÈGLE (24/11/2026) — la nature que la table accepte pour son origine
  // (proforma, état de paie, bon de remise…). Il était là à l'entrée au centre ; s'il a été refusé ou retiré depuis, l'argent
  // ne sort pas sans lui. Les ordres d'avant la règle (`justificatifExige` faux) ne sont pas bloqués rétroactivement.
  if (!order.requiresInvoice && order.justificatifExige && !(await justificatifsDesOrdres([order.id])).get(order.id)?.present) {
    return { ok: false, error: REFUS_REGLEMENT_SANS_JUSTIFICATIF };
  }

  // ── LE BV D'UN DOSSIER RÉGLEMENTAIRE SE RÈGLE AVEC SA QUITTANCE (Direction, 10/2026) ────────
  //
  // « Une fois payé, les Finances uploadent le document et mettent “payé”. » La quittance (bon de
  // versement payé) arrive avec ce geste — champ `quittance` — ou est déjà jointe ; sans elle, le
  // dossier se dirait payé sans la pièce que l'équipe Regulatory doit remettre à l'ANPP. Le fichier
  // se juge ICI, avant toute écriture ; il ne se range qu'une fois le règlement certain de passer.
  const natureBv = natureDeLOrdreBv(order);
  const quittance = natureBv ? formData.get("quittance") : null;
  const fichierQuittance = quittance instanceof File && quittance.size > 0 ? quittance : null;
  if (natureBv) {
    if (fichierQuittance) {
      const err = validateUpload(fichierQuittance.name, fichierQuittance.size, (await getAppSettings()).maxUploadMb);
      if (err) return { ok: false, error: err };
    } else if (!(await ordresBvAvecQuittance([order])).has(order.id)) {
      return { ok: false, error: `Quittance obligatoire : joignez le ${LIBELLE_NATURE_BV[natureBv]} payé (quittance) pour marquer ce paiement « payé » — elle se range sur l'étape « Paiement du ${LIBELLE_NATURE_BV[natureBv]} » du dossier.` };
    }
  }

  // LA PART « RETENUES À LA SOURCE » D'UNE G50 : ces retenues ont déjà consommé la ligne des dépenses qui les ont
  // retenues — elle se règle SANS ligne budgétaire (sinon la même somme compte deux fois), et les marque « reversées ».
  const retenuesReversees = (await retenuesRegleesParLesOrdres([order])).get(order.id) ?? null;

  // ── ON CLASSE AVANT DE PAYER ───────────────────────────────────────────────────────────────
  //
  // Trois chances, dans l'ordre : la catégorie POSÉE SUR L'ORDRE par qui a décidé la dépense (la
  // Direction Marketing pour un poste Ad & Pro — 01/12/2026 : les Finances ne réimputent pas), puis
  // celle CHOISIE ICI pour classer un ordre qui n'en porte aucune, puis l'attribution automatique.
  // Si aucune ne répond, le règlement s'ARRÊTE et demande le classement : une écriture sans
  // budget rejoint les « à imputer », que personne ne reprend jamais, et l'enveloppe affiche
  // l'année suivante une consommation fausse. La règle vit dans `finance/settle-budget.ts`.
  let chosenCategoryId: string | null = fdStr(formData, "budgetCategoryId");
  if (chosenCategoryId) {
    const ok = await prisma.budgetCategoryLine.count({ where: { id: chosenCategoryId } });
    if (ok === 0) chosenCategoryId = null;
  }
  let budgetCategoryId: string | null = order.budgetCategoryId ?? null;
  if (budgetCategoryId) {
    // Sécurité : on ignore une (sous-)catégorie qui n'existe plus.
    const exists = await prisma.budgetCategoryLine.count({ where: { id: budgetCategoryId } });
    if (exists === 0) budgetCategoryId = null;
  }
  // L'ORDRE QUI PAIE UN POSTE AD & PRO IMPUTÉ (audit budget, 08/12/2026) : sans catégorie à lui, il prend celle du poste —
  // celle de son engagé, choisie par la Direction Marketing — et non celle qu'un automatisme ou les Finances devineraient.
  if (!budgetCategoryId) budgetCategoryId = (await budgetsDesPostesDesOrdres([order])).get(order.id) ?? null;
  if (!budgetCategoryId && order.sourceType) {
    // Le module de la SOURCE, lu sur la ligne quand il en dépend — un consultant passé aux RH se
    // paie sur une enveloppe RH (§118.150) ; l'écran des paiements lit la même réponse.
    const sourceModule = order.sourceId ? await moduleDeLEntite(order.sourceType, order.sourceId) : ENTITY_MODULE[order.sourceType];
    if (sourceModule) {
      // Deux chances, dans l'ordre : une catégorie qui déclare le module, puis — c'est la
      // nouveauté qui branche les bordereaux de versement — la première catégorie d'une
      // ENVELOPPE qui couvre ce module. Créer l'enveloppe « Regulatory » et cocher le module
      // suffit désormais : les BV payés s'y imputent sans réglage supplémentaire.
      const [envelopes, categories] = await Promise.all([
        prisma.budgetEnvelope.findMany({
          where: { isActive: true },
          select: { id: true, isActive: true, modules: true, module: true, periodStart: true, periodEnd: true, companyId: true },
        }),
        prisma.budgetCategoryLine.findMany({
          where: { parentId: null, envelope: { isActive: true } },
          select: { id: true, envelopeId: true, module: true, parentId: true, createdAt: true },
        }),
      ]);
      // SA SOCIÉTÉ ET SON EXERCICE (08/12/2026) : jamais l'enveloppe d'une autre société, et celle qui couvre la date
      // du paiement avant celle de l'an prochain déjà ouverte (`ContexteAttribution`).
      budgetCategoryId = pickAutoCategory(sourceModule, envelopes, categories, { societeId: order.companyId, quand: saisie.date });
    }
  }

  // L'EXCEPTION QUI ÉVITE L'IMPASSE : s'il n'existe AUCUNE catégorie où classer, on paie et la
  // dépense reste à imputer. Exiger un choix dans une liste vide ferme une porte à clé sur une
  // pièce vide, et une installation sans enveloppes doit pouvoir régler ses factures.
  // Une avance sur salaire ne se classe pas non plus : trésorerie seulement (`ordreHorsBudget`).
  const gate = retenuesReversees || ordreHorsBudget(order) ? { ok: true, categoryId: null, reason: undefined } : budgetGate({
    chosen: chosenCategoryId,
    onOrder: budgetCategoryId,
    availableCount: await prisma.budgetCategoryLine.count({ where: { envelope: { isActive: true } } }),
  });
  if (!gate.ok) return { ok: false, error: gate.reason ?? "Classez cette dépense dans son budget avant de la régler." };
  budgetCategoryId = gate.categoryId;
  // LA RÉSERVE POUR IMPRÉVUS (24/11/2026) : y imputer un paiement, c'est la consommer — le DG ou le Super Admin seulement.
  if (budgetCategoryId) {
    const refusReserve = refusSurReserve({ cle: (await prisma.budgetCategoryLine.findUnique({ where: { id: budgetCategoryId }, select: { cle: true } }))?.cle, geste: "IMPUTER", user });
    if (refusReserve) return { ok: false, error: refusReserve };
  }

  // LA QUITTANCE DU BV SE RANGE MAINTENANT — sur l'étape « Paiement du BV » du dossier, avant l'écriture :
  // un stockage qui échoue arrête le règlement au lieu de laisser un BV « payé » sans sa pièce.
  if (natureBv && fichierQuittance) {
    try {
      await deposerQuittanceBv(order, fichierQuittance, user.id);
    } catch (e) {
      console.error("[expense] quittance du BV non enregistrée", e);
      return { ok: false, error: "La quittance n'a pas pu être enregistrée : réessayez — rien n'a été réglé." };
    }
  }

  // L'ÉCRITURE PORTE L'ENTITÉ DE L'ORDRE ET LE COMPTE D'OÙ PART L'ARGENT (§118.176). Sans
  // l'entité, un comptable cloisonné sur sa société ne voyait pas ses propres règlements dans le
  // livre ; sans le compte, le solde de chaque compte ne se calcule pas. Le compte CHOISI au
  // règlement (« payé depuis… ») l'emporte, sinon le principal de l'entité de l'ordre.
  // ── UN ORDRE NE SE RÈGLE QU'UNE FOIS, MÊME À DEUX CLICS OU À DEUX COMPTABLES (audit 2026-10-24) ──
  //
  // Le statut était lu en tête, puis l'écriture de trésorerie créée plusieurs `await` plus loin, et
  // l'ordre passé « payé » par son seul id : deux règlements simultanés franchissaient tous deux la
  // lecture et posaient DEUX sorties d'argent pour un seul ordre — le solde bancaire et la
  // consommation du budget comptaient le paiement deux fois.
  //
  // L'ordre se RÉSERVE donc d'abord, et le statut se lit et s'écrit dans la même instruction
  // (§118.151) : seul celui qui fait passer l'ordre de PENDING à PAID — sous l'autorisation du
  // centre lue plus haut, qui ne doit pas avoir bougé entre-temps — écrit la sortie d'argent, dans
  // la MÊME transaction : un échec de l'écriture rend l'ordre à « à régler » au lieu de le laisser
  // payé sans trace. Le perdant de la course ne touche à rien.
  const reference = await nextFinanceRef();
  const compteDuReglement = await compteDeLEcriture({ compteId: fdStr(formData, "treasuryAccountId"), compte: "Banque", societeId: order.companyId });
  const reglement = await prisma.$transaction(async (tx) => {
    // LE MONTANT ET LE BÉNÉFICIAIRE LUS sont dans la condition (audit argent 2026-10-27, ARGENT-04) : une
    // révision À LA BAISSE garde l'autorisation (`statutApresNouveauMontant`) — sans eux, le livre recevait
    // l'ANCIEN montant d'un ordre qui en dit désormais un autre.
    const reserve = await tx.expenseOrder.updateMany({
      where: { id, status: "PENDING", centralStatus: order.centralStatus, amount: order.amount, beneficiary: order.beneficiary },
      data: { status: "PAID", paidById: user.id, paidDate: saisie.date },
    });
    if (reserve.count === 0) return null;
    const ecriture = await tx.financeTransaction.create({
      data: {
        reference, date: saisie.date, direction: "OUT",
        category: order.category, label: order.label, amount: order.amount,
        // Le mode et la référence saisis au panneau « Payer » ; une remise sort en liquide (`finance/verser-remise.ts`).
        method: saisie.mode, notes: noteDeReference(saisie.reference), account: "Banque", counterparty: order.beneficiary,
        status: "SETTLED", budgetCategoryId, createdById: user.id,
        companyId: order.companyId,
        treasuryAccountId: compteDuReglement,
      },
    });
    await tx.expenseOrder.update({ where: { id }, data: { transactionId: ecriture.id } });
    // LA RETENUE À LA SOURCE (24/11/2026) : l'écriture est le NET versé ; la retenue devient « à reverser » sur le mois du
    // paiement et consomme la MÊME ligne budgétaire — la dépense coûte le brut. Même transaction : jamais l'un sans l'autre.
    const retenue = await constaterRetenueAuReglement(tx, { ordreId: id, reference: order.reference, budgetCategoryId, date: saisie.date, acteurId: user.id });
    if (retenuesReversees?.length) await marquerRetenuesReversees({ ids: retenuesReversees, ordreId: id, date: saisie.date }, tx);
    return { ...ecriture, retenue };
  });
  if (!reglement) {
    // Quelqu'un d'autre a réglé (ou annulé, ou le centre a retiré son accord) pendant ce règlement.
    const maintenant = await prisma.expenseOrder.findUnique({ where: { id }, select: { status: true } });
    if (maintenant?.status === "PAID") return { ok: true };
    return { ok: false, error: "Cet ordre a changé pendant le règlement (annulé, montant ou bénéficiaire révisé, ou son autorisation au centre de paiement a bougé) : rechargez la page — rien n'a été réglé." };
  }
  const tx = reglement;

  // LE DOSSIER COMPAGNON SUIT L'ORDRE — il n'a pas de vie propre : il décrit un paiement. Le
  // laisser « chez les Finances » sous un virement fait ce matin ferait relancer un dossier soldé.
  //
  // Les dossiers NATIFS ne sont pas touchés : leur « bon à payer » a été donné par quelqu'un, et
  // récrire `decidedById` avec le nom du comptable qui règle effacerait celui qui a décidé.
  await solderLeDossierCompagnon(id, order.reference, user.id);

  // Mark the originating record as settled.
  if (order.sourceType === "SPONSORING" && order.sourceId) {
    // Seul un accord à montant GLOBAL se solde par un règlement — pas une demande dont les POSTES
    // portent la dépense (pré-validée, ou clôturée par sa validation finale). Écriture
    // CONDITIONNELLE : le statut se lit et s'écrit dans la même instruction (§118.151).
    await prisma.sponsoringRequest.updateMany({
      where: { id: order.sourceId, status: { in: [...STATUTS_SOLDES_PAR_UN_REGLEMENT] as SponsoringStatus[] } },
      data: { status: "PAID" },
    }).catch(sansBloquer("expense-actions.settleExpenseOrder.sponsoringRequest"));
  } else if (order.sourceType === "SALARY_ADVANCE" && order.sourceId) {
    await prisma.salaryAdvance.update({
      where: { id: order.sourceId }, data: { status: "PAID", paidDate: new Date(), transactionId: tx.id },
    }).catch(sansBloquer("expense-actions.settleExpenseOrder.salaryAdvance"));
  } else if (order.sourceType === "ADMIN_REQUEST" && order.sourceId) {
    // UNE DEMANDE TERMINÉE OU ANNULÉE NE REVIENT PAS « EN COURS » parce que son paiement part (lot E5) : la règle
    // de `decideApproval` et de `decideValidation` (§118.187) ne valait pas pour le règlement de l'ordre qu'elles
    // émettent — une demande terminée avant son règlement repassait « en cours », sans que personne l'ait rouverte.
    await prisma.administrativeRequest.updateMany({
      where: { id: order.sourceId, deletedAt: null, status: { notIn: ["DONE", "CANCELLED"] } },
      data: { status: "IN_PROGRESS" },
    }).catch(sansBloquer("expense-actions.settleExpenseOrder.administrativeRequest"));
  } else if (order.sourceType === "LEGAL_DOCUMENT" && order.sourceId) {
    // LA FACTURE D'UN BC DE MATÉRIEL PROMOTIONNEL EST RÉGLÉE : c'est souvent la dernière pièce du dossier — il se clôt
    // seul quand chaque BC est reçu, facturé, payé et visé (maquette validée, 10/2026). Ne lève jamais.
    const promoId = await dossierPromoDeLaFacture(order.sourceId).catch(sansBloquer("expense-actions.settleExpenseOrder.dossierPromoDeLaFacture", null));
    if (promoId && (await cloreLeDossierPromoSiSolde(promoId, user.id))) revalidatePath(`/promo-material/${promoId}`);
  } else if (natureBv && order.sourceId) {
    // LE BV DU DOSSIER EST PAYÉ : l'étape « Paiement du BV » se coche (idempotent), et le niveau de
    // process suit par son seul écrivain. Ne lève jamais : l'argent est parti, l'étape se rattrape.
    await cocherPaiementBv(order, user.id).catch((e) => console.error("[expense] étape « Paiement du BV » non cochée", e));
    revalidatePath(`/regulatory/${order.sourceId}`);
  } else if (order.sourceType === "PAYROLL" && order.sourceId) {
    // LA PAIE EST VIRÉE (§118.176) : le virement garde le FAIT (il survit à la purge de
    // l'historique), et la masse salariale suit. Les salariés seront prévenus par le planificateur.
    await solderVirementPaie(order.sourceId, tx.id, user.id).catch((e) => {
      console.error("[expense] virement de paie non soldé — l'ordre réglé le dit encore", e);
    });
  }

  if (order.requestedById) {
    // Le demandeur va sur SON dossier (la demande qui a émis l'ordre) : la file des Finances n'est
    // pas son écran — la même règle que « Facture demandée » ci-dessous.
    await notifyUser({
      userId: order.requestedById, type: "GENERIC", title: "Ordre de dépense réglé",
      // Un BV de dossier : le demandeur va sur le DOSSIER, où l'étape « Paiement du BV » porte la quittance.
      body: `${order.reference} — ${order.label}`,
      link: natureBv && order.sourceId ? `/regulatory/${order.sourceId}` : await lienDuDossierDeLOrdre(order.id),
    });
  }

  // UN BON DE VERSEMENT RÉGLÉ N'EST PAS UN BON REMIS. Le pharmacien responsable ne peut déclarer
  // aux autorités qu'avec le papier en main : on ramène donc les Finances sur la déclaration,
  // avec le geste qui reste à poser. Sans ce rappel, le dossier attendrait sans que personne ne
  // sache que la balle est de leur côté — le règlement, lui, a bien eu lieu.
  if (order.sourceType === "PAYMENT_REQUEST" && order.sourceId) {
    const req = await prisma.paymentRequest
      .findUnique({ where: { id: order.sourceId }, select: { entityType: true, entityId: true, reference: true } })
      .catch(sansBloquer("expense-actions.settleExpenseOrder.paymentRequest", null));
    if (req?.entityType === "MEDICAL_INFO_DECLARATION" && req.entityId) {
      await notifyRoles(["FINANCE_BUDGET_MANAGER", "SUPER_ADMIN"], {
        type: "ASSIGNMENT",
        title: "Bon de versement réglé — à remettre au bureau du PRIM",
        body: `${req.reference} — c'est la remise, et non le règlement, qui ouvre la déclaration aux autorités.`,
        link: `/information-medicale/${req.entityId}`,
      });
      revalidatePath(`/information-medicale/${req.entityId}`);
    }
  }
  await recordAudit({
    actorId: user.id, action: "VALIDATE", module: "Finances", entityType: "EXPENSE_ORDER",
    entityId: id, summary: `Ordre ${order.reference} réglé — ${order.label}`,
  });
  revalidatePath("/finances");
  revalidatePath("/finances/paiements-a-faire");
  revalidatePath("/sponsoring");
  revalidatePath("/rh");
  revalidatePath("/rh/paie");
  revalidatePath("/moyens-generaux");
  revalidatePath("/mon-espace");
  return tx.retenue ? { ok: true, message: `Payé (net). ${tx.retenue}` } : { ok: true };
}); }

/**
 * VIDER L'HISTORIQUE DES RÈGLEMENTS — réglés et annulés, et eux seuls, RETIRÉS DE L'ÉCRAN.
 *
 * L'écran « Banque & paiements » accumulait sous la file du jour un historique qui ne servait plus
 * qu'à faire défiler. Le Super Admin peut le vider.
 *
 * ── UN MASQUE, JAMAIS UNE SUPPRESSION (audit argent 2026-10-27, ARGENT-01) ─────────────────────
 *
 * Le geste SUPPRIMAIT les ordres (et leurs dossiers compagnons). Or un ordre réglé n'est pas qu'une
 * ligne de file : c'est le FAIT que lisent le payé et l'engagé d'un poste (`depenseDuPoste` — sans
 * son ordre PAYÉ, un poste imputé redevenait « Engagé » : engagé fantôme, et une seconde consommation
 * possible, donc un second paiement), la garde « un BV de cette nature à la fois » (`requestBV`), le
 * virement de paie, la remise de caisse, le fil d'autorisation du centre. On pose donc une date de
 * masquage, que seul l'historique de l'écran lit (`chargerOrdresDesFinances`) ; tout le reste continue
 * de voir l'ordre. Les écritures de trésorerie et le journal d'audit n'ont jamais été touchés.
 *
 * Un ordre EN COURS (à régler, révision demandée) n'est jamais touché : vider l'historique ne doit pas
 * pouvoir faire disparaître un paiement qui attend.
 */
export async function purgeSettledExpenseOrders(): Promise<ActionResult> { return annulable("expense-actions:purgeSettledExpenseOrders", "Masquer les ordres réglés de l'historique", async () => {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN") return { ok: false, error: "Réservé au Super Admin." };

  // PAR TRANCHES NOMMÉES (K10a) : le journal des effets ne détaille un `updateMany` que jusqu'à 500 lignes ; au-delà, le
  // masque ne se défaisait plus. Chaque tranche nomme ses ordres — le geste entier s'annule, quel que soit l'historique.
  const ids = (await prisma.expenseOrder.findMany({ where: { status: { in: ["PAID", "CANCELLED"] }, historiqueMasqueLe: null }, select: { id: true } })).map((o) => o.id);
  const le = new Date();
  const masque = { count: 0 };
  // porte d'écriture : Super Admin seul (relu plus haut), et les identifiants viennent de la requête ci-dessus, jamais du formulaire.
  for (let i = 0; i < ids.length; i += 400) {
    masque.count += (await prisma.expenseOrder.updateMany({ where: { id: { in: ids.slice(i, i + 400) }, historiqueMasqueLe: null }, data: { historiqueMasqueLe: le } })).count;
  }
  if (masque.count === 0) return { ok: false, error: "L'historique est déjà vide." };
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Finances",
    summary: `Historique des règlements vidé — ${masque.count} ordre(s) réglé(s) ou annulé(s) retiré(s) de l'écran. Les ordres, leurs écritures de trésorerie et leurs dossiers sont conservés.`,
  });
  revalidatePath("/finances/paiements-a-faire");
  revalidatePath("/finances");
  return { ok: true, message: `${masque.count} ordre(s) retiré(s) de l'historique. Les ordres et les écritures de trésorerie sont conservés.` };
}); }

/** Le comptable demande la facture au demandeur (dépense événementielle sans facture). */
export async function requestInvoice(formData: FormData): Promise<ActionResult> { return annulable("expense-actions:requestInvoice", "Demander facture", async () => {
  const user = await requireUser();
  if (!userCan(user, "FINANCES_BANQUE", "UPDATE") && !hasGlobalView(user.role)) return { ok: false, error: "Réservé à qui tient Banque & paiements (« Modifier ») — un Super Admin l'accorde dans Administration › Accès." };
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Ordre introuvable." };
  const porte = await ouvrirPourEcrire(user, "EXPENSE_ORDER", id, "UPDATE", { droitDuModule: false });
  if (!porte.ok) return porte;
  const order = await prisma.expenseOrder.findUnique({ where: { id } });
  if (!order) return { ok: false, error: "Ordre introuvable." };

  // ON ENVOIE LE DEMANDEUR LÀ OÙ IL PEUT DÉPOSER — son dossier — et non dans la file du
  // décaissement, qui est l'écran des Finances et que la plupart des demandeurs ne peuvent même
  // pas ouvrir. C'est le dossier qui porte les pièces ; l'y conduire est la moitié du geste.
  const dossier = await lienDuDossierDeLOrdre(order.id);
  if (order.requestedById) {
    await notifyUser({
      userId: order.requestedById, type: "ASSIGNMENT", title: "Facture demandée",
      body: `${order.reference} — ${order.label} : merci de joindre la facture pour règlement.`,
      link: dossier,
    });
  } else {
    await notifyRoles(["DIRECTION", "SUPER_ADMIN"], { type: "ASSIGNMENT", title: "Facture demandée", body: `${order.reference} — ${order.label}`, link: dossier });
  }
  await recordAudit({ actorId: user.id, action: "UPDATE", module: "Finances", entityType: "EXPENSE_ORDER", entityId: id, summary: `Facture demandée — ${order.reference}` });
  revalidatePath("/finances/paiements-a-faire");
  return { ok: true };
}); }

/**
 * REPORTER UN PAIEMENT À UNE DATE — le seul geste, avec le règlement, qui reste aux Finances.
 *
 * ── CE QUI A ÉTÉ RETIRÉ D'ICI, ET POURQUOI ───────────────────────────────────────────────────
 *
 * Trois actions vivaient à cet endroit : `cancelExpenseOrder`, `requestBudgetRevision` et
 * `resolveBudgetRevision`. Toutes les trois défaisaient une décision déjà prise ailleurs : l'ordre
 * arrive au décaissement **autorisé par le centre de paiement**, qui a vu le montant, la file
 * entière et l'engagement pris. Le rouvrir à la caisse, c'est donner le dernier mot à celui qui
 * n'a que la trésorerie sous les yeux — et faire porter à l'écran comptable un arbitrage qui
 * appartient au centre. Elles ont été supprimées, pas seulement masquées : un bouton retiré
 * laisse une porte ouverte à l'assistant et à l'API, et §118-7 interdit qu'une mission soit une
 * porte dérobée vers ce que l'écran refuse.
 *
 * Il ne reste donc que trois états — non payé (défaut), reporté à une date, payé — et le report
 * est une DATE, jamais un statut : il expire seul (`src/modules/finances/domaine/settlement.ts`).
 *
 * Le motif n'est exigé que sur une échéance déclarée FIXE et non négociable. Ce n'est pas un
 * veto : les Finances peuvent devoir décaler, et personne ne peut le leur interdire depuis un
 * formulaire. C'est la trace que le demandeur relira quand il devra expliquer le retard.
 */
export async function deferExpenseOrder(formData: FormData): Promise<ActionResult> { return annulable("expense-actions:deferExpenseOrder", "Reporter un ordre de dépense", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Ordre introuvable." };
  // LA PORTE DE L'ORDRE (audit 27/10, SA-11 / ARGENT-08) : le droit Finances ET la société de l'ordre.
  const porte = await ouvrirPourEcrire(user, "EXPENSE_ORDER", id, "UPDATE");
  if (!porte.ok) return porte;
  const order = await prisma.expenseOrder.findUnique({ where: { id } });
  if (!order) return { ok: false, error: "Ordre introuvable." };
  if (order.status !== "PENDING") return { ok: false, error: "Seul un ordre à régler peut être reporté." };

  const reason = fdStr(formData, "reason");
  const check = checkDeferral({
    order: { status: order.status, deferredUntil: order.deferredUntil },
    until: fdStr(formData, "until"),
    reason,
    deadlineNature: order.deadlineNature,
  });
  if (!check.ok || !check.until) return { ok: false, error: check.reason ?? "Report impossible." };

  await prisma.expenseOrder.update({
    where: { id },
    data: { deferredUntil: check.until, deferredReason: reason, deferredById: user.id, deferredAt: new Date() },
  });

  // LE DEMANDEUR APPREND LE REPORT — c'est lui qui a une échéance en face, et un fournisseur qui
  // rappelle. Le lui cacher jusqu'au jour dit ne retarde pas le problème, il le rend surprenant.
  if (order.requestedById) {
    await notifyUser({
      userId: order.requestedById, type: "GENERIC", title: "Paiement reporté",
      body: `${order.reference} — ${order.label} : reporté au ${check.until.toLocaleDateString("fr-FR")}${reason ? ` — ${reason}` : ""}`,
      link: await lienDuDossierDeLOrdre(order.id),
    });
  }
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Finances", entityType: "EXPENSE_ORDER",
    entityId: id, field: "deferredUntil", newValue: check.until.toISOString(),
    summary: `Ordre ${order.reference} — paiement reporté au ${check.until.toLocaleDateString("fr-FR")}${reason ? ` (${reason})` : ""}`,
  });
  revalidatePath("/finances/paiements-a-faire");
  revalidatePath("/finances");
  revalidatePath("/mon-espace");
  return { ok: true };
}); }

/**
 * LEVER LE REPORT — l'ordre redevient simplement « non payé », l'état par défaut.
 *
 * Ce n'est pas un quatrième geste : c'est le retour au premier des trois états. Sans lui, une
 * date saisie trop loin ne pourrait plus être corrigée qu'en attendant qu'elle arrive.
 */
export async function resumeExpenseOrder(formData: FormData): Promise<ActionResult> { return annulable("expense-actions:resumeExpenseOrder", "Lever le report d'un ordre de dépense", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Ordre introuvable." };
  // LA PORTE DE L'ORDRE (audit 27/10, SA-11 / ARGENT-08) : le droit Finances ET la société de l'ordre.
  const porte = await ouvrirPourEcrire(user, "EXPENSE_ORDER", id, "UPDATE");
  if (!porte.ok) return porte;
  const order = await prisma.expenseOrder.findUnique({ where: { id } });
  if (!order) return { ok: false, error: "Ordre introuvable." };
  if (!order.deferredUntil) return { ok: false, error: "Ce paiement n'est pas reporté." };

  await prisma.expenseOrder.update({
    where: { id },
    data: { deferredUntil: null, deferredReason: null, deferredById: null, deferredAt: null },
  });
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Finances", entityType: "EXPENSE_ORDER",
    entityId: id, field: "deferredUntil", newValue: "", summary: `Ordre ${order.reference} — report levé, paiement de nouveau dû`,
  });
  revalidatePath("/finances/paiements-a-faire");
  revalidatePath("/finances");
  return { ok: true };
}); }
