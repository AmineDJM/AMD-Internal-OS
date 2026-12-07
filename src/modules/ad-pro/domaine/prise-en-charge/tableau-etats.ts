/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU D'UNE PRISE EN CHARGE — LES RÈGLES PURES DU SERVEUR (Direction, 07/12/2026).
 *
 * Le contrat (`tableau.ts`) dit ce que l'écran reçoit ; ce module dit COMMENT le serveur le calcule, sans base :
 *   • l'état d'une case, lu sur ses faits (ligne, validation, pièces, lignes de BC, billet, ordres) ;
 *   • son libellé et le détail que sa fenêtre affiche ;
 *   • les repas (compris dans l'hôtel, ou pris en charge à part), lus et vérifiés ;
 *   • la colonne d'un poste d'avant le tableau (`AdProItem`) ;
 *   • qui peut quoi, selon le regard ; les totaux.
 * Lu par la lecture (`infra/requetes/tableau-pec.ts`) et les gestes (`actions-prise-en-charge-tableau.ts`) ; testé sans base.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
import type { CareBeneficiaryStatus } from "@prisma/client";
import { TRAJET_LIBELLE, TRANSPORT_LIBELLE } from "../voyageurs";
import type { StatutLigneAchat } from "./achats";
import {
  COLONNES_PEC, etatEngage, REPAS, REPAS_VIDE,
  type CaseVue, type ChampsCase, type ColonnePec, type DetailRepas, type EtatCase, type ModeRepas, type RegardTableau, type Repas, type RepasDeLaCase,
} from "./tableau";

// ───────────────────────────────────────── L'état d'une case ─────────────────────────────────────────

/** Une pièce (`CareQuote`) qui couvre la case. */
export interface FaitsPieceCase { statut: "PENDING" | "ACCEPTED" | "REJECTED"; paiementDemande: boolean; payee: boolean }
/** Une ligne de BC (`CarePecBcLigne`) qui porte la case. */
export interface FaitsLigneCase { statut: StatutLigneAchat; paiementDemande: boolean; payee: boolean }

export interface FaitsCase {
  /** La décision sur la ligne (le professionnel) ; la ligne du groupe est toujours accordée. */
  statutLigne: CareBeneficiaryStatus;
  estGroupe: boolean;
  /** Retirée par la Direction après qu'une pièce l'a couverte (`WAIVED` : la trace reste). */
  retiree: boolean;
  /** « Valider les cases cochées » (ou, d'avant le tableau, le montant validé par la Direction Marketing). */
  validee: boolean;
  pieces: readonly FaitsPieceCase[];
  lignesBc: readonly FaitsLigneCase[];
  /** Billet émis, voucher ou confirmation déposé. */
  billetDepose: boolean;
  /** L'ordre de dépense porté par la case elle-même (BC payé, paiement direct, circuit d'avant) — annulé : `null`. */
  ordre: { payee: boolean } | null;
  /** D'avant le tableau : un prix validé par la Direction Marketing (circuit d'achat du 24/11) vaut une pièce acceptée. */
  prixValide: boolean;
}

const vivante = (l: FaitsLigneCase) => l.statut === "ACTIVE" || l.statut === "ACHETEE";

/** OÙ EN EST UNE CASE — du plus avancé au moins avancé ; une ligne refusée l'emporte sur tout. */
export function etatDeLaCase(f: FaitsCase): EtatCase {
  if (!f.estGroupe && (f.statutLigne === "REJECTED" || f.statutLigne === "WITHDRAWN")) return "REFUSEE";
  if (f.retiree) return "REFUSEE";
  const lignes = f.lignesBc.filter(vivante);
  const acceptees = f.pieces.filter((p) => p.statut === "ACCEPTED");
  if (f.ordre?.payee || acceptees.some((p) => p.payee) || lignes.some((l) => l.payee)) return "PAYEE";
  if (f.ordre || acceptees.some((p) => p.paiementDemande) || lignes.some((l) => l.paiementDemande)) return "PAIEMENT_DEMANDE";
  if (f.billetDepose || lignes.some((l) => l.statut === "ACHETEE")) return "EMISE";
  if (lignes.length > 0) return "DANS_UN_BC";
  if (acceptees.length > 0 || f.prixValide) return "ACCEPTEE";
  if (f.pieces.some((p) => p.statut === "PENDING")) return "PIECE_A_ACCEPTER";
  return f.validee ? "A_CHIFFRER" : "A_VALIDER";
}

/** La case attend-elle « Valider les cases cochées » ? Cochée, pas validée, sur une ligne accordée (ou celle du groupe). */
export function attendLaValidation(etat: EtatCase, ligne: { statut: CareBeneficiaryStatus; estGroupe: boolean }): boolean {
  return etat === "A_VALIDER" && (ligne.estGroupe || ligne.statut === "APPROVED");
}

/** Une case qui ne se retire plus : dans un BC, émise, payée ou en paiement. */
export function caseEngagee(etat: EtatCase): boolean {
  return etat === "DANS_UN_BC" || etat === "EMISE" || etat === "PAIEMENT_DEMANDE" || etat === "PAYEE";
}

// ───────────────────────────────────────── Les repas ─────────────────────────────────────────

const CLES_REPAS = REPAS.map((r) => r.cle);
const MODES: readonly ModeRepas[] = ["NON", "HOTEL", "PRIS_EN_CHARGE"];

/** Les repas compris dans l'hôtel, lus d'une saisie (JSON `Repas[]`) ou de la base — inconnus écartés, sans doublon. */
export function lireRepasCompris(v: unknown): Repas[] {
  let brut: unknown = v;
  if (typeof v === "string") {
    try { brut = JSON.parse(v); } catch { return []; }
  }
  if (!Array.isArray(brut)) return [];
  return CLES_REPAS.filter((k) => brut.includes(k));
}

/**
 * Le détail des repas d'une case Repas, lu d'une saisie (JSON) ou de la base. `null` : rien de lisible ; un repas absent
 * vaut « non pris en charge ». Un nombre se lit entier et positif.
 */
export function lireRepasDeLaCase(v: unknown): RepasDeLaCase | null {
  let brut: unknown = v;
  if (typeof v === "string") {
    try { brut = JSON.parse(v); } catch { return null; }
  }
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return null;
  const o = brut as Record<string, unknown>;
  const out: RepasDeLaCase = { ...REPAS_VIDE };
  for (const k of CLES_REPAS) {
    const d = o[k] as Partial<DetailRepas> | undefined;
    if (!d || typeof d !== "object") continue;
    const mode = MODES.includes(d.mode as ModeRepas) ? (d.mode as ModeRepas) : "NON";
    const brutNombre: unknown = d.nombre;
    const n = typeof brutNombre === "number" ? brutNombre : typeof brutNombre === "string" && brutNombre.trim() ? Number(brutNombre) : null;
    const nombre = n != null && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
    const dates = typeof d.dates === "string" && d.dates.trim() ? d.dates.trim().slice(0, 200) : null;
    out[k] = { mode, nombre, dates };
  }
  return out;
}

const LIBELLE_REPAS = Object.fromEntries(REPAS.map((r) => [r.cle, r.libelle])) as Record<Repas, string>;

function phraseRepas(d: DetailRepas): string {
  if (d.mode === "HOTEL") return "compris dans l'hôtel";
  if (d.mode === "NON") return "non pris en charge";
  return ["pris en charge", d.nombre != null ? `${d.nombre} repas` : null, d.dates].filter(Boolean).join(" · ");
}

// ───────────────────────────────────────── Le libellé et le détail ─────────────────────────────────────────

/** Le libellé d'une case nouvelle, quand la saisie n'en donne pas. */
export const LIBELLE_PAR_DEFAUT: Record<ColonnePec, string> = {
  BILLETTERIE: "Billet", HOTELLERIE: "Hôtel", REPAS: "Repas", INSCRIPTION: "Inscription au congrès", VISA: "Frais de visa",
  DEPLACEMENT: "Déplacement sur place", ACTIVITES: "Activité", AUTRES: "Autre poste",
};

/** « 26/08/2027 » depuis « 2027-08-26 ». */
export const dateFr = (iso: string | null): string | null => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : null);

/** Les nuits entre deux dates AAAA-MM-JJ (`null` si l'une manque ou si elles se suivent mal). */
export function nuits(debut: string | null, fin: string | null): number | null {
  if (!debut || !fin) return null;
  const n = Math.round((Date.parse(`${fin.slice(0, 10)}T00:00:00Z`) - Date.parse(`${debut.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** « Billet Alger → Barcelone », « Hôtel Mar Blau », sinon le libellé saisi. */
export function libelleDeLaCase(colonne: ColonnePec, c: Pick<ChampsCase, "libelle" | "villeDepart" | "villeArrivee" | "hotel">): string {
  const saisi = c.libelle?.trim() || null;
  const parDefaut = !saisi || saisi === LIBELLE_PAR_DEFAUT[colonne];
  if (parDefaut && colonne === "BILLETTERIE" && c.villeDepart && c.villeArrivee) return `Billet ${c.villeDepart} → ${c.villeArrivee}`;
  if (parDefaut && colonne === "HOTELLERIE" && c.hotel) return `Hôtel ${c.hotel}`;
  return saisi ?? LIBELLE_PAR_DEFAUT[colonne];
}

const trajetLu = (v: string | null) => (v && v in TRAJET_LIBELLE ? TRAJET_LIBELLE[v as keyof typeof TRAJET_LIBELLE] : v);
const transportLu = (v: string | null) => (v && v in TRANSPORT_LIBELLE ? TRANSPORT_LIBELLE[v as keyof typeof TRANSPORT_LIBELLE] : v);
const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Ce que la fenêtre d'une case affiche, dans l'ordre — les lignes vides ne s'écrivent pas. */
export function detailsDeLaCase(
  colonne: ColonnePec, c: ChampsCase, repasCompris: readonly Repas[], repas: RepasDeLaCase | null,
): { libelle: string; valeur: string }[] {
  const out: { libelle: string; valeur: string | null }[] = [];
  const pousser = (libelle: string, valeur: string | null | undefined) => out.push({ libelle, valeur: valeur?.trim() ? valeur.trim() : null });
  switch (colonne) {
    case "BILLETTERIE": {
      const t = transportLu(c.transport);
      pousser("Mode", t ? majuscule(t) : null);
      const tr = trajetLu(c.trajet);
      pousser("Trajet", [c.villeDepart && c.villeArrivee ? `${c.villeDepart} → ${c.villeArrivee}` : c.villeDepart ?? c.villeArrivee, tr].filter(Boolean).join(", ") || null);
      pousser("Aller", dateFr(c.dateDebut));
      pousser("Retour", dateFr(c.dateFin));
      break;
    }
    case "HOTELLERIE": {
      pousser("Hôtel", c.hotel);
      pousser("Ville", c.ville);
      pousser("Arrivée", dateFr(c.dateDebut));
      pousser("Départ", dateFr(c.dateFin));
      const n = nuits(c.dateDebut, c.dateFin);
      pousser("Nuits", n != null ? String(n) : null);
      pousser("Chambre", c.chambre);
      pousser("Repas compris", repasCompris.length ? repasCompris.map((r) => LIBELLE_REPAS[r].toLowerCase()).join(", ") : null);
      break;
    }
    case "REPAS": {
      const r = repas ?? REPAS_VIDE;
      for (const { cle, libelle } of REPAS) pousser(libelle, phraseRepas(r[cle]));
      break;
    }
    default: {
      if (colonne === "ACTIVITES" || colonne === "AUTRES") pousser("Libellé", c.libelle);
      const du = dateFr(c.dateDebut);
      const au = dateFr(c.dateFin);
      pousser("Date", du && au && au !== du ? `du ${du} au ${au}` : du);
      if (colonne === "DEPLACEMENT") {
        const t = transportLu(c.transport);
        pousser("Transport", t ? majuscule(t) : null);
        pousser("Trajet", c.villeDepart && c.villeArrivee ? `${c.villeDepart} → ${c.villeArrivee}` : c.villeDepart ?? c.villeArrivee);
      }
      pousser("Ville", c.ville);
    }
  }
  pousser("Notes", c.notes);
  return out.filter((d): d is { libelle: string; valeur: string } => d.valeur != null);
}

// ───────────────────────────────────────── Les postes d'avant le tableau ─────────────────────────────────────────

/** La colonne d'un poste (`AdProItem`) d'avant le tableau, rangé dans la ligne du groupe (décision 10). */
export function colonneDuPosteHistorique(kind: string, libelle: string | null): ColonnePec {
  switch (kind) {
    case "TICKETING": return "BILLETTERIE";
    case "ACCOMMODATION": return "HOTELLERIE";
    case "DINNER": return "REPAS";
    case "TRAVEL": return "DEPLACEMENT";
  }
  const l = (libelle ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (kind === "OTHER" && l.includes("inscription")) return "INSCRIPTION";
  if (kind === "OTHER" && l.includes("visa")) return "VISA";
  return "AUTRES";
}

// ───────────────────────────────────────── Qui peut quoi ─────────────────────────────────────────

/** Les faits qui décident du regard, établis au serveur. */
export interface FaitsRegard {
  /** La Direction Marketing sur cette demande (son rôle et sa fiche), ou le Super Admin. */
  direction: boolean;
  /** L'assistante de direction sollicitée pour cette prise en charge (qui tient les montants). */
  assistante: boolean;
  /** Le délégué qui a demandé la prise en charge. */
  demandeur: boolean;
  /** Un autre lecteur autorisé de la fiche. */
  lecteur: boolean;
}

/** LE REGARD — dans cet ordre : Direction, assistante, demandeur (sans montants), lecture ; `null` : pas d'accès. */
export function regardDuTableau(f: FaitsRegard): RegardTableau | null {
  if (f.direction) return "DIRECTION";
  if (f.assistante) return "ASSISTANTE";
  if (f.demandeur) return "DEMANDEUR";
  return f.lecteur ? "LECTURE" : null;
}

/** Le regard voit-il montants, fournisseurs et pièces ? Le délégué demandeur, jamais (décision 8). */
export const voitLesMontants = (r: RegardTableau): boolean => r !== "DEMANDEUR";

/** Les gestes sur une case : la Direction la modifie et la retire (tant qu'elle n'est pas engagée) ; l'assistante complète
 *  son détail ; le demandeur complète la sienne, et la retire tant qu'elle n'est pas validée. */
export function gestesDeLaCase(regard: RegardTableau, etat: EtatCase): CaseVue["peut"] {
  const close = etat === "REFUSEE" || etat === "PAYEE";
  if (regard === "DIRECTION") return { modifier: !close, retirer: !close && !caseEngagee(etat) };
  if (regard === "ASSISTANTE") return { modifier: !close, retirer: false };
  if (regard === "DEMANDEUR") return { modifier: !close, retirer: etat === "A_VALIDER" };
  return { modifier: false, retirer: false };
}

// ───────────────────────────────────────── Les totaux ─────────────────────────────────────────

const centimes = (n: number) => Math.round(n * 100);

/** Les totaux engagés (cases acceptées et au-delà), par colonne et en tout — la ligne du groupe comprise. */
export function totauxDesCases(cases: readonly Pick<CaseVue, "colonne" | "etat" | "montantDzd">[]): { parColonne: Partial<Record<ColonnePec, number>>; total: number } {
  const par = new Map<ColonnePec, number>();
  let total = 0;
  for (const c of cases) {
    if (!etatEngage(c.etat) || c.montantDzd == null) continue;
    par.set(c.colonne, (par.get(c.colonne) ?? 0) + centimes(c.montantDzd));
    total += centimes(c.montantDzd);
  }
  const parColonne: Partial<Record<ColonnePec, number>> = {};
  for (const col of COLONNES_PEC) if (par.has(col.cle)) parColonne[col.cle] = par.get(col.cle)! / 100;
  return { parColonne, total: total / 100 };
}

/** Le total engagé d'une ligne (ses cases acceptées et au-delà) — `null` sans case engagée. */
export function totalDeLaLigne(cases: readonly Pick<CaseVue, "etat" | "montantDzd">[]): number | null {
  const engagees = cases.filter((c) => etatEngage(c.etat) && c.montantDzd != null);
  return engagees.length ? engagees.reduce((s, c) => s + centimes(c.montantDzd!), 0) / 100 : null;
}
