/**
 * LA PARTIE D'UNE PIÈCE LEGAL — EXIGÉE, SAUF TROIS CAS, CHACUN DÉCIDÉ.
 *
 * Au moins une partie, choisie dans l'annuaire de l'entreprise : un engagement sans partie identifiée ne se rattache
 * pas au contrat précédent et ne se relance pas. Les exceptions :
 *  - le DEVIS (§118.175) : le titre et la pièce jointe suffisent, le fournisseur se lit sur le PDF ;
 *  - la pièce d'AVANT l'annuaire, qui porte déjà un nom en texte (`heritage`) : elle reste corrigeable telle quelle ;
 *  - le DOCUMENT INTERNE (recette du 10/12/2026, « Demande RH ») : une pièce propre à la société — document RH, note
 *    interne, procès-verbal — n'a aucune partie extérieure à choisir, et la personne des RH n'a pas toujours le droit
 *    de créer un contact. La case « Document interne — aucune partie extérieure » le dit, explicitement. Le bon de
 *    commande et la facture n'y ont pas droit : la chaîne d'achat se règle à quelqu'un, et c'est lui que les Finances
 *    paient ou encaissent.
 *
 * MODULE PUR — il n'importe rien : le formulaire (`legal-fields.ts`, lu jusque dans le navigateur) et l'action serveur
 * lisent ici la même règle et le même libellé.
 */

/**
 * Le nom de la case, au formulaire comme à l'action (lue par `fdCase` : elle porte son témoin). L'action l'écrit en
 * LITTÉRAL (`fdCase(formData, "documentInterne")`) : la dérivation des contrats ne lit pas une clé passée par une
 * variable — le banc `legal-document-interne-flow.test.ts`, qui forme la case par cette constante, tient les deux égaux.
 */
export const CASE_DOCUMENT_INTERNE = "documentInterne";
export const LIBELLE_DOCUMENT_INTERNE = "Document interne — aucune partie extérieure";

/** Les natures qui gardent TOUJOURS leur partie : la chaîne d'achat, réglée à un fournisseur ou par un client. */
const NATURES_A_PARTIE: ReadonlySet<string> = new Set(["PURCHASE_ORDER", "INVOICE"]);

/** Cette nature peut-elle être un document interne, sans partie extérieure ? */
export function peutEtreInterne(kind: string): boolean {
  return !NATURES_A_PARTIE.has(kind);
}

const MANQUE = "Choisissez au moins une partie dans l'annuaire de l'entreprise (« Créer un contact » l'y ajoute si elle en est absente).";

/**
 * POURQUOI LA PIÈCE NE S'ENREGISTRE PAS SANS PARTIE — `null` quand elle le peut.
 *
 * `documentInterne` est la case telle que `fdCase` la lit : `true` cochée, `false` décochée (son témoin seul),
 * `undefined` quand le formulaire ne l'offre pas (« Pièces liées » d'une fiche) — la phrase ne nomme alors pas une
 * case que l'écran n'a pas : un remède qu'on ne trouve pas est une impasse (§118.63).
 */
export function refusSansPartie(p: { kind: string; parties: number; documentInterne?: boolean; heritage?: boolean }): string | null {
  if (p.parties > 0 || p.kind === "QUOTE" || p.heritage) return null;
  if (p.documentInterne === true) {
    if (peutEtreInterne(p.kind)) return null;
    return p.kind === "INVOICE"
      ? "Une facture ne peut pas être un document interne : choisissez la partie en face — fournisseur ou client — dans l'annuaire de l'entreprise (« Créer un contact » l'y ajoute si elle en est absente)."
      : "Un bon de commande ne peut pas être un document interne : choisissez son fournisseur dans l'annuaire de l'entreprise (« Créer un contact » l'y ajoute s'il en est absent).";
  }
  if (p.documentInterne === false && peutEtreInterne(p.kind)) {
    return `${MANQUE} Une pièce propre à la société, sans partie extérieure ? Cochez « ${LIBELLE_DOCUMENT_INTERNE} ».`;
  }
  return MANQUE;
}
