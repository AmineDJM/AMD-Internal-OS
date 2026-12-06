/**
 * LES DEMANDES AD & PRO NÉES DE LA RECETTE (Direction, 06/12/2026) — deux lectures : la liste de la page « Agir comme »
 * (celles qui existent encore, avec qui les a créées) et la naissance d'UNE demande, que la purge revérifie avant tout.
 *
 * « Née de la recette » : sa PREMIÈRE création au journal des effets est un geste fait en « Agir comme » par un Super Admin
 * (`naissancesDeRecette`, règle pure `naissanceDeRecette`). Seules les natures que « Supprimer la demande » connaît
 * (`estDemandeAdProSupprimable`). Aucune écriture : la purge, elle, passe par le cœur de la suppression réversible.
 */
import { DELETABLE_KINDS, DELETE_REGISTRY, deleteDelegateOf, modeleDuRegistre, type DeletableKind } from "@/lib/admin-delete-registry";
import { prismaBrut } from "@/lib/prisma";
import { naissancesDeRecette } from "@/lib/effets/agir-comme-liste";
import type { NaissanceDeRecette } from "@/lib/effets/recette-a-defaire";
import { estDemandeAdProSupprimable } from "@/modules/ad-pro/partage";

/** Une demande née de la recette, telle que la page la montre. */
export interface DemandeDeRecette {
  kind: DeletableKind;
  id: string;
  /** Le nom de la corbeille (« SPO-2026-027 — CHU Mustapha »). */
  nom: string;
  /** La nature, au libellé du registre des suppressions. */
  nature: string;
  /** Quand le geste qui l'a créée a été fait (ISO). */
  quand: string;
  /** « En tant que … » : la personne dans la peau de qui elle a été créée. */
  personne: string;
  /** Le Super Admin qui agissait comme elle. */
  superAdmin: string;
}

export type NaissanceNommee = NaissanceDeRecette & { personne: string; superAdmin: string };

/** Les natures Ad & Pro, par le modèle qui les porte — le nom que le journal écrit. */
const NATURE_DU_MODELE: ReadonlyMap<string, DeletableKind> = new Map(
  DELETABLE_KINDS.filter((k) => estDemandeAdProSupprimable(k)).map((k) => [modeleDuRegistre(DELETE_REGISTRY[k]), k]),
);

const majuscule = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Les noms des personnes et des Super Admins de ces naissances — une lecture. */
async function nommer(naissances: readonly NaissanceDeRecette[]): Promise<(n: NaissanceDeRecette) => NaissanceNommee> {
  const ids = [...new Set(naissances.flatMap((n) => [n.principalId, n.parVueExacteId]))];
  const noms = new Map((ids.length ? await prismaBrut.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name]));
  return (n) => ({ ...n, personne: noms.get(n.principalId) ?? "—", superAdmin: noms.get(n.parVueExacteId) ?? "—" });
}

/**
 * LA NAISSANCE D'UNE DEMANDE — le geste « Agir comme » qui l'a créée, nommé ; `null` : elle n'est pas née de la recette
 * (ou ce n'est pas une demande Ad & Pro). Lue au moment du geste : c'est elle, pas la page, qui décide.
 */
export async function naissanceDeLaDemande(kind: DeletableKind, id: string): Promise<NaissanceNommee | null> {
  if (!estDemandeAdProSupprimable(kind)) return null;
  const modele = modeleDuRegistre(DELETE_REGISTRY[kind]);
  const n = (await naissancesDeRecette([modele], [id])).get(`${modele}:${id}`);
  return n ? (await nommer([n]))(n) : null;
}

/**
 * LES DEMANDES NÉES DE LA RECETTE, ENCORE LÀ — la plus récente d'abord. Lectures bornées, jamais une par geste : le
 * journal (deux), ce qui existe encore (une par nature, sept au plus), les noms (une), puis le nom de chaque demande
 * restante par le registre (celui que la corbeille lui donnera).
 */
export async function demandesNeesDeLaRecette(): Promise<DemandeDeRecette[]> {
  const naissances = await naissancesDeRecette([...NATURE_DU_MODELE.keys()]);
  if (!naissances.size) return [];
  const parNature = new Map<DeletableKind, string[]>();
  for (const cle of naissances.keys()) {
    const [modele, id] = cle.split(":");
    const kind = NATURE_DU_MODELE.get(modele ?? "");
    if (kind && id) parNature.set(kind, [...(parNature.get(kind) ?? []), id]);
  }
  const encoreLa = (await Promise.all([...parNature].map(async ([kind, ids]) => {
    const lues = await deleteDelegateOf(DELETE_REGISTRY[kind]).findMany({ where: { id: { in: ids } }, select: { id: true }, take: ids.length });
    return lues.map((l) => ({ kind, id: l.id, n: naissances.get(`${modeleDuRegistre(DELETE_REGISTRY[kind])}:${l.id}`)! }));
  }))).flat();
  if (!encoreLa.length) return [];
  const nommee = await nommer(encoreLa.map((d) => d.n));
  const demandes = await Promise.all(encoreLa.map(async (d): Promise<DemandeDeRecette> => {
    const n = nommee(d.n);
    const spec = DELETE_REGISTRY[d.kind];
    return {
      kind: d.kind, id: d.id, nom: (await spec.describe(d.id)) ?? d.id, nature: majuscule(spec.label),
      quand: n.creeLe.toISOString(), personne: n.personne, superAdmin: n.superAdmin,
    };
  }));
  return demandes.sort((a, b) => b.quand.localeCompare(a.quand) || a.id.localeCompare(b.id));
}
