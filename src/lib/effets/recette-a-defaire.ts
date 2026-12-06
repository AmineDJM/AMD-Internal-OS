/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * DÉFAIRE UNE RECETTE (Direction, 06/12/2026 : « supprime tout ce qu'on a fait en Agir comme, ne garde rien »).
 *
 * Les gestes à défaire, et seulement eux — ceux d'un SUPER ADMIN, l'« auteur » :
 *   • l'auteur est le Super Admin CONNECTÉ par défaut. Un AUTRE Super Admin seulement sur choix EXPLICITE (un bouton à son
 *     nom : la recette du 06/12 a été jouée à deux comptes), et jamais un compte qui n'est pas Super Admin
 *     (`auteursDeLaDemande`) — on ne défait pas d'ici les gestes d'une personne ordinaire ;
 *   • ses gestes en « Agir comme », sauf le TRAVAIL DE FOND capté par erreur avant le correctif n° 31 (05/12) : le sondage de
 *     la messagerie (« Envoi sur /api/messaging/sync ») et tout geste qui n'a écrit que dans les tables du système (index
 *     des connaissances, indicateurs, baux des tâches, scores d'adoption, « vu le ») — les défaire remettrait l'état du
 *     système d'il y a des jours, ce n'est pas la recette ;
 *   • et les gestes faits de SON compte qui ont touché une fiche NÉE de la recette (l'autorisation d'un ordre de la recette au
 *     centre de paiement, son règlement) : sans eux, la fiche a « changé depuis » et ne se défait pas. Un geste de son compte
 *     qui a aussi modifié une fiche d'avant la recette n'est pas repris : le défaire toucherait au réel.
 * Du plus récent au plus ancien, toutes personnes confondues : chaque annulation retrouve l'état que la suivante a laissé.
 *
 * PLUSIEURS AUTEURS ENSEMBLE (« toute la recette ») : un seul passage, du plus récent au plus ancien, les deux comptes
 * confondus — et la recette est alors celle des deux (un geste de l'un sur une fiche née d'un geste de l'autre en est).
 * Deux passages séparés défaisaient d'abord le geste ancien de l'un, refusé parce qu'un geste plus récent de l'autre avait
 * touché la même fiche depuis — ou pire, accepté en COMPENSANT : la fiche gardée « annulée » au lieu d'être retirée.
 *
 * Module PUR : la sélection se teste sans base ; le journal se lit dans `agir-comme-liste.ts` (`gestesDeRecette`),
 * l'action (`annulerGestesDeRecette`) défait.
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
  /** Le Super Admin dont c'est le geste (en « Agir comme », ou de son compte) — pour le nommer quand ils sont plusieurs. */
  auteurId?: string;
}

/** Un compte tel que l'action le relit : le Super Admin connecté, ou un auteur demandé. */
export interface CompteLu {
  id: string;
  name: string;
  role: string;
}

const metier = (e: EcritureLue): boolean => Boolean(e.modele) && !MODELES_DU_SYSTEME.has(e.modele as string);
const cle = (e: EcritureLue): string | null => (e.modele && e.enregistrementId ? `${e.modele}#${e.enregistrementId}` : null);

/**
 * QUI EST L'AUTEUR DES GESTES À DÉFAIRE (06/12/2026) — sans demande, le Super Admin connecté (rien ne change pour lui) ;
 * sinon chacun des comptes demandés, à condition d'être Super Admin, relu EN BASE (`comptes`), jamais cru sur parole. Un
 * compte inconnu ou qui n'est pas Super Admin refuse TOUTE la demande, et la phrase dit pourquoi.
 */
export function auteursDeLaDemande(
  appelant: CompteLu, demandes: readonly string[], comptes: readonly CompteLu[],
): { auteurs: CompteLu[] } | { error: string } {
  if (appelant.role !== "SUPER_ADMIN") return { error: "Réservé au Super Admin." };
  const ids = [...new Set(demandes.map((d) => d.trim()).filter(Boolean))];
  if (!ids.length) return { auteurs: [appelant] };
  const parId = new Map([appelant, ...comptes].map((c) => [c.id, c]));
  const auteurs: CompteLu[] = [];
  for (const id of ids) {
    const c = parId.get(id);
    if (!c) return { error: "Ce compte est introuvable : rechargez la page, puis relancez." };
    if (c.role !== "SUPER_ADMIN") {
      return { error: `${c.name} n'est pas Super Admin : seuls les gestes de recette d'un Super Admin se défont d'ici.` };
    }
    auteurs.push(c);
  }
  return { auteurs };
}

/** Un geste « Agir comme » de la recette : pas du travail de fond, et au moins une écriture MÉTIER. */
export function gesteDeRecette(g: Pick<GesteLu, "libelle" | "ecritures">): boolean {
  if (g.libelle.startsWith(PREFIXE_TRAVAIL_DE_FOND)) return false;
  return g.ecritures.some(metier);
}

/**
 * LES INDEX DÉRIVÉS D'UN GESTE DE LA RECETTE (06/12/2026) — posés APRÈS le geste par l'indexation (texte d'un fichier du Drive,
 * fiche et passages de la bibliothèque d'une pièce), ils « s'accrochent » aux documents qu'il a créés, et le moteur refuse
 * alors de les retirer (« quelque chose s'y est rattaché depuis »). Ils se recalculent depuis le document : pour un document
 * NÉ de la recette, l'action les retire d'abord. Rend les fichiers du Drive et les pièces que ce geste a créés.
 */
export function derivesAPurger(g: Pick<GesteLu, "ecritures">): { noeuds: string[]; pieces: string[] } {
  const nes = (modele: string) => g.ecritures
    .filter((e) => e.operation === "CREATE" && e.modele === modele && e.enregistrementId)
    .map((e) => e.enregistrementId as string);
  return { noeuds: [...new Set(nes("DriveNode"))], pieces: [...new Set([...nes("Piece"), ...nes("BibliothequeFiche")])] };
}

/** L'ordre du passage : du plus récent au plus ancien, l'identifiant départageant deux gestes du même instant. */
const plusRecentDAbord = (a: GesteLu, b: GesteLu): number =>
  b.creeLe.getTime() - a.creeLe.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * LES GESTES À DÉFAIRE, du plus récent au plus ancien : ceux de la recette faits en « Agir comme », et ceux faits de son compte
 * qui ont touché une fiche NÉE d'un geste de la recette — sans jamais modifier ni supprimer une fiche d'avant elle. Les gestes
 * de PLUSIEURS auteurs se passent ensemble (voir l'en-tête) : la recette est alors celle de tous.
 */
export function gestesADefaire(agirComme: readonly GesteLu[], directs: readonly GesteLu[]): GesteLu[] {
  const recette = agirComme.filter(gesteDeRecette);
  const nees = new Set(recette.flatMap((g) => g.ecritures.filter((e) => e.operation === "CREATE" && metier(e)).map(cle)).filter((c): c is string => c !== null));
  const lies = directs.filter((g) => {
    if (g.libelle.startsWith(PREFIXE_TRAVAIL_DE_FOND)) return false;
    const touchees = g.ecritures.filter((e) => metier(e) && (e.operation === "UPDATE" || e.operation === "DELETE"));
    return touchees.some((e) => nees.has(cle(e) ?? "")) && touchees.every((e) => nees.has(cle(e) ?? ""));
  });
  return [...new Map([...recette, ...lies].map((g) => [g.id, g])).values()].sort(plusRecentDAbord);
}

/** La place d'un geste dans le passage : la tranche suivante reprend APRÈS lui (`aTenterApres`). */
export const curseurDe = (g: Pick<GesteLu, "id" | "creeLe">): string => `${g.creeLe.toISOString()}|${g.id}`;

/**
 * CE QUI RESTE À TENTER DANS CE PASSAGE — les gestes qui viennent APRÈS le curseur, dans l'ordre de `gestesADefaire`. Ceux
 * d'avant ont déjà été tentés : défaits, ils ont quitté la liste ; refusés, ils y restent — et les retenter à chaque tranche
 * de 45 s mangeait la tranche : passé quelques dizaines de refus, plus aucune n'avançait, et l'écran s'arrêtait avant
 * d'avoir atteint les gestes plus anciens. Un nouveau clic les retente (un geste de l'autre auteur a pu les libérer).
 */
export function aTenterApres(liste: readonly GesteLu[], curseur: string | null): GesteLu[] {
  const [iso, id] = (curseur ?? "").split("|");
  const t = iso ? Date.parse(iso) : Number.NaN;
  if (!id || Number.isNaN(t)) return [...liste];
  return liste.filter((g) => g.creeLe.getTime() < t || (g.creeLe.getTime() === t && g.id < id));
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA PURGE DE RECETTE (Direction, 06/12/2026) — ce que « Défaire la recette » laisse : des demandes Ad & Pro NÉES des
 * tests, que leur suppression ordinaire refuse parce qu'une branche porte un fait qui a quitté l'ERP (un BC « signé par
 * les Finances » pendant la recette, en « Agir comme »). Le Super Admin RÉEL les met à la corbeille avec TOUTES leurs
 * branches (`purgerDemandeDeRecette`) — et rien d'autre : une demande née normalement ne se purge jamais d'ici.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une création d'une fiche, telle que le journal la porte : le geste qui l'a écrite. */
export interface CreationLue {
  gesteId: string;
  creeLe: Date;
  /** La personne dans la peau de qui le geste a été fait (« en tant que … »). */
  principalId: string;
  /** Le Super Admin qui agissait comme elle — `null` : un geste ordinaire. */
  parVueExacteId: string | null;
}

/** La naissance d'une fiche de la recette : le geste « Agir comme » qui l'a créée. */
export type NaissanceDeRecette = CreationLue & { parVueExacteId: string };

/**
 * NÉE DE LA RECETTE ? — la PREMIÈRE création de la fiche au journal (les annulations écartées par qui lit le journal) est
 * un geste fait en « Agir comme » : rend ce geste. `null` sinon : une fiche créée normalement, même porteuse des mêmes
 * faits ; une fiche dont le journal ne dit rien ; une fiche née d'un geste ordinaire puis RE-créée sous « Agir comme »
 * (restaurée de la corbeille pendant la recette) — ce n'est pas la recette qui l'a fait naître.
 */
export function naissanceDeRecette(creations: readonly CreationLue[]): NaissanceDeRecette | null {
  let premiere: CreationLue | null = null;
  for (const c of creations) {
    const t = c.creeLe.getTime();
    const p = premiere?.creeLe.getTime();
    if (p === undefined || t < p || (t === p && c.gesteId < premiere!.gesteId)) premiere = c;
  }
  return premiere?.parVueExacteId ? { ...premiere, parVueExacteId: premiere.parVueExacteId } : null;
}

export const REFUS_PURGE_RESERVEE = "La purge de recette est réservée au Super Admin.";
export const REFUS_PURGE_SOUS_VUE =
  "Quittez d'abord la vue (bouton « Quitter » en haut à droite) : une purge de recette se fait en votre nom, jamais dans la peau d'une autre personne.";
export const REFUS_PURGE_NON_NEE =
  "Cette demande n'est pas née de la recette : sa création n'est pas un geste fait en « Agir comme ». Elle se supprime par « Supprimer la demande », "
  + "où ce qui a quitté l'ERP (un BC signé, un ordre réglé) la retient.";

/**
 * QUI PURGE — le Super Admin RÉEL, hors de toute vue : ni la personne qu'il incarne (`impersonatedBy`), ni lui pendant
 * qu'une vue est ouverte (`visualise`). Rend le refus à dire, ou `null`.
 */
export function refusPurgeDeRecette(u: { role: string; visualise?: unknown; impersonatedBy?: unknown } | null): string | null {
  if (u?.visualise || u?.impersonatedBy) return REFUS_PURGE_SOUS_VUE;
  if (u?.role !== "SUPER_ADMIN") return REFUS_PURGE_RESERVEE;
  return null;
}
