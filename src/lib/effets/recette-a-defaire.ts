/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * DÉFAIRE UNE RECETTE (Direction, 06/12/2026 : « supprime tout ce qu'on a fait en Agir comme, ne garde rien »).
 *
 * Les gestes à défaire, et seulement eux :
 *   • ceux que le Super Admin CONNECTÉ a faits en « Agir comme » — jamais ceux d'un autre Super Admin ;
 *   • sauf le TRAVAIL DE FOND capté par erreur avant le correctif n° 31 (05/12) : le sondage de la messagerie
 *     (« Envoi sur /api/messaging/sync ») et tout geste qui n'a écrit que dans les tables du système (index des
 *     connaissances, indicateurs, baux des tâches, scores d'adoption, « vu le ») — les défaire remettrait l'état du système
 *     d'il y a des jours, ce n'est pas la recette ;
 *   • et les gestes faits de SON compte qui ont touché une fiche NÉE de la recette (l'autorisation d'un ordre de la recette au
 *     centre de paiement, son règlement) : sans eux, la fiche a « changé depuis » et ne se défait pas. Un geste de son compte
 *     qui a aussi modifié une fiche d'avant la recette n'est pas repris : le défaire toucherait au réel.
 * Du plus récent au plus ancien, toutes personnes confondues : chaque annulation retrouve l'état que la suivante a laissé.
 *
 * Module PUR : la sélection se teste sans base ; l'action (`annulerGestesDeRecette`) lit le journal et défait.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Les tables du SYSTÈME : ce qu'un geste y écrit n'est pas la recette, c'est l'ERP qui tourne. */
export const MODELES_DU_SYSTEME: ReadonlySet<string> = new Set([
  "TacheDeFond", "KnowledgeEntity", "KnowledgeJob", "KnowledgeAlias", "KnowledgeChunk", "KnowledgeItem", "EntityMention",
  "SalesRepMonthlyKpi", "KpiValue", "SignalDate", "DriveTextIndex", "Mission", "SalesRepProfile", "AdoptionSnapshot",
  "DataQualityFinding", "DataQualitySweep", "GmailIngestionState", "User", "UserSession", "ConversationMember",
]);

/** Le libellé du travail de fond capté sous « Agir comme » avant le correctif n° 31. */
export const PREFIXE_TRAVAIL_DE_FOND = "Envoi sur /api/messaging/sync";

export interface EcritureLue {
  modele: string | null;
  enregistrementId: string | null;
  operation: string | null;
}

export interface GesteLu {
  id: string;
  creeLe: Date;
  libelle: string;
  ecritures: readonly EcritureLue[];
}

const metier = (e: EcritureLue): boolean => Boolean(e.modele) && !MODELES_DU_SYSTEME.has(e.modele as string);
const cle = (e: EcritureLue): string | null => (e.modele && e.enregistrementId ? `${e.modele}#${e.enregistrementId}` : null);

/** Un geste « Agir comme » de la recette : pas du travail de fond, et au moins une écriture MÉTIER. */
export function gesteDeRecette(g: Pick<GesteLu, "libelle" | "ecritures">): boolean {
  if (g.libelle.startsWith(PREFIXE_TRAVAIL_DE_FOND)) return false;
  return g.ecritures.some(metier);
}

/**
 * LES GESTES À DÉFAIRE, du plus récent au plus ancien : ceux de la recette faits en « Agir comme », et ceux faits de son compte
 * qui ont touché une fiche NÉE d'un geste de la recette — sans jamais modifier ni supprimer une fiche d'avant elle.
 */
export function gestesADefaire(agirComme: readonly GesteLu[], directs: readonly GesteLu[]): GesteLu[] {
  const recette = agirComme.filter(gesteDeRecette);
  const nees = new Set(recette.flatMap((g) => g.ecritures.filter((e) => e.operation === "CREATE" && metier(e)).map(cle)).filter((c): c is string => c !== null));
  const lies = directs.filter((g) => {
    if (g.libelle.startsWith(PREFIXE_TRAVAIL_DE_FOND)) return false;
    const touchees = g.ecritures.filter((e) => metier(e) && (e.operation === "UPDATE" || e.operation === "DELETE"));
    return touchees.some((e) => nees.has(cle(e) ?? "")) && touchees.every((e) => nees.has(cle(e) ?? ""));
  });
  return [...recette, ...lies].sort((a, b) => b.creeLe.getTime() - a.creeLe.getTime());
}
