/**
 * LE VERROUILLAGE DU WEBMAIL — par adresse ET par adresse IP.
 *
 * Deux compteurs, deux raisons :
 *   • **par adresse** (5 échecs) : on ne devine pas le mot de passe d'une boîte précise ;
 *   • **par IP** (30 échecs) : on ne passe pas en revue toutes les adresses de l'entreprise depuis une même machine.
 *     Le seuil est plus haut parce que tout un bureau sort souvent par la même IP : cinq fautes de frappe de
 *     collègues différents ne doivent pas fermer le webmail à tout l'étage.
 *
 * Les compteurs vivent dans la table `LoginAttempt` déjà utilisée par la connexion de la plateforme, sous des clés
 * PRÉFIXÉES (`webmail:` et `webmail-ip:`) : verrouiller le webmail d'une adresse ne verrouille pas sa connexion à la
 * plateforme, et inversement.
 *
 * Fenêtre glissante de 15 min ; verrou de 15 min qui double à chaque palier, plafonné à 2 h (comme `login-throttle`).
 *
 * Module PUR — la règle reçoit l'état et l'heure, rend le nouvel état.
 */

export const SEUIL_ADRESSE = 5;
export const SEUIL_IP = 30;
const FENETRE_MS = 15 * 60_000;
const VERROU_BASE_MS = 15 * 60_000;
const VERROU_MAX_MS = 2 * 60 * 60_000;

export const cleVerrouAdresse = (email: string) => `webmail:${email.trim().toLowerCase()}`;
export const cleVerrouIp = (ip: string) => `webmail-ip:${ip.trim()}`;

export interface EtatCompteur {
  failures: number;
  lockedUntil: Date | null;
  lastAttempt: Date;
}

/** Le compteur est-il verrouillé à l'instant `maintenant` ? */
export function estVerrouille(etat: Pick<EtatCompteur, "lockedUntil"> | null, maintenant: Date): boolean {
  return !!etat?.lockedUntil && etat.lockedUntil.getTime() > maintenant.getTime();
}

/** Le nouvel état après un échec, pour un seuil donné. */
export function apresEchec(etat: EtatCompteur | null, seuil: number, maintenant: Date): EtatCompteur & { verrouilleMaintenant: boolean } {
  const encoreVerrouille = estVerrouille(etat, maintenant);
  const dansLaFenetre = !!etat && maintenant.getTime() - etat.lastAttempt.getTime() < FENETRE_MS;
  const failures = (dansLaFenetre || encoreVerrouille ? etat!.failures : 0) + 1;

  let lockedUntil: Date | null = encoreVerrouille ? etat!.lockedUntil : null;
  let verrouilleMaintenant = false;
  if (failures >= seuil && !lockedUntil) {
    const palier = Math.floor(failures / seuil);
    lockedUntil = new Date(maintenant.getTime() + Math.min(VERROU_BASE_MS * 2 ** (palier - 1), VERROU_MAX_MS));
    verrouilleMaintenant = true;
  }
  return { failures, lockedUntil, lastAttempt: maintenant, verrouilleMaintenant };
}
