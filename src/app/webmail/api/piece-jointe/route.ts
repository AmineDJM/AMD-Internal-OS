import { NextRequest, NextResponse } from "next/server";
import { entetesAntiExecution } from "@/lib/http/types-actifs";
import { contentDisposition } from "@/lib/http/content-disposition";
import { sessionDeLaRequete, nonConnecte, pieceJointe, cheminDossier, uidValide, json, reponseErreur } from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

/** Une pièce jointe d'un message de la boîte de la session — en téléchargement, ou en aperçu sans exécution. */
export async function GET(req: NextRequest) {
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  const q = req.nextUrl.searchParams;
  const mailbox = cheminDossier(q.get("mailbox"));
  const uid = uidValide(q.get("uid"));
  const index = Number(q.get("index") ?? 0);
  if (!uid || !Number.isInteger(index) || index < 0) return json({ error: "Paramètres manquants." }, 400);
  try {
    const att = await pieceJointe(session, mailbox, uid, index);
    if (!att) return json({ error: "Pièce jointe introuvable." }, 404);
    const inline = q.get("inline") === "1";
    return new NextResponse(new Uint8Array(att.content), {
      headers: {
        "Content-Type": att.contentType,
        // Un type actif (HTML, SVG, XML) s'affiche sans jamais s'exécuter (`lib/http/types-actifs.ts`).
        ...entetesAntiExecution(att.contentType),
        "Content-Disposition": contentDisposition(att.filename, inline ? "inline" : "attachment"),
        "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self';",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return reponseErreur(req, e, "piece-jointe");
  }
}
