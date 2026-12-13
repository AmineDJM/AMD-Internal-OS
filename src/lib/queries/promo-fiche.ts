import { prisma } from "@/lib/prisma";
import { companyScopedWhere } from "@/lib/company";
import type { SessionUser } from "@/lib/rbac";
import { libelleArticleStock } from "@/lib/promo/stock";
import { peutVoirStockDe } from "@/lib/promo/stock-acces";
import {
  bilanDetenteur, colonnesUtiles, lirePeriode, totauxBilan,
  type ColonneBilan, type GenreMouvement, type LigneBilan, type MouvementBilan, type NatureTransfert,
} from "@/lib/promo/bilan";
import { destinatairesPossibles, faitsStock } from "@/lib/queries/promo-stock";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA FICHE D'UN DÉTENTEUR — ses entrées et ses sorties sur une période, article par article
 * (Direction, 13/12/2026). Le résumé du registre (`promo/bilan.ts`) sous les droits de la personne qui
 * regarde : un délégué lit la sienne, un superviseur celles de son équipe, la Direction Marketing et la
 * vue globale celles de tous — la MÊME règle que l'écran du stock (`peutVoirStockDe`). Une fiche hors
 * de portée n'est pas chargée : le chargeur rend un refus, pas une fiche vide qui ferait croire à
 * « aucun mouvement ».
 *
 * Le registre est lu EN ENTIER jusqu'à la fin de la période, pour ce seul détenteur : le solde au début
 * est une somme, pas une valeur stockée, et un historique borné le fausserait sans le dire.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le détenteur dans une adresse : un identifiant de personne, ou « magasin ». */
export const PARAM_MAGASIN = "magasin";

export interface LigneFiche extends LigneBilan {
  libelle: string;
  reference: string;
  unite: string;
}

export interface FicheStock {
  personnes: { id: string; nom: string }[];
  /** `null` = le magasin central. */
  detenteurId: string | null;
  nomDetenteur: string;
  periode: { duIso: string; auIso: string; corrigee: boolean };
  lignes: LigneFiche[];
  colonnes: ColonneBilan[];
  totaux: ReturnType<typeof totauxBilan>;
  /** Le magasin peut-il être choisi ? */
  voitLeMagasin: boolean;
}

export type ResultatFiche = { ok: true; fiche: FicheStock } | { ok: false; erreur: string };

export async function chargerFicheStock(
  user: SessionUser,
  o: { detenteur?: string | null; du?: string | null; au?: string | null },
  maintenant = new Date(),
): Promise<ResultatFiche> {
  const f = await faitsStock(user);
  if (!f.module.voir && !f.superAdmin) return { ok: false, erreur: "Le stock promotionnel ne vous est pas ouvert." };
  const detenteurId = o.detenteur === PARAM_MAGASIN ? null : (o.detenteur || user.id);
  if (!peutVoirStockDe(f, detenteurId)) {
    return { ok: false, erreur: "Cette fiche n'est pas dans votre périmètre : vous voyez la vôtre, celles de votre équipe, et les autres si la vue globale vous est ouverte." };
  }
  const periode = lirePeriode(o.du, o.au, maintenant);

  // QUI PEUT ÊTRE CHOISI : les mêmes personnes que l'écran du stock montre à celle-ci.
  const tous = await destinatairesPossibles();
  const personnes = tous.filter((p) => p.id === user.id || peutVoirStockDe(f, p.id));
  let nomDetenteur = "Magasin central";
  if (detenteurId) {
    const p = personnes.find((x) => x.id === detenteurId)
      ?? await prisma.user.findUnique({ where: { id: detenteurId }, select: { id: true, name: true } }).then((u) => (u ? { id: u.id, nom: u.name } : null));
    if (!p) return { ok: false, erreur: "Personne introuvable." };
    nomDetenteur = p.nom;
    if (!personnes.some((x) => x.id === p.id)) personnes.push(p);
  }
  personnes.sort((a, b) => a.nom.localeCompare(b.nom, "fr"));

  const rangs = await prisma.promoStockMovement.findMany({
    where: { holderId: detenteurId, occurredAt: { lte: periode.au }, item: await companyScopedWhere(user.id, {}) },
    select: {
      itemId: true, kind: true, delta: true, occurredAt: true,
      transfer: { select: { nature: true } },
      annule: { select: { kind: true, transfer: { select: { nature: true } } } },
    },
    orderBy: { occurredAt: "asc" },
  });
  const mouvements: MouvementBilan[] = rangs.map((r) => ({
    itemId: r.itemId,
    kind: r.kind as GenreMouvement,
    delta: Number(r.delta),
    occurredAt: r.occurredAt,
    nature: (r.transfer?.nature ?? null) as NatureTransfert | null,
    annule: r.annule ? { kind: r.annule.kind as GenreMouvement, nature: (r.annule.transfer?.nature ?? null) as NatureTransfert | null } : null,
  }));
  const bilan = bilanDetenteur(mouvements, periode.du, periode.au);

  const articles = bilan.length ? await prisma.promoStockItem.findMany({
    where: { id: { in: bilan.map((l) => l.itemId) } },
    select: {
      id: true, unit: true,
      catalogue: { select: { nom: true, reference: true, unite: true } },
      produits: { select: { product: { select: { canonicalName: true } } } },
    },
  }) : [];
  const parId = new Map(articles.map((a) => [a.id, a]));
  const lignes: LigneFiche[] = bilan.map((l) => {
    const a = parId.get(l.itemId);
    return {
      ...l,
      libelle: a ? libelleArticleStock(a.catalogue.nom, a.produits.map((p) => p.product.canonicalName)) : "Article",
      reference: a?.catalogue.reference ?? "",
      unite: a?.catalogue.unite ?? a?.unit ?? "pièce",
    };
  }).sort((x, y) => x.libelle.localeCompare(y.libelle, "fr"));

  return {
    ok: true,
    fiche: {
      personnes,
      detenteurId,
      nomDetenteur,
      periode: { duIso: periode.duIso, auIso: periode.auIso, corrigee: periode.corrigee },
      lignes,
      colonnes: colonnesUtiles(lignes),
      totaux: totauxBilan(lignes),
      voitLeMagasin: peutVoirStockDe(f, null),
    },
  };
}
