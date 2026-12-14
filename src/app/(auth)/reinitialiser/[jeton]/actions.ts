"use server";

import { headers } from "next/headers";
import { clientIp } from "@/lib/device";
import { reinitialiserAvecJeton } from "@/lib/reinitialisation-mot-de-passe";

/**
 * Action PUBLIQUE (aucune session) : le jeton à usage unique est la seule autorisation. Toute la vérification
 * (existence, expiration, usage unique, robustesse, confirmation) vit dans `reinitialiserAvecJeton`.
 */
export async function reinitialiserAction(
  jeton: string, motDePasse: string, confirmation: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    if (typeof jeton !== "string" || typeof motDePasse !== "string" || typeof confirmation !== "string") {
      return { ok: false, error: "Lien invalide." };
    }
    return await reinitialiserAvecJeton(jeton, motDePasse, confirmation, clientIp(await headers()));
  } catch (err) {
    console.error("[mot-de-passe-oublie] réinitialisation impossible", err);
    return { ok: false, error: "Impossible d'enregistrer le mot de passe. Réessayez." };
  }
}
