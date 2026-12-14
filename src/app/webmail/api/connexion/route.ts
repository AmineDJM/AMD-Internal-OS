import { NextRequest } from "next/server";
import {
  seConnecter, requeteDeConfiance, requeteRefusee, ipDuClient, estHttps, json, poserCookie, MESSAGE_CONNEXION,
} from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/**
 * CONNEXION AU WEBMAIL — adresse + mot de passe de la boîte Infomaniak, vérifiés par une vraie connexion IMAP.
 * Route publique PAR CONSTRUCTION (c'est la porte d'entrée) : la vérification IMAP et les verrous (adresse, IP)
 * remplacent la session. Elle ne lit ni n'écrit la session de la plateforme.
 */
export async function POST(req: NextRequest) {
  if (!requeteDeConfiance(req)) return requeteRefusee();
  let corps: { email?: unknown; password?: unknown };
  try { corps = await req.json(); } catch { return json({ error: "Requête invalide." }, 400); }
  const email = typeof corps.email === "string" ? corps.email : "";
  const password = typeof corps.password === "string" ? corps.password : "";

  const issue = await seConnecter({ email, password, ip: ipDuClient(req.headers), userAgent: req.headers.get("user-agent") });
  if (issue.resultat !== "ok" || !issue.jeton) {
    const statut = issue.resultat === "verrouille" ? 429 : issue.resultat === "serveur-injoignable" ? 503 : issue.resultat === "domaine-refuse" ? 403 : 401;
    return json({ error: MESSAGE_CONNEXION[issue.resultat as keyof typeof MESSAGE_CONNEXION], code: issue.resultat }, statut);
  }
  const res = json({ ok: true });
  poserCookie(res, issue.jeton, estHttps(req));
  return res;
}
