import type { CalendarEventDTO } from "@/lib/calendar";
import type { ActionResult } from "@/lib/actions/types";
import { respondToInvite } from "@/lib/actions/calendar-actions";
import { respondToMeetingInvite } from "@/lib/actions/meeting-actions";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * RÉPONDRE DEPUIS L'AGENDA — la réunion par SA réponse, le rendez-vous par la sienne (recette 06/12).
 *
 * Une réunion du module Réunions est PROJETÉE dans l'agenda (`getScheduledMeetingsAsEvents`, id
 * `meeting:<id>`) : ce n'est pas un rendez-vous. La réponse d'agenda (`respondToInvite`) cherche un
 * `CalendarInvite` et la refusait — « Invitation introuvable. ». Elle répond donc par la réponse de
 * la RÉUNION (`respondToMeetingInvite` : son participant, l'organisateur notifié une fois), la même
 * que sa fiche et qu'Adam.
 *
 * Hors du composant pour que le banc joue LE chemin du bouton (`reunion-presentiel-invitation-flow.test.ts`) ;
 * les actions serveur importées ici restent des appels distants dans le navigateur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type ReponseInvitation = "ACCEPTED" | "TENTATIVE" | "DECLINED";

export function repondreDepuisLAgenda(e: Pick<CalendarEventDTO, "id" | "reunion">, reponse: ReponseInvitation): Promise<ActionResult> {
  const fd = new FormData();
  if (e.reunion) {
    fd.set("id", e.reunion.id);
    fd.set("response", reponse);
    return respondToMeetingInvite(fd);
  }
  fd.set("eventId", e.id);
  fd.set("status", reponse);
  return respondToInvite(fd);
}
