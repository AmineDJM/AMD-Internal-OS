/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE POINTAGE À LA VISITE — les règles PURES (lot 6 du plan CRM & délégués, 12/2026).
 *
 * Décisions du Super Admin (14/12/2026) :
 *   - la position est prise UNIQUEMENT à l'envoi du compte rendu, jamais en continu ; après une notice affichée une fois
 *     dans « Ma journée », puis l'accord du téléphone. Un refus ou un échec ne bloque JAMAIS le rapport : « sans position ».
 *   - elle est gardée 12 MOIS, puis effacée (la visite reste) ;
 *   - le superviseur n'en voit que la DISTANCE à l'établissement, jamais les coordonnées ; c'est une information, jamais
 *     un blocage ;
 *   - un établissement reçoit ses coordonnées du premier pointage d'un délégué, que le superviseur VALIDE.
 *
 * Les délégués ne sont pas tous à l'aise avec la technique : côté délégué, aucun mot technique, aucune étape de plus.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Les positions des visites sont effacées au-delà de cet âge (tâche `terrain.positions-retention`). */
export const POSITION_CONSERVATION_MOIS = 12;

/** Une position moins précise ne propose pas les coordonnées d'un établissement (elle reste sur la visite). */
export const PRECISION_MAX_PROPOSITION_M = 150;

/** Le téléphone a ce temps pour donner sa position ; au-delà, le rapport part « sans position ». */
export const DELAI_POSITION_MS = 8_000;

export interface Position { lat: number; lng: number; precisionM: number | null; le: Date }

/** Lit la position envoyée avec un rapport ; `null` si elle manque ou n'a pas de sens (jamais d'erreur pour le délégué). */
export function lirePosition(champs: { lat?: string | null; lng?: string | null; precision?: string | null; le?: string | null }, maintenant: Date): Position | null {
  if (!champs.lat || !champs.lng) return null;
  const lat = Number(champs.lat);
  const lng = Number(champs.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null; // la valeur d'un capteur muet, pas un lieu
  const p = champs.precision ? Number(champs.precision) : null;
  const precisionM = p !== null && Number.isFinite(p) && p >= 0 ? p : null;
  const t = champs.le ? new Date(champs.le) : maintenant;
  // Une heure illisible ou dans le futur : l'heure de réception. Une position prise hors ligne garde la sienne.
  const le = Number.isNaN(t.getTime()) || t.getTime() > maintenant.getTime() + 5 * 60_000 ? maintenant : t;
  return { lat, lng, precisionM, le };
}

/** La distance à vol d'oiseau, en mètres (formule de haversine). */
export function distanceMetres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type LecturePointage =
  | { sorte: "SANS_POSITION" }
  | { sorte: "SANS_COORDONNEES" }
  | { sorte: "DISTANCE"; metres: number };

/** Ce que voit le superviseur pour une visite : la distance à l'établissement, ou pourquoi il n'y en a pas. */
export function lirePointage(visite: { lat: number | null; lng: number | null }, etablissement: { lat: number | null; lng: number | null } | null): LecturePointage {
  if (visite.lat === null || visite.lng === null) return { sorte: "SANS_POSITION" };
  if (!etablissement || etablissement.lat === null || etablissement.lng === null) return { sorte: "SANS_COORDONNEES" };
  return { sorte: "DISTANCE", metres: distanceMetres({ lat: visite.lat, lng: visite.lng }, { lat: etablissement.lat, lng: etablissement.lng }) };
}

/** La phrase du superviseur : « à 120 m de l'établissement », « à 14 km », « sans position »… */
export function phrasePointage(l: LecturePointage): string {
  if (l.sorte === "SANS_POSITION") return "sans position";
  if (l.sorte === "SANS_COORDONNEES") return "position prise — l'établissement n'a pas encore de coordonnées";
  const m = l.metres;
  if (m < 1_000) return `à ${Math.max(10, Math.round(m / 10) * 10)} m de l'établissement`;
  return `à ${m < 10_000 ? (Math.round(m / 100) / 10).toLocaleString("fr-FR") : Math.round(m / 1_000)} km de l'établissement`;
}

/**
 * Le premier pointage d'un établissement sans coordonnées PROPOSE sa position — seulement si elle est assez précise et
 * qu'aucune proposition n'attend déjà. Le superviseur la valide (jamais automatique).
 */
export function proposeCoordonnees(
  position: Position | null,
  etablissement: { lat: number | null; lng: number | null; propositionLat: number | null } | null,
): boolean {
  if (!position || !etablissement) return false;
  if (etablissement.lat !== null && etablissement.lng !== null) return false;
  if (etablissement.propositionLat !== null) return false;
  return position.precisionM !== null && position.precisionM <= PRECISION_MAX_PROPOSITION_M;
}

/** La date en deçà de laquelle une position de visite s'efface (12 mois). */
export function limiteConservation(maintenant: Date): Date {
  const d = new Date(maintenant);
  d.setMonth(d.getMonth() - POSITION_CONSERVATION_MOIS);
  return d;
}

/**
 * LA NOTICE montrée une fois au délégué, avant la première position — courte, sans mot technique (décision du
 * 14/12/2026 : les délégués ne sont pas tous à l'aise avec la technique).
 */
export const NOTICE_POINTAGE = {
  titre: "Votre position quand vous enregistrez une visite",
  lignes: [
    "Quand vous appuyez sur « Enregistrer la visite », le téléphone note où vous êtes. Seulement à ce moment-là, jamais le reste du temps.",
    "Votre superviseur voit seulement la distance avec l'établissement, par exemple « à 120 m ».",
    "C'est gardé 12 mois. Si vous refusez, la visite est enregistrée quand même.",
  ],
  bouton: "D'accord",
} as const;
