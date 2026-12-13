/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BILAN D'UN DÉTENTEUR SUR UNE PÉRIODE — entrées, sorties, soldes (Direction, 13/12/2026 :
 * « Chaque délégué a son matériel promotionnel, avec les entrées, les sorties […] de chaque matériel »).
 *
 * Le registre dit déjà tout, mouvement par mouvement (§118.164) ; ce module le RÉSUME, article par
 * article : le solde au début de la période, ce qui est entré (dotations du magasin, reçu de
 * collègues, inventaire d'ouverture…), ce qui est sorti (remis aux médecins, transféré, rendu, perdu,
 * événements), les corrections, et le solde à la fin. Les deux soldes viennent de la MÊME somme que
 * le registre : solde au début + entrées − sorties ± corrections = solde à la fin, toujours.
 *
 * ── UNE ANNULATION SE RANGE AVEC CE QU'ELLE ANNULE ─────────────────────────────────────────
 *
 * Un transfert refusé ou annulé revient à l'envoyeur (`TRANSFER_BACK`) ; un mouvement erroné
 * s'annule par son exact inverse (`REVERSAL`). Les compter comme des « entrées » gonflerait la
 * colonne et ferait croire à un délégué qu'il a reçu ce qu'il n'a jamais eu : chacun se range dans la
 * colonne du mouvement qu'il défait, et l'y retranche. Une dotation partie puis refusée laisse donc
 * zéro, pas « 10 sortis, 10 entrés ».
 *
 * Module PUR — aucune base, aucune session. Testé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type NatureTransfert = "DOTATION" | "TRANSFERT" | "RETOUR";

export type GenreMouvement =
  | "RECEIPT" | "DISTRIBUTION" | "LOSS" | "CORRECTION" | "OPENING" | "TRANSFER_OUT" | "TRANSFER_IN"
  | "TRANSFER_BACK" | "REVERSAL" | "RESERVATION_OUT" | "RESERVATION_BACK";

/** Un mouvement du registre, tel que le chargeur le lit pour UN détenteur. */
export interface MouvementBilan {
  itemId: string;
  kind: GenreMouvement;
  /** Variation signée : + entrée, − sortie. */
  delta: number;
  occurredAt: Date;
  /** La nature du transfert dont ce mouvement est une jambe (départ, arrivée, retour à l'envoyeur). */
  nature: NatureTransfert | null;
  /** Pour une annulation (`REVERSAL`) : le genre et la nature du mouvement qu'elle défait. */
  annule?: { kind: GenreMouvement; nature: NatureTransfert | null } | null;
}

export type ColonneBilan =
  | "dotations" | "recuCollegues" | "ouverture" | "entreesMagasin" | "retoursMagasin" | "retoursEvenement"
  | "remisMedecins" | "transferes" | "rendus" | "pertes" | "evenements" | "dotationsFaites" | "corrections";

/** Le sens d'une colonne : une entrée se lit en plus, une sortie en moins, une correction dans les deux sens. */
export const SENS_COLONNE: Record<ColonneBilan, "entree" | "sortie" | "correction"> = {
  dotations: "entree", recuCollegues: "entree", ouverture: "entree", entreesMagasin: "entree", retoursMagasin: "entree", retoursEvenement: "entree",
  remisMedecins: "sortie", transferes: "sortie", rendus: "sortie", pertes: "sortie", evenements: "sortie", dotationsFaites: "sortie",
  corrections: "correction",
};

/** Les intitulés, en toutes lettres — l'écran et le classeur Excel lisent les mêmes. */
export const LIBELLE_COLONNE: Record<ColonneBilan, string> = {
  dotations: "Dotations reçues du magasin",
  recuCollegues: "Reçu de collègues",
  ouverture: "Inventaire d'ouverture",
  entreesMagasin: "Entrées au magasin (achats, saisies)",
  retoursMagasin: "Retours reçus au magasin",
  retoursEvenement: "Retours d'événements",
  remisMedecins: "Remis aux médecins",
  transferes: "Transféré à des collègues",
  rendus: "Rendu au magasin",
  pertes: "Pertes et destructions",
  evenements: "Sorti pour des événements",
  dotationsFaites: "Dotations faites",
  corrections: "Corrections d'inventaire",
};

/** L'ordre des colonnes : les entrées, puis les sorties, puis les corrections. */
export const COLONNES_BILAN: readonly ColonneBilan[] = [
  "dotations", "recuCollegues", "ouverture", "entreesMagasin", "retoursMagasin", "retoursEvenement",
  "remisMedecins", "transferes", "rendus", "pertes", "evenements", "dotationsFaites", "corrections",
];

/**
 * LA COLONNE d'un mouvement. Une jambe de transfert se range selon sa nature et son sens ; un retour
 * à l'envoyeur, dans la colonne du départ qu'il défait ; une annulation, dans celle du mouvement annulé.
 */
export function colonneDe(kind: GenreMouvement, nature: NatureTransfert | null, annule?: MouvementBilan["annule"]): ColonneBilan {
  switch (kind) {
    case "REVERSAL":
      // Une annulation d'annulation n'existe pas (un mouvement ne s'annule qu'une fois, et l'inverse n'est pas annulable) :
      // sans trace du mouvement défait, l'écart reste visible en correction plutôt que rangé au hasard.
      return annule && annule.kind !== "REVERSAL" ? colonneDe(annule.kind, annule.nature) : "corrections";
    case "TRANSFER_BACK":
      return colonneDe("TRANSFER_OUT", nature);
    case "TRANSFER_OUT":
      return nature === "DOTATION" ? "dotationsFaites" : nature === "RETOUR" ? "rendus" : "transferes";
    case "TRANSFER_IN":
      return nature === "DOTATION" ? "dotations" : nature === "RETOUR" ? "retoursMagasin" : "recuCollegues";
    case "OPENING": return "ouverture";
    case "RECEIPT": return "entreesMagasin";
    case "DISTRIBUTION": return "remisMedecins";
    case "LOSS": return "pertes";
    case "RESERVATION_OUT": return "evenements";
    case "RESERVATION_BACK": return "retoursEvenement";
    case "CORRECTION": return "corrections";
  }
}

export interface LigneBilan {
  itemId: string;
  soldeDebut: number;
  soldeFin: number;
  /** Par colonne, la somme SIGNÉE des mouvements de la période (une sortie est négative). */
  colonnes: Partial<Record<ColonneBilan, number>>;
}

/** Arrondi au millième — les quantités du registre ont trois décimales ; une somme de flottants n'en a pas. */
const net = (n: number) => Math.round(n * 1000) / 1000;

/**
 * LE BILAN, article par article, sur [du, au] (bornes incluses ; `du` null = depuis le premier mouvement).
 * Un mouvement postérieur à `au` est ignoré ; un article sans solde ni mouvement dans la période n'a
 * pas de ligne. Les lignes sortent dans l'ordre de première apparition — le chargeur les trie par nom.
 */
export function bilanDetenteur(mouvements: readonly MouvementBilan[], du: Date | null, au: Date): LigneBilan[] {
  const lignes = new Map<string, { soldeDebut: number; colonnes: Map<ColonneBilan, number>; vu: boolean }>();
  for (const m of mouvements) {
    const t = m.occurredAt.getTime();
    if (t > au.getTime()) continue;
    let l = lignes.get(m.itemId);
    if (!l) { l = { soldeDebut: 0, colonnes: new Map(), vu: false }; lignes.set(m.itemId, l); }
    if (du && t < du.getTime()) { l.soldeDebut += m.delta; continue; }
    const c = colonneDe(m.kind, m.nature, m.annule);
    l.colonnes.set(c, (l.colonnes.get(c) ?? 0) + m.delta);
    l.vu = true;
  }
  const sortie: LigneBilan[] = [];
  for (const [itemId, l] of lignes) {
    const colonnes: Partial<Record<ColonneBilan, number>> = {};
    let mouvementNet = 0;
    for (const [c, v] of l.colonnes) {
      mouvementNet += v;
      if (net(v) !== 0) colonnes[c] = net(v);
    }
    const soldeDebut = net(l.soldeDebut);
    const soldeFin = net(l.soldeDebut + mouvementNet);
    if (soldeDebut === 0 && soldeFin === 0 && Object.keys(colonnes).length === 0) continue;
    sortie.push({ itemId, soldeDebut, soldeFin, colonnes });
  }
  return sortie;
}

/** Les colonnes qui portent au moins une valeur — l'écran ne montre pas treize colonnes vides. */
export function colonnesUtiles(lignes: readonly LigneBilan[]): ColonneBilan[] {
  return COLONNES_BILAN.filter((c) => lignes.some((l) => (l.colonnes[c] ?? 0) !== 0));
}

/** Les totaux d'une colonne sur toutes les lignes, et des deux soldes. */
export function totauxBilan(lignes: readonly LigneBilan[]): { soldeDebut: number; soldeFin: number; colonnes: Partial<Record<ColonneBilan, number>> } {
  const colonnes: Partial<Record<ColonneBilan, number>> = {};
  for (const c of COLONNES_BILAN) {
    const v = net(lignes.reduce((t, l) => t + (l.colonnes[c] ?? 0), 0));
    if (v !== 0) colonnes[c] = v;
  }
  return {
    soldeDebut: net(lignes.reduce((t, l) => t + l.soldeDebut, 0)),
    soldeFin: net(lignes.reduce((t, l) => t + l.soldeFin, 0)),
    colonnes,
  };
}

/**
 * LA PÉRIODE lue dans une adresse (`?du=AAAA-MM-JJ&au=AAAA-MM-JJ`), en jours d'Alger. Par défaut : du
 * premier du mois à aujourd'hui. `au` couvre toute sa journée. Une date illisible retombe sur le défaut
 * et le dit (`corrigee`), au lieu de rendre un bilan sur une période que personne n'a demandée.
 */
export function lirePeriode(du: string | null | undefined, au: string | null | undefined, maintenant: Date): {
  du: Date; au: Date; duIso: string; auIso: string; corrigee: boolean;
} {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const jourAlger = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Algiers", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const aujourdhui = jourAlger(maintenant);
  const premier = `${aujourdhui.slice(0, 8)}01`;
  const valide = (s: string | null | undefined): s is string => typeof s === "string" && ISO.test(s) && !Number.isNaN(new Date(`${s}T00:00:00+01:00`).getTime());
  let duIso = valide(du) ? du : premier;
  let auIso = valide(au) ? au : aujourdhui;
  let corrigee = (du != null && du !== "" && !valide(du)) || (au != null && au !== "" && !valide(au));
  if (duIso > auIso) { [duIso, auIso] = [premier, aujourdhui]; corrigee = true; }
  // Alger est à UTC+1 toute l'année (pas d'heure d'été) : le jour J commence à J 00:00 +01:00.
  return {
    du: new Date(`${duIso}T00:00:00+01:00`),
    au: new Date(`${auIso}T23:59:59.999+01:00`),
    duIso, auIso, corrigee,
  };
}
