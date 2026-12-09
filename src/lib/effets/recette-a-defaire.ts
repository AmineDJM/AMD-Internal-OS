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
export const plusRecentDAbord = (a: Pick<GesteLu, "id" | "creeLe">, b: Pick<GesteLu, "id" | "creeLe">): number =>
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
export function aTenterApres<G extends Pick<GesteLu, "id" | "creeLe">>(liste: readonly G[], curseur: string | null): G[] {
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

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * PURGER TOUTE LA RECETTE (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde rien : on repart à
 * zéro »). « Défaire la recette » refuse une fiche de test qu'un geste direct d'un Super Admin a changée depuis ; la purge
 * retire CHAQUE fiche née en « Agir comme » encore là, avec ses branches, même changée depuis — et ce que les annulations
 * passées ont laissé (rectificatifs, écritures « à récupérer »), les entrées de corbeille des fiches de la recette, et les
 * notifications qui ne pointent plus que vers une fiche de la recette disparue. Chaque ligne retirée est RECOPIÉE au journal
 * (origine `purge-recette`) : la purge se rétablit. Elle GARDE, en disant pourquoi, une fiche dont une fiche réelle dépend,
 * une branche antérieure à la recette, et ce que le journal ne sait pas rendre (octets, clé composée, trace d'audit).
 * Le journal « Agir comme » et l'audit restent : la CLÔTURE referme ensuite chaque geste, en ne remettant que les fiches
 * réelles qu'ils avaient touchées (`raisonDeLaisser`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** L'origine au journal d'une tranche de purge — jamais reprise par « Défaire la recette » (elle la déferait). */
export const ORIGINE_PURGE = "purge-recette";

/** Ce qui fait d'une ligne une cible de la purge. */
export type NatureCible = "RECTIFICATIF" | "NOTIFICATION" | "COMPENSATION" | "CORBEILLE" | "NEE";

export interface CibleDePurge {
  modele: string;
  id: string;
  nature: NatureCible;
  /** Sa naissance (au journal, ou sur la ligne) : la plus récente part la première. */
  creeLe: Date;
}

/** Les traces d'abord (elles renvoient vers les fiches nées), puis les fiches nées. */
const RANG: Readonly<Record<NatureCible, number>> = { RECTIFICATIF: 0, NOTIFICATION: 1, COMPENSATION: 2, CORBEILLE: 3, NEE: 4 };

/** `Modele:id` — la clé d'une ligne, celle du journal (`naissancesDeRecette`) comme celle de la purge. */
export const cleCible = (modele: string, id: string): string => `${modele}:${id}`;

type CleDOrdre = [number, number, string];
const cleDOrdre = (c: CibleDePurge): CleDOrdre => [RANG[c.nature], -c.creeLe.getTime(), cleCible(c.modele, c.id)];
const comparer = (a: CleDOrdre, b: CleDOrdre): number => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);

/**
 * L'ORDRE DE LA PURGE — les traces, puis les fiches nées de la plus récente à la plus ancienne : l'enfant, créé après son
 * parent, part avant lui. Une ligne désignée deux fois (une notification née ET orpheline) n'est tentée qu'une fois.
 */
export function ordreDePurge(cibles: readonly CibleDePurge[]): CibleDePurge[] {
  const uniques = new Map<string, CibleDePurge>();
  for (const c of cibles) {
    const k = cleCible(c.modele, c.id);
    const deja = uniques.get(k);
    if (!deja || RANG[c.nature] < RANG[deja.nature]) uniques.set(k, c);
  }
  return [...uniques.values()].sort((a, b) => comparer(cleDOrdre(a), cleDOrdre(b)));
}

/** Le curseur d'une tranche : la suivante reprend APRÈS cette fiche (`apresLeCurseur`). */
export const curseurDePurge = (c: CibleDePurge): string => `${RANG[c.nature]}|${c.creeLe.getTime()}|${cleCible(c.modele, c.id)}`;

/**
 * CE QUI RESTE À TENTER DANS CETTE VAGUE — les fiches qui viennent APRÈS le curseur, dans l'ordre de la purge. Celles d'avant
 * ont été tentées : purgées, elles ont quitté la liste ; gardées ou en attente, la vague suivante les reprend. Un curseur
 * illisible reprend au début.
 */
export function apresLeCurseur(liste: readonly CibleDePurge[], curseur: string | null | undefined): CibleDePurge[] {
  const m = /^(\d+)\|(-?\d+)\|(.+)$/.exec(curseur ?? "");
  if (!m) return [...liste];
  const borne: CleDOrdre = [Number(m[1]), -Number(m[2]), m[3]!];
  return liste.filter((c) => comparer(cleDOrdre(c), borne) > 0);
}

/** Un lien vers une ligne du lot, depuis une ligne qui n'en est pas — et la phrase qui la nomme. */
export interface Dependant {
  cle: string;
  quoi: string;
}

/**
 * CE QUI RETIENT UNE FICHE — un lien depuis une AUTRE fiche de la recette : elle ATTEND que celle-ci parte (la vague suivante
 * la reprend) ; depuis une fiche qui n'en est pas : elle est GARDÉE, et la phrase dit laquelle. La purge ne modifie jamais une
 * fiche réelle pour en retirer une de la recette.
 */
export function issueDesDependants(dependants: readonly Dependant[], cibles: ReadonlySet<string>): { attend: string[]; garde: string[] } {
  const attend = new Set<string>();
  const garde = new Set<string>();
  for (const d of dependants) (cibles.has(d.cle) ? attend : garde).add(d.quoi);
  return { attend: [...attend], garde: [...garde] };
}

/**
 * Les tables qu'une clôture laisse telles quelles : le système, les caches de lecture, les compteurs, les octets — et les
 * index de la bibliothèque, qui se recalculent depuis leur pièce (les défaire retirerait l'index d'une pièce réelle).
 * Les octets, `StoredFile` compris (09/12/2026 : 116 fichiers nés de la recette, 2 Mo) : partagés par empreinte, la purge
 * des fichiers orphelins les retire dès que plus rien n'y renvoie — comme l'annulation (`OCTETS`). Ce ne sont pas des
 * cibles de la purge : leur clé n'est pas un identifiant, chacun aurait été « gardé » dans l'aperçu sans raison utile.
 */
export const MODELES_LAISSES: ReadonlySet<string> = new Set([
  ...MODELES_DU_SYSTEME, "LecturePiece", "FileBlob", "FileBlobChunk", "StoredFile", "DocumentSequence", "DocumentReference", "SerieReference",
  "BibliothequeFiche", "BibliothequePassage",
]);

/** Un effet du journal, tel que la clôture le juge. */
export interface EffetALaisser {
  type: string;
  operation: string | null;
  modele: string | null;
  enregistrementId: string | null;
}

/**
 * LA CLÔTURE APRÈS LA PURGE — ce qu'elle LAISSE d'un geste de recette, et pourquoi : tout, pour le travail de fond ; sinon le
 * travail du système, les écritures SQL et en lot (non détaillées au journal), et les fiches nées de la recette (retirées par
 * la purge, ou gardées par elle en disant pourquoi). Le reste — une fiche RÉELLE que le test a touchée — passe par l'annulation
 * ordinaire : remise, jamais écrasée si quelqu'un l'a changée depuis. `forcer` laisse aussi celles-là : le Super Admin l'a
 * demandé après avoir lu pourquoi elles ne se remettaient pas. `null` : l'effet est défait.
 */
export function raisonDeLaisser(e: EffetALaisser, opts: { travailDeFond: boolean; nees: ReadonlySet<string>; forcer?: boolean }): string | null {
  if (e.type !== "ECRITURE") return null;
  if (opts.travailDeFond) return "travail de fond du système, capté sous « Agir comme » : laissé tel quel";
  if (e.operation === "SQL") return "écriture SQL directe, non détaillée au journal : laissée telle quelle";
  if (e.modele && MODELES_LAISSES.has(e.modele)) return "travail du système (index, indicateurs, caches, compteurs) : laissé tel quel";
  if (!e.enregistrementId) return "écriture en lot sans identifiants : ses lignes de la recette sont parties avec leur fiche";
  if (e.modele && opts.nees.has(cleCible(e.modele, e.enregistrementId))) return "fiche née de la recette : retirée par la purge, ou gardée par elle (la purge dit pourquoi)";
  if (opts.forcer) return "fiche réelle laissée telle quelle à la demande du Super Admin : elle a changé depuis le test";
  return null;
}

/** Une ligne de bilan, sans répétition : « 12 × attend qu'une autre fiche parte ». */
export function regrouper(phrases: readonly string[], max = 60): string[] {
  const n = new Map<string, number>();
  for (const p of phrases) n.set(p, (n.get(p) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).slice(0, max).map(([p, k]) => (k > 1 ? `${k} × ${p}` : p));
}
