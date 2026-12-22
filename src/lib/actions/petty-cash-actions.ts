"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import type { UserRole } from "@prisma/client";
import { hasGlobalView, getAccess, rolesWithModule, anyRoleFilter, PERMISSIONS } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { notifyRoles, notifyUser } from "@/lib/notify";
import { lienRemiseCaisse, lienRallongeCaisse, lienCaisseAvance, lienSoldeCaisse } from "@/lib/chemins/moyens-generaux";
import { canAllot, peutVerserLesRemises } from "@/lib/general-means/droits-caisse";
import { ouvrirPourEcrire } from "@/lib/queries/porte-ecriture";
import { lienOrdreAPayer } from "@/lib/chemins/finances";
import { cheminRapportSolde, dzd, jourDuRapport, totauxDuSolde } from "@/lib/general-means/rapport-solde";
import { deposerPieceDeModule } from "@/lib/storage";
import { validateAttachments } from "@/lib/attach-files";
import { normalizeAmount, normalizeYear } from "@/lib/department-budget";
import {
  currentPeriod, periodLabel, normalizeRechargeDay, nextRechargeDate, grantedTopUpAmount,
} from "@/lib/petty-cash";
import { continuousCash, canSpendFromFund } from "@/lib/general-means/continuous-cash";
import { openRemittances, refusHorsServiceMoyensGeneraux, serviceDesMoyensGeneraux } from "@/lib/queries/general-means";
import { toNumber } from "@/lib/utils";
import { createExpenseOrder, verserLaRemise } from "@/modules/finances/api";
import { ordreDeRemise, estUneRallonge, refusDemarrageParLaDetentrice, REFUS_REMISE_RESERVEE } from "@/lib/general-means/remettre";
import { etatRemise, refusConfirmationRemise } from "@/lib/general-means/remise-centre";
import { fdStr, fdNum, fdCase, type ActionResult } from "@/lib/actions/types";
import { refusAnnulationRallonge } from "@/lib/annulations/regles";
import { readReceipt, saveReceiptLines, finaliserNatures } from "@/lib/general-means/expense-lines";
import { allowedGeneralMeansCategoryIds, keepAllowedCategory } from "@/lib/general-means/budget-targets";
import { societeDuDepartement } from "@/lib/general-means/natures-store";
import { sansBloquer } from "@/lib/journal";
import { annulable } from "@/lib/effets/ecran";

const PATH = "/moyens-generaux";

/** Le fichier joint sous ce nom — `null` quand le champ est vide (un navigateur envoie un fichier vide). */
const fichierJoint = (fd: FormData, nom: string): File | null => {
  const f = fd.get(nom);
  return f instanceof File && f.size > 0 ? f : null;
};

/**
 * CAISSE D'AVANCE — actions serveur.
 *
 * Trois gestes, trois responsabilités : l'administration REMET la somme, la détentrice
 * CONFIRME l'avoir reçue, puis DÉPENSE — chaque fois avec le justificatif. Séparer la remise
 * de la confirmation n'est pas de la bureaucratie : c'est la seule façon de savoir si l'argent
 * a réellement changé de mains, et donc de distinguer « décidé » de « détenu ».
 */

/**
 * QUI TRANCHE UNE RALLONGE — et donc QUI EN EST PRÉVENU (audit Assistante de direction, 10/2026).
 *
 * La demande de rallonge notifiait la Direction et le Super Admin, alors que c'est `canAllot` qui
 * tranche (`decidePettyCashTopUp`) : les RH et les Budgets, qui avaient le bouton, n'étaient pas
 * prévenus, et la Direction l'était d'une décision qu'elle n'avait pas à prendre. Les destinataires
 * sont désormais LUS PAR LA MÊME GARDE, sur l'accès effectif de chacun (rôle, autre rôle, console) :
 * les candidats sont les comptes actifs dont le rôle — ou une ligne de la console — peut ouvrir
 * l'un des droits de `canAllot`, puis chacun passe la garde elle-même.
 */
async function quiTrancheLesRallonges(): Promise<string[]> {
  const roles = [...new Set<UserRole>([
    ...(Object.keys(PERMISSIONS) as UserRole[]).filter((r) => hasGlobalView(r)),
    ...rolesWithModule("RH", "UPDATE"), ...rolesWithModule("BUDGETS", "UPDATE"), ...rolesWithModule("BUDGETS", "VALIDATE"),
  ])];
  const [parRole, parConsole] = await Promise.all([
    prisma.user.findMany({ where: { isActive: true, ...anyRoleFilter(roles) }, select: { id: true, role: true, secondaryRole: true } }),
    prisma.userAccess.findMany({
      where: { user: { isActive: true }, OR: [{ module: "RH", canUpdate: true }, { module: "BUDGETS", OR: [{ canUpdate: true }, { canValidate: true }] }] },
      select: { user: { select: { id: true, role: true, secondaryRole: true } } },
    }),
  ]);
  const candidats = new Map<string, { id: string; role: UserRole; secondaryRole: UserRole | null }>();
  for (const u of [...parRole, ...parConsole.map((a) => a.user)]) candidats.set(u.id, u);
  const ids: string[] = [];
  for (const u of candidats.values()) {
    if (canAllot({ id: u.id, role: u.role, secondaryRole: u.secondaryRole, access: await getAccess(u.id, u.role) })) ids.push(u.id);
  }
  return ids;
}

/** Prévient ceux qui tranchent les rallonges (`quiTrancheLesRallonges`) — jamais en faisant échouer le geste. */
async function prevenirQuiTranche(input: { type: "VALIDATION_REQUIRED" | "GENERIC"; title: string; body: string; link: string }, sauf?: string): Promise<void> {
  try {
    const ids = await quiTrancheLesRallonges();
    await Promise.all(ids.filter((id) => id !== sauf).map((userId) => notifyUser({ ...input, userId })));
  } catch (e) {
    console.error("[petty-cash] destinataires de la rallonge non prévenus", e);
  }
}

/**
 * VERSER LA REMISE AUSSITÔT (Finances, 22/12/2026) — par l'écrivain même du bouton « Payer » (`verserLaRemise`), derrière la
 * porte de l'ordre (`ouvrirPourEcrire` : le droit Banque & paiements ET la société de l'ordre). Rend le versement, ou le
 * refus à dire ; jamais ne lève. Un seul chemin pour la remise saisie par les Finances, la rallonge qu'elles accordent et
 * « Verser maintenant » : ce que fait un paiement ordinaire (ordre réglé, écriture, audit, avis à la détentrice), une fois.
 */
async function verserAussitot(user: Awaited<ReturnType<typeof requireUser>>, orderId: string): Promise<{ ok: true; dejaVersee: boolean } | { ok: false; error: string }> {
  try {
    const porte = await ouvrirPourEcrire(user, "EXPENSE_ORDER", orderId, "UPDATE");
    if (!porte.ok) return porte;
    const v = await verserLaRemise({ orderId, acteurId: user.id, superAdmin: user.role === "SUPER_ADMIN" });
    if (!v) return { ok: false, error: "Cet ordre ne porte pas de remise de caisse d'avance." };
    if (!v.ok) return v;
    revalidatePath("/finances");
    return { ok: true, dejaVersee: v.dejaVersee };
  } catch (e) {
    console.error("[petty-cash] versement immédiat non fait", e);
    return { ok: false, error: "le versement a échoué" };
  }
}

/** Les Finances apprennent qu'une remise les attend dans « Paiements à faire » — jamais en faisant échouer le geste. */
async function prevenirLesFinances(ordre: { id: string; reference: string }, montant: number, departement: string): Promise<void> {
  await notifyRoles(["FINANCE_BUDGET_MANAGER"], {
    type: "VALIDATION_REQUIRED", title: "Remise de caisse d'avance à payer",
    body: `${ordre.reference} — ${montant.toLocaleString("fr-FR")} DZD pour la caisse ${departement}, sans centre de paiement ni bon de remise : à verser depuis « Paiements à faire ».`,
    link: lienOrdreAPayer(ordre.id),
  }).catch(sansBloquer("petty-cash-actions.prevenirLesFinances"));
}

/**
 * REMETTRE UNE SOMME — et c'est tout ce que ça fait.
 *
 * Chaque remise est une LIGNE, avec sa date, sa période, son montant et sa confirmation de
 * réception. Elle s'ajoute au fond ; elle ne clôt pas la précédente et n'ouvre pas un « nouveau
 * mois ». Auparavant, remettre une somme en septembre fusionnait avec la caisse de septembre si
 * elle existait, et faisait sortir de l'écran celle d'août — dont l'argent était pourtant
 * toujours dans le tiroir. On ne peut pas répondre à « qu'a-t-on remis, et quand ? » avec une
 * somme qui s'incrémente : la question a besoin des lignes.
 */
export async function allotPettyCash(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:allotPettyCash", "Remettre une caisse d'avance", async () => {
  const user = await requireUser();
  const departmentId = fdStr(formData, "departmentId");
  if (!departmentId) return { ok: false, error: canAllot(user) ? "Département non précisé." : REFUS_REMISE_RESERVEE };
  // LA DÉTENTRICE DÉMARRE SA CAISSE (Super Admin, 07/12/2026) — l'administration remet comme avant ; la personne que le
  // réglage mensuel désigne démarre la caisse suivante POUR ELLE-MÊME, l'ancienne soldée, au plus le montant mensuel. Sa
  // remise suit la voie directe (Finances, 22/12/2026) : les Finances la paient, puis elle en confirme la réception.
  const parLaDetentrice = !canAllot(user);
  if (parLaDetentrice) {
    const reglage = await prisma.pettyCashPlan.findUnique({ where: { departmentId }, select: { holderId: true, isActive: true, monthlyAmount: true } });
    const lu = normalizeAmount(fdStr(formData, "amount"));
    const refus = refusDemarrageParLaDetentrice({
      userId: user.id,
      plan: reglage ? { holderId: reglage.holderId, isActive: reglage.isActive, monthlyAmount: toNumber(reglage.monthlyAmount) } : null,
      remisesOuvertes: (await openRemittances(departmentId)).length,
      montant: typeof lu === "number" ? lu : 0,
    });
    if (refus) return { ok: false, error: refus };
  }
  // Elle démarre SA caisse : la remise est à son nom, quoi que dise le formulaire.
  const holderId = parLaDetentrice ? user.id : fdStr(formData, "holderId");
  const period = fdStr(formData, "period") || currentPeriod();
  const amount = normalizeAmount(fdStr(formData, "amount"));
  if (typeof amount !== "number") return { ok: false, error: amount.error };
  if (amount <= 0) return { ok: false, error: "Indiquez la somme remise." };

  const department = await prisma.department.findUnique({ where: { id: departmentId }, select: { name: true, companyId: true } });
  if (!department) return { ok: false, error: "Département introuvable." };
  // LA CAISSE DES MOYENS GÉNÉRAUX, ET ELLE SEULE (Super Admin, 24/11/2026).
  const horsService = await refusHorsServiceMoyensGeneraux(departmentId);
  if (horsService) return { ok: false, error: horsService };

  // À QUI ? La personne nommée sur le formulaire ; à défaut celle qui détient déjà le fond, à
  // défaut celle que les RH ont désignée dans le réglage mensuel. Sans ce repli, une rallonge
  // exigerait de redésigner à chaque fois quelqu'un qui n'a pas changé.
  const ouvertes = await openRemittances(departmentId);
  const plan = await prisma.pettyCashPlan.findUnique({ where: { departmentId }, select: { holderId: true } });
  const holder = holderId || ouvertes.find((r) => r.holderId)?.holderId || plan?.holderId || "";
  if (!holder) return { ok: false, error: "Indiquez à qui la somme est remise." };

  // LE NOM DE LA DÉTENTRICE figure sur l'écriture : « Caisse d'avance — Logistique » sans dire à
  // qui la somme a été remise oblige à rouvrir le module pour lire une ligne de banque.
  const holderName = (await prisma.user.findUnique({ where: { id: holder }, select: { name: true } }))?.name ?? null;

  const premiere = ouvertes.length === 0;

  // ── LA VOIE DIRECTE (Finances, 22/12/2026) ─────────────────────────────────────────────────
  //
  // Ni centre de paiement, ni bon de remise exigé : la remise naît avec son ORDRE DE DÉPENSE, payable. Saisie par
  // quelqu'un qui tient « Payer » (Banque & paiements — `peutVerserLesRemises`), elle est VERSÉE dans le même geste, par
  // l'écrivain même du bouton « Payer » (`verserLaRemise`) : l'ordre passe réglé, l'écriture de trésorerie se pose, la
  // détentrice est prévenue de confirmer la réception. Sinon (les RH, l'administration, la détentrice qui démarre sa
  // caisse), l'ordre arrive DIRECTEMENT dans « Paiements à faire » des Finances. Dans les deux cas, la remise compte dans la
  // caisse quand la détentrice confirme l'avoir reçue — ce geste-là ne change pas. Le bon joint reste une pièce de l'ordre.
  //
  // L'ordre porte l'entité du DÉPARTEMENT : c'est elle qui engage la dépense, pas celle de la personne qui clique.
  const verseeAussitot = peutVerserLesRemises(user);
  const remise = await prisma.pettyCashAllotment.create({
    data: { departmentId, period, amount, holderId: holder, note: fdStr(formData, "note"), createdById: user.id },
    select: { id: true },
  });
  let ordre: { id: string; reference: string; centralStatus: string };
  try {
    ordre = await createExpenseOrder(ordreDeRemise({
      departement: department, periode: periodLabel(period), amount, holderName, createdById: user.id, nature: "REMISE",
      bonDeRemise: fichierJoint(formData, "bonDeRemise"), verseeAussitot,
    }));
  } catch (e) {
    // RIEN N'EST PARTI : une remise sans ordre ne serait ni payable ni confirmable.
    await prisma.pettyCashAllotment.delete({ where: { id: remise.id } }).catch(sansBloquer("petty-cash-actions.allotPettyCash.pettyCashAllotment"));
    console.error("[petty-cash] ordre de la remise non créé", e);
    return { ok: false, error: "La remise n'a pas pu être enregistrée — rien n'est parti, réessayez." };
  }
  await prisma.pettyCashAllotment.update({ where: { id: remise.id }, data: { expenseOrderId: ordre.id } });
  // VERSÉE AUSSITÔT — ou, si le versement n'a pas pu se faire (société hors de portée, ordre bougé), l'ordre reste à payer
  // dans « Paiements à faire » : la phrase le dit, rien n'est perdu.
  const versement = verseeAussitot ? await verserAussitot(user, ordre.id) : null;
  const versee = versement?.ok === true;

  await recordAudit({
    actorId: user.id, action: "CREATE", module: "Budgets",
    entityType: "BUDGET", entityId: departmentId,
    summary: `Caisse d'avance — ${department.name} : ${premiere ? "" : "nouvelle "}remise de ${amount} DZD (${periodLabel(period)}) ${versee ? "versée aussitôt par les Finances, à confirmer par la détentrice" : "envoyée aux Finances (Paiements à faire), sans centre de paiement"} (${ordre.reference})`,
  });
  // VERSÉE : la détentrice est prévenue par le versement lui-même (« versés par … le … — confirmez la réception »).
  // À PAYER : elle apprend ce qui l'attend — elle sera prévenue une seconde fois au versement, et confirmera alors.
  if (!versee) {
    await notifyUser({
      userId: holder, type: "GENERIC",
      title: premiere ? "Caisse d'avance annoncée" : "Nouvelle remise en caisse d'avance annoncée",
      body: `${amount.toLocaleString("fr-FR")} DZD annoncés le ${new Date().toLocaleDateString("fr-FR")}, à payer par les Finances — une fois versés, vous confirmerez leur réception : ils compteront alors dans la caisse.`,
      link: lienRemiseCaisse(remise.id),
    });
  }
  // LE VERSEMENT IMMÉDIAT N'A PAS PU SE FAIRE : l'ordre n'avait pas été annoncé aux Finances (elles devaient le verser dans
  // le geste) — il l'est maintenant, pour qu'il ne dorme pas dans leur file.
  if (versement && !versement.ok) await prevenirLesFinances(ordre, amount, department.name);
  revalidatePath(PATH);
  revalidatePath("/finances/paiements-a-faire");
  if (versee) {
    return { ok: true, message: `Remise de ${amount.toLocaleString("fr-FR")} DZD versée (${ordre.reference})${holderName ? ` à ${holderName}` : ""} : elle comptera dans la caisse dès que la réception en est confirmée.` };
  }
  const pourquoi = versement && !versement.ok ? ` — le versement immédiat n'a pas pu se faire (${versement.error})` : "";
  return { ok: true, message: `Remise de ${amount.toLocaleString("fr-FR")} DZD enregistrée (${ordre.reference}), à payer par les Finances dans « Paiements à faire »${pourquoi} ; versée, elle comptera dans la caisse dès que la réception en est confirmée.` };
}); }

/**
 * CONFIRMER LA RÉCEPTION — par le caissier (la personne à qui la remise est faite), et par lui seul.
 *
 * C'est CE geste qui fait compter la somme dans la caisse (Super Admin, 24/11/2026) : payée par les
 * Finances, une remise reste « à confirmer » et hors du solde. Afficher un fonds qu'on n'a pas encore
 * en main conduit à engager des dépenses qu'on ne peut pas payer.
 *
 * La RALLONGE, elle, compte dès son accord (Direction, 06/12/2026) : elle n'a pas de réception à confirmer,
 * et le refus le dit (`refusConfirmationRemise`).
 */
export async function confirmPettyCashReceipt(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:confirmPettyCashReceipt", "Confirmer la réception d'une caisse", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Caisse non précisée." };
  const cash = await prisma.pettyCashAllotment.findUnique({
    where: { id },
    include: {
      department: { select: { name: true, id: true } },
      expenseOrder: { select: { status: true, centralStatus: true, label: true } },
    },
  });
  if (!cash) return { ok: false, error: "Caisse introuvable." };
  if (cash.holderId !== user.id && !hasGlobalView(user)) {
    return { ok: false, error: "Seule la personne à qui la somme a été remise confirme sa réception." };
  }
  // ON NE CONFIRME PAS AVOIR REÇU CE QUI N'EST PAS PARTI (§118.176) : tant que les Finances ne l'ont
  // pas versée (voie directe, 22/12/2026 — ou, d'avant elle, autorisée au centre), il n'y a rien à recevoir. Une
  // remise d'avant la règle (sans ordre) se confirme comme avant. Une rallonge comptée, jamais :
  // elle est dans la caisse depuis son accord (Direction, 06/12/2026).
  const refusAttente = refusConfirmationRemise(etatRemise({
    aUnOrdre: Boolean(cash.expenseOrderId), ordre: cash.expenseOrder, transactionId: cash.transactionId,
  }), estUneRallonge(cash.expenseOrder));
  if (cash.status !== "ALLOTTED") return { ok: false, error: "Cette réception est déjà confirmée." };
  if (refusAttente) return { ok: false, error: refusAttente };

  // SUR L'ÉTAT LU (audit 27/10, reste de DONNEES-06) : une remise soldée entre la lecture et cette écriture ne repasse
  // pas « reçue » — la confirmation réécrivait RECEIVED par-dessus CLOSED et la remise revenait dans le fond.
  const recue = await prisma.pettyCashAllotment.updateMany({
    where: { id, status: "ALLOTTED" },
    data: { status: "RECEIVED", receivedAt: new Date() },
  });
  if (recue.count === 0) return { ok: false, error: "Cette remise vient de changer (confirmée ou soldée) : rouvrez la caisse." };
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Budgets", entityType: "BUDGET", entityId: cash.department.id,
    summary: `Remise en caisse d'avance reçue — ${toNumber(cash.amount)} DZD (${periodLabel(cash.period)})`,
  });
  revalidatePath(PATH);
  return { ok: true, message: `Réception confirmée : ${toNumber(cash.amount).toLocaleString("fr-FR")} DZD comptent désormais dans la caisse.` };
}); }

/**
 * VERSER MAINTENANT (Finances, 22/12/2026) — la remise (ou la rallonge) qui attend son paiement, versée depuis la caisse
 * par quelqu'un qui tient « Payer » (Banque & paiements). C'est la règle nouvelle appliquée aux remises restées bloquées
 * « sans bon de remise » avant elle, et à celles qu'un autre (les RH) a saisies : le MÊME versement que la remise saisie
 * par les Finances (`verserAussitot` → `verserLaRemise`), écrit une fois. Une seconde fois, il est refusé en le disant ;
 * annulé (journal des gestes), le paiement se compense comme tout paiement d'ordre. Une remise d'une caisse SOLDÉE se
 * verse aussi : c'est son dossier qui se règle — le solde arrêté ne bouge pas.
 */
export async function verserRemiseMaintenant(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:verserRemiseMaintenant", "Verser une remise de caisse d'avance", async () => {
  const user = await requireUser();
  if (!peutVerserLesRemises(user)) {
    return { ok: false, error: "Verser une remise est réservé à qui tient « Payer » (Banque & paiements) — elle attend les Finances dans « Paiements à faire »." };
  }
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Remise non précisée." };
  const cash = await prisma.pettyCashAllotment.findUnique({
    where: { id },
    select: { expenseOrderId: true, amount: true, holder: { select: { name: true } }, expenseOrder: { select: { status: true, reference: true, label: true } } },
  });
  if (!cash) return { ok: false, error: "Remise introuvable." };
  if (!cash.expenseOrderId || !cash.expenseOrder) return { ok: false, error: "Cette remise n'a pas d'ordre de paiement : elle est d'avant le circuit, rien à verser." };
  if (cash.expenseOrder.status === "PAID") return { ok: false, error: `Cette remise est déjà versée (${cash.expenseOrder.reference}).` };
  if (cash.expenseOrder.status !== "PENDING") return { ok: false, error: "Le paiement de cette remise a été annulé : rien à verser." };
  const v = await verserAussitot(user, cash.expenseOrderId);
  if (!v.ok) return { ok: false, error: v.error };
  if (v.dejaVersee) return { ok: false, error: `Cette remise vient d'être versée (${cash.expenseOrder.reference}).` };
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Budgets",
    entityType: "BUDGET", entityId: id,
    summary: `Caisse d'avance — « Verser maintenant » : ${toNumber(cash.amount)} DZD versés (${cash.expenseOrder.reference}), sans centre ni bon de remise`,
  });
  revalidatePath(PATH);
  revalidatePath("/finances/paiements-a-faire");
  const montant = `${toNumber(cash.amount).toLocaleString("fr-FR")} DZD`;
  return {
    ok: true,
    message: estUneRallonge(cash.expenseOrder)
      ? `Rallonge de ${montant} versée (${cash.expenseOrder.reference}) : elle comptait déjà dans la caisse — le dossier est réglé.`
      : `Remise de ${montant} versée (${cash.expenseOrder.reference})${cash.holder?.name ? ` à ${cash.holder.name}` : ""} : elle comptera dans la caisse dès que la réception en est confirmée.`,
  };
}); }

/**
 * SOLDER LA CAISSE — le fond ENTIER, jamais une remise isolée.
 *
 * Solder, c'est arrêter les comptes : on rend le reliquat, on classe les tickets, on repart de
 * zéro. Ne solder qu'une remise retirerait son montant du fond en y laissant les dépenses
 * imputées sur les autres — un solde qui s'effondre sans qu'une seule dépense n'ait été faite.
 * Il n'y a qu'une caisse : on la solde d'un bloc.
 *
 * LE SOLDE LAISSE SA FICHE ET SON RAPPORT (Super Admin, 07/12/2026 : « je veux un rapport récapitulatif en PDF montrant
 * tous les détails, tous les bons et tout — le financier le voit aussi »). La fiche `PettyCashSolde` naît dans la même
 * transaction que la clôture, sous le même verrou : elle nomme les remises arrêtées ensemble et fige les totaux du fond.
 * L'action rend son identifiant (le lien du rapport s'en déduit) ; les Finances et la détentrice sont prévenues.
 */
export async function closePettyCash(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:closePettyCash", "Clôturer une caisse d'avance", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Caisse non précisée." };
  const cash = await prisma.pettyCashAllotment.findUnique({ where: { id }, select: { departmentId: true, department: { select: { name: true } } } });
  if (!cash) return { ok: false, error: "Caisse introuvable." };

  const toutes = await openRemittances(cash.departmentId);
  if (toutes.length === 0) return { ok: false, error: "Cette caisse est déjà soldée." };
  if (!toutes.some((r) => r.holderId === user.id) && !canAllot(user)) return { ok: false, error: "Non autorisé." };
  // UNE REMISE QUI ATTEND SON VERSEMENT NE SE SOLDE PAS AVEC LE FOND (§118.176) : elle n'y est pas
  // encore. La solder ferait verser par les Finances une remise close, que personne ne pourrait
  // plus recevoir — l'argent sortirait de la banque vers une caisse fermée.
  const ouvertes = toutes.filter((r) => !r.enAttenteDuCentre);
  if (ouvertes.length === 0) {
    return { ok: false, error: "Rien à solder : la seule remise en cours attend encore son versement par les Finances." };
  }

  // SOLDER SOUS LE VERROU DE LA CAISSE (audit 27/10, reste de DONNEES-06) : la clôture lisait le fond puis écrivait
  // sans verrou ni condition — une dépense saisie au même instant tombait sur une remise close, et deux clôtures
  // simultanées journalisaient deux soldes. Le département se verrouille (comme pour une dépense), le fond se relit
  // dessous, et seules les remises encore ouvertes se closent ; une seconde clôture trouve la caisse déjà soldée.
  const solde = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Department" WHERE id = ${cash.departmentId} FOR UPDATE`;
    const encore = (await openRemittances(cash.departmentId, tx)).filter((r) => !r.enAttenteDuCentre);
    if (encore.length === 0) return null;
    // LA FICHE DU SOLDE, avec les totaux du fond LU SOUS LE VERROU (`totauxDuSolde`, le calcul de l'écran) — puis les
    // remises qu'elle arrête la désignent. Une seconde clôture simultanée ne trouve plus rien d'ouvert : aucune fiche vide.
    const fiche = await tx.pettyCashSolde.create({
      data: { departmentId: cash.departmentId, closedById: user.id, ...totauxDuSolde(encore) },
      select: { id: true, closedAt: true },
    });
    await tx.pettyCashAllotment.updateMany({
      where: { id: { in: encore.map((r) => r.id) }, status: { not: "CLOSED" } },
      data: { status: "CLOSED", soldeId: fiche.id },
    });
    return { remises: encore, fiche };
  });
  if (!solde) return { ok: false, error: "Cette caisse est déjà soldée." };
  const fund = continuousCash(solde.remises);
  const rapport = cheminRapportSolde(solde.fiche.id);
  const nb = solde.remises.length;
  const phrase = `${nb} remise${nb > 1 ? "s" : ""}, ${dzd(fund.remitted)} remis, ${dzd(fund.spent)} dépensés, reliquat ${dzd(fund.remaining)}`;

  // LES FINANCES LE VOIENT AUSSI (Super Admin, 07/12/2026) — par le rôle que le circuit de paiement prévient pour elles
  // (`prevenirQuiALaMain`), puis la détentrice des remises soldées quand ce n'est pas elle qui solde. Le lien mène à la
  // ligne du solde dans l'historique des remises, qui porte le rapport (PDF). Jamais en faisant échouer le solde.
  const avis = {
    type: "GENERIC" as const,
    title: "Caisse d'avance soldée — rapport récapitulatif",
    body: `${cash.department.name} : soldée le ${jourDuRapport(solde.fiche.closedAt.toISOString())} par ${user.name} — ${phrase}. Le rapport récapitulatif (PDF, avec tous les bons) est sur la ligne du solde, dans l'historique des remises.`,
    link: lienSoldeCaisse(solde.fiche.id),
  };
  let finances: string[] = [];
  let detentrices: string[] = [];
  try {
    finances = await notifyRoles(["FINANCE_BUDGET_MANAGER"], avis);
    detentrices = [...new Set(solde.remises.map((r) => r.holderId).filter((h): h is string => Boolean(h)))]
      .filter((h) => h !== user.id && !finances.includes(h));
    for (const userId of detentrices) await notifyUser({ ...avis, userId });
  } catch (e) {
    console.error("[petty-cash] solde : Finances et détentrice non prévenues", e);
  }

  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Budgets", entityType: "BUDGET", entityId: cash.departmentId,
    summary: `Caisse d'avance soldée — ${nb} remise(s), ${fund.remitted} DZD remis, ${fund.spent} DZD dépensés, reliquat ${fund.remaining} DZD — rapport récapitulatif ${rapport} ; prévenus : ${finances.length} aux Finances, ${detentrices.length} détentrice(s)`,
  });
  revalidatePath(PATH);
  return {
    ok: true, id: solde.fiche.id,
    message: `Caisse soldée : ${phrase}. Le rapport récapitulatif est prêt${finances.length > 0 ? " — les Finances en sont prévenues" : ""}.`,
  };
}); }

/**
 * DÉPENSER SUR LA CAISSE — avec justificatif scanné, sans exception.
 *
 * La dépense est déduite du fond ET imputée au budget des moyens généraux : c'est le même
 * argent vu de deux endroits (ce qu'on avait le droit de dépenser, ce qu'on avait en main).
 * L'écrire deux fois séparément, c'était garantir deux totaux différents.
 */
export async function spendFromPettyCash(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:spendFromPettyCash", "Dépenser sur une caisse d'avance", async () => {
  const user = await requireUser();
  const cashId = fdStr(formData, "cashId");
  if (!cashId) return { ok: false, error: "Caisse non précisée." };

  const cash = await prisma.pettyCashAllotment.findUnique({
    where: { id: cashId },
    select: { id: true, departmentId: true, period: true },
  });
  if (!cash) return { ok: false, error: "Caisse introuvable." };

  // LE FOND DÉCIDE, PAS LA REMISE. Trois remises de 20 000 paient un achat de 55 000 : c'est le
  // même tiroir. Comparer au montant d'une seule remise refusait la dépense au motif que
  // « septembre ne la couvre pas », alors que l'argent était là.
  const ouvertes = await openRemittances(cash.departmentId);
  if (!ouvertes.some((r) => r.holderId === user.id) && !hasGlobalView(user)) {
    return { ok: false, error: "Seule la personne qui détient la caisse y impute des dépenses." };
  }

  // LE TICKET FAIT LA DÉPENSE. Les articles achetés (catalogue ou saisie libre) donnent le
  // montant : un total saisi à côté du détail finirait par ne plus lui correspondre, et c'est
  // le budget qui deviendrait faux. À défaut de lignes — ancien formulaire, saisie rapide —
  // on retombe sur le couple libellé + montant.
  const rawLines = formData.get("lines");
  // Les natures se rangent dans le budget de l'Administration de la SOCIÉTÉ du département (24/11/2026).
  const societe = await societeDuDepartement(cash.departmentId);
  const read = await readReceipt(rawLines, fdStr(formData, "label"), societe);
  if ("error" in read && rawLines) return { ok: false, error: read.error };
  const ticket = "error" in read ? null : read;

  const label = ticket ? ticket.label : fdStr(formData, "label");
  if (!label) return { ok: false, error: "Indiquez ce qui a été acheté." };
  const amount = ticket ? ticket.total : normalizeAmount(fdStr(formData, "amount"));
  if (typeof amount !== "number") return { ok: false, error: amount.error };

  const fund = continuousCash(ouvertes);
  const allowed = canSpendFromFund(fund, amount);
  if (!allowed.ok) return { ok: false, error: allowed.reason ?? "Dépense impossible." };
  // La dépense s'inscrit sur la remise EN MAIN la plus récente : le fond est un, mais chaque
  // sortie doit rester rattachée à une remise pour que l'historique se lise.
  const imputeSur = fund.currentId ?? cash.id;

  const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length === 0) {
    return { ok: false, error: "Scannez la facture ou le bon de paiement : une dépense sans pièce n'est qu'une affirmation." };
  }
  // LA PIÈCE SE JUGE AVANT LA DÉPENSE — le même défaut que `addDepartmentExpense`, par sa seconde
  // porte. Contrôlé après la création, un fichier refusé laissait la dépense en base sans pièce
  // ni audit : sortie du fond et imputée au budget, sans rien qui la justifie, et chaque nouvel
  // essai en ajoutait une. Même règle que toutes les pièces jointes (`validateAttachments`).
  const pieceRefusee = await validateAttachments(files);
  if (pieceRefusee !== null) return { ok: false, error: pieceRefusee };

  const year = normalizeYear(fdStr(formData, "year"));
  // Un achat payé en liquide se classe dans le budget comme les autres : c'est la même dépense,
  // seul le moyen de paiement diffère. La case est revérifiée côté serveur.
  const budgetCategoryId = keepAllowedCategory(fdStr(formData, "budgetCategoryId"), await allowedGeneralMeansCategoryIds(societe));
  // La nature de chaque article se règle AVANT le verrou : l'appel à l'IA ne doit pas tenir la caisse fermée.
  const lignes = ticket
    ? await finaliserNatures(ticket.lines, { userId: user.id, objet: fdStr(formData, "label"), classer: !budgetCategoryId, companyId: societe })
    : [];

  // ── LA DÉPENSE EST ATOMIQUE (audit Assistante de direction, 10/2026) ──────────────────────
  //
  // Le contrôle du fond ci-dessus lit le solde, puis la dépense s'écrivait : deux achats envoyés au
  // même instant lisaient chacun « 30 000 en caisse » et passaient tous les deux — la caisse finissait
  // en négatif, ce que la règle interdit précisément. Le fond se RELIT donc sous verrou, dans la
  // transaction qui écrit : le département est verrouillé (`FOR UPDATE`), la seconde dépense attend la
  // première, relit le solde déjà diminué, et se refuse en le disant. Le contrôle d'avant reste — il
  // refuse tôt, avant le dépôt des pièces ; celui-ci tranche.
  const ecrite = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Department" WHERE id = ${cash.departmentId} FOR UPDATE`;
    const sousVerrou = continuousCash(await openRemittances(cash.departmentId, tx));
    const encore = canSpendFromFund(sousVerrou, amount);
    if (!encore.ok) return { ok: false as const, error: encore.reason ?? "Dépense impossible." };
    const depense = await tx.departmentBudgetExpense.create({
      data: {
        departmentId: cash.departmentId,
        year,
        kind: "OPERATING",
        label,
        amount,
        budgetCategoryId,
        notes: fdStr(formData, "notes"),
        pettyCashId: sousVerrou.currentId ?? imputeSur,
        createdById: user.id,
      },
      select: { id: true },
    });
    return { ok: true as const, id: depense.id };
  });
  if (!ecrite.ok) return { ok: false, error: ecrite.error };
  const created = { id: ecrite.id };
  if (ticket) await saveReceiptLines(created.id, lignes);

  for (const file of files) {
    // Fichier au coffre, fiche, inscription à la bibliothèque (J1) — une écriture ratée garde la fiche (métadonnées seules).
    await deposerPieceDeModule(file, { entityType: "DEPARTMENT_EXPENSE", entityId: created.id, category: "INVOICE", confidentiality: "INTERNAL", uploadedById: user.id, journal: "petty-cash" });
  }

  // Le fond baisse : on prévient AVANT d'être à sec, pas une fois bloqué.
  // Relu APRÈS l'écriture : une dépense simultanée compte aussi dans ce qui reste.
  const after = continuousCash(await openRemittances(cash.departmentId));
  if (after.lowOnCash) {
    await prevenirQuiTranche({
      type: "GENERIC",
      title: "Caisse d'avance presque épuisée",
      body: `Il reste ${Math.max(0, after.remaining)} DZD en caisse.`,
      link: lienCaisseAvance(),
    });
  }

  await recordAudit({
    actorId: user.id, action: "CREATE", module: "Budgets", entityType: "BUDGET", entityId: cash.departmentId,
    summary: `Dépense sur caisse d'avance — ${label} (${amount} DZD)`,
  });
  revalidatePath(PATH);
  revalidatePath("/budgets/departements");
  return { ok: true, id: created.id };
}); }

/**
 * DEMANDER UNE RALLONGE — par la détentrice, quand le fond s'épuise.
 *
 * Ce n'est pas une dotation budgétaire : c'est une demande d'ARGENT LIQUIDE, et elle doit
 * pouvoir être ACCORDÉE, REFUSÉE, ou accordée à un AUTRE MONTANT. Une simple notification ne
 * laissait rien à trancher et ne gardait aucune trace de ce qui avait été décidé.
 */
export async function requestPettyCashTopUp(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:requestPettyCashTopUp", "Demander une rallonge de caisse", async () => {
  const user = await requireUser();
  const cashId = fdStr(formData, "cashId");
  if (!cashId) return { ok: false, error: "Caisse non précisée." };
  const cash = await prisma.pettyCashAllotment.findUnique({
    where: { id: cashId },
    select: { id: true, departmentId: true, department: { select: { name: true } } },
  });
  if (!cash) return { ok: false, error: "Caisse introuvable." };
  const ouvertes = await openRemittances(cash.departmentId);
  if (!ouvertes.some((r) => r.holderId === user.id) && !hasGlobalView(user)) return { ok: false, error: "Non autorisé." };
  const horsService = await refusHorsServiceMoyensGeneraux(cash.departmentId);
  if (horsService) return { ok: false, error: horsService };

  const amount = normalizeAmount(fdStr(formData, "amount"));
  if (typeof amount !== "number") return { ok: false, error: amount.error };
  if (amount <= 0) return { ok: false, error: "Indiquez le montant demandé." };

  const already = await prisma.pettyCashTopUpRequest.count({
    where: { allotmentId: { in: ouvertes.map((r) => r.id) }, status: "PENDING" },
  });
  if (already > 0) return { ok: false, error: "Une demande de rallonge est déjà en attente sur cette caisse." };

  const reason = fdStr(formData, "reason");
  const demandee = await prisma.pettyCashTopUpRequest.create({
    data: { allotmentId: cashId, amountRequested: amount, reason, requestedById: user.id },
    select: { id: true },
  });

  // CE QUI RESTE, C'EST LE FOND — pas ce qui reste sur la remise à laquelle la demande
  // s'accroche. Celui qui tranche décide sur le tiroir, pas sur une tranche.
  const remaining = continuousCash(ouvertes).remaining;
  await prevenirQuiTranche({
    type: "VALIDATION_REQUIRED",
    title: "Rallonge de caisse d'avance à trancher",
    body: `${cash.department.name} : +${amount} DZD demandés (il reste ${Math.max(0, remaining)} DZD en caisse)${reason ? ` — ${reason}` : ""}`,
    link: lienRallongeCaisse(demandee.id),
  }, user.id);
  await recordAudit({
    actorId: user.id, action: "CREATE", module: "Budgets", entityType: "BUDGET", entityId: cash.departmentId,
    summary: `Rallonge de caisse demandée : +${amount} DZD`,
  });
  revalidatePath(PATH);
  return { ok: true };
}); }

/**
 * RETIRER SA DEMANDE DE RALLONGE (décision de la Direction, 04/10) — tant que les RH ne l'ont pas
 * tranchée. Elle se clôt (`CANCELLED`) par une écriture conditionnelle : une décision croisée
 * l'emporte, et deux clics ne retirent qu'une fois. Ceux qui tranchent sont prévenus.
 */
export async function annulerRallongeCaisse(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:annulerRallongeCaisse", "Annuler une rallonge de caisse", async () => {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Demande introuvable." };
  const req = await prisma.pettyCashTopUpRequest.findUnique({
    where: { id },
    select: { id: true, status: true, requestedById: true, amountRequested: true, allotment: { select: { departmentId: true, department: { select: { name: true } } } } },
  });
  if (!req) return { ok: false, error: "Demande introuvable." };
  if (req.requestedById !== user.id) return { ok: false, error: "Seule la personne qui a demandé la rallonge la retire." };
  const refus = refusAnnulationRallonge(req.status);
  if (refus) return { ok: false, error: refus };
  const pris = await prisma.pettyCashTopUpRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "CANCELLED" } });
  if (pris.count === 0) return { ok: false, error: "Cette demande vient d'être tranchée — rechargez la page." };
  await prevenirQuiTranche({
    type: "GENERIC",
    title: "Rallonge de caisse retirée",
    body: `${req.allotment.department.name} : la demande de +${toNumber(req.amountRequested)} DZD est retirée par ${user.name} — il n'y a plus rien à trancher.`,
    link: lienRallongeCaisse(id),
  }, user.id);
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Budgets", entityType: "BUDGET", entityId: req.allotment.departmentId,
    field: "status", oldValue: "PENDING", newValue: "CANCELLED",
    summary: `Rallonge de caisse retirée par sa demandeuse : +${toNumber(req.amountRequested)} DZD`,
  });
  revalidatePath(PATH);
  return { ok: true, message: "Demande de rallonge retirée." };
}); }

/**
 * TRANCHER LA RALLONGE — les ressources humaines, au montant QU'ELLES écrivent.
 *
 * Accorder exactement ce qui a été demandé serait le cas particulier, pas la règle : les RH
 * ajustent. Le montant retenu est donc celui qu'elles saisissent, et il s'AJOUTE au fonds du
 * mois — ouvrir une seconde caisse rendrait le solde indécidable. Il y compte DÈS L'ACCORD
 * (Direction, 06/12/2026) : les Finances suivent pour le dossier — versé aussitôt quand ce sont elles qui accordent,
 * sinon à payer dans leurs « Paiements à faire », sans centre de paiement (Finances, 22/12/2026).
 */
export async function decidePettyCashTopUp(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:decidePettyCashTopUp", "Décider d'une rallonge de caisse", async () => {
  const user = await requireUser();
  if (!canAllot(user)) return { ok: false, error: "Trancher une rallonge est réservé aux ressources humaines." };
  const id = fdStr(formData, "id");
  const decision = fdStr(formData, "decision");
  if (!id || (decision !== "APPROVED" && decision !== "REJECTED")) return { ok: false, error: "Décision invalide." };

  const req = await prisma.pettyCashTopUpRequest.findUnique({
    where: { id },
    include: { allotment: { include: { department: { select: { name: true, companyId: true } } } } },
  });
  if (!req) return { ok: false, error: "Demande introuvable." };
  if (req.status !== "PENDING") return { ok: false, error: "Cette demande a déjà été tranchée." };
  // ACCORDER crée une remise : elle ne vise que la caisse des moyens généraux. Refuser une vieille
  // demande restée sur une autre caisse reste permis — cela ne crée rien.
  if (decision === "APPROVED") {
    const horsService = await refusHorsServiceMoyensGeneraux(req.allotment.departmentId);
    if (horsService) return { ok: false, error: horsService };
  }

  const written = fdNum(formData, "amountGranted");
  const granted = decision === "APPROVED"
    ? grantedTopUpAmount({ amountRequested: toNumber(req.amountRequested) }, written)
    : 0;
  if (granted < 0) return { ok: false, error: "Un montant ne peut pas être négatif." };
  const note = fdStr(formData, "note");

  // UNE DÉCISION À LA FOIS : la demande se tranche sur l'état LU — deux accords croisés
  // ne créeraient pas deux rallonges.
  const pris = await prisma.pettyCashTopUpRequest.updateMany({
    where: { id, status: "PENDING" },
    data: {
      status: decision,
      amountGranted: decision === "APPROVED" ? granted : null,
      decidedById: user.id, decidedAt: new Date(), decisionNote: note,
    },
  });
  if (pris.count === 0) return { ok: false, error: "Cette demande vient d'être tranchée." };

  let reference: string | null = null;
  /** Versée dans le geste par les Finances (22/12/2026) — sinon son ordre attend dans « Paiements à faire ». */
  let versee = false;
  if (decision === "APPROVED" && granted > 0) {
    // ── LA RALLONGE COMPTE DÈS SON ACCORD, ET SUIT LA VOIE DIRECTE (Finances, 22/12/2026) ────────
    //
    // Accordée, elle devient une REMISE avec son ordre — sans centre de paiement ni bon de remise exigé. « En caisse »
    // monte du montant accordé DÈS MAINTENANT (Direction, 06/12/2026) : ni le paiement ni une confirmation de réception
    // ne la retiennent hors du solde ; une annulation l'en fait sortir (`statutPourLeFond`, remise-centre.ts). Accordée
    // par quelqu'un qui tient « Payer » (Banque & paiements), elle est VERSÉE dans le même geste, par l'écrivain du bouton
    // « Payer » (`verserLaRemise`) ; sinon son ordre arrive directement dans « Paiements à faire » des Finances. Elle se
    // reconnaît à son ordre, rédigé « rallonge » (`estUneRallonge`).
    const holder = req.allotment.holderId ?? req.requestedById;
    const holderName = holder ? (await prisma.user.findUnique({ where: { id: holder }, select: { name: true } }))?.name ?? null : null;
    const verseeAussitot = peutVerserLesRemises(user);
    let ordre: { id: string; reference: string; centralStatus: string } | null = null;
    if (holder) {
      const remise = await prisma.pettyCashAllotment.create({
        data: { departmentId: req.allotment.departmentId, period: req.allotment.period, amount: granted, holderId: holder, note: note ?? "Rallonge accordée sur demande", createdById: user.id },
        select: { id: true },
      });
      try {
        ordre = await createExpenseOrder(ordreDeRemise({
          departement: req.allotment.department, periode: periodLabel(req.allotment.period), amount: granted, holderName, createdById: user.id, nature: "RALLONGE",
          bonDeRemise: fichierJoint(formData, "bonDeRemise"), verseeAussitot,
        }));
        await prisma.pettyCashAllotment.update({ where: { id: remise.id }, data: { expenseOrderId: ordre.id } });
      } catch (e) {
        await prisma.pettyCashAllotment.delete({ where: { id: remise.id } }).catch(sansBloquer("petty-cash-actions.decidePettyCashTopUp.pettyCashAllotment"));
        console.error("[petty-cash] ordre de la rallonge non créé", e);
        ordre = null;
      }
    }
    if (!ordre) {
      // L'accord n'a pas pu être enregistré : la demande redevient à trancher — rien n'a quitté la banque.
      await prisma.pettyCashTopUpRequest.updateMany({
        where: { id, status: "APPROVED", decidedById: user.id },
        data: { status: "PENDING", amountGranted: null, decidedById: null, decidedAt: null, decisionNote: null },
      });
      return { ok: false, error: "La rallonge n'a pas pu être enregistrée — la demande reste à trancher, réessayez." };
    }
    reference = ordre.reference;
    if (verseeAussitot) {
      const v = await verserAussitot(user, ordre.id);
      versee = v.ok;
      if (!v.ok) await prevenirLesFinances(ordre, granted, req.allotment.department.name);
    }
  }
  // CE QUE DEVIENT LE DOSSIER — l'argent, lui, est déjà dans la caisse (Direction, 06/12/2026).
  const dossier = versee ? "est déjà réglé par les Finances" : "est à payer par les Finances (« Paiements à faire »)";
  const montant = `${granted.toLocaleString("fr-FR")} DZD`;

  if (req.requestedById) {
    await notifyUser({
      userId: req.requestedById, type: "GENERIC",
      title: decision === "APPROVED" ? "Rallonge accordée" : "Rallonge refusée",
      body: decision === "APPROVED"
        ? `${montant} accordés${reference ? ` : ils comptent dès maintenant dans la caisse, sans confirmation de réception. Le dossier de paiement (${reference}) ${dossier}` : ""}${note ? ` — ${note}` : ""}`
        : `Demande refusée${note ? ` — ${note}` : ""}`,
      link: lienRallongeCaisse(id),
    });
  }
  await recordAudit({
    actorId: user.id, action: decision === "APPROVED" ? "VALIDATE" : "REFUSE", module: "Budgets",
    entityType: "BUDGET", entityId: req.allotment.departmentId,
    summary: `Rallonge de caisse ${decision === "APPROVED" ? `accordée (${granted} DZD${reference ? `, comptée dans la caisse dès l'accord ; dossier ${versee ? "versé aussitôt par les Finances" : "envoyé aux Finances, sans centre de paiement"} : ${reference}` : ""})` : "refusée"} — ${req.allotment.department.name}`,
  });
  revalidatePath(PATH);
  revalidatePath("/finances/paiements-a-faire");
  return { ok: true, message: reference ? `Rallonge accordée : ${montant} comptent dès maintenant dans la caisse. Son dossier de paiement (${reference}) ${dossier}.` : undefined };
}); }

/**
 * RÉGLER LE MONTANT MENSUEL — par les ressources humaines.
 *
 * Sans ce réglage, la caisse dépendait d'un geste dont personne ne se souvenait à date fixe, et
 * l'on ne pouvait prévenir de rien faute de savoir quand le rechargement était attendu. Le jour
 * est borné à 28 : le 31 n'existe pas tous les mois, et une date fantôme ne déclencherait jamais
 * le rappel.
 */
export async function setPettyCashPlan(formData: FormData): Promise<ActionResult> { return annulable("petty-cash-actions:setPettyCashPlan", "Régler le plan d'une caisse", async () => {
  const user = await requireUser();
  if (!canAllot(user)) return { ok: false, error: "Régler la caisse mensuelle est réservé aux ressources humaines." };
  const departmentId = fdStr(formData, "departmentId");
  if (!departmentId) return { ok: false, error: "Département non précisé." };
  const department = await prisma.department.findUnique({ where: { id: departmentId }, select: { name: true } });
  if (!department) return { ok: false, error: "Département introuvable." };
  const horsService = await refusHorsServiceMoyensGeneraux(departmentId);
  if (horsService) return { ok: false, error: horsService };

  const monthlyAmount = normalizeAmount(fdStr(formData, "monthlyAmount"));
  if (typeof monthlyAmount !== "number") return { ok: false, error: monthlyAmount.error };
  const rechargeDay = normalizeRechargeDay(fdStr(formData, "rechargeDay"));
  const holderId = fdStr(formData, "holderId");
  // ABSENT = actif (un plan qu'on crée sans toucher à la case l'est) ; le témoin caché « 0 » seul =
  // suspendu ; la case cochée (« 0 » PUIS « 1 ») = actif. Lu par `fdStr`, le témoin passait
  // devant la case et suspendait le plan à chaque enregistrement ; sans témoin, décocher ne
  // suspendait rien (§118.172).
  const isActive = fdCase(formData, "isActive") ?? true;

  const data = { monthlyAmount, rechargeDay, holderId, isActive, setById: user.id };
  await prisma.pettyCashPlan.upsert({
    where: { departmentId },
    create: { departmentId, ...data },
    update: data,
  });

  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Budgets", entityType: "BUDGET", entityId: departmentId,
    summary: `Caisse mensuelle réglée — ${department.name} : ${monthlyAmount} DZD le ${rechargeDay} du mois`,
  });
  if (holderId) {
    await notifyUser({
      userId: holderId, type: "GENERIC", title: "Caisse d'avance — réglage mensuel",
      body: `${monthlyAmount} DZD vous seront remis le ${rechargeDay} de chaque mois.`, link: lienCaisseAvance(),
    });
  }
  revalidatePath(PATH);
  return { ok: true };
}); }

/**
 * RAPPEL AUX RH, 48 H AVANT LE RECHARGEMENT — appelé par le planificateur.
 *
 * Prévenir le jour même ne sert à rien : sortir la somme demande une préparation. Le rappel
 * n'est envoyé qu'UNE fois par échéance (`lastReminderPeriod`), sans quoi le battement du
 * planificateur — qui repasse toutes les minutes — enverrait la même alerte des centaines de
 * fois. La règle elle-même est une fonction pure, testée : voir `shouldRemindRecharge`.
 */
export async function runPettyCashRechargeReminders(now = new Date()): Promise<number> { return annulable("petty-cash-actions:runPettyCashRechargeReminders", "Rappels de recharge des caisses", async () => {
  const { shouldRemindRecharge } = await import("@/lib/petty-cash");
  const plans = await prisma.pettyCashPlan
    .findMany({ where: { isActive: true }, include: { department: { select: { name: true } } } })
    .catch(sansBloquer("petty-cash-actions.runPettyCashRechargeReminders.pettyCashPlan", []));
  // Le rechargement ne se remet que sur la caisse des moyens généraux : rappeler celui d'un ancien
  // plan d'un autre département ferait préparer une remise que l'action refusera.
  const service = await serviceDesMoyensGeneraux().catch(sansBloquer("petty-cash-actions.runPettyCashRechargeReminders.service", null));
  let sent = 0;
  for (const plan of plans) {
    if (plan.departmentId !== service?.id) continue;
    const r = shouldRemindRecharge(
      { rechargeDay: plan.rechargeDay, isActive: plan.isActive, lastReminderPeriod: plan.lastReminderPeriod },
      now,
    );
    if (!r.due) continue;
    await prevenirQuiTranche({
      type: "GENERIC",
      title: "Caisse d'avance — rechargement dans 48 h",
      body: `${plan.department.name} : ${toNumber(plan.monthlyAmount)} DZD à remettre le ${r.at.toLocaleDateString("fr-FR")}. Sans centre de paiement ni bon de remise : saisie par les Finances, elle est versée aussitôt ; sinon elle les attend dans « Paiements à faire » — saisissez-la à temps.`,
      link: lienCaisseAvance(),
    });
    await prisma.pettyCashPlan.update({ where: { id: plan.id }, data: { lastReminderPeriod: r.period } });
    sent += 1;
  }
  return sent;
}); }

/** La prochaine échéance de rechargement d'un département — pour l'afficher à l'écran. */
export async function nextRechargeFor(departmentId: string, now = new Date()): Promise<Date | null> {
  const plan = await prisma.pettyCashPlan.findUnique({ where: { departmentId }, select: { rechargeDay: true, isActive: true } });
  if (!plan || !plan.isActive) return null;
  return nextRechargeDate(plan.rechargeDay, now);
}
