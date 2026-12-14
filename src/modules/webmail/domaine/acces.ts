/**
 * LE WEBMAIL AUTONOME — qui peut entrer, combien de temps, et sous quel cookie.
 *
 * Le webmail est une application À PART, servie par le même site : une connexion propre (l'adresse et le
 * mot de passe de la boîte Infomaniak, vérifiés par une vraie connexion IMAP), une session propre (cookie
 * distinct de celui de la plateforme, limité au chemin `/webmail`), une interface propre (sans la barre
 * latérale de l'ERP). Une déconnexion d'un côté ne touche pas l'autre : les deux sessions ne partagent
 * ni cookie, ni table, ni chemin.
 *
 * Module PUR — aucune dépendance : importable par l'écran de connexion (navigateur) comme par le serveur.
 */

/** Les domaines de l'entreprise. Toute autre adresse est refusée AVANT toute connexion au fournisseur. */
export const DOMAINES_WEBMAIL = ["pharmagenedz.com", "adventumdz.com"] as const;

/** Le serveur Infomaniak — fixé côté serveur : jamais lu depuis le formulaire (pas de connexion vers un hôte choisi par l'utilisateur). */
export const SERVEUR_INFOMANIAK = { imapHost: "mail.infomaniak.com", imapPort: 993, smtpHost: "mail.infomaniak.com", smtpPort: 465 } as const;

/** Le chemin de l'application, et donc la PORTÉE du cookie : il n'est jamais envoyé aux pages de la plateforme. */
export const CHEMIN_WEBMAIL = "/webmail";
export const CHEMIN_CONNEXION_WEBMAIL = "/webmail/connexion";
/** Nom du cookie de session — distinct de celui d'Auth.js (`authjs.session-token`) et du portail (`amd_portal_session`). */
export const COOKIE_WEBMAIL = "amd_webmail";
/** En-tête exigé sur chaque appel à l'API du webmail : un formulaire d'un autre site ne sait pas le poser (anti-CSRF). */
export const ENTETE_WEBMAIL = "x-webmail";

/**
 * DURÉE D'UNE SESSION — une journée de travail au plus, et deux heures sans activité.
 * Le mot de passe de la boîte vit (chiffré) dans la ligne de session : plus elle est courte, moins il reste longtemps.
 */
export const DUREE_SESSION_MS = 12 * 60 * 60_000;
export const INACTIVITE_MAX_MS = 2 * 60 * 60_000;
/** On ne réécrit `lastSeenAt` qu'une fois par minute au plus (comme `UserSession`). */
export const RAFRAICHIR_ACTIVITE_MS = 60_000;

/** Les longueurs raisonnables d'un identifiant — au-delà, c'est une saisie fautive ou une attaque. */
const LONGUEUR_ADRESSE_MAX = 254;
const LONGUEUR_MOT_DE_PASSE_MAX = 512;

/** L'adresse telle qu'on la compare et qu'on la stocke : sans espaces, en minuscules. */
export function normaliserAdresse(brute: string | null | undefined): string {
  return (brute ?? "").trim().toLowerCase();
}

/**
 * L'adresse appartient-elle à l'un des domaines de l'entreprise ?
 *
 * Domaine EXACT : `x@sous.pharmagenedz.com` ou `x@pharmagenedz.com.evil.io` sont refusés. Une partie locale
 * simple (pas d'espace, pas de second `@`).
 */
export function adresseAutorisee(brute: string | null | undefined): boolean {
  const a = normaliserAdresse(brute);
  if (!a || a.length > LONGUEUR_ADRESSE_MAX) return false;
  const m = /^([^\s@]+)@([^\s@]+)$/.exec(a);
  if (!m) return false;
  return (DOMAINES_WEBMAIL as readonly string[]).includes(m[2]!);
}

export type RefusSaisie = "adresse-vide" | "domaine-refuse" | "mot-de-passe-vide" | "saisie-trop-longue";

/** Contrôle de la saisie AVANT tout appel réseau ou base : `null` = la saisie peut être essayée. */
export function controlerSaisie(email: string | null | undefined, motDePasse: string | null | undefined): RefusSaisie | null {
  const a = normaliserAdresse(email);
  if (!a) return "adresse-vide";
  if (!motDePasse) return "mot-de-passe-vide";
  if (a.length > LONGUEUR_ADRESSE_MAX || motDePasse.length > LONGUEUR_MOT_DE_PASSE_MAX) return "saisie-trop-longue";
  if (!adresseAutorisee(a)) return "domaine-refuse";
  return null;
}

export type ResultatConnexion =
  | RefusSaisie
  | "verrouille"
  | "identifiants-refuses"
  | "serveur-injoignable"
  | "ok";

/** Les phrases de l'écran de connexion — volontairement sans détail qui aide à deviner (anti-énumération). */
export const MESSAGE_CONNEXION: Record<Exclude<ResultatConnexion, "ok">, string> = {
  "adresse-vide": "Saisissez votre adresse e-mail.",
  "mot-de-passe-vide": "Saisissez le mot de passe de votre boîte.",
  "saisie-trop-longue": "Adresse ou mot de passe invalide.",
  "domaine-refuse": "Ce webmail est réservé aux adresses @pharmagenedz.com et @adventumdz.com.",
  verrouille: "Trop de tentatives. Réessayez plus tard.",
  "identifiants-refuses": "Adresse ou mot de passe incorrect.",
  "serveur-injoignable": "Le serveur de messagerie ne répond pas pour le moment. Réessayez dans un instant.",
};

/** Une session est-elle encore valable à l'instant `maintenant` ? (absolue ET inactivité). */
export function sessionValable(
  s: { expiresAt: Date; lastSeenAt: Date; revokedAt: Date | null },
  maintenant: Date,
): boolean {
  if (s.revokedAt) return false;
  if (s.expiresAt.getTime() <= maintenant.getTime()) return false;
  return maintenant.getTime() - s.lastSeenAt.getTime() < INACTIVITE_MAX_MS;
}

/** Faut-il réécrire l'activité de la session ? (au plus une fois par minute). */
export function doitRafraichirActivite(lastSeenAt: Date, maintenant: Date): boolean {
  return maintenant.getTime() - lastSeenAt.getTime() >= RAFRAICHIR_ACTIVITE_MS;
}

/** Les attributs du cookie de session : httpOnly, limité à `/webmail`, `Secure` en HTTPS, `SameSite=Lax`. */
export function optionsCookieWebmail(secure: boolean, maxAgeSec = Math.floor(DUREE_SESSION_MS / 1000)) {
  return { httpOnly: true, sameSite: "lax" as const, secure, path: CHEMIN_WEBMAIL, maxAge: maxAgeSec };
}
