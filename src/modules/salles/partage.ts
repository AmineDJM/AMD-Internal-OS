/**
 * MODULE SALLES — LA PORTE PURE (navigateur compris) : l'heure d'Algérie, les règles d'un créneau, l'état de la salle et
 * le découpage d'une journée. Lot T3 (décision 0051) ; réservation de la salle de réunion, 14/12/2026.
 */
export { libelleInstant, lireCreneau } from "./domaine/registre";
export { CLE_ACTIONS_SALLES, reservationSallesEnService, sallesEnService } from "./domaine/mise-en-service";
export {
  decalerJour, decouperJournee, dureeMinutes, etatDeLaSalle, heureAlger, heureDeMinutes, jourAlger, joursDeLaSemaine,
  libelleCreneau, libelleDuree, libelleEtat, libelleJour, libelleRegles, lireCreneauSaisi, lireReglesSalle, refusDuCreneau,
  REGLES_SALLE_PAR_DEFAUT, instantAlger, jourDeSemaineAlger, messageConflit,
  type Creneau, type EtatSalle, type ReglesSalle, type ReservationLue, type Segment,
} from "./domaine/planning";
