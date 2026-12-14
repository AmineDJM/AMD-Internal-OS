# Module « salles » — la réservation de la salle de réunion

> **En service depuis le 14/12/2026** (demande de l'utilisateur : tous les employés voient quand la salle est occupée et la
> réservent eux-mêmes). Mis de côté du 03/11 au 14/12/2026 (Direction : « il n'y a pas de réservation de la salle »,
> décision 0051). Deux interrupteurs (`domaine/mise-en-service.ts`) :
> - l'écran `/salles` et ses actions : **en service par défaut**, `SALLES_EN_SERVICE=0` les remet de côté ;
> - les outils de salle de l'**assistant** (opérations, lecture, capacités génériques) : **hors service** sauf `SALLES_EN_SERVICE=1`.

## Ce que le module porte

Les salles (capacité) et leurs RÉSERVATIONS, ouvertes à **tous les employés**. Écran : Agenda › « Salle de réunion »
(`/salles`, `?salle=` `?jour=` `?vue=jour|semaine`). Une salle seedée par la migration 20270250500000 : « Salle de réunion »
(id `salle-de-reunion`) ; d'autres se déclarent par `creerMoyenGeneral` (droit de créer « Moyens généraux »).

**Règles du créneau** (`domaine/planning.ts`, pures, revérifiées au serveur) : intervalle [début, fin[ en heure d'Algérie
(UTC+1) ; refusés : chevauchement d'une réservation confirmée (le message nomme le créneau et la personne), fin avant début,
durée nulle, passé, jour ou heure hors ouverture, durée hors bornes, au-delà de l'horizon. Défauts : dimanche → jeudi,
08:00–18:00, 15 min à 4 h, 365 jours ; réglables par `SALLES_HEURE_OUVERTURE`, `SALLES_HEURE_FERMETURE`,
`SALLES_DUREE_MIN_MINUTES`, `SALLES_DUREE_MAX_MINUTES`, `SALLES_JOURS_OUVERTS` (« 0,1,2,3,4 », 0 = dimanche),
`SALLES_HORIZON_JOURS`.

**Pas de double réservation, même simultanée** : `infra/reservations.ts` écrit sous un verrou transactionnel par salle
(`pg_advisory_xact_lock`), et la base porte la contrainte d'exclusion `MoyenGeneralReservation_sans_chevauchement`
(`EXCLUDE USING gist (moyenId WITH =, tsrange(debut, fin, '[)') WITH &&) WHERE statut = 'CONFIRMEE'`) et le CHECK
`fin > debut`. Une réservation annulée ne compte plus.

**Droits** : réserver — toute personne connectée ; modifier (avant le début) ou annuler (avant la fin) — l'auteur, ou qui
peut modifier « Moyens généraux » (`GENERAL_MEANS` / UPDATE). **Trace** : une annulation garde la ligne (`ANNULEE`) et
écrit au journal d'audit `field = "annulation"` (qui, quand, motif en `newValue`), lu par l'écran. **Notification** à
l'auteur à la confirmation, à la modification et à l'annulation (`notifyUser`, lien vers le jour).

| Porte | Contenu |
|---|---|
| `partage.ts` | règles pures : heure d'Algérie, `refusDuCreneau`, `etatDeLaSalle`, `decouperJournee`, `messageConflit`, `lireReglesSalle`, interrupteurs |
| `api.ts` | serveur : `sallesReservables`, `reservationsDeLaSalle`, `annulationsDeLaSalle`, `conflitsDeReservation`, `sallesEtReservations` |
| `actions.ts` | `reserverMoyenGeneral`, `modifierReservationSalle`, `annulerReservationMoyenGeneral` (motif facultatif) ; `creerMoyenGeneral`, `modifierMoyenGeneral`, `archiverMoyenGeneral` — clé historique `moyens-generaux-registre-actions`, toutes réversibles (journal des effets) |

Tests : `domaine/planning.test.ts` (pur), `reservation-flow.test.ts` (base locale : chaque refus, la course, la contrainte),
`src/lib/effets/reversibles-salles.test.ts` (annuler les gestes).

**Historique.** Né « registre des moyens généraux » (véhicules, assurances, contrats, entretiens). La Direction a tranché le
02/11 : chez Adventum, « moyens généraux » désigne la **caisse d'avance** (`src/lib/actions/petty-cash-actions.ts`, écran
`/moyens-generaux`). Les tables `MoyenGeneral` / `MoyenGeneralReservation` restent (aucune migration destructive) et ne
servent qu'aux salles — les autres natures y sont inertes.
