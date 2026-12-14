import { NextRequest } from "next/server";
import { sessionDeLaRequete, nonConnecte, listerBoite, cheminDossier, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Liste d'un dossier (et, sur demande, les dossiers) de la boîte de la session. */
export async function GET(req: NextRequest) {
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  const q = req.nextUrl.searchParams;
  const mailbox = cheminDossier(q.get("mailbox"));
  const limit = Math.min(500, Math.max(10, Number(q.get("limit")) || 50));
  const recherche = q.get("search")?.trim().slice(0, 200) || undefined;
  try {
    const r = await listerBoite(session, { mailbox, limit, dossiers: q.get("folders") === "1", recherche });
    return json({ email: session.email, mailbox, messages: r.messages, mailboxes: r.mailboxes, stale: r.stale ?? false, syncedAt: r.syncedAt ?? null });
  } catch (e) {
    return reponseErreur(req, e, "liste");
  }
}
