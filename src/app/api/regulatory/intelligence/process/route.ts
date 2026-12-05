import { NextRequest, NextResponse } from "next/server";
import { getCurrentUserPourEcrire } from "@/lib/session";
import { regCan, resolveRegCompanyIdFor } from "@/lib/regulatory/intelligence/access";
import { runDueRegulatoryJobs } from "@/lib/regulatory/intelligence/jobs/runner";
import { horsAgirComme } from "@/lib/vue-exacte-requete";

/**
 * Déclenche un passage du runner de jobs (extraction, etc.) à la demande — pour ne pas
 * attendre le planificateur (≤ 1 min). Borné par le runner. Le planificateur reste le
 * filet de sécurité (reprise, lots suivants).
 *
 * La réponse part TOUT DE SUITE : le passage dure jusqu'à deux minutes, et l'attendre bloquait une
 * requête HTTP (et le client qui l'a lancée) pendant tout ce temps pour une information dont
 * personne ne se sert — l'appelant ignore déjà la réponse et suit l'avancement par l'écran de
 * progression. Le runner n'autorise de toute façon qu'un passage à la fois : rien ne s'empile.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(_req: NextRequest) {
  const user = await getCurrentUserPourEcrire();
  if (!user) return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  if (!regCan(user, "regulatory.dossier.analyse")) return NextResponse.json({ error: "Non autorisé." }, { status: 403 });

  const companyId = await resolveRegCompanyIdFor(user.id);
  if (!companyId) return NextResponse.json({ error: "Module non activé." }, { status: 403 });

  // Le passage traite la file de tous : hors de l'« Agir comme » de la requête, comme les tâches périodiques (n° 31).
  void horsAgirComme(() => runDueRegulatoryJobs()).catch((e) => console.error("[reg-process] passage échoué", e));
  return NextResponse.json({ ok: true, started: true }, { status: 202 });
}
