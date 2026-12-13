import { prisma } from "@/lib/prisma";
import { userCan, type SessionUser } from "@/lib/rbac";
import { libelleArticleStock } from "@/lib/promo/stock";
import { conformiteAttendue, etatConformite, type EtatConformite } from "@/lib/promo/conformite";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA FILE DE CONFORMITÉ DES SUPPORTS DU STOCK PROMOTIONNEL (Direction, 13/12/2026 — « Visa et BAT
 * du support »). Elle vit à côté des BAT d'Ad & Pro, dans « Contrôles de conformité », derrière la
 * MÊME porte (la clé `CONTROLES_CONFORMITE` : le pharmacien, la Direction Marketing, le Super Admin) :
 *
 *   • à contrôler : un BAT attend la décision du pharmacien ;
 *   • à corriger : déclaré non conforme — la Direction Marketing transmet un BAT corrigé ;
 *   • à renouveler : visa expiré, ou qui expire dans les 30 jours ;
 *   • sans BAT : un support qui parle d'un produit (ou numérique), actif, jamais soumis ;
 *   • conformes : les 30 dernières décisions « conforme ».
 *
 * Toutes les sociétés : comme la file d'Ad & Pro, c'est la file d'UN service.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface FichierBatSupport { id: string; nom: string; le: string }

export interface LigneSupport {
  id: string;
  reference: string;
  libelle: string;
  societe: string | null;
  etat: EtatConformite;
  visa: string | null;
  /** ISO, ou `null` : visa sans fin de validité. */
  valableJusquau: string | null;
  note: string | null;
  transmisLe: string | null;
  transmisPar: string | null;
  decideLe: string | null;
  decidePar: string | null;
  /** Les BAT joints, le plus récent d'abord. */
  fichiers: FichierBatSupport[];
}

export interface FileSupports {
  aControler: LigneSupport[];
  aCorriger: LigneSupport[];
  aRenouveler: LigneSupport[];
  sansBat: LigneSupport[];
  conformes: LigneSupport[];
}

const RENOUVELER_JOURS = 30;
const CONFORMES = 30;

export async function fileConformiteSupports(user: SessionUser, maintenant = new Date()): Promise<FileSupports | null> {
  if (!userCan(user, "CONTROLES_CONFORMITE", "VIEW")) return null;
  const bientot = new Date(maintenant.getTime() + RENOUVELER_JOURS * 86_400_000);
  const choix = {
    id: true, isActive: true, conformiteStatut: true, conformiteVisa: true, conformiteValableJusquau: true, conformiteNote: true,
    conformiteDemandeeAt: true, conformiteDemandeeParId: true, conformiteDecideeAt: true, conformiteParId: true,
    company: { select: { name: true } },
    catalogue: { select: { reference: true, nom: true, famille: true } },
    produits: { select: { product: { select: { canonicalName: true } } } },
  } as const;
  const [ouverts, conformes, jamais] = await Promise.all([
    prisma.promoStockItem.findMany({
      where: {
        OR: [
          { conformiteStatut: { in: ["EN_CONTROLE", "NON_CONFORME"] } },
          { conformiteStatut: "CONFORME", conformiteValableJusquau: { lte: bientot } },
        ],
      },
      orderBy: { conformiteDemandeeAt: "asc" }, take: 300, select: choix,
    }),
    prisma.promoStockItem.findMany({
      where: { conformiteStatut: "CONFORME" }, orderBy: { conformiteDecideeAt: "desc" }, take: CONFORMES, select: choix,
    }),
    prisma.promoStockItem.findMany({
      where: { conformiteStatut: null, isActive: true, catalogue: { actif: true } }, orderBy: { name: "asc" }, take: 300, select: choix,
    }),
  ]);
  const tous = [...ouverts, ...conformes, ...jamais];
  const ids = [...new Set(tous.map((t) => t.id))];
  const gens = [...new Set(tous.flatMap((t) => [t.conformiteDemandeeParId, t.conformiteParId]).filter((x): x is string => !!x))];
  const [fichiers, noms] = await Promise.all([
    ids.length
      ? prisma.document.findMany({ where: { entityType: "PROMO_STOCK_ITEM", entityId: { in: ids } }, orderBy: { createdAt: "desc" }, select: { id: true, name: true, entityId: true, createdAt: true } })
      : [],
    gens.length ? prisma.user.findMany({ where: { id: { in: gens } }, select: { id: true, name: true } }) : [],
  ]);
  const nom = new Map(noms.map((n) => [n.id, n.name]));

  const ligne = (t: (typeof tous)[number]): LigneSupport => ({
    id: t.id,
    reference: t.catalogue.reference,
    libelle: libelleArticleStock(t.catalogue.nom, t.produits.map((p) => p.product.canonicalName)),
    societe: t.company?.name ?? null,
    etat: etatConformite({ statut: t.conformiteStatut, valableJusquau: t.conformiteValableJusquau }, maintenant),
    visa: t.conformiteVisa,
    valableJusquau: t.conformiteValableJusquau?.toISOString() ?? null,
    note: t.conformiteNote,
    transmisLe: t.conformiteDemandeeAt?.toISOString() ?? null,
    transmisPar: t.conformiteDemandeeParId ? nom.get(t.conformiteDemandeeParId) ?? null : null,
    decideLe: t.conformiteDecideeAt?.toISOString() ?? null,
    decidePar: t.conformiteParId ? nom.get(t.conformiteParId) ?? null : null,
    fichiers: fichiers.filter((f) => f.entityId === t.id).map((f) => ({ id: f.id, nom: f.name, le: f.createdAt.toISOString() })),
  });

  const lus = ouverts.map(ligne);
  return {
    aControler: lus.filter((l) => l.etat === "EN_CONTROLE"),
    aCorriger: lus.filter((l) => l.etat === "NON_CONFORME"),
    // Expiré, ou conforme qui expire bientôt — un support inactif dont le visa passe n'a rien à renouveler.
    aRenouveler: lus.filter((l, i) => (l.etat === "EXPIREE" || l.etat === "CONFORME") && ouverts[i]!.isActive),
    sansBat: jamais
      .filter((t) => conformiteAttendue({ famille: t.catalogue.famille, nbProduits: t.produits.length }))
      .map(ligne),
    conformes: conformes.map(ligne).filter((l) => l.etat === "CONFORME"),
  };
}
