/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CE QUI A ÉTÉ APPROUVÉ EN AMONT D'UN ORDRE — sa forme, et la liste « Déjà validé » de la fiche du centre de paiement.
 *
 * UNE lecture (`infra/approbateurs-amont.ts`) sert deux usages : la SÉPARATION DES TÂCHES (qui a approuvé n'autorise pas)
 * et la FICHE (ce qui est déjà validé). Avant la recette du 01/12/2026, la fiche ne connaissait que ce que les briques des
 * métiers lui apportaient : une prise en charge (congrès national ou international) n'en avait aucune, et la fiche
 * disait « Aucune validation en amont connue pour cette origine » sur l'ordre même où la garde écartait le Directeur
 * Général (« Approbateur = décideur ») pour avoir validé le total. La fiche nomme désormais chaque approbation que la
 * garde connaît — le circuit de la demande (N+1, Directeur des opérations, Direction Marketing), la validation du total
 * par le DG, le visa du centre, le centre de validations — sauf celles qu'une brique dit déjà, mieux (le poste accordé et
 * son montant, la porte du DG et son état) : une étape de brique porte alors sa `cle`, et l'approbation de même nature
 * ne se répète pas.
 *
 * Module PUR : importable par l'écran comme par le chargeur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import type { EtapeChaine } from "./contexte-decision";

export type NatureApprobation =
  /** Une étape APPROUVÉE du centre de validations (`ValidationStep`). */
  | "ETAPE_VALIDATION"
  /**
   * Une étape APPROUVÉE du circuit de la demande (`WorkflowStepEvent`) : N+1, Directeur des opérations, prévalidation… —
   * et, pour un matériel promotionnel, une étape VALIDÉE de son circuit, lue dans son journal (recette 03/12/2026).
   */
  | "CIRCUIT"
  /** La validation du TOTAL d'une demande Ad & Pro par le Directeur Général (porte du DG). */
  | "PORTE_DG"
  /** Le visa du centre Ad & Pro. */
  | "VISA_CENTRE"
  /** L'accord d'un poste Ad & Pro (Direction Marketing). */
  | "POSTE_ACCORD"
  /** Le « premier temps » d'un poste (`opsDecidedById`) — franchi d'office depuis le 27/10/2026. */
  | "POSTE_PREMIER_TEMPS";

export interface ApprobationEnAmont {
  acteurId: string;
  /** Le nom de la personne (celui du journal du circuit, sinon celui du compte) — `null` tant qu'il n'est pas lu. */
  nom: string | null;
  nature: NatureApprobation;
  /** Ce qui a été approuvé, en clair : « Validation (Directeur des opérations) », « Visa du centre Ad & Pro »… */
  etape: string;
  le: Date | null;
  montant: number | null;
}

/** La porte du DG se journalise aussi dans le circuit de la demande, sous cette étape (`ad-pro/infra/porte-dg.ts`). */
export const SLUG_PORTE_DG = "dg-total";
export const ETAPE_PORTE_DG = "Validation du total (Directeur Général)";

/** La `cle` d'une étape de brique qui dit DÉJÀ cette approbation (`null` : aucune brique ne la dit). */
const DITE_PAR: Record<NatureApprobation, string | null> = {
  POSTE_ACCORD: "POSTE", POSTE_PREMIER_TEMPS: "POSTE", PORTE_DG: "PORTE_DG", CIRCUIT: null, ETAPE_VALIDATION: null, VISA_CENTRE: null,
};

const temps = (d: Date | null): number => (d ? d.getTime() : Number.POSITIVE_INFINITY);
const jour = (d: Date): string => d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "Africa/Algiers" });
const dzd = (n: number): string => `${Math.round(n).toLocaleString("fr-FR")} DZD`;

/**
 * LES ÉTAPES « DÉJÀ VALIDÉ » tirées des approbations — une par étape et par personne (la plus récente : une étape
 * réapprouvée après un renvoi ne se compte qu'une fois), dans l'ordre où elles ont eu lieu, sans celles qu'une étape de
 * brique (`dejaDites`, par sa `cle`) dit déjà.
 */
export function etapesDesApprobations(approbations: readonly ApprobationEnAmont[], dejaDites: readonly EtapeChaine[] = []): EtapeChaine[] {
  const couvertes = new Set(dejaDites.map((e) => e.cle).filter((c): c is string => Boolean(c)));
  const retenues = new Map<string, ApprobationEnAmont>();
  for (const a of approbations) {
    const dite = DITE_PAR[a.nature];
    if (dite && couvertes.has(dite)) continue;
    const k = `${a.etape}|${a.acteurId}`;
    const avant = retenues.get(k);
    if (!avant) { retenues.set(k, a); continue; }
    // La plus récente (une date connue l'emporte sur une absente) ; le nom et le montant qu'une seule des deux lectures
    // porte ne se perdent pas (la porte du DG se lit sur sa ligne ET dans le journal du circuit).
    const recente = a.le && (!avant.le || a.le > avant.le) ? a : avant;
    const autre = recente === a ? avant : a;
    retenues.set(k, { ...recente, nom: recente.nom ?? autre.nom, montant: recente.montant ?? autre.montant });
  }
  return [...retenues.values()]
    .sort((x, y) => (temps(x.le) === temps(y.le) ? 0 : temps(x.le) < temps(y.le) ? -1 : 1))
    .map((a) => ({
      etape: a.etape,
      detail: [a.nom ?? "—", a.le ? jour(a.le) : null, a.montant != null ? dzd(a.montant) : null].filter(Boolean).join(" · "),
      etat: "OK" as const,
      cle: DITE_PAR[a.nature] ?? a.nature,
    }));
}
