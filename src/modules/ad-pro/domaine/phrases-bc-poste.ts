import { motifSousLeSeuil } from "@/lib/bons-de-commande/regle";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CE QUE DISENT LES GESTES DU BC D'UN POSTE — une phrase par geste, qui nomme le VRAI geste suivant (recette 01/12/2026).
 *
 * Module PUR : les actions s'en servent, les bancs le lisent sans base.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Ce par quoi commence toute phrase qui dit qu'un BC est passé sous le seuil (`motifSousLeSeuil`, `reserveEtapeBC`). */
const DIT_SOUS_LE_SEUIL = "Sous le seuil de validation";

/**
 * LA SUITE DE LA PHRASE « BC GÉNÉRÉ » — ce que la marche du poste ajoute à ce que les BC émis disent d'eux-mêmes.
 *
 * Recette 01/12/2026 (événement « Journées d'hépatologie de Constantine 2027 », poste billetterie, sous le seuil) : le
 * message de « Vérifier, modifier et valider » disait DEUX FOIS « Sous le seuil de validation… » — une fois par la
 * réserve du BC émis (« … aucun centre n'a à le valider. Il attend la signature des Finances… »), une fois par la marche
 * du poste. La réserve du BC est la plus complète (elle dit aussi de ne pas l'envoyer avant la signature) : elle seule
 * parle quand elle le dit déjà. Au-dessus du seuil, rien ne change.
 */
export function suiteDeLaMarcheDuBC(
  marche: { sousLeSeuil: boolean; seuilBC: number } | null,
  reservesDesBC: readonly (string | null | undefined)[],
): string {
  if (!marche) return "";
  if (!marche.sousLeSeuil) return " Le centre de validation Ad & Pro les vise avec le poste.";
  if (reservesDesBC.some((r) => r?.includes(DIT_SOUS_LE_SEUIL))) return "";
  return ` ${motifSousLeSeuil(marche.seuilBC)}`;
}

/**
 * « ENREGISTRER LE BROUILLON » — la phrase nomme le geste qui suit DANS LE CIRCUIT DU BC (recette 01/12/2026).
 *
 *   • circuit direct : le déposant valide lui-même, dans l'aperçu — « Valider et envoyer aux Finances » (inchangé) ;
 *   • parcours AGENCE (AUT-2026-002, « Tirés à part ALGÉ-HEP ») : l'aperçu n'a PAS de bouton de validation — l'assistante
 *     soumet le BC par le bouton de la carte, « Soumettre à la Direction Marketing » ; c'est la Direction Marketing qui le
 *     valide, le signe et le cachette. Le renvoyer vers « Valider et envoyer aux Finances » l'envoyait chercher un bouton
 *     qui n'existe pas dans ce circuit.
 *     Déjà soumis, le geste suivant n'est plus le sien : il est à la Direction Marketing.
 */
export function phraseBrouillonBcEnregistre(circuit: { voie: string | null | undefined; soumis: boolean }): string {
  if (circuit.voie !== "AGENCE") return "Brouillon enregistré : relisez l'aperçu, puis « Valider et envoyer aux Finances ».";
  return circuit.soumis
    ? "Brouillon enregistré. Le BC est déjà soumis à la Direction Marketing : elle le valide, le signe et le cachette (« Valider, signer et cacheter le BC »)."
    : "Brouillon enregistré : relisez l'aperçu, puis « Soumettre à la Direction Marketing » sur la carte du poste — elle le valide, le signe et le cachette.";
}
