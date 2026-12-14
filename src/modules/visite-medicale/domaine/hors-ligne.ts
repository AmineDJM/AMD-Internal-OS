/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « MA JOURNÉE » HORS LIGNE — les règles de la copie gardée dans le téléphone (lot 5 du plan CRM & délégués, 12/2026).
 *
 * Décision du Super Admin (14/12/2026) : la copie ne contient que ce que l'écran montre déjà au délégué (la journée,
 * le panel — nom, spécialité, établissement, wilaya, lettre —, la dernière visite de chaque praticien sans le texte du
 * compte rendu, le sac et la gamme), et elle vit 7 JOURS AU PLUS : remplacée à chaque ouverture avec du réseau,
 * effacée à la déconnexion ou quand une autre personne se connecte, refusée au-delà de 7 jours.
 *
 * Le service worker (`public/sw.js`, JavaScript sans import) recopie ces deux constantes ; `hors-ligne.test.ts`
 * vérifie qu'elles y sont les mêmes.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** La copie de « Ma journée » est refusée au-delà de cet âge. */
export const COPIE_HORS_LIGNE_MAX_JOURS = 7;

/** Le cache du navigateur qui la garde (Cache Storage), effacé à chaque passage par /login. */
export const CACHE_JOURNEE_HORS_LIGNE = "amd-journee-v1";

const MS_PAR_JOUR = 86_400_000;

/** La copie prise à `copieLe` peut-elle encore être montrée à `maintenant` ? Une date future ou illisible : non. */
export function copieEncoreValable(copieLe: number, maintenant: number): boolean {
  if (!Number.isFinite(copieLe) || copieLe > maintenant) return false;
  return maintenant - copieLe <= COPIE_HORS_LIGNE_MAX_JOURS * MS_PAR_JOUR;
}

const deux = (n: number) => String(n).padStart(2, "0");

/** Le bandeau de l'écran servi depuis la copie : « Hors ligne — données du 14/12 à 09:30 » (heure du téléphone). */
export function phraseCopieHorsLigne(copieLe: Date): string {
  return `Hors ligne — données du ${deux(copieLe.getDate())}/${deux(copieLe.getMonth() + 1)} à ${deux(copieLe.getHours())}:${deux(copieLe.getMinutes())}`;
}
