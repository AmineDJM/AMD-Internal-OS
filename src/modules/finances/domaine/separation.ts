/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA SÉPARATION DES TÂCHES AU CENTRE DE PAIEMENT (audit 27/10/2026, ARGENT-06).
 *
 * Trois gestes font sortir l'argent : DEMANDER (une demande de paiement, une décision qui émet un
 * ordre), AUTORISER (un siège du centre de paiement), RÉGLER (la comptabilité). L'audit a montré
 * qu'un même compte `DIRECTION` pouvait tenir les trois : déposer une demande à un bénéficiaire de
 * son choix, l'autoriser au centre, puis la régler depuis « Banque & paiements ». Trois gestes,
 * une personne — et le journal disait seulement que c'était permis.
 *
 * La règle, PERSONNE PAR PERSONNE (et non plus par convention de rôle) :
 *   - on n'AUTORISE pas un paiement qu'on a soi-même demandé ;
 *   - on n'AUTORISE pas un paiement dont on a APPROUVÉ la demande en amont — une étape de validation, un visa, une
 *     décision de circuit (garde-fous de l'argent, Super Admin 24/11/2026 : « qui décide n'autorise pas au centre ») ;
 *   - on ne RÈGLE pas un paiement qu'on a demandé ou autorisé.
 * Refuser son propre paiement reste permis : refuser n'engage rien.
 *
 * Le centre n'a que deux sièges (le Directeur Général et le Super Admin) : quand l'un est écarté, l'autre autorise. Les
 * phrases le disent — un refus qui ne nomme pas qui peut agir fait chercher (§118.30).
 *
 * Elle se suspend par un réglage (`AppSetting.separationTachesPaiement`, vrai par défaut) que seul
 * le Super Admin touche, depuis Réglages & diffusion — par exemple le temps qu'un second siège soit
 * nommé. La suspension est journalisée.
 *
 * LE SUPER ADMIN N'Y EST PAS SOUMIS (décision de la Direction, 03/11/2026 : « enlève-moi cette histoire de si c'est
 * moi qui fais une demande, je ne peux pas la valider… je suis super admin ») : il autorise et règle ses propres
 * demandes. La règle reste entière pour tous les autres comptes, Direction comprise.
 *
 * LA REMISE DE CAISSE D'AVANCE A SA PROPRE RÈGLE (Finances, 22/12/2026 — la voie directe) : saisie par les Finances,
 * elle est versée dans le même geste — « qui demande ne règle pas » ne s'y applique donc pas. L'argent ne va pas à qui
 * la saisit, mais à la détentrice, qui en confirme la réception : c'est elle, le second regard — À CONDITION que ce soit
 * une autre personne. `refusVersementRemise` le tient : qui détient la remise ne se la verse pas, et qui l'a autorisée au
 * centre (une remise d'avant la règle) ne la règle pas. Même réglage, même exemption du Super Admin.
 *
 * Module PUR : aucun import. Lu par `decidePayment`, `settleExpenseOrder` et `verserLaRemise` ; le testé est ici.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type GesteDArgent = "AUTORISER" | "REGLER";

export interface OrdreAuxMains {
  requestedById: string | null;
  centralDecidedById: string | null;
  /**
   * Qui a APPROUVÉ la demande en amont (étapes de validation, visas, décisions de circuit) — lu par
   * `approbateursEnAmont` (infra). Absent = personne de connu : la règle ne refuse alors rien à ce titre.
   */
  approbateursEnAmont?: readonly string[];
}

export const REFUS_AUTORISER_SA_DEMANDE =
  "Vous avez demandé ce paiement : un autre membre de la Direction générale (le Directeur Général ou le Super Admin) "
  + "doit l'autoriser (séparation des tâches).";
export const REFUS_AUTORISER_SON_APPROBATION =
  "Vous avez approuvé cette demande en amont (validation ou visa) : un autre membre de la Direction générale (le "
  + "Directeur Général ou le Super Admin) doit l'autoriser au centre (séparation des tâches).";
export const REFUS_REGLER_SA_DEMANDE =
  "Vous avez demandé ce paiement : un autre membre des Finances doit le marquer payé (séparation des tâches).";
export const REFUS_REGLER_SON_AUTORISATION =
  "Vous avez autorisé ce paiement au centre : un autre membre des Finances doit le marquer payé (séparation des tâches).";

/**
 * La phrase du refus, ou `null` quand le geste est permis. `active` = le réglage du Super Admin ; `superAdmin` = l'acteur
 * EST le Super Admin (le compte réel, jamais une « Vue exacte » : ces gestes d'écriture y sont déjà refusés).
 */
export function refusSeparationDesTaches(geste: GesteDArgent, ordre: OrdreAuxMains, acteurId: string, active: boolean, superAdmin = false): string | null {
  if (!active || superAdmin) return null;
  if (geste === "AUTORISER") {
    if (ordre.requestedById === acteurId) return REFUS_AUTORISER_SA_DEMANDE;
    return ordre.approbateursEnAmont?.includes(acteurId) ? REFUS_AUTORISER_SON_APPROBATION : null;
  }
  if (ordre.requestedById === acteurId) return REFUS_REGLER_SA_DEMANDE;
  if (ordre.centralDecidedById === acteurId) return REFUS_REGLER_SON_AUTORISATION;
  return null;
}

export const REFUS_VERSER_SA_PROPRE_REMISE =
  "Cette remise est à votre nom : un autre membre des Finances doit la verser — c'est vous qui en confirmerez la "
  + "réception (séparation des tâches).";

/**
 * LE VERSEMENT D'UNE REMISE DE CAISSE D'AVANCE (Finances, 22/12/2026). Pas de « qui demande ne règle pas » (la remise
 * saisie par les Finances EST leur paiement), mais la détentrice — le second regard, à la confirmation — ne se la verse
 * jamais, et qui l'a autorisée au centre (remise d'avant la règle) ne la règle pas. `null` = permis.
 */
export function refusVersementRemise(
  remise: { holderId: string | null; centralDecidedById: string | null }, acteurId: string, active: boolean, superAdmin = false,
): string | null {
  if (!active || superAdmin) return null;
  if (remise.holderId === acteurId) return REFUS_VERSER_SA_PROPRE_REMISE;
  if (remise.centralDecidedById === acteurId) return REFUS_REGLER_SON_AUTORISATION;
  return null;
}

/**
 * QUI NE PEUT PAS AUTORISER CET ORDRE — ceux que `refusSeparationDesTaches("AUTORISER", …)` refuserait, par la MÊME règle
 * (recette du 06/12/2026, R9) : le demandeur et qui l'a approuvé en amont ; jamais un Super Admin (il n'y est pas soumis) ;
 * personne quand la règle est suspendue. L'annonce « Autorisation de paiement demandée » ne leur est pas envoyée : le
 * Directeur Général, approbateur à la porte, la recevait pour des ordres que le centre lui refusait ensuite.
 */
export function ecartesDeLAutorisation(ordre: OrdreAuxMains, active: boolean, superAdmins: readonly string[] = []): string[] {
  const candidats = new Set([ordre.requestedById, ...(ordre.approbateursEnAmont ?? [])].filter((x): x is string => Boolean(x)));
  return [...candidats].filter((id) => refusSeparationDesTaches("AUTORISER", ordre, id, active, superAdmins.includes(id)) !== null);
}
