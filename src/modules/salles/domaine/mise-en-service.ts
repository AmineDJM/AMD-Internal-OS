/**
 * LA MISE EN SERVICE DES SALLES — deux interrupteurs, lus à chaque appel (variables d'environnement, Render › Environment).
 *
 * Historique : mises de côté le 03/11/2026 (Direction : « il n'y a pas de réservation de la salle », décision 0051), les
 * salles reviennent le 14/12/2026 à la demande de l'utilisateur : tous les employés voient quand la salle de réunion est
 * occupée et la réservent eux-mêmes.
 *
 *   • L'ÉCRAN `/salles` ET SES ACTIONS (réserver, modifier, annuler ; déclarer une salle) : EN SERVICE par défaut.
 *     `SALLES_EN_SERVICE=0` les remet de côté (l'écran mène à l'accueil, les actions refusent). Les tables restent.
 *   • LES OUTILS DE L'ASSISTANT (« réserve la salle jeudi à 10 h ») : toujours HORS service par défaut, rétablis par
 *     `SALLES_EN_SERVICE=1` seulement — leur retour est une décision à part (Adam et Adventum IA en dépendent).
 */
export function reservationSallesEnService(env: Record<string, string | undefined> = process.env): boolean {
  return env.SALLES_EN_SERVICE !== "0";
}

/** Les outils de salle de l'ASSISTANT (opérations, capacités génériques) : `SALLES_EN_SERVICE=1` seulement. */
export function sallesEnService(env: Record<string, string | undefined> = process.env): boolean {
  return env.SALLES_EN_SERVICE === "1";
}

/** Le refus des actions quand les salles sont mises de côté. */
export const REFUS_SALLES_HORS_SERVICE = "La réservation de salles n'est pas en service.";

/** La clé du fichier d'actions des salles au contrat (clé historique) — retirée du registre de l'assistant hors service. */
export const CLE_ACTIONS_SALLES = "moyens-generaux-registre-actions";
