"use server";

import { after } from "next/server";
import { headers } from "next/headers";
import { clientIp } from "@/lib/device";
import { demanderReinitialisation, MESSAGE_DEMANDE_RECUE } from "@/lib/reinitialisation-mot-de-passe";

/**
 * Action PUBLIQUE (aucune session) : « mot de passe oublié ».
 *
 * La réponse part AVANT tout traitement — le travail (limite, recherche du compte, jeton, e-mail ou repli Super Admin)
 * tourne dans `after()`, une fois la réponse rendue. Ni le message ni le temps de réponse ne disent donc si le compte
 * existe. Seule une adresse mal formée reçoit un autre message, puisqu'elle ne dit rien d'un compte.
 */
export async function demanderLienAction(email: string): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const adresse = typeof email === "string" ? email.trim() : "";
  if (adresse.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(adresse)) {
    return { ok: false, error: "Saisissez une adresse e-mail valide." };
  }
  const ip = clientIp(await headers());
  after(async () => {
    try {
      await demanderReinitialisation({ email: adresse, ip });
    } catch (err) {
      console.error("[mot-de-passe-oublie] demande impossible", err);
    }
  });
  return { ok: true, message: MESSAGE_DEMANDE_RECUE };
}
