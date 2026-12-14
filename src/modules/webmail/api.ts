/**
 * PORTE SERVEUR du webmail autonome (`/webmail`) : connexion, session, gestes sur la boîte.
 * Lue par les pages et les routes de `src/app/webmail/` seulement. Réexporte la porte pure.
 */
export * from "./partage";
export { seConnecter, seDeconnecter, lireSession, type SessionWebmail, type IssueConnexion, type DepsConnexion, type VerdictImap } from "./infra/connexion";
export {
  ErreurBoite, cheminDossier, listerBoite, lireMessage, pieceJointe, marquer, deplacer, supprimer,
  lireRedaction, envoyer, enregistrerBrouillon, carnet, TAILLE_MAX_PIECES, NOMBRE_MAX_PIECES,
} from "./infra/boite";
export {
  ipDuClient, estHttps, requeteDeConfiance, sessionDeLaRequete, sessionDeLaPage, poserCookie, effacerCookie,
  json, nonConnecte, requeteRefusee, reponseErreur, uidValide,
} from "./infra/http";
export { type MagasinSessions, type LigneSession, empreinteJeton } from "./infra/sessions";
export { type MagasinVerrous } from "./infra/verrous";
