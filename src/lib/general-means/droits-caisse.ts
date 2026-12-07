import { userCan, hasGlobalView } from "@/lib/rbac";

/**
 * LES DROITS SUR LA CAISSE D'AVANCE — lus par les actions (`petty-cash-actions.ts`), par l'écran (`getGeneralMeans`) et par
 * le rapport récapitulatif d'un solde (`lib/exports/rapport-solde.ts`) : une règle, écrite une fois.
 */

type Personne = Parameters<typeof userCan>[0];

/**
 * Remettre (ou rallonger) la caisse, et régler son montant mensuel : les RESSOURCES HUMAINES,
 * qui pilotent le module des moyens généraux — plus l'administration et les finances, qui
 * sortent l'argent. Jamais la détentrice : on ne se recharge pas soi-même.
 */
export function canAllot(user: Personne): boolean {
  return hasGlobalView(user)
    || userCan(user, "RH", "UPDATE")
    || userCan(user, "BUDGETS", "UPDATE") || userCan(user, "BUDGETS", "VALIDATE");
}

/**
 * QUI OUVRE LE RAPPORT RÉCAPITULATIF D'UN SOLDE (Super Admin, 07/12/2026 : « le financier le voit aussi, et Radia peut
 * s'en servir ») — la détentrice des remises soldées, l'administration qui remet la caisse (`canAllot`), les Finances
 * (le module Finances) et la vue globale. Personne d'autre : le rapport porte chaque bon, chaque montant, chaque nom.
 * L'écran ne montre le lien qu'à qui l'ouvre (la même fonction) : un lien visible ne mène pas à un refus.
 */
export function peutLireRapportSolde(user: Personne, detentrices: readonly (string | null)[]): boolean {
  return hasGlobalView(user)
    || detentrices.includes(user.id)
    || canAllot(user)
    || userCan(user, "FINANCES", "VIEW");
}

export const REFUS_RAPPORT_SOLDE =
  "Le rapport récapitulatif d'une caisse soldée est réservé à sa détentrice, à l'administration qui remet la caisse et aux Finances.";
