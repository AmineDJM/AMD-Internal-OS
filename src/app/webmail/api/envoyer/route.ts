import { NextRequest } from "next/server";
import { sessionDeLaRequete, nonConnecte, requeteDeConfiance, requeteRefusee, lireRedaction, envoyer, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Envoi d'un message (SMTP Infomaniak, depuis la boîte de la session) — pièces jointes comprises. */
export async function POST(req: NextRequest) {
  if (!requeteDeConfiance(req)) return requeteRefusee();
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  let fd: FormData;
  try { fd = await req.formData(); } catch { return json({ error: "Envoi illisible (pièces jointes trop lourdes ?)." }, 400); }
  try {
    await envoyer(session, lireRedaction(fd));
    return json({ ok: true });
  } catch (e) {
    return reponseErreur(req, e, "envoi");
  }
}
