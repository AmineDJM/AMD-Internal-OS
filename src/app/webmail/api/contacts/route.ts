import { NextRequest } from "next/server";
import { sessionDeLaRequete, nonConnecte, carnet, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Carnet d'adresses de l'autocomplétion : collègues de l'entreprise + correspondants récents de la boîte. */
export async function GET(req: NextRequest) {
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  try {
    return json({ contacts: await carnet(session) });
  } catch (e) {
    return reponseErreur(req, e, "carnet");
  }
}
