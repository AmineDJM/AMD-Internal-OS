"use server";

import { requireUser } from "@/lib/session";
import { fdStr } from "@/lib/actions/types";
import { validateAttachments } from "@/lib/attach-files";
import { loadRequest } from "./infra/prise-en-charge/actions-commun";
import { lireEntite, regardSurLaPec, scopeDe } from "./infra/prise-en-charge/tableau";
import { lireDevisPourFormulaire, type DevisPourFormulaire } from "@/lib/pieces-lues/devis-poste-lecture";

/**
 * LIRE LA PIÈCE AVANT DE LA JOINDRE (recette du 20/12/2026, PN9) — la fenêtre « Joindre une pièce » du tableau d'une prise
 * en charge se remplit à partir du fichier choisi : référence, émetteur (champ annuaire, sa fiche quand elle est reconnue),
 * total imprimé (`montant`), lignes et leurs montants — que `repartirLecture` répartit sur les cases par nom et nature. La
 * lecture est celle du devis d'un poste (`lireDevisPourFormulaire`). RIEN n'est écrit ; les portes sont celles de `joindrePiecePec`
 * (Direction Marketing ou assistante sollicitée, prise en charge ouverte, fichier recevable). Morceau de la clé
 * `care-actions` (`src/lib/actions/parc.ts`).
 */

const CLOSES = ["REJECTED", "CANCELLED", "COMPLETED"];

export async function lirePiecePecAvantDepot(formData: FormData): Promise<DevisPourFormulaire | { ok: false; raison: string }> {
  const user = await requireUser();
  const entite = lireEntite(fdStr(formData, "entityType"));
  const requestId = fdStr(formData, "entityId");
  if (!entite || !requestId) return { ok: false, raison: "Prise en charge introuvable." };
  const scope = scopeDe(entite);
  const req = await loadRequest(scope, requestId);
  if (!req) return { ok: false, raison: "Prise en charge introuvable." };
  const regard = await regardSurLaPec(user, scope, requestId, req.requesterId);
  if (regard !== "DIRECTION" && regard !== "ASSISTANTE") return { ok: false, raison: "Seules la Direction Marketing et l'assistante de direction sollicitée joignent une pièce." };
  if (CLOSES.includes(req.requestStatus)) return { ok: false, raison: "Cette prise en charge est close (réalisée, refusée ou annulée) : son tableau ne change plus." };
  const fichier = formData.get("fichier");
  if (!(fichier instanceof File) || fichier.size === 0) return { ok: false, raison: "Choisissez la pièce à lire." };
  const refus = await validateAttachments([fichier]);
  if (refus) return { ok: false, raison: refus };
  return lireDevisPourFormulaire({ userId: user.id, octets: Buffer.from(await fichier.arrayBuffer()), nomFichier: fichier.name });
}
