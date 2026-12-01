/**
 * ON CLASSE AVANT DE PAYER — le budget n'est plus une case à cocher après coup.
 *
 * ── LE DÉFAUT QU'ON CORRIGE ─────────────────────────────────────────────────────────────────
 *
 * Au règlement, la dépense cherchait sa catégorie budgétaire : celle que la Direction avait
 * choisie, sinon celle du module d'origine (`pickAutoCategory`). Quand aucune ne répondait, le
 * paiement partait quand même et l'écriture naissait SANS budget. Elle rejoignait alors la pile
 * des « à imputer » — une liste que quelqu'un devait reprendre à la main, et que personne ne
 * reprend jamais. Six mois plus tard, l'enveloppe affiche une consommation fausse, et l'on
 * arbitre l'année suivante sur ce chiffre-là.
 *
 * ── LA RÈGLE ────────────────────────────────────────────────────────────────────────────────
 *
 * Si le budget n'est pas défini, **les Finances paient — mais elles classent d'abord**. Le
 * classement n'est pas un veto sur le paiement : c'est un geste de plus dans le même écran,
 * exigé une fois, au moment où quelqu'un a le dossier sous les yeux. Après le virement, plus
 * personne n'a de raison d'y revenir.
 *
 * ── L'EXCEPTION QUI ÉVITE L'IMPASSE ─────────────────────────────────────────────────────────
 *
 * S'il n'existe AUCUNE catégorie budgétaire dans la plateforme, exiger un choix n'est pas une
 * règle : c'est une porte fermée à clé sur une pièce vide. Une installation qui n'a pas encore
 * ouvert ses enveloppes doit pouvoir payer ses factures. La dépense reste alors « à imputer »,
 * et c'est dit — pas rangé en silence dans une enveloppe voisine.
 *
 * Module PUR : ni base, ni session. Testé.
 */

export interface BudgetGateInput {
  /** La catégorie choisie PAR LES FINANCES au moment de régler — ne compte que si l'ordre n'en porte aucune. */
  chosen?: string | null;
  /** Celle posée sur l'ordre par la Direction à la validation. */
  onOrder?: string | null;
  /** Celle que l'attribution automatique déduit du module d'origine (`pickAutoCategory`). */
  auto?: string | null;
  /** Combien de catégories existent où classer. Zéro = la plateforme n'en a aucune. */
  availableCount: number;
}

export interface BudgetGate {
  ok: boolean;
  /** La catégorie retenue — `null` quand la dépense part « à imputer », faute de catalogue. */
  categoryId: string | null;
  reason?: string;
}

/** Le message affiché quand il faut classer avant de payer. */
export const BUDGET_CLASSIFY_PROMPT =
  "Cette dépense n'est rattachée à aucun budget. Classez-la dans sa catégorie exacte avant de la régler — après le virement, plus personne n'y reviendra.";

/**
 * QUELLE CATÉGORIE, ET PEUT-ON PAYER ?
 *
 * L'ordre des trois chances n'est pas arbitraire. **Le budget déjà posé sur l'ordre l'emporte** : c'est celui qu'a choisi
 * qui DÉCIDE la dépense — la Direction Marketing pour un poste Ad & Pro (« Choisir le budget »), la Direction à la validation.
 * Les Finances paient, elles ne réimputent pas (Direction, 01/12/2026 : « le budget doit être automatique, celui choisi par
 * Assia ») ; changer le budget d'une dépense se fait à sa source, et l'ordre suit. Le choix fait AU RÈGLEMENT ne sert donc
 * qu'à classer un ordre qui n'en porte aucun ; vient enfin l'attribution automatique, qui devine d'après le module.
 * (Jusqu'au 01/12/2026, le choix du règlement passait en premier : l'écran ne le proposait pas pour un ordre déjà imputé,
 * mais une requête qui l'envoyait réimputait la dépense en silence.)
 */
export function budgetGate(input: BudgetGateInput): BudgetGate {
  const retenue = pick(input.onOrder) ?? pick(input.chosen) ?? pick(input.auto);
  if (retenue) return { ok: true, categoryId: retenue };

  // Aucune catégorie où classer : on paie, et la dépense reste à imputer. Voir l'exception
  // documentée en tête de fichier.
  if (input.availableCount <= 0) return { ok: true, categoryId: null };

  return { ok: false, categoryId: null, reason: BUDGET_CLASSIFY_PROMPT };
}

function pick(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t || null;
}

/**
 * FAUT-IL DEMANDER À L'ÉCRAN ? — la même question, posée avant le clic.
 *
 * L'écran et le serveur répondent par la MÊME fonction : deux règles séparées auraient divergé,
 * et l'on aurait fini avec un bouton qui promet un paiement que le serveur refuse.
 */
export function needsBudgetChoice(input: BudgetGateInput): boolean {
  return !budgetGate(input).ok;
}

/**
 * LES ORDRES QUI NE TOUCHENT AUCUN BUDGET — la trésorerie seulement (contrôle final, 24/11/2026). Une AVANCE SUR SALAIRE
 * n'est pas une charge : c'est une créance sur le salarié, reprise sur sa paie — dont le net, lui, consomme la masse
 * salariale. L'imputer au règlement compterait la même somme deux fois.
 */
export function ordreHorsBudget(o: { sourceType: string | null }): boolean {
  return o.sourceType === "SALARY_ADVANCE";
}
