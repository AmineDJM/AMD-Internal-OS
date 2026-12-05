/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES CLÉS QUI OUVRENT LES GESTES DES POSTES (recette 03/12/2026, défaut 21) — module PUR.
 *
 * Sur la fiche d'AUT-2026-002, l'assistante de direction lisait « Joindre la proforma / lettre de demande et demander le
 * paiement — chez vous » sur la ligne de l'abonnement, et la carte « À vous » lui proposait ce geste : celui de la Direction
 * Marketing (le pas AU12 de la recette, joué par elle). La ligne, la carte ET l'action lisaient les postes sur les clés du
 * module de la demande — créer, modifier, valider —, et la console lui a ouvert toutes celles d'Ad & Pro (02/11/2026) : pour
 * le code, elle était « le demandeur » de chaque poste et l'arbitre de son matériel du stock.
 *
 * Ces accès, elle les GARDE (décision du 03/12/2026) : ils lui ouvrent les fiches. Ils ne font pas d'elle la demandeuse ni
 * l'arbitre d'un poste. Son travail sur les postes est celui que la Direction lui a confié (23/11/2026) — la prospection
 * d'agences et leurs devis, le bon de commande d'agence à finaliser ou à corriger, les fiches de voyage, le BC à établir —, et
 * chacun se lit sur SA règle, jamais sur une clé : la prospection qu'on lui a confiée (`pasAgence`, `estAssistanteDuPoste`),
 * la file des fiches (son rôle), la demande de pièce qu'on lui adresse.
 *
 * Pour l'assistante de direction, une clé de la console ne compte donc pour un geste des postes que si l'un de ses RÔLES la
 * tient aussi (la matrice des rôles) : un second rôle de la Direction Marketing ou du National Sales la lui rend, et une clé
 * bloquée dans la console reste bloquée. Pour toute autre personne, rien ne change : la clé de la console.
 *
 * SAUF SUR SA PROPRE DEMANDE (recette 03/12/2026, suite) : l'assistante qui a déposé la demande en est la DEMANDEUSE, et les
 * gestes du demandeur sur cette demande sont les siens — ses clés de la console y comptent, comme avant (`demandeur`). Le banc
 * de la clôture d'un sponsoring le joue : une assistante y dépose son sponsoring, en ajoute les postes et en demande le paiement.
 *
 * UNE règle, lue par la fiche (la ligne du poste, sa carte, la carte « À vous » — `droitsSurLesPostes`) ET par les actions des
 * postes (`canEditItems`, `canAllocate`) : une lecture de l'écran et une de l'action qui divergent, c'est ce que la recette a
 * trouvé (§118.5).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Les trois clés du module d'une demande qui décident des gestes sur ses postes. */
export interface ClesDuModule {
  creer: boolean;
  modifier: boolean;
  valider: boolean;
}

/** Ce qu'il faut savoir de la personne qui regarde (ou qui agit) — calculé au serveur, jamais deviné à l'écran. */
export interface PorteurDeCles {
  /** Ses rôles, principal et secondaire. */
  roles: readonly (string | null | undefined)[];
  /** La vue globale (Super Admin, Direction) : elle tient tous les postes. */
  vueGlobale: boolean;
  /** Les clés du module de la demande, telles que la console les donne (l'accès effectif). */
  console: ClesDuModule;
  /** Les mêmes clés, telles que ses rôles SEULS les donnent (la matrice des rôles, sans la console). */
  parSesRoles: ClesDuModule;
  /**
   * Elle a déposé la demande dont il s'agit (`requesterId`) : elle en est la DEMANDEUSE. Le demandeur se lit par la personne,
   * comme partout dans Ad & Pro (`isRequestOwner`, l'étape « demandeur » du circuit, l'appel) : un intérim prête des clés, pas
   * la qualité de demandeur.
   */
  demandeur: boolean;
}

/** Le rôle dont les clés Ad & Pro de la console ouvrent les fiches, pas les gestes des postes. */
export const ROLE_ASSISTANTE_DE_DIRECTION = "DIRECTION_ASSISTANT";

/** L'assistante de direction — rôle principal ou secondaire. */
export const estAssistanteDeDirection = (p: Pick<PorteurDeCles, "roles">): boolean => p.roles.includes(ROLE_ASSISTANTE_DE_DIRECTION);

/**
 * LES CLÉS QUI COMPTENT POUR UN GESTE DES POSTES — celles de la console ; pour l'assistante de direction, la console ET ses rôles,
 * sauf sur SA demande, où elle est la demandeuse : la console, comme pour toute autre personne.
 */
export function clesDeGeste(p: PorteurDeCles): ClesDuModule {
  if (!estAssistanteDeDirection(p) || p.demandeur) return p.console;
  return {
    creer: p.console.creer && p.parSesRoles.creer,
    modifier: p.console.modifier && p.parSesRoles.modifier,
    valider: p.console.valider && p.parSesRoles.valider,
  };
}

/**
 * DÉCRIRE LES POSTES — les gestes du « demandeur » : ajouter un poste, le modifier, le soumettre, le répartir, demander son BC,
 * déposer sa facture, demander son paiement (`prochainPas`) ; et, dans l'action, soumettre l'événement d'un autre
 * (`submitEventForApproval`, avec la porte de sa fiche). La vue globale, ou la clé « créer » ou « modifier ».
 */
export function decritLesPostes(p: PorteurDeCles): boolean {
  const c = clesDeGeste(p);
  return p.vueGlobale || c.creer || c.modifier;
}

/**
 * TRANCHER LA DEMANDE ET ARBITRER SES POSTES — décider un poste « Matériel du stock », affecter un montant hors du circuit, revoir
 * une décision ; et, sur la fiche d'un événement, la carte « À vous : soumettre » de l'événement d'un autre. La vue globale, ou la
 * clé « valider ».
 */
export function trancheLaDemande(p: PorteurDeCles): boolean {
  return p.vueGlobale || clesDeGeste(p).valider;
}
