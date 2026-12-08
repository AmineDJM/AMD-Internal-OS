/**
 * DANS QUELLE CATÉGORIE TOMBE UNE DÉPENSE RÉGLÉE PAR LES FINANCES.
 *
 * Quand le comptable règle un ordre de dépense, la somme doit se retrouver dans un budget. Si
 * elle n'y tombe pas, elle atterrit dans « à imputer » — une liste que quelqu'un devra reprendre
 * à la main, et que personne ne reprend jamais.
 *
 * Trois chances, dans cet ordre :
 *
 *   1. la catégorie **explicitement choisie** à la validation (elle prime toujours) ;
 *   2. une catégorie déclarée POUR CE MODULE (« Regulatory », « Sponsoring »…) ;
 *   3. à défaut, la première catégorie d'une **enveloppe qui couvre ce module**.
 *
 * La troisième chance est celle qui manquait, et elle change tout à l'usage : créer une
 * enveloppe « Regulatory » et cocher le module suffit pour que les bordereaux de versement
 * payés s'y imputent — sans avoir à rouvrir chaque catégorie pour y répéter le module. C'est ce
 * qu'attend quelqu'un qui vient de créer une enveloppe et se demande pourquoi elle reste vide.
 *
 * Module PUR — testé. Les lignes candidates arrivent déjà lues.
 */

export interface EnvelopeCandidate {
  id: string;
  isActive: boolean;
  /** Modules couverts par l'enveloppe. */
  modules: string[];
  /** Module principal (déprécié, conservé pour les enveloppes anciennes). */
  module?: string | null;
  /** Ancienneté : à égalité, l'enveloppe la plus récemment ouverte gagne. */
  periodStart?: Date | string | null;
  /** Fin de l'exercice — avec `periodStart`, dit si l'enveloppe couvre la date de la dépense (`ContexteAttribution.quand`). */
  periodEnd?: Date | string | null;
  /** La société de l'enveloppe (`null` = groupe). Absente : inconnue, l'enveloppe reste candidate. */
  companyId?: string | null;
}

/**
 * CE QU'ON SAIT DE LA DÉPENSE À CLASSER (08/12/2026) — sa société et sa date. Sans eux, la règle d'avant : la première
 * catégorie qui déclare le module, puis l'enveloppe la plus récente qui le couvre.
 *
 * Avec eux, deux fautes ne se font plus :
 *   • l'AUTRE SOCIÉTÉ — une « Administration 2026 » par société : un ordre de la société B tombait dans la catégorie de
 *     la société A (la plus ancienne qui déclare le module). Une enveloppe d'une autre société ne reçoit jamais la
 *     dépense ; celle de SA société passe devant une enveloppe de groupe (la règle de `ligneBudgetaireDeLaNature`) ;
 *   • le MAUVAIS EXERCICE — en décembre, la campagne ouvre déjà les enveloppes de l'an prochain (actives) : « la plus
 *     récente » envoyait un paiement de décembre dans le budget de l'année suivante, et une catégorie déclarée de l'an
 *     passé captait ceux de l'année en cours. L'enveloppe dont la période COUVRE la date passe devant les autres.
 */
export interface ContexteAttribution {
  /** La société de la dépense (`ExpenseOrder.companyId`). */
  societeId?: string | null;
  /** La date de la dépense : le règlement, ou aujourd'hui pour ce qui attend encore. */
  quand?: Date | string | null;
}

export interface CategoryCandidate {
  id: string;
  envelopeId: string;
  /** Module déclaré sur la catégorie elle-même — le rattachement le plus précis. */
  module?: string | null;
  parentId: string | null;
  /** Pour choisir la première catégorie d'une enveloppe de façon stable. */
  createdAt?: Date | string | null;
}

const time = (v: Date | string | null | undefined): number => {
  if (!v) return 0;
  const d = v instanceof Date ? v : new Date(v);
  const t = d.getTime();
  return Number.isFinite(t) ? t : 0;
};

/** L'enveloppe couvre-t-elle ce module ? (liste des modules, ou champ historique) */
export function envelopeCovers(envelope: EnvelopeCandidate, module: string): boolean {
  return envelope.modules.includes(module) || envelope.module === module;
}

/**
 * La catégorie d'atterrissage, ou `null` s'il n'y en a aucune — auquel cas la dépense reste
 * « à imputer », ce qui est dit à l'écran plutôt que rangé en silence dans une enveloppe
 * voisine.
 *
 * On ne vise que les catégories de 1er niveau : une sous-catégorie est un choix humain (« quel
 * type de bordereau ? »), pas une décision qu'un automatisme peut prendre à la place de la
 * Direction.
 *
 * Le `contexte` (société, date de la dépense) range d'abord les enveloppes : la règle ci-dessous joue parmi celles de SA
 * société qui couvrent SA date, puis les autres rangs (voir `ContexteAttribution`).
 */
export function pickAutoCategory(
  module: string | null | undefined,
  envelopes: readonly EnvelopeCandidate[],
  categories: readonly CategoryCandidate[],
  contexte: ContexteAttribution = {},
): string | null {
  if (!module) return null;
  const societe = contexte.societeId ?? null;
  // Une enveloppe d'une AUTRE société ne reçoit jamais la dépense (une enveloppe de groupe, si).
  const active = envelopes.filter((e) => e.isActive && !(societe !== null && e.companyId != null && e.companyId !== societe));
  const quand = contexte.quand ? time(contexte.quand) : null;
  // Le rang d'une enveloppe : sa société d'abord, puis l'exercice qui couvre la date — 0 passe devant 1, 2, 3.
  const rang = (e: EnvelopeCandidate): number => {
    const groupe = societe !== null && e.companyId !== societe ? 1 : 0;
    const horsExercice = quand !== null && !(time(e.periodStart) <= quand && quand <= (e.periodEnd ? time(e.periodEnd) : Infinity)) ? 1 : 0;
    return groupe * 2 + horsExercice;
  };
  for (const r of [...new Set(active.map(rang))].sort((a, b) => a - b)) {
    const choisie = premiereCategorie(module, active.filter((e) => rang(e) === r), categories);
    if (choisie) return choisie;
  }
  return null;
}

/** La règle d'avant, parmi des enveloppes de même rang : la catégorie qui déclare le module, puis l'enveloppe qui le couvre. */
function premiereCategorie(module: string, active: readonly EnvelopeCandidate[], categories: readonly CategoryCandidate[]): string | null {
  const activeIds = new Set(active.map((e) => e.id));
  const tops = categories.filter((c) => c.parentId === null && activeIds.has(c.envelopeId));

  // 1) Rattachement explicite sur la catégorie — le plus précis gagne.
  const declared = tops
    .filter((c) => c.module === module)
    .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  if (declared.length > 0) return declared[0].id;

  // 2) Sinon, une enveloppe qui couvre le module : la plus récemment ouverte, car c'est
  //    l'exercice en cours qu'on alimente, pas celui d'il y a deux ans.
  const covering = active
    .filter((e) => envelopeCovers(e, module))
    .sort((a, b) => time(b.periodStart) - time(a.periodStart));
  for (const env of covering) {
    const first = tops
      .filter((c) => c.envelopeId === env.id)
      .sort((a, b) => time(a.createdAt) - time(b.createdAt))[0];
    if (first) return first.id;
  }
  return null;
}
