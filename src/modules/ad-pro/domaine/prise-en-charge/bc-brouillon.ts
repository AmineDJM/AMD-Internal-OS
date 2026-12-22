/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BROUILLON DU BC D'UNE PRISE EN CHARGE — LES RÈGLES PURES (recette du 20/12/2026, PN12).
 *
 * « Préparer le BC » ne numérote plus : il crée un BROUILLON (comme le BC d'un poste Ad & Pro) que la Direction Marketing
 * relit (PDF à blanc, « N° à attribuer à la confirmation »), corrige, revoit, supprime (rien n'est consommé) ou confirme —
 * alors seulement le numéro NNN/DG/AAAA, le Word et le PDF naissent et le circuit d'avant démarre (BC retenu, signature de
 * la Direction Marketing…).
 *
 * Ce qui se corrige : le bloc fournisseur, la date, l'objet, la référence et la date du devis, le paiement, la livraison, les
 * notes, le signataire, les mentions, le papier — et la DÉSIGNATION et les DÉTAILS de chaque ligne. Jamais les montants : une
 * ligne est une case, au montant validé de la case (quantité 1, « forfait », TVA 0 — le prix chiffré est TTC). Une saisie qui
 * change une quantité, un prix, une TVA, une remise, une taxe, ou ajoute / retire une ligne, est refusée et le dit.
 *
 * L'EMPREINTE (les cases et leurs montants à la préparation) dit si le brouillon est PÉRIMÉ : une pièce refusée, un montant
 * revu, une case retirée depuis — la confirmation le refuse (« brouillon périmé ») ; on le supprime et on le refait.
 *
 * Module PUR (aucun import) : l'écran, les actions et les tests le lisent. Les formes de ligne sont celles de la pièce
 * commerciale (`LigneCommerciale`), écrites ici sans l'importer.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une case retenue par le brouillon, au montant qui partirait au BC. */
export interface PosteDuBrouillon { cellId: string; libelle: string; montant: number }

/** Ce que la Direction Marketing a réécrit d'une ligne : sa désignation et ses détails (les montants, jamais). */
export interface SurchargeLigne { designation: string | null; details: string[] }
export type SurchargesLignes = Record<string, SurchargeLigne>;

/** La ligne telle que la fabrique la lit (la forme de `LigneCommerciale`). */
export interface LigneDuBrouillon {
  designation: string;
  details?: string[] | null;
  quantite: number;
  unite?: string | null;
  prixUnitaire: number;
  tva?: number | null;
  remise?: number | null;
  section?: boolean | null;
  reference?: string | null;
}

export const UNITE_LIGNE_PEC = "forfait";
/** Ce que le PDF du brouillon imprime à la place du numéro (« N° À attribuer à la confirmation »). */
export const NUMERO_A_LA_CONFIRMATION = "À attribuer à la confirmation";
export const REFUS_BROUILLON_PERIME =
  "Brouillon périmé : les cases ou leurs montants ont changé depuis sa préparation (une pièce refusée, un montant revu, une case retirée). Supprimez ce brouillon et préparez le BC de nouveau.";
export const REFUS_LIGNES_FIXES =
  "Chaque ligne du BC est une case du brouillon : une ligne ne s'ajoute ni ne se retire ici. Pour changer les cases, supprimez le brouillon et préparez le BC de nouveau.";
export const REFUS_MONTANTS_FIXES =
  "Les montants du BC sont ceux des cases validées : quantité, prix, TVA, remise et taxes ne se modifient pas dans le brouillon — seuls la désignation et les détails d'une ligne se réécrivent.";
export const PHRASE_MONTANTS_FIGES =
  "Les montants sont ceux des cases validées du tableau (TTC, une ligne par case) : ils ne se modifient pas ici. Tout le reste se corrige — fournisseur, date, objet, devis, paiement, livraison, notes, signataire, mentions, papier, désignations et détails des lignes.";

const centimes = (n: number) => Math.round(n * 100);

/** L'EMPREINTE des cases et de leurs montants — l'ordre n'y entre pas (une relecture peut les rendre autrement rangées). */
export function empreinteDesPostes(postes: readonly Pick<PosteDuBrouillon, "cellId" | "montant">[]): string {
  return postes.map((p) => `${p.cellId}:${centimes(p.montant)}`).sort().join("|");
}

/** Le brouillon est-il périmé ? Ses cases d'aujourd'hui (relues) ne sont plus celles, aux mêmes montants, de sa préparation. */
export function brouillonPecPerime(empreinte: string, relus: readonly Pick<PosteDuBrouillon, "cellId" | "montant">[]): boolean {
  return empreinteDesPostes(relus) !== empreinte;
}

/** Les lignes du BC : une par case, au montant de la case ; la désignation et les détails réécrits l'emportent. */
export function lignesDuBrouillonPec(postes: readonly PosteDuBrouillon[], surcharges: SurchargesLignes | null | undefined): LigneDuBrouillon[] {
  return postes.map((p) => {
    const s = surcharges?.[p.cellId];
    return {
      designation: s?.designation?.trim() || p.libelle,
      details: s?.details ?? [],
      quantite: 1, unite: UNITE_LIGNE_PEC, prixUnitaire: p.montant, tva: 0,
    };
  });
}

const texte = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Les surcharges gardées en JSON → typées ; rien d'illisible n'est inventé. */
export function lireSurcharges(brut: unknown): SurchargesLignes {
  if (!brut || typeof brut !== "object" || Array.isArray(brut)) return {};
  const out: SurchargesLignes = {};
  for (const [cellId, v] of Object.entries(brut as Record<string, unknown>)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const o = v as Record<string, unknown>;
    const details = Array.isArray(o.details) ? o.details.map(texte).filter((x): x is string => x !== null) : [];
    const designation = texte(o.designation);
    if (designation || details.length) out[cellId] = { designation, details };
  }
  return out;
}

/**
 * LES LIGNES SAISIES DANS LE COMPOSEUR → les surcharges du brouillon — ou le refus. La saisie doit porter AUTANT de lignes que
 * de cases, dans leur ordre, aux mêmes montants (quantité 1, prix = montant de la case, TVA et remise nulles, unité inchangée) ;
 * seules la désignation et les détails changent. Une désignation remise à celle de la case n'est pas gardée.
 */
export function surchargesDeLaSaisie(
  saisie: readonly LigneDuBrouillon[], postes: readonly PosteDuBrouillon[],
): { ok: true; surcharges: SurchargesLignes } | { ok: false; error: string } {
  if (saisie.length !== postes.length || saisie.some((l) => l.section)) return { ok: false, error: REFUS_LIGNES_FIXES };
  const surcharges: SurchargesLignes = {};
  for (let k = 0; k < postes.length; k++) {
    const l = saisie[k]!;
    const p = postes[k]!;
    const memeMontant = Number.isFinite(l.quantite) && l.quantite === 1 && Number.isFinite(l.prixUnitaire) && centimes(l.prixUnitaire) === centimes(p.montant)
      && (l.tva ?? 0) === 0 && (l.remise ?? 0) === 0 && (l.unite?.trim() || UNITE_LIGNE_PEC) === UNITE_LIGNE_PEC;
    if (!memeMontant) return { ok: false, error: `${REFUS_MONTANTS_FIXES} (ligne ${k + 1})` };
    const designation = l.designation.trim();
    if (!designation) return { ok: false, error: `La ligne ${k + 1} n'a plus de désignation : écrivez-la (ou reprenez celle de la case).` };
    const details = (l.details ?? []).map((d) => d.trim()).filter(Boolean);
    if (designation !== p.libelle || details.length) surcharges[p.cellId] = { designation: designation === p.libelle ? null : designation.slice(0, 300), details: details.map((d) => d.slice(0, 300)) };
  }
  return { ok: true, surcharges };
}

/** Les corrections qui toucheraient aux montants (TVA par défaut, remise globale, taxes) sont refusées : `null` si aucune. */
export function refusCorrectionsDeMontant(c: { tvaDefaut?: number | null; remiseGlobale?: number | null; taxes?: readonly unknown[] | null }): string | null {
  if (c.tvaDefaut != null && c.tvaDefaut !== 0) return REFUS_MONTANTS_FIXES;
  if (c.remiseGlobale != null && c.remiseGlobale !== 0) return REFUS_MONTANTS_FIXES;
  if (c.taxes && c.taxes.length > 0) return REFUS_MONTANTS_FIXES;
  return null;
}

/** L'objet par défaut du BC : la prise en charge et son rang (« BC n°2 »). */
export const objetDuBcPec = (nom: string, numero: number): string => `Prise en charge « ${nom} » — BC n°${numero}`;

/**
 * L'OBJET QUE LE BC IMPRIME (recette du 20/12/2026) — le composeur renvoie l'objet qu'il montrait, calculé au rang PRÉVU à
 * l'aperçu (« BC n°1 ») ; un autre brouillon confirmé entre-temps prend ce rang. Un objet resté l'objet par défaut — quel
 * qu'en soit le rang — reprend donc le rang RÉEL de l'émission ; un objet vraiment réécrit est gardé tel quel.
 */
export function objetEffectifDuBcPec(nom: string, numero: number, saisi: string | null | undefined): string {
  const t = saisi?.trim();
  if (!t) return objetDuBcPec(nom, numero);
  const prefixe = `Prise en charge « ${nom} » — BC n°`;
  return t.startsWith(prefixe) && /^\d+$/.test(t.slice(prefixe.length)) ? objetDuBcPec(nom, numero) : t;
}
