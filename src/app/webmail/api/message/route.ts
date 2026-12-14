import { NextRequest } from "next/server";
import { sessionDeLaRequete, nonConnecte, lireMessage, cheminDossier, uidValide, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Un message de la boîte de la session (corps HTML assaini côté serveur). */
export async function GET(req: NextRequest) {
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  const mailbox = cheminDossier(req.nextUrl.searchParams.get("mailbox"));
  const uid = uidValide(req.nextUrl.searchParams.get("uid"));
  if (!uid) return json({ error: "Message introuvable." }, 400);
  try {
    const message = await lireMessage(session, mailbox, uid);
    if (!message) return json({ error: "Message introuvable." }, 404);
    return json({ message });
  } catch (e) {
    return reponseErreur(req, e, "lecture");
  }
}
