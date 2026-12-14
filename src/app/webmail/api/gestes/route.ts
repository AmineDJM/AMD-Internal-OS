import { NextRequest } from "next/server";
import {
  sessionDeLaRequete, nonConnecte, requeteDeConfiance, requeteRefusee, marquer, deplacer, supprimer,
  cheminDossier, uidValide, json, reponseErreur,
} from "@/modules/webmail/api";

export const dynamic = "force-dynamic";

type Geste = "lu" | "non-lu" | "suivi" | "non-suivi" | "deplacer" | "supprimer";
const GESTES: readonly Geste[] = ["lu", "non-lu", "suivi", "non-suivi", "deplacer", "supprimer"];

/** Marquer lu / non lu / suivi, déplacer, supprimer (vers la Corbeille ; depuis la Corbeille, définitivement). */
export async function POST(req: NextRequest) {
  if (!requeteDeConfiance(req)) return requeteRefusee();
  const session = await sessionDeLaRequete(req);
  if (!session) return nonConnecte();
  let corps: { op?: unknown; mailbox?: unknown; uid?: unknown; cible?: unknown };
  try { corps = await req.json(); } catch { return json({ error: "Requête invalide." }, 400); }
  const op = GESTES.find((g) => g === corps.op);
  const uid = uidValide(corps.uid);
  if (!op || !uid) return json({ error: "Requête invalide." }, 400);
  const mailbox = cheminDossier(typeof corps.mailbox === "string" ? corps.mailbox : null);
  try {
    if (op === "lu" || op === "non-lu") await marquer(session, mailbox, uid, "seen", op === "lu");
    else if (op === "suivi" || op === "non-suivi") await marquer(session, mailbox, uid, "flagged", op === "suivi");
    else if (op === "deplacer") {
      if (typeof corps.cible !== "string" || !corps.cible.trim()) return json({ error: "Dossier de destination manquant." }, 400);
      await deplacer(session, mailbox, uid, cheminDossier(corps.cible));
    } else {
      const r = await supprimer(session, mailbox, uid);
      return json({ ok: true, definitif: r.definitive });
    }
    return json({ ok: true });
  } catch (e) {
    return reponseErreur(req, e, `geste ${op}`);
  }
}
