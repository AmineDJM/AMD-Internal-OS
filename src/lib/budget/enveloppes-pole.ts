import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { companyIdForNew } from "@/lib/company";
import { enSerie } from "@/lib/refs";
import { canGovernPoleEnvelope, type SessionUser } from "@/lib/rbac";
import { DOMAINES, type DomainePole } from "@/lib/budget/domaines";
import { trouverOuCreerEnveloppe } from "@/lib/budget/enveloppe-unique";
import { CATEGORIES_AD_PRO, estEnveloppeMarketing } from "@/lib/budget-marketing/domaine";
import { CATEGORIES_BV } from "@/lib/budget-regulatory/bv";
import { CATEGORIES_OPERATIONS, CLE_MASSE_SALARIALE } from "@/lib/budget-operations/force-de-vente";
import { sansBloquer } from "@/lib/journal";
import { naturesSansCategorie, type NatureSansCategorie } from "@/modules/ad-pro/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES ENVELOPPES DES PÔLES — leurs catégories d'office, et l'enveloppe de l'année qui existe d'emblée.
 *
 * « Quand j'ouvre Budget Operations & Sales 2026, une enveloppe doit déjà exister, et commencer par la catégorie masse
 * salariale. Je ne comprends pas pourquoi je dois créer une enveloppe, puis une catégorie » (Direction, 10/2026). Le
 * formulaire « Nouvelle enveloppe » reste pour une enveloppe de plus ; l'enveloppe de l'année, elle, n'est plus un
 * geste à deviner : elle est là, avec ses catégories, et il ne reste qu'à saisir les montants.
 *
 * Module SERVEUR, sans action : les actions du pôle (`budget-pole-actions.ts`) et les pages l'appellent.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

interface CategorieModele { name: string; module?: string | null; cle?: string | null; businessUnitId?: string | null; parentNom?: string }

/** Les catégories créées d'office pour une enveloppe du pôle. Operations : la masse salariale d'abord, une sous-catégorie par BU. */
async function categoriesModele(pole: DomainePole): Promise<CategorieModele[]> {
  if (pole === "MARKETING") return CATEGORIES_AD_PRO.map((c) => ({ name: c.nom, module: c.module }));
  if (pole === "REGULATORY") return CATEGORIES_BV.map((c) => ({ name: c.nom, cle: c.cle }));
  const bus = await prisma.businessUnit.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  const mere = CATEGORIES_OPERATIONS[0].nom;
  return [
    ...CATEGORIES_OPERATIONS.map((c) => ({ name: c.nom, cle: c.cle })),
    ...bus.map((b) => ({ name: b.name, cle: CLE_MASSE_SALARIALE, businessUnitId: b.id, parentNom: mere })),
  ];
}

/** COMPLÈTE les catégories d'office d'une enveloppe — idempotent : ce qui existe (même nom ou même clé) n'est pas recréé. */
export async function completerCategoriesDuPole(envelopeId: string, pole: DomainePole): Promise<number> {
  const [existantes, modele] = await Promise.all([
    prisma.budgetCategoryLine.findMany({ where: { envelopeId }, select: { id: true, name: true, cle: true, module: true, businessUnitId: true, parentId: true } }),
    categoriesModele(pole),
  ]);
  let crees = 0;
  const meres = new Map(existantes.filter((c) => c.parentId === null).map((c) => [c.name, c.id]));
  for (const c of modele.filter((m) => !m.parentNom)) {
    const deja = existantes.find((e) => e.parentId === null && ((c.cle && e.cle === c.cle) || (c.module && e.module === c.module) || e.name === c.name));
    if (deja) {
      // Une catégorie du même nom, créée à la main : elle devient la catégorie reconnue (sa clé), sans doublon.
      if (c.cle && !deja.cle) { await prisma.budgetCategoryLine.update({ where: { id: deja.id }, data: { cle: c.cle } }); deja.cle = c.cle; crees += 1; }
      continue;
    }
    const cree = await prisma.budgetCategoryLine.create({ data: { envelopeId, name: c.name, module: c.module ?? null, cle: c.cle ?? null }, select: { id: true } });
    meres.set(c.name, cree.id);
    crees += 1;
  }
  const mereMs = existantes.find((e) => e.parentId === null && e.cle === CLE_MASSE_SALARIALE)?.id ?? meres.get(CATEGORIES_OPERATIONS[0].nom) ?? null;
  for (const c of modele.filter((m) => m.parentNom)) {
    if (!mereMs) break;
    if (existantes.some((e) => e.businessUnitId && e.businessUnitId === c.businessUnitId && e.cle === CLE_MASSE_SALARIALE)) continue;
    await prisma.budgetCategoryLine.create({ data: { envelopeId, name: c.name, cle: CLE_MASSE_SALARIALE, businessUnitId: c.businessUnitId ?? null, parentId: mereMs } });
    crees += 1;
  }
  return crees;
}

/** Une nature Ad & Pro sans catégorie, et le nom de la catégorie d'office qui la couvrirait (`CATEGORIES_AD_PRO`). */
export interface TrouAdPro extends NatureSansCategorie { nom: string }

/**
 * LES NATURES AD & PRO QU'UNE ENVELOPPE MARKETING NE SAIT PORTER NULLE PART (recette 01/12/2026) — lues sur la base et
 * jugées par la règle de « Choisir le budget » (`naturesSansCategorie`, module Ad & Pro), pas recalculées ici : l'écran
 * des réglages et le geste qui complète disent donc la même chose que le refus. Une enveloppe d'un autre pôle n'a rien à
 * en dire.
 */
export async function naturesAdProSansCategorie(envelopeId: string): Promise<TrouAdPro[]> {
  const env = await prisma.budgetEnvelope.findUnique({
    where: { id: envelopeId },
    select: {
      name: true, domaine: true, isActive: true, modules: true, module: true, periodStart: true, periodEnd: true, businessUnitId: true,
      categories: { select: { id: true, name: true, module: true, businessUnitId: true, parentId: true } },
    },
  });
  if (!env || !estEnveloppeMarketing(env)) return [];
  const trous = naturesSansCategorie(
    { nom: env.name, isActive: env.isActive, modules: env.modules, module: env.module, periodStart: env.periodStart, periodEnd: env.periodEnd, businessUnitId: env.businessUnitId },
    env.categories.map((c) => ({ id: c.id, parentId: c.parentId, nom: c.name, module: c.module, businessUnitId: c.businessUnitId })),
  );
  return trous.map((t) => ({ ...t, nom: CATEGORIES_AD_PRO.find((c) => c.module === t.module)?.nom ?? t.libelle }));
}

/**
 * COMPLÉTER LES CATÉGORIES AD & PRO d'une enveloppe Marketing (recette 01/12/2026) — une catégorie de tête par nature
 * qu'AUCUNE catégorie n'accepte, liée à son module, allocation 0 (le montant est une décision : il se réalloue ensuite).
 * Le manque se reconnaît au MODULE, par la règle, jamais au nom : « Autres demandes » liée à `AD_PRO_OTHER`, créée à la
 * main, suffit — on ne lui ajoute pas un « Autres ». La couverture de l'enveloppe (`modules`) n'est pas touchée.
 *
 * Un nom déjà pris par une catégorie de tête (une « Autres » sans module, qui ne couvre rien) n'est pas doublé : la
 * nouvelle prend le nom du module (« Autres demandes Ad & Pro »). Sérialisé par enveloppe : deux clics ne créent pas deux
 * fois la même catégorie. Rend les noms créés.
 */
export async function completerCategoriesAdPro(envelopeId: string): Promise<string[]> {
  return enSerie(`categories-ad-pro:${envelopeId}`, async () => {
    const trous = await naturesAdProSansCategorie(envelopeId);
    if (trous.length === 0) return [];
    const tetes = await prisma.budgetCategoryLine.findMany({ where: { envelopeId, parentId: null }, select: { name: true } });
    const pris = new Set(tetes.map((t) => t.name.trim().toLowerCase()));
    const crees: string[] = [];
    for (const t of trous) {
      const nom = [t.nom, t.libelle, `${t.libelle} (${t.module})`].find((n) => !pris.has(n.trim().toLowerCase())) ?? `${t.libelle} (${t.module})`;
      await prisma.budgetCategoryLine.create({ data: { envelopeId, name: nom, module: t.module, allocated: 0 } });
      pris.add(nom.trim().toLowerCase());
      crees.push(nom);
    }
    return crees;
  });
}

/** Le nom de l'enveloppe de l'année d'un pôle (« Operations & Sales 2026 »). */
export const nomEnveloppeAnnuelle = (pole: "OPERATIONS", annee: number): string => (pole === "OPERATIONS" ? `Operations & Sales ${annee}` : `${annee}`);

/**
 * L'ENVELOPPE DE L'ANNÉE EXISTE D'EMBLÉE — appelée par les écrans du pôle avant de lire.
 *
 * Seulement pour qui peut CRÉER une enveloppe du pôle (sinon l'écran dit, comme avant, qu'aucune ne lui est ouverte),
 * et seulement si AUCUNE enveloppe du pôle ne couvre aujourd'hui pour sa société : une enveloppe créée à la main, ou
 * désactivée exprès, n'est jamais doublée. Montant 0 : le montant est une décision, il se saisit. Sérialisée dans le
 * processus : deux onglets ouverts en même temps ne créent pas deux enveloppes.
 */
export async function assurerEnveloppeAnnuelle(pole: "OPERATIONS", user: SessionUser & { id: string }): Promise<string | null> {
  if (!canGovernPoleEnvelope(user, pole, "CREATE")) return null;
  const r = await ouvrirEnveloppeAnnuelle(pole, { actorId: user.id, companyId: await companyIdForNew(user.id), date: new Date() });
  return r.creee ? r.id : null;
}

/**
 * L'ENVELOPPE DU PÔLE QUI COUVRE CETTE DATE — trouvée, sinon ouverte d'office (montant 0, catégories du pôle). Sans
 * contrôle de droit : c'est l'IMPUTATION d'une dépense qui la demande (les frais de l'équipe Adventum sur une opération
 * Ad & Pro vont au budget Operations & Sales, Direction 10/2026), pas un geste de gestion. Même règle que
 * `assurerEnveloppeAnnuelle` : une enveloppe du pôle qui couvre déjà la date pour la société (ou pour le groupe) n'est
 * jamais doublée, et l'ouverture est sérialisée dans le processus.
 */
export async function enveloppeDuPolePour(
  pole: "OPERATIONS",
  p: { actorId: string; companyId: string | null; date: Date },
): Promise<{ id: string; creee: boolean }> {
  return ouvrirEnveloppeAnnuelle(pole, p);
}

async function ouvrirEnveloppeAnnuelle(
  pole: "OPERATIONS",
  { actorId, companyId, date }: { actorId: string; companyId: string | null; date: Date },
): Promise<{ id: string; creee: boolean }> {
  const annee = date.getUTCFullYear();
  return enSerie(`enveloppe-annuelle:${pole}:${companyId ?? "groupe"}`, async () => {
    // La clé (société, pôle, année) par la fonction unique (`enveloppe-unique.ts`) : une enveloppe du pôle de l'année,
    // de la société ou du groupe — et, pour une personne sans société, l'UNIQUE enveloppe de société du pôle (le cas qui
    // avait doublé « Operations & Sales 2026 ») — n'est jamais doublée.
    const nom = nomEnveloppeAnnuelle(pole, annee);
    const cree = await trouverOuCreerEnveloppe(
      { companyId, annee, direction: pole },
      { name: nom, domaine: pole, modules: [], totalAmount: 0, createdById: actorId },
    );
    if (!cree.creee) return { id: cree.id, creee: false };
    const n = await completerCategoriesDuPole(cree.id, pole);
    await recordAudit({
      actorId, action: "CREATE", module: DOMAINES[pole].titre, entityId: cree.id,
      summary: `Enveloppe de l'année « ${nom} » ouverte d'office avec ${n} catégorie(s) (masse salariale d'abord) — montants à saisir`,
    }).catch(sansBloquer("enveloppes-pole.ouvrirEnveloppeAnnuelle.recordAudit"));
    return { id: cree.id, creee: true };
  });
}
