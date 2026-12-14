/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA RÉSERVATION DE LA SALLE DE RÉUNION (14/12/2026) — règles PURES, sans import serveur (le navigateur les lit aussi).
 *
 *   • l'HEURE D'ALGÉRIE : Africa/Algiers = UTC+1 toute l'année (pas d'heure d'été depuis 1981) ; tout instant est rangé en
 *     UTC en base et lu ici en heure locale ;
 *   • les RÈGLES d'un créneau (heures et jours d'ouverture, durées minimale et maximale, horizon), réglables par variables
 *     d'environnement (`lireReglesSalle`) ; le serveur les applique, l'écran ne fait que les rappeler ;
 *   • l'ÉTAT de la salle maintenant (« Occupée jusqu'à 11:30 », « Libre jusqu'à 14:00 ») et le DÉCOUPAGE d'une journée en
 *     créneaux occupés et libres ;
 *   • le MESSAGE de refus d'un chevauchement : quel créneau est pris, et par qui.
 *
 * Un créneau est l'intervalle [début, fin[ : deux réservations bout à bout (10:00–11:00 puis 11:00–12:00) ne se
 * chevauchent pas. La base le garantit aussi (contrainte d'exclusion, migration 20270250500000).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import { lireInstant } from "./registre";

const HEURE = 3_600_000;
const MINUTE = 60_000;
/** Africa/Algiers : UTC+1, sans heure d'été. */
const DECALAGE_ALGER = HEURE;

export interface Creneau { debut: Date; fin: Date }

// ───────────────────────── L'heure d'Algérie ─────────────────────────

const local = (d: Date) => new Date(d.getTime() + DECALAGE_ALGER);
const deux = (n: number) => String(n).padStart(2, "0");

/** « 2026-12-17 » — le jour d'Algérie d'un instant. */
export function jourAlger(d: Date): string {
  const a = local(d);
  return `${a.getUTCFullYear()}-${deux(a.getUTCMonth() + 1)}-${deux(a.getUTCDate())}`;
}

/** Les minutes écoulées depuis minuit, heure d'Algérie. */
export function minutesAlger(d: Date): number {
  const a = local(d);
  return a.getUTCHours() * 60 + a.getUTCMinutes();
}

/** 0 = dimanche … 6 = samedi, en Algérie. */
export function jourDeSemaineAlger(d: Date): number {
  return local(d).getUTCDay();
}

/** L'instant d'un jour d'Algérie (« 2026-12-17 ») à `minutes` après minuit ; `null` si la date est illisible. */
export function instantAlger(jour: string, minutes = 0): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(jour);
  if (!m) return null;
  const [a, mo, j] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const base = new Date(Date.UTC(a, mo, j));
  if (base.getUTCFullYear() !== a || base.getUTCMonth() !== mo || base.getUTCDate() !== j) return null;
  return new Date(base.getTime() + minutes * MINUTE - DECALAGE_ALGER);
}

/** Le jour d'Algérie décalé de `n` jours. */
export function decalerJour(jour: string, n: number): string {
  const d = instantAlger(jour, 12 * 60);
  return d ? jourAlger(new Date(d.getTime() + n * 24 * HEURE)) : jour;
}

/** « 10:00 » — heure d'Algérie. */
export function heureAlger(d: Date): string {
  const a = local(d);
  return `${deux(a.getUTCHours())}:${deux(a.getUTCMinutes())}`;
}

/** « 08:00 » depuis des minutes après minuit. */
export function heureDeMinutes(minutes: number): string {
  return `${deux(Math.floor(minutes / 60))}:${deux(minutes % 60)}`;
}

/** « 1 h 30 », « 45 min », « 2 h ». */
export function libelleDuree(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${deux(r)}` : `${h} h`;
}

export const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"] as const;

/** « jeudi 17 décembre 2026 » (sans l'année quand `annee` est faux). */
export function libelleJour(jour: string, annee = true): string {
  const d = instantAlger(jour, 12 * 60);
  if (!d) return jour;
  const a = local(d);
  return `${JOURS[a.getUTCDay()]} ${a.getUTCDate()} ${MOIS[a.getUTCMonth()]}${annee ? ` ${a.getUTCFullYear()}` : ""}`;
}

/** « jeudi 17 décembre, 10:00–11:00 » — un créneau dit comme on le dit. */
export function libelleCreneau(c: Creneau): string {
  return `${libelleJour(jourAlger(c.debut), false)}, ${heureAlger(c.debut)}–${heureAlger(c.fin)}`;
}

/** Les 7 jours de la semaine d'un jour, du dimanche (premier jour ouvré en Algérie) au samedi. */
export function joursDeLaSemaine(jour: string): string[] {
  const d = instantAlger(jour, 12 * 60);
  const premier = d ? decalerJour(jour, -jourDeSemaineAlger(d)) : jour;
  return Array.from({ length: 7 }, (_, i) => decalerJour(premier, i));
}

// ───────────────────────── Les règles ─────────────────────────

export interface ReglesSalle {
  /** Minutes après minuit, heure d'Algérie. */
  ouverture: number;
  fermeture: number;
  dureeMinMinutes: number;
  dureeMaxMinutes: number;
  /** 0 = dimanche … 6 = samedi. */
  joursOuverts: readonly number[];
  /** On réserve au plus tant de jours à l'avance. */
  horizonJours: number;
}

/** Par défaut : du dimanche au jeudi, 08:00–18:00, de 15 min à 4 h, un an à l'avance au plus. */
export const REGLES_SALLE_PAR_DEFAUT: ReglesSalle = {
  ouverture: 8 * 60, fermeture: 18 * 60, dureeMinMinutes: 15, dureeMaxMinutes: 4 * 60, joursOuverts: [0, 1, 2, 3, 4], horizonJours: 365,
};

const lireHeure = (brut: string | undefined): number | null => {
  const m = /^\s*(\d{1,2})[:h](\d{2})\s*$/.exec(brut ?? "");
  if (!m) return null;
  const t = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && t <= 24 * 60 ? t : null;
};
const lireEntier = (brut: string | undefined, min: number, max: number): number | null => {
  if (!brut || !/^\s*\d+\s*$/.test(brut)) return null;
  const n = Number(brut);
  return n >= min && n <= max ? n : null;
};

/**
 * LES RÈGLES EN VIGUEUR — réglables sans une ligne de code (Render › Environment) :
 * `SALLES_HEURE_OUVERTURE` / `SALLES_HEURE_FERMETURE` (« 08:00 »), `SALLES_DUREE_MIN_MINUTES`, `SALLES_DUREE_MAX_MINUTES`,
 * `SALLES_JOURS_OUVERTS` (« 0,1,2,3,4 », 0 = dimanche), `SALLES_HORIZON_JOURS`. Une valeur illisible garde le défaut.
 */
export function lireReglesSalle(env: Record<string, string | undefined> = {}): ReglesSalle {
  const d = REGLES_SALLE_PAR_DEFAUT;
  let ouverture = lireHeure(env.SALLES_HEURE_OUVERTURE) ?? d.ouverture;
  let fermeture = lireHeure(env.SALLES_HEURE_FERMETURE) ?? d.fermeture;
  if (fermeture <= ouverture) { ouverture = d.ouverture; fermeture = d.fermeture; }
  let dureeMinMinutes = lireEntier(env.SALLES_DUREE_MIN_MINUTES, 1, 24 * 60) ?? d.dureeMinMinutes;
  let dureeMaxMinutes = lireEntier(env.SALLES_DUREE_MAX_MINUTES, 1, 24 * 60) ?? d.dureeMaxMinutes;
  if (dureeMaxMinutes < dureeMinMinutes) { dureeMinMinutes = d.dureeMinMinutes; dureeMaxMinutes = d.dureeMaxMinutes; }
  const jours = (env.SALLES_JOURS_OUVERTS ?? "").split(/[,\s]+/).filter(Boolean);
  const joursOuverts = jours.length && jours.every((j) => /^[0-6]$/.test(j)) ? [...new Set(jours.map(Number))].sort() : d.joursOuverts;
  const horizonJours = lireEntier(env.SALLES_HORIZON_JOURS, 1, 3650) ?? d.horizonJours;
  return { ouverture, fermeture, dureeMinMinutes, dureeMaxMinutes, joursOuverts, horizonJours };
}

/** « du dimanche au jeudi » ; « lundi, mercredi » quand les jours ne se suivent pas. */
export function libelleJoursOuverts(jours: readonly number[]): string {
  const j = [...jours].sort();
  if (!j.length) return "aucun jour";
  if (j.length === 7) return "tous les jours";
  const suivis = j.every((x, i) => i === 0 || x === j[i - 1]! + 1);
  return suivis && j.length > 2 ? `du ${JOURS[j[0]!]} au ${JOURS[j[j.length - 1]!]}` : j.map((x) => JOURS[x]).join(", ");
}

/** « Ouverte du dimanche au jeudi, 08:00–18:00 · de 15 min à 4 h par réservation. » */
export function libelleRegles(r: ReglesSalle): string {
  return `Ouverte ${libelleJoursOuverts(r.joursOuverts)}, ${heureDeMinutes(r.ouverture)}–${heureDeMinutes(r.fermeture)} · de ${libelleDuree(r.dureeMinMinutes)} à ${libelleDuree(r.dureeMaxMinutes)} par réservation.`;
}

// ───────────────────────── Le créneau saisi ─────────────────────────

/**
 * Un créneau SAISI : `debut` « AAAA-MM-JJTHH:MM » (ou la date seule : 08:00), `fin` « HH:MM » le même jour ou une
 * date-heure complète ; sans fin, une heure. N'ordonne rien (une fin avant le début est rendue telle quelle, pour que le
 * refus dise ce qui ne va pas) ; `null` : illisible.
 */
export function lireCreneauSaisi(debut: string | null | undefined, fin?: string | null): Creneau | null {
  // « 2026-02-31 » n'existe pas : refusé plutôt que glissé au 3 mars.
  if (!instantAlger(String(debut ?? "").trim().slice(0, 10))) return null;
  const d = lireInstant(debut, "08:00");
  if (!d) return null;
  if (!fin) return { debut: d, fin: new Date(d.getTime() + HEURE) };
  const f = lireInstant(/^\d{1,2}[:h]\d{2}$/.test(fin.trim()) ? `${String(debut).trim().slice(0, 10)}T${fin.trim()}` : fin, "18:00");
  return f ? { debut: d, fin: f } : null;
}

/**
 * POURQUOI CE CRÉNEAU EST REFUSÉ — `null` : il respecte les règles. Ne regarde pas les autres réservations (le serveur
 * le fait sous verrou). Ordre des refus : ordre, durée nulle, passé, jour, heures, durées, horizon.
 */
export function refusDuCreneau(c: Creneau, regles: ReglesSalle, maintenant: Date): string | null {
  const debut = c.debut.getTime();
  const fin = c.fin.getTime();
  if (fin === debut) return "La durée est nulle : l'heure de fin doit suivre l'heure de début.";
  if (fin < debut) return `L'heure de fin (${heureAlger(c.fin)}) précède l'heure de début (${heureAlger(c.debut)}).`;
  if (debut < maintenant.getTime()) return `Ce créneau commence dans le passé (${libelleJour(jourAlger(c.debut), false)} à ${heureAlger(c.debut)}) : choisissez une heure à venir.`;
  const jour = jourAlger(c.debut);
  if (jourAlger(new Date(fin - 1)) !== jour) return "Une réservation tient dans une seule journée.";
  const jds = jourDeSemaineAlger(c.debut);
  if (!regles.joursOuverts.includes(jds)) return `La salle ne se réserve pas le ${JOURS[jds]} (ouverte ${libelleJoursOuverts(regles.joursOuverts)}).`;
  const m0 = minutesAlger(c.debut);
  const m1 = m0 + (fin - debut) / MINUTE;
  if (m0 < regles.ouverture || m1 > regles.fermeture) {
    return `La salle se réserve de ${heureDeMinutes(regles.ouverture)} à ${heureDeMinutes(regles.fermeture)} : le créneau ${heureAlger(c.debut)}–${heureAlger(c.fin)} en sort.`;
  }
  const duree = (fin - debut) / MINUTE;
  if (duree < regles.dureeMinMinutes) return `Une réservation dure au moins ${libelleDuree(regles.dureeMinMinutes)}.`;
  if (duree > regles.dureeMaxMinutes) return `Une réservation dure au plus ${libelleDuree(regles.dureeMaxMinutes)} (demandé : ${libelleDuree(duree)}).`;
  if (debut > maintenant.getTime() + regles.horizonJours * 24 * HEURE) return `On réserve au plus ${regles.horizonJours} jours à l'avance.`;
  return null;
}

/** Deux créneaux [début, fin[ se chevauchent-ils ? Bout à bout : non. */
export function seChevauchent(a: Creneau, b: Creneau): boolean {
  return a.debut.getTime() < b.fin.getTime() && b.debut.getTime() < a.fin.getTime();
}

// ───────────────────────── Le refus d'un chevauchement ─────────────────────────

export interface ReservationLue extends Creneau {
  id: string;
  objet: string;
  participants: number | null;
  reserveParId: string;
  /** Le nom de la personne qui a réservé (« Quelqu'un » s'il est introuvable). */
  parNom: string;
}

/** « La Salle de réunion est déjà prise : jeudi 17 décembre, 10:00–11:00, réservée par Imene B. (« Comité »). » */
export function messageConflit(salle: string, pris: readonly Pick<ReservationLue, "debut" | "fin" | "objet" | "parNom">[]): string {
  const liste = pris.map((p) => `${libelleCreneau(p)}, réservée par ${p.parNom} (« ${p.objet} »)`).join(" ; ");
  return `${salle} est déjà prise sur ce créneau : ${liste}. Choisissez un autre horaire.`;
}

// ───────────────────────── L'état maintenant ─────────────────────────

export type EtatSalle =
  | { genre: "occupee"; jusqua: Date; reservation: ReservationLue }
  | { genre: "libre"; jusqua: Date; parUneReservation: boolean }
  | { genre: "fermee"; prochaineOuverture: Date | null };

/** La fin d'une suite de réservations bout à bout qui commence par `r`. */
function finDeLaSuite(r: Creneau, toutes: readonly Creneau[]): Date {
  let fin = r.fin;
  for (let encore = true; encore;) {
    encore = false;
    for (const x of toutes) {
      if (x.debut.getTime() <= fin.getTime() && x.fin.getTime() > fin.getTime()) { fin = x.fin; encore = true; }
    }
  }
  return fin;
}

/** La prochaine ouverture après `maintenant` (dans les 14 jours), `null` si la salle n'ouvre jamais. */
function prochaineOuverture(maintenant: Date, regles: ReglesSalle): Date | null {
  const aujourdhui = jourAlger(maintenant);
  for (let i = 0; i < 14; i++) {
    const jour = decalerJour(aujourdhui, i);
    const o = instantAlger(jour, regles.ouverture);
    if (o && o.getTime() > maintenant.getTime() && regles.joursOuverts.includes(jourDeSemaineAlger(o))) return o;
  }
  return null;
}

/**
 * L'ÉTAT DE LA SALLE MAINTENANT. Occupée : jusqu'à la fin de la réservation en cours, prolongée par celles qui la suivent
 * bout à bout. Libre : jusqu'à la prochaine réservation du jour, sinon jusqu'à la fermeture. Hors des heures ou des jours
 * d'ouverture : fermée, avec la prochaine ouverture.
 */
export function etatDeLaSalle(reservations: readonly ReservationLue[], maintenant: Date, regles: ReglesSalle): EtatSalle {
  const t = maintenant.getTime();
  const enCours = reservations.find((r) => r.debut.getTime() <= t && t < r.fin.getTime());
  if (enCours) return { genre: "occupee", jusqua: finDeLaSuite(enCours, reservations), reservation: enCours };
  const jour = jourAlger(maintenant);
  const ouverture = instantAlger(jour, regles.ouverture)!;
  const fermeture = instantAlger(jour, regles.fermeture)!;
  if (!regles.joursOuverts.includes(jourDeSemaineAlger(maintenant)) || t < ouverture.getTime() || t >= fermeture.getTime()) {
    return { genre: "fermee", prochaineOuverture: prochaineOuverture(maintenant, regles) };
  }
  const suivante = reservations
    .filter((r) => r.debut.getTime() > t && r.debut.getTime() < fermeture.getTime())
    .sort((a, b) => a.debut.getTime() - b.debut.getTime())[0];
  return suivante ? { genre: "libre", jusqua: suivante.debut, parUneReservation: true } : { genre: "libre", jusqua: fermeture, parUneReservation: false };
}

/** « Occupée jusqu'à 11:30 », « Libre jusqu'à 14:00 », « Fermée — ouvre dimanche à 08:00 ». */
export function libelleEtat(e: EtatSalle, maintenant: Date): string {
  if (e.genre === "occupee") return `Occupée jusqu'à ${heureAlger(e.jusqua)}`;
  if (e.genre === "libre") return e.parUneReservation ? `Libre jusqu'à ${heureAlger(e.jusqua)}` : `Libre jusqu'à la fermeture (${heureAlger(e.jusqua)})`;
  if (!e.prochaineOuverture) return "Fermée";
  const memeJour = jourAlger(e.prochaineOuverture) === jourAlger(maintenant);
  const demain = jourAlger(e.prochaineOuverture) === decalerJour(jourAlger(maintenant), 1);
  const quand = memeJour ? "aujourd'hui" : demain ? "demain" : JOURS[jourDeSemaineAlger(e.prochaineOuverture)];
  return `Fermée — ouvre ${quand} à ${heureAlger(e.prochaineOuverture)}`;
}

// ───────────────────────── La journée découpée ─────────────────────────

export type Segment =
  | { genre: "occupe"; debut: Date; fin: Date; reservation: ReservationLue }
  | { genre: "libre"; debut: Date; fin: Date };

/**
 * UNE JOURNÉE EN CRÉNEAUX, des heures d'ouverture : les réservations (occupé) et les trous entre elles (libre). Un jour
 * fermé ne rend que ses réservations éventuelles. Les créneaux libres déjà passés tombent ; celui en cours commence à
 * `maintenant`, arrondi aux 5 minutes suivantes. Un libre plus court que la durée minimale n'est pas proposé.
 */
export function decouperJournee(jour: string, reservations: readonly ReservationLue[], regles: ReglesSalle, maintenant: Date): Segment[] {
  const ouverture = instantAlger(jour, regles.ouverture);
  const fermeture = instantAlger(jour, regles.fermeture);
  if (!ouverture || !fermeture) return [];
  const duJour = reservations
    .filter((r) => jourAlger(r.debut) === jour)
    .sort((a, b) => a.debut.getTime() - b.debut.getTime());
  const out: Segment[] = [];
  const ouvert = regles.joursOuverts.includes(jourDeSemaineAlger(ouverture));
  const arrondi = Math.ceil(maintenant.getTime() / (5 * MINUTE)) * 5 * MINUTE;
  const libre = (a: number, b: number) => {
    const debut = Math.max(a, arrondi);
    if (ouvert && b - debut >= regles.dureeMinMinutes * MINUTE) out.push({ genre: "libre", debut: new Date(debut), fin: new Date(b) });
  };
  let curseur = ouverture.getTime();
  for (const r of duJour) {
    libre(curseur, Math.min(r.debut.getTime(), fermeture.getTime()));
    out.push({ genre: "occupe", debut: r.debut, fin: r.fin, reservation: r });
    curseur = Math.max(curseur, r.fin.getTime());
  }
  libre(curseur, fermeture.getTime());
  return out;
}

/** Les minutes d'un créneau. */
export const dureeMinutes = (c: Creneau) => Math.round((c.fin.getTime() - c.debut.getTime()) / MINUTE);
