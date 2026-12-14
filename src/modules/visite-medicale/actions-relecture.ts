"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { notifyUser } from "@/lib/notify";
import { equipeDuDelegue, trancherPropositionCoordonnees } from "@/modules/visite-medicale/api";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { COMMENTAIRE_RELECTURE_MAX, peutRelireRapport } from "@/modules/visite-medicale/partage";
import { CHEMIN_RAPPORTS_TERRAIN } from "@/lib/chemins/rapports-terrain";
import { sansBloquer } from "@/lib/journal";

/**
 * RELIRE LE RAPPORT D'UNE VISITE (Visite médicale, Super Admin 11/2026 : « le superviseur relit les rapports et suit les
 * retards »).
 *
 * Le superviseur de la BU du délégué — ou son N+1 d'organigramme, la même équipe que celle qui valide son plan de
 * tournée (`reviseurDuPlan`) — marque le rapport « relu », avec un mot facultatif que le délégué lira sur son rapport.
 * Un rapport relu sort de la file « à relire » de Mon équipe terrain. Le suivi des retards (fenêtre de 48 h) ne change pas.
 *
 * L'écriture est CONDITIONNELLE (§118.151) : relu une seule fois, et sur le texte que le superviseur a eu sous les yeux —
 * un compte rendu corrigé entre-temps (le délégué a 48 h) n'est pas déclaré relu à sa place.
 */

const MODULE_AUDIT = "Promotion médicale";
const PATH_EQUIPE = "/planning";

export async function relireRapportVisite(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const visitId = fdStr(formData, "visitId");
  if (!visitId) return { ok: false, error: "Visite introuvable." };
  const commentaire = fdStr(formData, "commentaire");
  if (commentaire && commentaire.length > COMMENTAIRE_RELECTURE_MAX) {
    return { ok: false, error: `Votre mot au délégué dépasse ${COMMENTAIRE_RELECTURE_MAX.toLocaleString("fr-FR")} caractères : raccourcissez-le.` };
  }

  const visite = await prisma.medicalVisit.findUnique({
    where: { id: visitId },
    select: { id: true, date: true, status: true, report: true, delegateId: true, reluLe: true, doctor: { select: { name: true } } },
  });
  if (!visite) return { ok: false, error: "Visite introuvable." };

  // L'ÉQUIPE, LUE COMME LE PLAN DE TOURNÉE LA LIT : la BU du délégué et son N+1. Le refus dit qui peut relire.
  const equipe = visite.delegateId ? await equipeDuDelegue(visite.delegateId) : { superviseurBuId: null, managerRhId: null };
  if (!peutRelireRapport({ userId: user.id, repId: visite.delegateId, ...equipe })) {
    return { ok: false, error: "Seul le superviseur de la Business Unit de ce délégué, ou son N+1, relit ses rapports." };
  }
  if (visite.status !== "COMPLETED" || !visite.report) {
    return { ok: false, error: "Cette visite n'a pas encore de compte rendu : il n'y a rien à relire." };
  }
  if (visite.reluLe) return { ok: false, error: `Ce rapport est déjà relu (le ${visite.reluLe.toLocaleDateString("fr-FR")}).` };

  const maintenant = new Date();
  const relu = await prisma.medicalVisit.updateMany({
    where: { id: visite.id, reluLe: null, report: visite.report },
    data: { reluLe: maintenant, reluParId: user.id, reluCommentaire: commentaire?.slice(0, COMMENTAIRE_RELECTURE_MAX) ?? null },
  });
  if (relu.count === 0) {
    return { ok: false, error: "Le rapport a changé entre-temps (corrigé par le délégué, ou déjà relu) : rechargez l'écran et relisez-le." };
  }

  const jour = visite.date.toLocaleDateString("fr-FR");
  await recordAudit({
    actorId: user.id, action: "VALIDATE", module: MODULE_AUDIT, entityType: "VISIT", entityId: visite.id,
    summary: `Rapport de visite relu — ${visite.doctor?.name ?? "praticien non précisé"}, ${jour}${commentaire ? " (avec un mot au délégué)" : ""}`,
  });
  if (visite.delegateId) {
    await notifyUser({
      userId: visite.delegateId, type: "GENERIC",
      title: commentaire ? `${user.name} a relu votre rapport et vous laisse un mot` : `${user.name} a relu votre rapport`,
      body: `Visite du ${jour}${visite.doctor?.name ? ` — ${visite.doctor.name}` : ""}${commentaire ? ` : ${commentaire.slice(0, 160)}` : "."}`,
      link: CHEMIN_RAPPORTS_TERRAIN,
    }).catch(sansBloquer("relecture-visite-actions.relireRapportVisite.notifyUser"));
  }
  revalidatePath(PATH_EQUIPE);
  revalidatePath(CHEMIN_RAPPORTS_TERRAIN);
  return { ok: true, id: visite.id, message: "Rapport relu." };
}

/**
 * LES COORDONNÉES D'UN ÉTABLISSEMENT, PROPOSÉES PAR UN POINTAGE (lot 6 du plan CRM & délégués, décision du 14/12/2026).
 *
 * Le premier pointage précis d'un délégué dans un établissement sans coordonnées en PROPOSE la position ; le superviseur
 * qui relit le rapport de cette visite la VALIDE (elle devient celle de l'établissement, à laquelle se comparent les
 * pointages suivants) ou l'ÉCARTE (le prochain pointage en proposera une autre). Mêmes droits que la relecture : le
 * superviseur de la BU du délégué, ou son N+1. Jamais automatique, jamais par l'assistant.
 */
export async function trancherCoordonneesEtablissement(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const visitId = fdStr(formData, "visitId");
  const decision = fdStr(formData, "decision");
  if (!visitId) return { ok: false, error: "Visite introuvable." };
  if (decision !== "valider" && decision !== "ecarter") return { ok: false, error: "Choisissez : valider ou écarter la position proposée." };

  const visite = await prisma.medicalVisit.findUnique({
    where: { id: visitId },
    select: { id: true, delegateId: true, doctor: { select: { institutionRef: { select: { id: true, name: true, propositionVisitId: true } } } } },
  });
  const etablissement = visite?.doctor?.institutionRef ?? null;
  if (!visite || !etablissement) return { ok: false, error: "Cette visite n'est rattachée à aucun établissement." };
  const equipe = visite.delegateId ? await equipeDuDelegue(visite.delegateId) : { superviseurBuId: null, managerRhId: null };
  if (!peutRelireRapport({ userId: user.id, repId: visite.delegateId, ...equipe })) {
    return { ok: false, error: "Seul le superviseur de la Business Unit de ce délégué, ou son N+1, valide la position d'un établissement." };
  }
  if (etablissement.propositionVisitId !== visite.id) {
    return { ok: false, error: "Aucune position n'attend d'être validée depuis cette visite (déjà traitée, ou proposée par une autre) : rechargez l'écran." };
  }

  const fait = await trancherPropositionCoordonnees(etablissement.id, decision, user.id);
  if (!fait) return { ok: false, error: "La position a été traitée entre-temps : rechargez l'écran." };
  await recordAudit({
    actorId: user.id, action: decision === "valider" ? "VALIDATE" : "UPDATE", module: MODULE_AUDIT, entityType: "VISIT", entityId: visite.id,
    summary: decision === "valider"
      ? `Position de l'établissement validée depuis un pointage — ${etablissement.name}`
      : `Position proposée pour l'établissement écartée — ${etablissement.name}`,
  });
  revalidatePath(PATH_EQUIPE);
  return { ok: true, id: visite.id, message: decision === "valider" ? `Position de « ${etablissement.name} » enregistrée.` : "Position écartée." };
}
