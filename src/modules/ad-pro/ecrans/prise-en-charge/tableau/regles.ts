/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES RÈGLES D'AFFICHAGE DU TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — pures, sans React.
 *
 * Le contrat (`domaine/prise-en-charge/tableau.ts`) dit ce que le serveur envoie ; ce fichier dit comment l'écran le
 * range : la ligne « Pour le groupe » toujours en dernier (créée au premier geste quand elle n'existe pas encore), les
 * cases d'une cellule, la sélection lignes × colonnes, la couleur de chaque état, la frise d'une case, la phrase sous
 * une case. Rien n'y décide d'un droit : les droits sont les `peut` du serveur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
import {
  LIBELLE_ETAT_CASE,
  type CaseVue,
  type ColonnePec,
  type DefinitionColonne,
  type EtatCase,
  type LigneVue,
  type ModeRepas,
  type TableauPec,
  type VoieColonne,
  type VoiePaiement,
} from "../../../domaine/prise-en-charge/tableau";

/** La ligne du groupe quand elle n'existe pas encore : l'action la crée au premier geste (`beneficiaireId` = "GROUPE"). */
export const GROUPE = "GROUPE";

/** Le regard sans montants (le délégué demandeur) : ni montant, ni fournisseur, ni pièce. */
export const sansMontants = (t: Pick<TableauPec, "regard">) => t.regard === "DEMANDEUR";

/** La sélection lignes × colonnes : la Direction (et qui prépare devis, pièces, BC), jamais le délégué. */
export function selectionPermise(t: Pick<TableauPec, "regard" | "peut">): boolean {
  return !sansMontants(t) && (t.peut.preparerBc || t.peut.demanderDevis || t.peut.joindrePiece);
}

/**
 * Les lignes du tableau : les professionnels dans l'ordre du serveur, puis « Pour le groupe » en DERNIER. Quand la ligne
 * du groupe n'existe pas encore, une ligne vide la représente — pour y cocher une case (l'action la crée) ou y ranger les
 * postes d'avant le tableau.
 */
export function lignesAffichees(t: Pick<TableauPec, "lignes" | "peut" | "postesHistoriques">): LigneVue[] {
  const pros = t.lignes.filter((l) => !l.estGroupe);
  const groupe = t.lignes.filter((l) => l.estGroupe);
  if (groupe.length > 0) return [...pros, ...groupe];
  if (!t.peut.cocher && t.postesHistoriques.length === 0) return pros;
  return [...pros, {
    beneficiaireId: GROUPE, nom: "Pour le groupe", qualite: "Navette, dîner de groupe, salle…", statut: "APPROVED",
    estGroupe: true, motif: null, totalDzd: null,
    peut: { accepter: false, refuser: false, retirer: false, cocher: t.peut.cocher },
  }];
}

/** Les cases d'une cellule (plusieurs pour Activités et Autres postes). */
export function casesDeLaCellule(t: Pick<TableauPec, "cases">, beneficiaireId: string, colonne: ColonnePec): CaseVue[] {
  return t.cases.filter((c) => c.beneficiaireId === beneficiaireId && c.colonne === colonne);
}

/** La case Hôtellerie d'une ligne : ses repas compris s'affichent dans la colonne Repas. */
export function caseHotel(t: Pick<TableauPec, "cases">, beneficiaireId: string): CaseVue | null {
  return t.cases.find((c) => c.beneficiaireId === beneficiaireId && c.colonne === "HOTELLERIE") ?? null;
}

/** Une ligne se sélectionne quand ses cases peuvent partir : acceptée, ou le groupe (s'il existe). */
export const ligneSelectionnable = (l: LigneVue) => l.beneficiaireId !== GROUPE && (l.estGroupe || l.statut === "APPROVED");

/** Les cases sélectionnées : celles qui croisent une ligne cochée ET une colonne cochée, dans l'ordre du tableau. */
export function casesCroisees(
  t: Pick<TableauPec, "cases" | "lignes" | "colonnes">,
  lignes: ReadonlySet<string>,
  colonnes: ReadonlySet<ColonnePec>,
): CaseVue[] {
  const out: CaseVue[] = [];
  for (const l of t.lignes) {
    if (!lignes.has(l.beneficiaireId)) continue;
    for (const col of t.colonnes) {
      if (!colonnes.has(col.cle)) continue;
      out.push(...casesDeLaCellule(t, l.beneficiaireId, col.cle));
    }
  }
  return out;
}

/** « Billets — Dr Nadia B. », « Atelier pratique — Dr Karim M. » : le nom d'une case hors du tableau. */
export function nomDeLaCase(t: Pick<TableauPec, "lignes" | "colonnes">, c: CaseVue): string {
  const col = t.colonnes.find((x) => x.cle === c.colonne);
  const qui = t.lignes.find((l) => l.beneficiaireId === c.beneficiaireId)?.nom ?? "—";
  const quoi = col?.plusieursParPersonne && c.libelle ? c.libelle : col?.court ?? c.libelle;
  return `${quoi} — ${qui}`;
}

/** La petite étiquette sous le titre d'une colonne : comment ses cases se paient. */
export const ETIQUETTE_VOIE: Record<VoieColonne, string> = { BC: "BC", DIRECT: "sans BC", MIXTE: "compris hôtel ou direct" };
export const STYLE_VOIE: Record<VoieColonne, string> = {
  BC: "bg-purple-500/10 text-purple-700 dark:text-purple-300",
  DIRECT: "bg-success/10 text-success",
  MIXTE: "bg-secondary text-muted-foreground",
};
export const PAIEMENT: Record<VoiePaiement, string> = { BC: "par bon de commande", DIRECT: "direct, sur pro forma ou reçu (sans BC)" };

/** La couleur d'une case, état par état — la même dans la case, la légende et la frise. */
export const STYLE_ETAT: Record<EtatCase, string> = {
  A_VALIDER: "border border-dashed border-warning/60 bg-card text-warning",
  A_CHIFFRER: "bg-secondary text-muted-foreground",
  PIECE_A_ACCEPTER: "bg-warning/10 text-warning",
  ACCEPTEE: "bg-primary/10 text-primary",
  DANS_UN_BC: "bg-purple-500/10 text-purple-700 dark:text-purple-300",
  EMISE: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300",
  PAIEMENT_DEMANDE: "bg-teal-500/10 text-teal-700 dark:text-teal-300",
  PAYEE: "bg-success/10 text-success",
  REFUSEE: "bg-destructive/10 text-destructive",
};

/** L'ordre des états — la légende, la frise, et la case « la moins avancée » d'une cellule à plusieurs cases. */
export const ORDRE_ETATS: readonly EtatCase[] = [
  "A_VALIDER", "A_CHIFFRER", "PIECE_A_ACCEPTER", "ACCEPTEE", "DANS_UN_BC", "EMISE", "PAIEMENT_DEMANDE", "PAYEE", "REFUSEE",
];

/** La frise d'une case : ses étapes (sans BC ni émission pour un paiement direct), et où elle en est. */
export function friseDeLaCase(etat: EtatCase, voie: VoiePaiement): { etat: EtatCase; ou: "fait" | "en_cours" | "a_venir" }[] {
  if (etat === "REFUSEE") return [{ etat, ou: "en_cours" }];
  const etapes = ORDRE_ETATS.filter((e) => {
    if (e === "REFUSEE") return false;
    if (voie === "BC") return true;
    // Un paiement direct n'a pas de BC ; une confirmation déposée (inscription, voucher) reste une étape quand elle a eu lieu.
    return e === "EMISE" ? etat === "EMISE" : e !== "DANS_UN_BC";
  });
  const rang = etapes.indexOf(etat);
  return etapes.map((e, i) => ({ etat: e, ou: i < rang ? "fait" : i === rang ? "en_cours" : "a_venir" }));
}

/** Les modes d'un repas : compris dans l'hôtel (avec son BC), pris en charge à part (direct), ou non. */
export const MODE_REPAS: Record<ModeRepas, { libelle: string; choix: string; style: string }> = {
  HOTEL: { libelle: "compris (hôtel)", choix: "Compris (hôtel)", style: "bg-purple-500/10 text-purple-700 dark:text-purple-300" },
  PRIS_EN_CHARGE: { libelle: "pris en charge", choix: "Pris en charge", style: "bg-success/10 text-success" },
  NON: { libelle: "non", choix: "Non", style: "border border-border bg-card text-muted-foreground" },
};

/** La phrase sous une case : la ligne attend l'acceptation, son BC, ou « sans BC » pour un paiement direct. */
export function phraseDeLaCase(c: CaseVue, ligne: LigneVue): string | null {
  if (!ligne.estGroupe && ligne.statut === "PROPOSED") return "attend l'acceptation";
  if (c.etat === "REFUSEE") return null;
  if (c.bc) return `BC n°${c.bc.numero}`;
  return c.voie === "DIRECT" ? "sans BC" : null;
}

/** Une cellule à plusieurs cases : la couleur de la moins avancée, et « 1 payée · 1 à chiffrer ». */
export function resumeDesCases(cases: readonly CaseVue[]): { etat: EtatCase; phrase: string; total: number | null } {
  const rang = (e: EtatCase) => ORDRE_ETATS.indexOf(e);
  const vivantes = cases.filter((c) => c.etat !== "REFUSEE");
  const etat = (vivantes.length ? vivantes : cases).reduce((a, c) => (rang(c.etat) < rang(a) ? c.etat : a), (vivantes[0] ?? cases[0]).etat);
  const parEtat = new Map<EtatCase, number>();
  for (const c of cases) parEtat.set(c.etat, (parEtat.get(c.etat) ?? 0) + 1);
  const phrase = ORDRE_ETATS.filter((e) => parEtat.has(e)).map((e) => `${parEtat.get(e)} ${LIBELLE_ETAT_CASE[e].toLowerCase()}`).join(" · ");
  const montants = cases.map((c) => c.montantDzd).filter((m): m is number => m !== null);
  return { etat, phrase, total: montants.length ? montants.reduce((s, m) => s + m, 0) : null };
}

/** « 2 activités », « 3 postes » : le compte d'une cellule à plusieurs cases. */
export function compteDesCases(colonne: DefinitionColonne, n: number): string {
  const mot = colonne.cle === "ACTIVITES" ? "activité" : "poste";
  return `${n} ${mot}${n > 1 ? "s" : ""}`;
}

/**
 * UN MONTANT TAPÉ (« 145 000 », « 145000,50 ») : vide → null ; illisible ou négatif → NaN. Au centime, jamais arrondi —
 * la règle des montants recopiés d'une pièce (`saisie-montant.test.ts`).
 */
export function lireMontant(saisi: string): number | null {
  const net = saisi.replace(/[\s  ]/g, "").replace(",", ".");
  if (net === "") return null;
  const n = /^\d+(\.\d{1,2})?$/.test(net) ? Number(net) : Number.NaN;
  return n;
}

/** Le singulier ou le pluriel d'un mot compté. */
export const pluriel = (n: number, mot: string, motPluriel = `${mot}s`) => `${n} ${n > 1 ? motPluriel : mot}`;
