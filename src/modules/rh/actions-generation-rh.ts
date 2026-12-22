"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { enLecture } from "@/lib/vue-lecture";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { clauseSalariesVisibles } from "@/lib/queries/visibilite-listes";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { actionReversible } from "@/lib/effets/reversible";
import {
  genererEtRattacherConvocation, genererEtRattacherDocumentConge, preparerConvocation, preparerDocumentConge,
  type PreparationConvocation, type PreparationDocumentConge,
} from "@/modules/rh/api";
import type { ChampsConvocation, ChampsDocumentConge, Civilite } from "@/modules/rh/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES GÉNÉRATEURS DU LOT B (Direction, 20/12/2026) — titre de congé, attestation de congé, convocation à un entretien : les
 * gestes des RH sur la fiche de la demande, comme l'attestation de travail (`actions-documents.ts`, déjà à sa taille limite).
 *
 * Préparer est une LECTURE (`enLecture`) : le formulaire s'ouvre prérempli, rien n'est écrit. Générer est RÉVERSIBLE
 * (`actionReversible`, journal des effets) : le PDF est rattaché à la demande CACHÉ au salarié, qui ne le reçoit qu'une fois
 * signé et cacheté en ligne (`actions-signature-rh.ts`). Les deux, pour qui a « Modifier » sur les demandes RH, DANS SON
 * PÉRIMÈTRE (`clauseSalariesVisibles`, la clause de la file) : hors périmètre, la demande est « introuvable ».
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Echec = { ok: false; error: string };

async function demandeVisible(userId: string, requestId: string): Promise<boolean> {
  return (await prisma.hrDocumentRequest.count({ where: { id: requestId, employee: await clauseSalariesVisibles(userId) } })) > 0;
}

const civiliteSaisie = (v: string): Civilite | "" => (v === "Monsieur" || v === "Madame" ? v : "");
const lecteur = (formData: FormData) => (k: string) => fdStr(formData, k) ?? "";

function revalider(requestId: string, employeeId: string): void {
  revalidatePath("/mon-dossier");
  revalidatePath("/rh/demandes");
  revalidatePath(`/rh/demandes/${requestId}`);
  revalidatePath(`/rh/${employeeId}`);
}

/** PRÉPARER LE TITRE OU L'ATTESTATION DE CONGÉ — le formulaire prérempli, les congés accordés du salarié. Lecture seule. */
export async function preparerTitreOuAttestationConge(formData: FormData): Promise<PreparationDocumentConge | Echec> {
  const user = await enLecture(requireUser);
  if (!userCan(user, "HR_REQUESTS", "UPDATE")) return { ok: false, error: "Non autorisé." };
  const requestId = fdStr(formData, "requestId");
  if (!requestId || !(await demandeVisible(user.id, requestId))) return { ok: false, error: "Demande introuvable." };
  return preparerDocumentConge(user.id, requestId);
}

/** GÉNÉRER LE TITRE OU L'ATTESTATION DE CONGÉ — rattaché à la demande, caché au salarié, à signer par le signataire choisi. */
export async function genererTitreOuAttestationConge(formData: FormData): Promise<ActionResult> {
  return actionReversible("hr-generation-actions:genererTitreOuAttestationConge", "Génération d'un titre ou d'une attestation de congé", async (): Promise<ActionResult> => {
    const user = await requireUser();
    if (!userCan(user, "HR_REQUESTS", "UPDATE")) return { ok: false, error: "Non autorisé." };
    const requestId = fdStr(formData, "requestId");
    if (!requestId || !(await demandeVisible(user.id, requestId))) return { ok: false, error: "Demande introuvable." };
    const txt = lecteur(formData);
    const champs: ChampsDocumentConge = {
      reference: txt("reference"), civilite: civiliteSaisie(txt("civilite")), salarie: txt("salarie"), poste: txt("poste"),
      dateEmbauche: txt("dateEmbauche"), societe: txt("societe"), societeSignature: txt("societeSignature"), typeConge: txt("typeConge"),
      du: txt("du"), au: txt("au"), jours: txt("jours"), dateReprise: txt("dateReprise"), solde: txt("solde"),
      signataireCivilite: civiliteSaisie(txt("signataireCivilite")), signataire: txt("signataire"), signataireFonction: txt("signataireFonction"),
      lieuSignature: txt("lieuSignature"), dateSignature: txt("dateSignature"),
    };
    const r = await genererEtRattacherDocumentConge(user.id, requestId, champs, {
      referenceSuggeree: fdStr(formData, "referenceSuggeree"), signataireId: fdStr(formData, "signataireId"),
    });
    if (!r.ok) return r;
    revalider(requestId, r.employeeId);
    return { ok: true, id: requestId, message: r.message };
  });
}

/** PRÉPARER LA CONVOCATION À UN ENTRETIEN — une fois la date confirmée par les deux parties. Lecture seule. */
export async function preparerConvocationEntretien(formData: FormData): Promise<PreparationConvocation | Echec> {
  const user = await enLecture(requireUser);
  if (!userCan(user, "HR_REQUESTS", "UPDATE")) return { ok: false, error: "Non autorisé." };
  const requestId = fdStr(formData, "requestId");
  if (!requestId || !(await demandeVisible(user.id, requestId))) return { ok: false, error: "Demande introuvable." };
  return preparerConvocation(user.id, requestId);
}

/** GÉNÉRER LA CONVOCATION — rattachée à la demande, cachée au salarié, à signer par le signataire choisi. */
export async function genererConvocationEntretien(formData: FormData): Promise<ActionResult> {
  return actionReversible("hr-generation-actions:genererConvocationEntretien", "Génération d'une convocation à un entretien", async (): Promise<ActionResult> => {
    const user = await requireUser();
    if (!userCan(user, "HR_REQUESTS", "UPDATE")) return { ok: false, error: "Non autorisé." };
    const requestId = fdStr(formData, "requestId");
    if (!requestId || !(await demandeVisible(user.id, requestId))) return { ok: false, error: "Demande introuvable." };
    const txt = lecteur(formData);
    const champs: ChampsConvocation = {
      reference: txt("reference"), civilite: civiliteSaisie(txt("civilite")), salarie: txt("salarie"), poste: txt("poste"),
      societe: txt("societe"), societeSignature: txt("societeSignature"), dateEntretien: txt("dateEntretien"), heureEntretien: txt("heureEntretien"),
      lieu: txt("lieu"), objet: txt("objet"), signataireCivilite: civiliteSaisie(txt("signataireCivilite")), signataire: txt("signataire"),
      signataireFonction: txt("signataireFonction"), lieuSignature: txt("lieuSignature"), dateSignature: txt("dateSignature"),
    };
    const r = await genererEtRattacherConvocation(user.id, requestId, champs, {
      referenceSuggeree: fdStr(formData, "referenceSuggeree"), signataireId: fdStr(formData, "signataireId"),
    });
    if (!r.ok) return r;
    revalider(requestId, r.employeeId);
    return { ok: true, id: requestId, message: r.message };
  });
}
