/**
 * LES OBJECTIFS DE VENTE (lot 8 du plan CRM & délégués, 12/2026) — règles pures, sans base ni navigateur.
 *
 * Définition arrêtée par le Super Admin le 14/12/2026 :
 *   • une cible MENSUELLE par DÉLÉGUÉ, en DZD ;
 *   • le réalisé = les ventes LIVRÉES du canal PCH (quantité livrée × prix de vente des lignes importées), dans les
 *     établissements des secteurs du délégué ;
 *   • un établissement couvert par plusieurs délégués : sa vente se PARTAGE à parts égales — le total de l'équipe ne
 *     dépasse jamais la vente réelle ;
 *   • la cible est fixée par le superviseur pour son équipe (ou la Direction de la force de vente, pour tous).
 *
 * Le réalisé n'est jamais stocké : il se calcule à la lecture, donc il suit chaque import de ventes.
 */

/** Une vente d'un mois, déjà valorisée, rattachée à un établissement. */
export interface VenteEtablissement {
  institutionId: string;
  valeur: number;
}

/** Au-delà, une saisie est une faute de frappe (mille milliards de DZD par mois et par délégué). */
export const CIBLE_MAX_DZD = 1_000_000_000_000;

/**
 * LE RÉALISÉ PAR DÉLÉGUÉ — chaque vente va aux délégués qui couvrent son établissement, à parts égales.
 * Une vente dans un établissement que personne ne couvre n'est attribuée à personne.
 */
export function realiseParDelegue(
  ventes: readonly VenteEtablissement[],
  couverture: ReadonlyMap<string, readonly string[]>,
): Map<string, number> {
  const realise = new Map<string, number>();
  for (const v of ventes) {
    const delegues = [...new Set(couverture.get(v.institutionId) ?? [])];
    if (delegues.length === 0 || !Number.isFinite(v.valeur) || v.valeur === 0) continue;
    const part = v.valeur / delegues.length;
    for (const d of delegues) realise.set(d, (realise.get(d) ?? 0) + part);
  }
  for (const [d, n] of realise) realise.set(d, Math.round(n * 100) / 100);
  return realise;
}

/**
 * LIRE UNE CIBLE SAISIE — « 1 200 000 », « 1200000 », « 1 200 000,50 », « 1.200.000 » ; `null` si ce n'est pas un
 * montant (vide, lettres, négatif, démesuré). Le zéro est permis : « pas d'objectif de vente ce mois ».
 */
export function lireCibleDzd(brut: string | null | undefined): number | null {
  let s = String(brut ?? "").replace(/[\s  ]/g, "").replace(/dzd|da$/i, "");
  if (!s) return null;
  // « 1.200.000 » (points de milliers) — plusieurs points, ou un seul suivi de trois chiffres exactement.
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0 || n > CIBLE_MAX_DZD) return null;
  return n;
}

/** Un mois `AAAA-MM` lu dans l'adresse ; à défaut, le mois courant. */
export function lireMoisObjectif(brut: string | null | undefined, maintenant: Date): { annee: number; mois: number } {
  const m = /^(\d{4})-(\d{2})$/.exec(brut ?? "");
  if (m) {
    const annee = Number(m[1]), mois = Number(m[2]);
    if (annee >= 2000 && annee <= 2100 && mois >= 1 && mois <= 12) return { annee, mois };
  }
  return { annee: maintenant.getFullYear(), mois: maintenant.getMonth() + 1 };
}

/** `AAAA-MM`. */
export function cleMois(p: { annee: number; mois: number }): string {
  return `${p.annee}-${String(p.mois).padStart(2, "0")}`;
}

/** Le mois d'avant ou d'après. */
export function moisVoisin(p: { annee: number; mois: number }, decalage: number): { annee: number; mois: number } {
  const d = new Date(p.annee, p.mois - 1 + decalage, 1);
  return { annee: d.getFullYear(), mois: d.getMonth() + 1 };
}

/** « décembre 2026 ». */
export function nomDuMois(p: { annee: number; mois: number }): string {
  return new Date(p.annee, p.mois - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
}

/** L'atteinte : le pourcentage de la cible, et un ton (atteint ou pas encore). Pas de cible → pas de pourcentage. */
export function atteinte(realise: number, cible: number | null): { pct: number | null; atteint: boolean } {
  if (cible === null || cible <= 0) return { pct: null, atteint: false };
  const pct = Math.round((realise / cible) * 100);
  return { pct, atteint: realise >= cible };
}

/**
 * LA FRAÎCHEUR DES VENTES — de quand date la dernière vente importée, dite simplement. Sans import, la phrase dit
 * pourquoi le réalisé est à zéro (et pas « vous n'avez rien vendu »).
 */
export function phraseFraicheurVentes(dernierMois: string | null, mois: { annee: number; mois: number }): string {
  if (!dernierMois) return "Aucune vente PCH importée pour l'instant : le réalisé apparaîtra au premier import.";
  const [a, m] = dernierMois.split("-").map(Number);
  const dernier = { annee: a!, mois: m! };
  if (cleMois(dernier) < cleMois(mois)) return `Ventes importées jusqu'à ${nomDuMois(dernier)} : ce mois-ci n'est pas encore importé.`;
  return `Ventes importées jusqu'à ${nomDuMois(dernier)}.`;
}
