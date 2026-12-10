import { prismaBrut } from "@/lib/prisma";
import { ENTITY_LINK_TYPE } from "./entities/link";
import { cacheClear } from "./rerank";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES ORPHELINS DE L'INDEX — ce que la couche de connaissance garde d'une source qui n'existe plus
 * (Direction, 10/12/2026 : « nettoie-les », après la purge de la recette « Agir comme » du 09/12/2026).
 *
 * La purge a retiré les fichiers du Drive et les contacts nés en test. Leurs entrées dans l'index d'Adam sont des index
 * DÉRIVÉS, que la purge laisse hors journal (ils se recalculent) — mais rien ne les retirait : la recherche du Super Admin
 * (vue globale, `accessFilterFor`) retrouvait encore le texte des devis de test, et Adam reconnaissait encore les noms
 * des prestataires de test, toujours actifs.
 *
 * Lu, puis retiré, parmi ce qui a été posé DEPUIS une date (le début de la recette), ce dont la source a disparu :
 *  - les DOCUMENTS (`KnowledgeItem`) d'un fichier du Drive ou d'un courriel qui n'existe plus, versions archivées
 *    comprises (`<id>#v<n>`) — leurs passages, travaux et liens partent avec eux (cascade) ;
 *  - les TRAVAUX D'ANALYSE de ces sources restés dans la file (`parse:` / `reparse:`), sauf celui en cours : leur clé de
 *    dédoublonnage empêcherait le rattrapage de réindexer la source si elle revenait (« Rétablir la purge ») ;
 *  - les NOMS (`KnowledgeEntity`) d'une fiche disparue — leurs alias en cascade, et les liens « mentionne » vers eux.
 * Rien d'autre : une source encore là (même à la corbeille) garde ses entrées, et ce qui précède la date reste.
 * Tout se recalcule si la source revient : le rattrapage réindexe un fichier sans document (`worker.ts`), la projection
 * recrée le nom d'une fiche active (`entities/project.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Les sources de documents que ce nettoyage sait vérifier. Une autre source (tâche, pièce…) n'est jamais lue ici. */
const SOURCES = ["drive_file", "email"] as const;
type Source = (typeof SOURCES)[number];
/** Les fiches qu'un nom peut désigner. Un nom sans fiche (`refType` vide) n'est jamais lu ici. */
const FICHES = ["CompanyContact", "User", "Employee", "Company", "Supplier", "RegulatoryProduct"] as const;
type Fiche = (typeof FICHES)[number];

/** Les identifiants qui existent encore, parmi ceux-ci, dans la table de la source ou de la fiche. */
type Lecteur = (ids: string[]) => Promise<{ id: string }[]>;
const parId = (ids: string[]) => ({ where: { id: { in: ids } }, select: { id: true } }) as const;

const TABLE_DE_LA_SOURCE: Record<Source, Lecteur> = {
  drive_file: (ids) => prismaBrut.driveNode.findMany(parId(ids)),
  email: (ids) => prismaBrut.emailRecord.findMany(parId(ids)),
};
const TABLE_DE_LA_FICHE: Record<Fiche, Lecteur> = {
  CompanyContact: (ids) => prismaBrut.companyContact.findMany(parId(ids)),
  User: (ids) => prismaBrut.user.findMany(parId(ids)),
  Employee: (ids) => prismaBrut.employee.findMany(parId(ids)),
  Company: (ids) => prismaBrut.company.findMany(parId(ids)),
  Supplier: (ids) => prismaBrut.supplier.findMany(parId(ids)),
  RegulatoryProduct: (ids) => prismaBrut.regulatoryProduct.findMany(parId(ids)),
};

const LIBELLE_DE_LA_SOURCE: Record<Source, string> = { drive_file: "fichier du Drive", email: "courriel" };
const LIBELLE_DE_LA_FICHE: Record<Fiche, string> = {
  CompanyContact: "fiche contact", User: "utilisateur", Employee: "employé", Company: "société", Supplier: "fournisseur",
  RegulatoryProduct: "produit",
};

/** La source d'un document : `<id>` pour la version courante, `<id>#v<n>` pour une version archivée (`ingest.ts`). */
export function sourceDeBase(sourceId: string): string {
  return sourceId.replace(/#v\d+$/, "");
}

/** La source qu'un travail d'analyse désigne par sa clé : `parse:<type>:<id>`, ou `reparse:<type>:<id>:<horodatage>`. */
export function sourceDuTravail(dedupeKey: string | null): { sourceType: string; sourceId: string } | null {
  const m = /^(?:parse|reparse):([a-z_]+):([^:]+)(?::\d+)?$/.exec(dedupeKey ?? "");
  return m ? { sourceType: m[1]!, sourceId: m[2]! } : null;
}

const LOT = 1_000;
function enLots<T>(xs: readonly T[]): T[][] {
  const lots: T[][] = [];
  for (let i = 0; i < xs.length; i += LOT) lots.push(xs.slice(i, i + LOT));
  return lots;
}

/** Ceux de ces identifiants que la table n'a plus. */
async function disparus(lecteur: Lecteur, ids: readonly string[]): Promise<Set<string>> {
  const uniques = [...new Set(ids)];
  const presents = new Set<string>();
  for (const lot of enLots(uniques)) for (const r of await lecteur(lot)) presents.add(r.id);
  return new Set(uniques.filter((id) => !presents.has(id)));
}

const estSource = (t: string): t is Source => (SOURCES as readonly string[]).includes(t);

export interface DocumentOrphelin { id: string; titre: string; source: Source; le: Date }
export interface NomOrphelin { id: string; nom: string; fiche: Fiche; le: Date }
export interface OrphelinsDeLIndex {
  documents: DocumentOrphelin[];
  /** Les travaux d'analyse (sans document) d'une source disparue. */
  travaux: string[];
  noms: NomOrphelin[];
}

/** LIT les orphelins posés depuis `depuis`. Rien n'est écrit. */
export async function lireLesOrphelinsDeLIndex({ depuis }: { depuis: Date }): Promise<OrphelinsDeLIndex> {
  const items = await prismaBrut.knowledgeItem.findMany({
    where: { createdAt: { gte: depuis }, sourceType: { in: [...SOURCES] } },
    select: { id: true, title: true, sourceType: true, sourceId: true, createdAt: true },
  });
  const documents: DocumentOrphelin[] = [];
  for (const source of SOURCES) {
    const deCetteSource = items.filter((i) => i.sourceType === source);
    const absentes = await disparus(TABLE_DE_LA_SOURCE[source], deCetteSource.map((i) => sourceDeBase(i.sourceId)));
    for (const i of deCetteSource) {
      if (absentes.has(sourceDeBase(i.sourceId))) documents.push({ id: i.id, titre: i.title?.trim() || "(sans titre)", source, le: i.createdAt });
    }
  }

  const jobs = await prismaBrut.knowledgeJob.findMany({
    where: { createdAt: { gte: depuis }, itemId: null, kind: "parse", status: { not: "RUNNING" } },
    select: { id: true, dedupeKey: true },
  });
  const lus = jobs.flatMap((j) => {
    const s = sourceDuTravail(j.dedupeKey);
    return s && estSource(s.sourceType) ? [{ id: j.id, source: s.sourceType, sourceId: s.sourceId }] : [];
  });
  const travaux: string[] = [];
  for (const source of SOURCES) {
    const deCetteSource = lus.filter((j) => j.source === source);
    const absentes = await disparus(TABLE_DE_LA_SOURCE[source], deCetteSource.map((j) => j.sourceId));
    for (const j of deCetteSource) if (absentes.has(j.sourceId)) travaux.push(j.id);
  }

  const entites = await prismaBrut.knowledgeEntity.findMany({
    where: { createdAt: { gte: depuis }, refType: { in: [...FICHES] }, refId: { not: null } },
    select: { id: true, canonicalName: true, refType: true, refId: true, createdAt: true },
  });
  const noms: NomOrphelin[] = [];
  for (const fiche of FICHES) {
    const deCetteFiche = entites.flatMap((e) => (e.refType === fiche && e.refId ? [{ ...e, refId: e.refId }] : []));
    const absentes = await disparus(TABLE_DE_LA_FICHE[fiche], deCetteFiche.map((e) => e.refId));
    for (const e of deCetteFiche) if (absentes.has(e.refId)) noms.push({ id: e.id, nom: e.canonicalName, fiche, le: e.createdAt });
  }

  const parDate = (a: { le: Date }, b: { le: Date }) => a.le.getTime() - b.le.getTime();
  return { documents: documents.sort(parDate), travaux, noms: noms.sort(parDate) };
}

/** Ce qui partirait AVEC eux, par cascade : passages et travaux des documents, alias des noms, liens qui les désignent. */
export interface CeQuiPartAvec { passages: number; travauxDesDocuments: number; alias: number; liensVersLesNoms: number }

export async function ceQuiPartAvec(o: OrphelinsDeLIndex): Promise<CeQuiPartAvec> {
  const avec: CeQuiPartAvec = { passages: 0, travauxDesDocuments: 0, alias: 0, liensVersLesNoms: 0 };
  for (const lot of enLots(o.documents.map((d) => d.id))) {
    avec.passages += await prismaBrut.knowledgeChunk.count({ where: { itemId: { in: lot } } });
    avec.travauxDesDocuments += await prismaBrut.knowledgeJob.count({ where: { itemId: { in: lot } } });
  }
  for (const lot of enLots(o.noms.map((n) => n.id))) {
    avec.alias += await prismaBrut.knowledgeAlias.count({ where: { entityId: { in: lot } } });
    avec.liensVersLesNoms += await prismaBrut.knowledgeLink.count({ where: { toType: ENTITY_LINK_TYPE, toId: { in: lot } } });
  }
  return avec;
}

export interface RetraitDeLIndex { documents: number; travaux: number; noms: number; liensVersLesNoms: number }

/**
 * RETIRE ce que `lireLesOrphelinsDeLIndex` a listé — et rien d'autre : l'appelant relit juste avant, la liste ne vient
 * jamais de l'écran. Client de base (`prismaBrut`) : un index dérivé ne passe pas par le journal.
 */
export async function retirerLesOrphelinsDeLIndex(o: OrphelinsDeLIndex): Promise<RetraitDeLIndex> {
  const retrait: RetraitDeLIndex = { documents: 0, travaux: 0, noms: 0, liensVersLesNoms: 0 };
  for (const lot of enLots(o.documents.map((d) => d.id))) {
    retrait.documents += (await prismaBrut.knowledgeItem.deleteMany({ where: { id: { in: lot } } })).count;
  }
  for (const lot of enLots(o.travaux)) {
    retrait.travaux += (await prismaBrut.knowledgeJob.deleteMany({ where: { id: { in: lot }, status: { not: "RUNNING" } } })).count;
  }
  for (const lot of enLots(o.noms.map((n) => n.id))) {
    retrait.liensVersLesNoms += (await prismaBrut.knowledgeLink.deleteMany({ where: { toType: ENTITY_LINK_TYPE, toId: { in: lot } } })).count;
    retrait.noms += (await prismaBrut.knowledgeEntity.deleteMany({ where: { id: { in: lot } } })).count;
  }
  // La recherche garde ses réponses vingt secondes (`rerank.ts`) : un document retiré n'y survit pas.
  cacheClear();
  return retrait;
}

/** Ce que l'écran affiche : des lignes déjà écrites, et les totaux (ceux du retrait, s'il a eu lieu). */
export interface BilanDuNettoyage {
  depuis: string;
  documents: string[];
  noms: string[];
  totaux: { documents: number; passages: number; travaux: number; noms: number; alias: number; liens: number };
}

const jour = (d: Date) => d.toLocaleDateString("fr-FR", { timeZone: "Africa/Algiers" });

export function bilanDuNettoyage(
  depuis: Date, o: OrphelinsDeLIndex, avec: CeQuiPartAvec, retrait: RetraitDeLIndex | null, affiches = 200,
): BilanDuNettoyage {
  return {
    depuis: jour(depuis),
    documents: o.documents.slice(0, affiches).map((d) => `${d.titre} — ${LIBELLE_DE_LA_SOURCE[d.source]} disparu, indexé le ${jour(d.le)}`),
    noms: o.noms.slice(0, affiches).map((n) => `${n.nom} — ${LIBELLE_DE_LA_FICHE[n.fiche]} disparue, nom posé le ${jour(n.le)}`),
    totaux: {
      documents: retrait?.documents ?? o.documents.length,
      passages: avec.passages,
      travaux: (retrait?.travaux ?? o.travaux.length) + avec.travauxDesDocuments,
      noms: retrait?.noms ?? o.noms.length,
      alias: avec.alias,
      liens: retrait?.liensVersLesNoms ?? avec.liensVersLesNoms,
    },
  };
}
