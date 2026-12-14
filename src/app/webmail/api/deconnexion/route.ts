import { NextRequest } from "next/server";
import { seDeconnecter, requeteDeConfiance, requeteRefusee, ipDuClient, estHttps, json, effacerCookie, COOKIE_WEBMAIL } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Déconnexion du webmail : sa session (et le mot de passe chiffré) disparaît. La session de la plateforme reste ouverte. */
export async function POST(req: NextRequest) {
  if (!requeteDeConfiance(req)) return requeteRefusee();
  await seDeconnecter(req.cookies.get(COOKIE_WEBMAIL)?.value, ipDuClient(req.headers));
  const res = json({ ok: true });
  effacerCookie(res, estHttps(req));
  return res;
}
