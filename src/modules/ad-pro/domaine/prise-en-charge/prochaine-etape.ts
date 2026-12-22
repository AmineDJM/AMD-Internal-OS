/**
 * LA PROCHAINE ÉTAPE D'UNE CASE (Direction, 13/12/2026 : « quand j'ai essayé de réserver un billet pour un professionnel, je
 * ne vois pas c'est quoi la prochaine étape… rien ne m'indique la prochaine étape ») — pour chaque case du tableau, QUI agit
 * (nommé quand on le connaît) et QUOI faire, du devis jusqu'à la facture finale de l'agence et au paiement.
 *
 * Une seule règle, PURE : la fenêtre d'une case, la phrase « La suite » sous le titre du tableau et « À vous » sur la fiche
 * la lisent. Elle suit les gestes réels : « Valider les cases cochées », « Demander un devis » (le sujet de l'assistante),
 * la pièce à accepter, « Préparer le BC et les paiements », le circuit du BC (`etapeDuCircuitBc` : Direction Marketing,
 * centre Ad & Pro au-dessus du seuil, Finances), l'achat par l'assistante, puis « Demander le paiement » — facture finale
 * jointe — et le règlement par les Finances. Avant la PRÉVALIDATION de la demande (N+1 → Directeur des opérations → Direction
 * Marketing), rien ne s'engage : les cases cochées attendent le circuit. Le délégué demandeur voit qui et quoi, jamais un
 * montant ni un fournisseur (décision 8).
 */
import { etatRegle, type ActeursDeLaPec, type CaseVue, type LigneVue, type PieceVue, type RegardTableau, type TableauPec } from "./tableau";

/** CIRCUIT : le circuit de validation de la demande (N+1 → Directeur des opérations → Direction Marketing) — « À vous » s'y
 *  lit sur la fiche (`gesteDuCircuit`), pas ici. */
export type ActeurPec = "CIRCUIT" | "DIRECTION" | "ASSISTANTE" | "CENTRE_AD_PRO" | "FINANCES";

/** Les gestes, dans l'ordre du circuit — le résumé les range ainsi. */
export const GESTES_SUIVANTS = [
  "PREVALIDER", "DECIDER_PRO", "VALIDER_CASE", "DEMANDER_DEVIS", "OBTENIR_DEVIS", "ACCEPTER_PIECE", "PREPARER_BC", "CONFIRMER_BC", "REVOIR_BC",
  "SIGNER_BC_DM", "VISER_BC", "SIGNER_BC_FINANCES", "ACHETER", "FINIR_ACHATS", "PAYER_BC", "DEMANDER_PAIEMENT", "REGLER",
] as const;
export type GesteSuivant = (typeof GESTES_SUIVANTS)[number];

export interface EtapeSuivante {
  acteur: ActeurPec;
  /** Qui agit, nommé quand on le connaît : « Prénom Nom (assistante de direction) », « la Direction Marketing ». */
  qui: string;
  /** Quoi, à l'infinitif : « obtenir le devis de l'agence et le joindre au tableau ». */
  quoi: string;
  geste: GesteSuivant;
  /** Ce qui ne se compte qu'une fois dans le résumé : la case, la pièce, le BC, le professionnel. */
  cle: string;
}

/** Sans lecture des personnes (une fixture, une lecture d'avant) : les rôles, sans nom ; les devis à la Direction. */
export const ACTEURS_SANS_NOM: ActeursDeLaPec = { direction: null, assistante: null, assistanteSollicitee: false };

const ORDRE_ACTEURS: readonly ActeurPec[] = ["CIRCUIT", "DIRECTION", "ASSISTANTE", "CENTRE_AD_PRO", "FINANCES"];

/** Qui agit, en toutes lettres — en minuscule de phrase (« la Direction Marketing ») ; `majuscule` pour l'écrire en tête. */
export function quiEst(acteur: ActeurPec, a: ActeursDeLaPec): string {
  switch (acteur) {
    case "CIRCUIT": return "le circuit de la demande (N+1 → Directeur des opérations → Direction Marketing)";
    case "DIRECTION": return a.direction ? `${a.direction} (Direction Marketing)` : "la Direction Marketing";
    case "ASSISTANTE": return a.assistante ? `${a.assistante} (assistante de direction)` : "l'assistante de direction";
    case "CENTRE_AD_PRO": return "le centre Ad & Pro (Direction générale)";
    case "FINANCES": return "les Finances";
  }
}

export const majuscule = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** La personne qui regarde fait-elle ce geste ? La Direction Marketing (ou le Super Admin) et l'assistante sollicitée ; le
 *  centre et les Finances agissent depuis leurs écrans. */
export function estAVous(regard: RegardTableau, acteur: ActeurPec): boolean {
  return (regard === "DIRECTION" && acteur === "DIRECTION") || (regard === "ASSISTANTE" && acteur === "ASSISTANTE");
}

export interface ContexteDeLaCase {
  ligne: Pick<LigneVue, "statut" | "estGroupe" | "nom"> | null;
  /** Les pièces de la case (vides en regard sans montants). */
  pieces: readonly Pick<PieceVue, "id" | "etat" | "fournisseur">[];
  acteurs: ActeursDeLaPec;
  /** Le regard voit montants et fournisseurs — sinon, aucun fournisseur n'est nommé. */
  montants: boolean;
  /** La demande est prévalidée : sans cela, aucun devis, BC ni ordre de dépense (`REFUS_NON_PREVALIDEE`). */
  prevalidee: boolean;
}

type CaseLue = Pick<CaseVue, "id" | "beneficiaireId" | "colonne" | "etat" | "voie" | "bc" | "etapeBc" | "brouillonBc">;

/** CE QUI VIENT ENSUITE POUR CETTE CASE — `null` quand plus rien n'attend (payée, refusée), ou qu'on ne le sait pas. */
export function etapeSuivanteDeLaCase(c: CaseLue, x: ContexteDeLaCase): EtapeSuivante | null {
  const etape = (acteur: ActeurPec, geste: GesteSuivant, quoi: string, cle = `case:${c.id}`): EtapeSuivante =>
    ({ acteur, qui: quiEst(acteur, x.acteurs), quoi, geste, cle });
  if (etatRegle(c.etat)) return null;
  const l = x.ligne;
  // UN PROFESSIONNEL « À DÉCIDER » : rien ne part chez l'assistante avant son acceptation, quelle que soit la case.
  if (l && !l.estGroupe && l.statut === "PROPOSED") {
    return etape("DIRECTION", "DECIDER_PRO", `accepter ou refuser ${l.nom} : la case attend son acceptation`, `pro:${c.beneficiaireId}`);
  }
  // PAS ENCORE PRÉVALIDÉE : une case cochée ou à chiffrer attend le circuit de la demande — compté une fois, pour la demande.
  if (!x.prevalidee && (c.etat === "A_VALIDER" || c.etat === "A_CHIFFRER")) {
    return etape("CIRCUIT", "PREVALIDER", "prévalider la demande — aucun devis ni bon de commande avant", "demande");
  }
  const cleBc = c.bc ? `bc:${c.bc.id}` : undefined;
  const n = c.bc ? ` n°${c.bc.numero}` : "";
  const leBc = `le BC${n}`;
  const duBc = `du BC${n}`;
  // L'assistante sollicitée achète et demande les paiements ; sans elle, la Direction Marketing — seules à tenir les montants
  // (`tientLesMontantsDe`), seules à ouvrir la page d'achat.
  const quiPaie: ActeurPec = x.acteurs.assistanteSollicitee ? "ASSISTANTE" : "DIRECTION";
  const acceptee = x.pieces.find((p) => p.etat === "ACCEPTEE");
  const demanderPaiement = () => etape(quiPaie, "DEMANDER_PAIEMENT", "demander le paiement de la pièce acceptée (« Demander le paiement »)",
    acceptee ? `piece:${acceptee.id}` : undefined);
  switch (c.etat) {
    case "A_VALIDER":
      return etape("DIRECTION", "VALIDER_CASE", "valider la case (« Valider les cases cochées », en tête du tableau)");
    case "A_CHIFFRER":
      return x.acteurs.assistanteSollicitee
        ? etape("ASSISTANTE", "OBTENIR_DEVIS", "obtenir le devis (ou la pro forma) de l'agence et le joindre au tableau")
        : etape("DIRECTION", "DEMANDER_DEVIS", "demander le devis à l'assistante de direction (« Demander un devis »), ou joindre la pièce");
    case "PIECE_A_ACCEPTER": {
      const p = x.pieces.find((q) => q.etat === "A_ACCEPTER");
      const de = x.montants && p ? ` de ${p.fournisseur}` : "";
      return etape("DIRECTION", "ACCEPTER_PIECE", `accepter ou refuser la pièce${de}`, p ? `piece:${p.id}` : undefined);
    }
    case "ACCEPTEE":
      if (c.voie !== "BC") return demanderPaiement();
      // RETENUE PAR UN BROUILLON (recette du 20/12/2026, PN12) : plus « à mettre en BC » — le brouillon attend sa confirmation,
      // compté une fois pour le brouillon.
      if (c.brouillonBc) return etape("DIRECTION", "CONFIRMER_BC", "relire et confirmer le brouillon de BC (« Confirmer le BC ») — c'est la confirmation qui le numérote", `brouillon:${c.brouillonBc.id}`);
      return etape("DIRECTION", "PREPARER_BC", "mettre la case dans un bon de commande (« Préparer le BC et les paiements »)");
    case "DANS_UN_BC":
      switch (c.etapeBc) {
        case "SIGNATURE_DM": return etape("DIRECTION", "SIGNER_BC_DM", `signer et cacheter ${leBc}`, cleBc);
        case "CENTRE": return etape("CENTRE_AD_PRO", "VISER_BC", `viser ${leBc} (au-dessus du seuil des bons de commande)`, cleBc);
        case "SIGNATURE_FINANCES": return etape("FINANCES", "SIGNER_BC_FINANCES", `signer ${leBc}`, cleBc);
        case "ACHAT": return etape(quiPaie, "ACHETER", `${achat(c.colonne)} (BC${n})`);
        case "REFUSE": return etape("DIRECTION", "REVOIR_BC", `revoir ${leBc}, refusé par le centre Ad & Pro`, cleBc);
        case "ANNULE": return etape("DIRECTION", "REVOIR_BC", `refaire le bon de commande : ${leBc} est annulé`, cleBc);
        default: return null;
      }
    case "EMISE":
      if (!c.bc) return demanderPaiement();
      if (c.etapeBc === "ACHAT") {
        return etape(quiPaie, "FINIR_ACHATS", `finir les achats ${duBc}, puis joindre la facture finale de l'agence et demander le paiement`, cleBc);
      }
      if (c.etapeBc === "PAIEMENT") return etape(quiPaie, "PAYER_BC", `joindre la facture finale de l'agence et demander le paiement ${duBc}`, cleBc);
      return null;
    case "PAIEMENT_DEMANDE": {
      const enPaiement = x.pieces.find((p) => p.etat === "PAIEMENT_DEMANDE");
      return etape("FINANCES", "REGLER", "régler l'ordre de dépense, après l'accord du centre de paiement",
        cleBc ?? (enPaiement ? `piece:${enPaiement.id}` : undefined));
    }
  }
}

/** L'achat d'une case de BC, selon sa colonne. */
function achat(colonne: CaseVue["colonne"]): string {
  if (colonne === "BILLETTERIE") return "acheter le billet et le déposer";
  if (colonne === "HOTELLERIE") return "réserver l'hôtel et déposer la confirmation (voucher)";
  return "acheter et déposer la pièce";
}

/** La prochaine étape de chaque case du tableau (clé : l'id de la case). */
export function etapesDuTableau(t: Pick<TableauPec, "cases" | "lignes" | "pieces" | "regard" | "acteurs" | "prevalidee">): Map<string, EtapeSuivante> {
  const lignes = new Map(t.lignes.map((l) => [l.beneficiaireId, l]));
  const pieces = new Map(t.pieces.map((p) => [p.id, p]));
  const acteurs = t.acteurs ?? ACTEURS_SANS_NOM;
  // Le délégué demandeur ne voit ni montant ni fournisseur (`voitLesMontants`).
  const montants = t.regard !== "DEMANDEUR";
  const out = new Map<string, EtapeSuivante>();
  for (const c of t.cases) {
    const e = etapeSuivanteDeLaCase(c, {
      ligne: lignes.get(c.beneficiaireId) ?? null,
      pieces: c.piecesIds.map((id) => pieces.get(id)).filter((p): p is PieceVue => Boolean(p)),
      acteurs, montants, prevalidee: t.prevalidee ?? true,
    });
    if (e) out.set(c.id, e);
  }
  return out;
}

// ───────────────────────────── Le résumé : qui doit quoi ─────────────────────────────

/** Le libellé d'un geste compté (singulier, pluriel) ; une phrase seule : il ne se compte pas (la demande) ; `null` : il ne
 *  s'écrit pas (il attend d'autres cases). */
const LIBELLE_RESUME: Record<GesteSuivant, readonly [string, string] | string | null> = {
  PREVALIDER: "la prévalider",
  DECIDER_PRO: ["professionnel à accepter ou refuser", "professionnels à accepter ou refuser"],
  VALIDER_CASE: ["case à valider", "cases à valider"],
  DEMANDER_DEVIS: ["devis à demander", "devis à demander"],
  OBTENIR_DEVIS: ["devis à obtenir", "devis à obtenir"],
  ACCEPTER_PIECE: ["pièce à accepter", "pièces à accepter"],
  PREPARER_BC: ["case à mettre dans un BC", "cases à mettre dans un BC"],
  CONFIRMER_BC: ["brouillon de BC à confirmer", "brouillons de BC à confirmer"],
  REVOIR_BC: ["BC à revoir", "BC à revoir"],
  SIGNER_BC_DM: ["BC à signer", "BC à signer"],
  VISER_BC: ["BC à viser", "BC à viser"],
  SIGNER_BC_FINANCES: ["BC à signer", "BC à signer"],
  ACHETER: ["achat à faire", "achats à faire"],
  FINIR_ACHATS: null,
  PAYER_BC: ["facture finale à joindre (paiement du BC)", "factures finales à joindre (paiement des BC)"],
  DEMANDER_PAIEMENT: ["paiement à demander", "paiements à demander"],
  REGLER: ["paiement à régler", "paiements à régler"],
};

export interface LigneDeLaSuite {
  acteur: ActeurPec;
  /** « la Direction Marketing », « Prénom Nom (assistante de direction) »… */
  qui: string;
  /** La personne qui regarde fait ces gestes : l'écran écrit « À vous ». */
  aVous: boolean;
  elements: { geste: GesteSuivant; nombre: number; libelle: string }[];
}

/**
 * QUI DOIT QUOI — les étapes regroupées par personne, chaque geste compté une fois par case, pièce, BC ou professionnel
 * (« 3 devis à obtenir », « 1 BC à signer »). La personne qui regarde d'abord, puis l'ordre du circuit.
 */
export function laSuite(etapes: Iterable<EtapeSuivante>, regard: RegardTableau): LigneDeLaSuite[] {
  const parActeur = new Map<ActeurPec, { qui: string; cles: Map<GesteSuivant, Set<string>> }>();
  for (const e of etapes) {
    if (!LIBELLE_RESUME[e.geste]) continue;
    const a = parActeur.get(e.acteur) ?? { qui: e.qui, cles: new Map<GesteSuivant, Set<string>>() };
    a.cles.set(e.geste, (a.cles.get(e.geste) ?? new Set<string>()).add(e.cle));
    parActeur.set(e.acteur, a);
  }
  const lignes: LigneDeLaSuite[] = [];
  for (const acteur of ORDRE_ACTEURS) {
    const a = parActeur.get(acteur);
    if (!a) continue;
    const elements = GESTES_SUIVANTS.flatMap((g) => {
      const n = a.cles.get(g)?.size ?? 0;
      const libelle = LIBELLE_RESUME[g];
      if (n === 0 || !libelle) return [];
      return [{ geste: g, nombre: n, libelle: typeof libelle === "string" ? libelle : `${n} ${n > 1 ? libelle[1] : libelle[0]}` }];
    });
    lignes.push({ acteur, qui: a.qui, aVous: estAVous(regard, acteur), elements });
  }
  return [...lignes.filter((l) => l.aVous), ...lignes.filter((l) => !l.aVous)];
}

/** Les éléments d'une ligne, en une phrase : « 2 cases à valider, 1 pièce à accepter ». */
export const phraseDeLaSuite = (l: Pick<LigneDeLaSuite, "elements">): string => l.elements.map((e) => e.libelle).join(", ");
