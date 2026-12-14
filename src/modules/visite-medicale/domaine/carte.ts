/**
 * LA CARTE DES VISITES (lot 7 du plan CRM & délégués, 12/2026) — règles pures, sans base ni navigateur.
 *
 * Décisions du Super Admin (14/12/2026) :
 *   • fonds de carte OpenStreetMap, affichés par la bibliothèque Leaflet — gratuit, sans compte ni clé ; la mention
 *     « © OpenStreetMap » reste visible sur la carte (conditions d'usage) ;
 *   • le délégué voit sa journée (les visites numérotées dans l'ordre de « Ma journée ») et son panel ;
 *   • le superviseur voit les ÉTABLISSEMENTS visités par son équipe sur une journée — épinglés sur les coordonnées
 *     validées de l'établissement, JAMAIS sur la position du délégué (décision du lot 6 : la distance seulement).
 *
 * Un point = un établissement : deux médecins du même hôpital ne font qu'une épingle, qui les liste tous.
 * Un établissement sans coordonnées n'est pas sur la carte ; l'écran dit combien manquent, et pourquoi.
 */

/** Alger — le centre quand rien n'est encore sur la carte. */
export const CENTRE_PAR_DEFAUT = { lat: 36.7538, lng: 3.0588 } as const;
/** Le zoom qui montre le nord du pays, quand la carte est vide. */
export const ZOOM_PAR_DEFAUT = 6;

/** Les fonds de carte OpenStreetMap (politique d'usage : une adresse unique, la mention visible). */
export const TUILES_CARTE = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: "© OpenStreetMap",
  lienAttribution: "https://www.openstreetmap.org/copyright",
  zoomMax: 19,
} as const;

/** La couleur d'une épingle : ce qui reste à faire, ce qui est fait, ce qui n'a pas eu lieu, un médecin du panel. */
export type TonPoint = "A_FAIRE" | "FAITE" | "NON_TENUE" | "PANEL";

export const COULEUR_TON: Record<TonPoint, string> = {
  A_FAIRE: "#2563eb",
  FAITE: "#16a34a",
  NON_TENUE: "#9ca3af",
  PANEL: "#7c3aed",
};

export const LEGENDE_TON: Record<TonPoint, string> = {
  A_FAIRE: "À faire",
  FAITE: "Faite",
  NON_TENUE: "Pas eu lieu",
  PANEL: "Médecin du panel",
};

/** Ce que le serveur envoie au navigateur : une épingle, déjà rédigée. Aucune position de délégué n'y figure. */
export interface PointCarte {
  /** L'établissement. */
  id: string;
  lat: number;
  lng: number;
  /** Le numéro dans la tournée du jour (le plus petit, si plusieurs visites ont lieu au même endroit). */
  numero: number | null;
  /** Le nom de l'établissement. */
  titre: string;
  /** Une ligne par médecin ou par visite : « 1. Dr Haddad — Cardiologie ». */
  lignes: string[];
  ton: TonPoint;
  /** L'itinéraire vers ces coordonnées, dans l'application de cartes du téléphone. */
  itineraire: string;
}

/** Une entrée à épingler, avant regroupement par établissement. */
export interface EntreeCarte {
  etablissementId: string | null;
  etablissement: string | null;
  lat: number | null;
  lng: number | null;
  numero: number | null;
  ligne: string;
  ton: TonPoint;
}

/** Des coordonnées utilisables : des nombres finis, dans les bornes du globe, et pas l'île nulle (0, 0). */
export function coordonneesUtilisables(lat: number | null | undefined, lng: number | null | undefined): boolean {
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return false;
  return !(lat === 0 && lng === 0);
}

/** L'itinéraire vers des coordonnées : l'application de cartes du téléphone s'ouvre dessus. */
export function itineraireVers(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

/**
 * LE TON D'UN ÉTABLISSEMENT où ont lieu plusieurs visites : s'il reste une visite à faire, il est « à faire » ;
 * sinon, s'il y en a une de faite, « faite » ; sinon « pas eu lieu ». Le panel n'a qu'un ton.
 */
export function tonDuGroupe(tons: readonly TonPoint[]): TonPoint {
  if (tons.includes("A_FAIRE")) return "A_FAIRE";
  if (tons.includes("FAITE")) return "FAITE";
  if (tons.includes("NON_TENUE")) return "NON_TENUE";
  return "PANEL";
}

/** Le ton d'une visite d'après son statut en base. */
export function tonDuStatut(statut: string): TonPoint {
  if (statut === "COMPLETED") return "FAITE";
  if (statut === "PLANNED") return "A_FAIRE";
  return "NON_TENUE";
}

/**
 * REGROUPER PAR ÉTABLISSEMENT — une épingle par établissement localisé, dans l'ordre du premier numéro (puis du nom) ;
 * les entrées sans coordonnées sont COMPTÉES, pas perdues : `sansPosition` les dit à l'écran.
 */
export function regrouperParEtablissement(entrees: readonly EntreeCarte[]): { points: PointCarte[]; sansPosition: number } {
  const groupes = new Map<string, { e: EntreeCarte; lignes: string[]; tons: TonPoint[]; numero: number | null }>();
  let sansPosition = 0;
  for (const e of entrees) {
    if (!e.etablissementId || !coordonneesUtilisables(e.lat, e.lng)) { sansPosition++; continue; }
    const g = groupes.get(e.etablissementId);
    if (!g) { groupes.set(e.etablissementId, { e, lignes: [e.ligne], tons: [e.ton], numero: e.numero }); continue; }
    g.lignes.push(e.ligne);
    g.tons.push(e.ton);
    if (e.numero !== null && (g.numero === null || e.numero < g.numero)) g.numero = e.numero;
  }
  const points = [...groupes.values()].map(({ e, lignes, tons, numero }): PointCarte => ({
    id: e.etablissementId!,
    lat: e.lat!,
    lng: e.lng!,
    numero,
    titre: e.etablissement?.trim() || "Établissement",
    lignes,
    ton: tonDuGroupe(tons),
    itineraire: itineraireVers(e.lat!, e.lng!),
  }));
  points.sort((a, b) => (a.numero ?? Infinity) - (b.numero ?? Infinity) || a.titre.localeCompare(b.titre, "fr"));
  return { points, sansPosition };
}

/** LA PHRASE de ce qui manque sur la carte — simple, avec la raison et le remède ; rien quand tout y est. */
export function phraseSansPosition(n: number, sorte: "visite" | "medecin"): string | null {
  if (n <= 0) return null;
  const quoi = sorte === "visite" ? (n === 1 ? "1 visite n'est" : `${n} visites ne sont`) : (n === 1 ? "1 médecin n'est" : `${n} médecins ne sont`);
  return `${quoi} pas sur la carte : l'établissement n'a pas encore de position. Elle arrive après la première visite, une fois validée par le superviseur.`;
}

/** Un jour `AAAA-MM-JJ` lu dans l'adresse ; à défaut (absent, mal écrit, impossible), aujourd'hui. */
export function lireJourCarte(brut: string | undefined, aujourdhui: Date): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(brut ?? "");
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3])) return d;
  }
  return new Date(aujourdhui.getFullYear(), aujourdhui.getMonth(), aujourdhui.getDate());
}
