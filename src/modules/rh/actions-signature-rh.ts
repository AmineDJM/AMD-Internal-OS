"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireUser } from "@/lib/session";
import { enLecture } from "@/lib/vue-lecture";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { clientIp } from "@/lib/device";
import { clauseSalariesVisibles } from "@/lib/queries/visibilite-listes";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { actionReversible } from "@/lib/effets/reversible";
import { controleRenforce, REFUS_VUE_EXACTE } from "@/lib/signature-en-ligne/second-facteur";
import {
  estSuperAdminRh, peutSignerDocumentsRh, signatairesRhPossibles, signerDocumentDemandeRh, societeDeLaDemandeRh,
  type SignataireRhOption,
} from "@/modules/rh/api";
import { REFUS_DROIT_SIGNATURE_RH, REFUS_RELECTURE_RH } from "@/modules/rh/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * SIGNER ET CACHETER UN DOCUMENT RH EN LIGNE (Direction, 20/12/2026) — le geste du signataire RH, sur la fiche de la demande.
 *
 * Une ATTESTATION, comme la signature d'un bon de commande : jamais sous « Agir comme » (la signature serait celle d'un
 * autre), jamais par Adam (fichier entier exclu, `generique.ts` › SURFACES_HUMAINES) ; la personne relit le PDF, coche
 * « J'ai relu ce document », redonne son mot de passe (`controleRenforce`) — et SA signature et SON cachet s'incrustent.
 * Le droit est « Signer les documents RH » (Administration › Accès) ; le document se signe par la personne désignée à la
 * génération, ou par le Super Admin en suppléance (`refusSignataireRh`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export async function signerDocumentRh(formData: FormData): Promise<ActionResult> {
  return actionReversible("hr-signature-actions:signerDocumentRh", "Signature d'un document RH", async (): Promise<ActionResult> => {
    const user = await requireUser();
    if (user.impersonatedBy) return { ok: false, error: REFUS_VUE_EXACTE };
    const requestId = fdStr(formData, "requestId");
    if (!requestId) return { ok: false, error: "Demande non précisée." };
    const aLeDroit = userCan(user, "HR_SIGNATURE", "UPDATE");
    const estSuperAdmin = estSuperAdminRh(user);
    if (!peutSignerDocumentsRh(user)) return { ok: false, error: REFUS_DROIT_SIGNATURE_RH };
    if (fdStr(formData, "lu") !== "oui") return { ok: false, error: REFUS_RELECTURE_RH };
    const ip = clientIp(await headers());
    const refus = await controleRenforce(user.id, String(formData.get("motDePasse") ?? ""), ip);
    if (refus) return { ok: false, error: refus };
    // La porte de l'écriture par identifiant : la pièce doit attendre CETTE personne (ou le Super Admin) — revérifié dedans.
    const r = await signerDocumentDemandeRh({ requestId, user: { id: user.id, name: user.name ?? null, estSuperAdmin, aLeDroit }, ip });
    if (!r.ok) return r;
    revalidatePath("/rh/demandes");
    revalidatePath(`/rh/demandes/${requestId}`);
    revalidatePath(`/rh/${r.employeeId}`);
    revalidatePath("/mon-dossier");
    return { ok: true, id: requestId, message: r.message };
  });
}

/**
 * LES SIGNATAIRES RH POSSIBLES d'une demande — ce que le formulaire de l'ordre de mission propose (l'attestation les reçoit
 * avec sa préparation). Lecture seule, pour les RH qui traitent la demande, dans leur périmètre.
 */
export async function lireSignatairesRh(formData: FormData): Promise<{ ok: true; signataires: SignataireRhOption[] } | { ok: false; error: string }> {
  const user = await enLecture(requireUser);
  if (!userCan(user, "HR_REQUESTS", "UPDATE")) return { ok: false, error: "Non autorisé." };
  const requestId = fdStr(formData, "requestId");
  if (!requestId) return { ok: false, error: "Demande non précisée." };
  const visible = await prisma.hrDocumentRequest.count({ where: { id: requestId, employee: await clauseSalariesVisibles(user.id) } });
  if (!visible) return { ok: false, error: "Demande introuvable." };
  return { ok: true, signataires: await signatairesRhPossibles(await societeDeLaDemandeRh(requestId)) };
}

