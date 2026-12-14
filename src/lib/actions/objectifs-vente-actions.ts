"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { userCan, hasGlobalView } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { montantDzd } from "@/lib/utils";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { lireCibleDzd, lireMoisObjectif, nomDuMois } from "@/lib/force-de-vente/objectifs-vente";

/**
 * FIXER L'OBJECTIF DE VENTE D'UN DÉLÉGUÉ POUR UN MOIS (lot 8 du plan CRM & délégués, 12/2026) — en DZD livrés.
 *
 * Qui : le superviseur de la BU du délégué, ou qui configure la force de vente (Direction). Une cible à 0 retire
 * l'objectif du mois. Le réalisé, lui, ne se saisit jamais : il se calcule depuis les ventes importées.
 */
export async function fixerObjectifVente(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const repId = fdStr(formData, "repId");
  const moisBrut = fdStr(formData, "mois");
  if (!repId || !/^\d{4}-\d{2}$/.test(moisBrut ?? "")) return { ok: false, error: "Délégué ou mois manquant." };
  const cible = lireCibleDzd(fdStr(formData, "cible"));
  if (cible === null) return { ok: false, error: "Écrivez un montant en DZD, par exemple 1 200 000." };
  const { annee, mois } = lireMoisObjectif(moisBrut, new Date());

  const [profil, rep] = await Promise.all([
    prisma.salesRepProfile.findUnique({ where: { repId }, select: { businessUnit: { select: { supervisorId: true } } } }),
    prisma.user.findFirst({ where: { id: repId, isActive: true }, select: { name: true } }),
  ]);
  if (!rep || !profil) return { ok: false, error: "Ce délégué n'a pas de profil de force de vente actif." };
  const configure = userCan(user, "SALES_PLANNING", "UPDATE") || hasGlobalView(user);
  const superviseur = profil.businessUnit?.supervisorId === user.id;
  if (!configure && !superviseur) return { ok: false, error: "Seuls le superviseur du délégué et la Direction de la force de vente fixent son objectif." };

  await prisma.objectifVente.upsert({
    where: { repId_annee_mois: { repId, annee, mois } },
    create: { repId, annee, mois, cibleDzd: cible, fixeParId: user.id },
    update: { cibleDzd: cible, fixeParId: user.id },
  });
  const periode = nomDuMois({ annee, mois });
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Force de vente",
    summary: cible === 0 ? `Objectif de vente de ${rep.name} retiré (${periode})` : `Objectif de vente de ${rep.name} : ${montantDzd(cible)} (${periode})`,
  });
  revalidatePath("/planning/objectifs-vente");
  revalidatePath("/medical/objectifs");
  return { ok: true, message: cible === 0 ? "Objectif retiré." : `Objectif enregistré : ${montantDzd(cible)}.` };
}
