import { NextRequest } from "next/server";
import { sessionDeLaRequete, nonConnecte, requeteDeConfiance, requeteRefusee, lireRedaction, enregistrerBrouillon, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Enregistre (ou remplace) un brouillon dans le dossier « Brouillons » de la boîte de la session. */
export async function POST(req: NextRequest) {
  if (!requeteDeConfiance(req)) return requeteRefusee();
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  let fd: FormData;
  try { fd = await req.formData(); } catch { return json({ error: "Brouillon illisible." }, 400); }
  try {
    const r = await enregistrerBrouillon(session, lireRedaction(fd));
    return json({ ok: true, uid: r.uid });
  } catch (e) {
    return reponseErreur(req, e, "brouillon");
  }
}
