import type { CentralStatus } from "@/modules/finances/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CE QUE LE CENTRE VIENT DE DÉCIDER, MONTRÉ AUSSITÔT (recette sponsoring, 23/11/2026).
 *
 * ── LE DÉFAUT ────────────────────────────────────────────────────────────────────────────────
 *
 * Le DG autorisait un paiement : la décision était écrite, la feuille se refermait… et la carte
 * restait « En attente du centre de paiement », avec son bouton « Autoriser », jusqu'au
 * rechargement complet. Il recliquait sur la même ligne. L'action invalide
 * pourtant la page (`revalidatePath`) et l'écran la redemande (`useRafraichir`, §118.172) : le
 * circuit était complet. Mais tout l'écran attendait ce SECOND aller-retour — et la page du centre
 * est lourde (toutes les sociétés, les dossiers, les doublons, la coque) :
 * entre la fermeture de la feuille et l'arrivée des nouvelles données, l'écran montrait l'état
 * d'AVANT comme s'il était l'état présent, sans rien qui dise qu'une mise à jour était en route.
 *
 * ── LA RÈGLE ─────────────────────────────────────────────────────────────────────────────────
 *
 * Une décision RÉUSSIE (l'action a répondu « ok ») se montre tout de suite : la carte prend son
 * nouvel état, ses boutons tombent, la fiche suivante s'ouvre. On ne devine rien : on n'affiche que ce
 * que le serveur vient de confirmer avoir écrit. Et on ne double rien : la décision locale ne vaut
 * que tant que le serveur montre ENCORE l'état d'où elle est partie (`depuis`) — dès que ses
 * nouvelles données arrivent, ce sont elles qui parlent, et le compteur ne compte pas deux fois.
 *
 * ── LA FICHE SUIVANTE NE SE CONFOND PAS AVEC CELLE QU'ON VIENT DE DÉCIDER (recette 01/12/2026) ──
 *
 * L'ouverture de la fiche suivante est voulue (ci-dessus) — mais elle était SILENCIEUSE : le DG autorisait OD-2026-058,
 * et moins d'une seconde après la fiche de droite montrait OD-2026-039, un autre paiement, avec son propre bouton
 * « Autoriser le paiement » au même endroit. La phrase de succès de l'ordre décidé ne se lisait jamais, et un second
 * clic pouvait armer l'autorisation du MAUVAIS ordre. On garde l'enchaînement, et on le rend impossible à manquer :
 *   • un BANDEAU qui reste (jusqu'à « Fermer ») dit ce qui vient d'être décidé — la référence, l'objet, le montant ;
 *   • la fiche ouverte d'office porte un REPÈRE : « ce n'est pas l'ordre que vous venez d'autoriser » ;
 *   • la confirmation du bouton nomme l'ordre (« Confirmer : Autoriser le paiement OD-2026-039 ? »).
 *
 * Module PUR : la file et la fiche le lisent, le banc l'éprouve sans navigateur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une décision prise depuis cet écran et confirmée par le serveur. */
export interface DecisionLocale {
  /** L'état que l'écran montrait quand on a décidé — la décision ne vaut que tant qu'il le montre encore. */
  depuis: CentralStatus;
  /** L'état que la décision a posé. */
  statut: CentralStatus;
  /** Le montant de l'ordre décidé. */
  montant: number;
}

export type DecisionsLocales = Readonly<Record<string, DecisionLocale>>;

/** L'état À MONTRER : celui de la décision locale tant que le serveur montre encore l'état d'avant. */
export function statutAffiche(id: string, statutServeur: CentralStatus, decisions: DecisionsLocales): CentralStatus {
  const d = decisions[id];
  return d && d.depuis === statutServeur ? d.statut : statutServeur;
}

/** « OD-2026-058 » — la référence de l'ORDRE, sans celle de sa demande d'origine (« OD-2026-058 · AUT-2026-002 »). */
export const referenceDeLOrdre = (reference: string): string => reference.split(" · ")[0].trim();

/** Ce qu'on vient de décider, tel que le bandeau le garde. */
export interface DerniereDecision {
  id: string;
  /** La référence de l'ordre décidé (`referenceDeLOrdre`). */
  reference: string;
  statut: CentralStatus;
  texte: string;
}

const VERBE: Partial<Record<CentralStatus, string>> = { APPROVED: "d'autoriser", REFUSED: "de refuser" };

/**
 * LE BANDEAU DE LA DÉCISION — ce qui vient d'être décidé, en clair et en entier : il reste affiché quand la fiche
 * suivante s'ouvre. `montant` arrive déjà écrit (« 120 000,00 DZD ») : ce module n'importe rien.
 */
export function bandeauDeDecision(
  statut: CentralStatus, o: { id: string; reference: string; objet: string; beneficiaire: string | null }, montant: string,
): DerniereDecision {
  const reference = referenceDeLOrdre(o.reference);
  const texte = statut === "APPROVED"
    ? `Autorisé : ${reference} — ${o.objet}, ${montant}${o.beneficiaire ? ` à ${o.beneficiaire}` : ""}. Le paiement part chez les Finances (Banque & paiements).`
    : statut === "REFUSED"
      ? `Refusé : ${reference} — ${o.objet}, ${montant}. Le demandeur est prévenu, avec votre motif.`
      : `Décision enregistrée : ${reference} — ${o.objet}.`;
  return { id: o.id, reference, statut, texte };
}

/** LE REPÈRE de la fiche ouverte d'office après une décision : ce n'est PAS l'ordre décidé. */
export function repereFicheSuivante(decidee: Pick<DerniereDecision, "reference" | "statut">, ouverte: { reference: string; objet: string }): string {
  const verbe = VERBE[decidee.statut] ?? "de décider";
  return `Fiche suivante : ${referenceDeLOrdre(ouverte.reference)} — ${ouverte.objet}. Ce n'est pas ${decidee.reference}, que vous venez ${verbe}.`;
}
