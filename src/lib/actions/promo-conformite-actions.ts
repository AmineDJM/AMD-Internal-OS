"use server";

import { revalidatePath } from "next/cache";
import { CHEMIN_CONFORMITE_SUPPORTS, CHEMIN_FICHE_STOCK_PROMO, CHEMIN_STOCK_PROMO, lienConformiteSupport } from "@/lib/chemins/stock-promo";
import { CHEMIN_A_FAIRE_INFO_MED } from "@/lib/chemins/ad-pro";
import { requireUser } from "@/lib/session";
import { hasRole, type SessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { notifyRoles, notifyUser } from "@/lib/notify";
import { sansBloquer } from "@/lib/journal";
import { persistUploadedDocument } from "@/lib/documents";
import { validateAttachments } from "@/lib/attach-files";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { articleDansMonPerimetre, faitsStock } from "@/lib/queries/promo-stock";
import { libelleArticleStock } from "@/lib/promo/stock";
import {
  etatConformite, peutTransmettreBat, REFUS_CONFORMITE, validerDecisionConformite,
} from "@/lib/promo/conformite";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CONFORMITÉ DES SUPPORTS DU STOCK PROMOTIONNEL (Direction, 13/12/2026 — « Visa et BAT du support »).
 *
 *   1. La Direction Marketing (la personne qui tient le magasin : sa cheffe, ou le Super Admin)
 *      transmet le BAT du support à l'information médicale — le même geste que pour un poste Ad & Pro.
 *   2. Le pharmacien de l'information médicale (ou le Super Admin) le déclare CONFORME, avec la
 *      référence du visa publicitaire et sa fin de validité, ou NON CONFORME, avec ce qu'il faut
 *      corriger. Un BAT corrigé relance le contrôle ; un visa expiré se renouvelle de la même façon.
 *
 * Les règles sont pures (`promo/conformite.ts`), lues aussi par les écrans. La décision ne passe que
 * sur un BAT EN CONTRÔLE (écriture conditionnelle) : deux décisions croisées ne s'écrasent pas.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const ETAPE_BAT_SUPPORT = "BAT";

const estInfoMed = (user: SessionUser) => hasRole(user, "MEDICAL_INFO_PHARMACIST") || hasRole(user, "SUPER_ADMIN");

function rafraichir() {
  revalidatePath(CHEMIN_STOCK_PROMO);
  revalidatePath(CHEMIN_FICHE_STOCK_PROMO);
  revalidatePath(CHEMIN_CONFORMITE_SUPPORTS);
  revalidatePath(CHEMIN_A_FAIRE_INFO_MED);
}

/** TRANSMETTRE LE BAT D'UN SUPPORT À L'INFORMATION MÉDICALE — la Direction Marketing, PDF ou image. */
export async function transmettreBatSupport(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const f = await faitsStock(user);
  if (!f.gereLeMagasin) return { ok: false, error: REFUS_CONFORMITE.transmettre };
  const id = fdStr(formData, "id");
  // porte d'écriture : l'article est relu dans la portée de sociétés de la personne (`articleDansMonPerimetre`), et le
  // geste est à qui tient le magasin (`gereLeMagasin`).
  const art = id ? await articleDansMonPerimetre(user.id, id) : null;
  if (!art) return { ok: false, error: "Support introuvable." };
  const etat = await prisma.promoStockItem.findUnique({ where: { id: art.id }, select: { conformiteStatut: true, conformiteValableJusquau: true } });
  const lu = etatConformite({ statut: etat?.conformiteStatut, valableJusquau: etat?.conformiteValableJusquau }, new Date());
  if (!peutTransmettreBat(lu)) return { ok: false, error: lu === "EN_CONTROLE" ? REFUS_CONFORMITE.enControle : REFUS_CONFORMITE.dejaConforme };

  const fichiers = formData.getAll("bat").filter((v): v is File => v instanceof File && v.size > 0);
  if (fichiers.length === 0) return { ok: false, error: REFUS_CONFORMITE.sansFichier };
  const refusFichier = await validateAttachments(fichiers);
  if (refusFichier) return { ok: false, error: refusFichier };
  for (const fichier of fichiers) {
    const r = await persistUploadedDocument(user.id, { entityType: "PROMO_STOCK_ITEM", entityId: art.id, category: "OTHER", confidentiality: "INTERNAL", stepKey: ETAPE_BAT_SUPPORT, file: fichier });
    if (!r.ok) return { ok: false, error: r.error ?? "Le BAT n'a pas pu être enregistré." };
  }
  // ÉCRITURE CONDITIONNELLE : deux transmissions croisées n'ouvrent pas deux contrôles.
  const pris = await prisma.promoStockItem.updateMany({
    where: { id: art.id, OR: [{ conformiteStatut: null }, { conformiteStatut: { not: "EN_CONTROLE" } }] },
    data: { conformiteStatut: "EN_CONTROLE", conformiteDemandeeAt: new Date(), conformiteDemandeeParId: user.id, conformiteNote: null, updatedById: user.id },
  });
  if (pris.count === 0) return { ok: false, error: REFUS_CONFORMITE.enControle };

  const libelle = libelleArticleStock(art.catalogue.nom, art.produits.map((p) => p.product.canonicalName));
  await notifyRoles(["MEDICAL_INFO_PHARMACIST"], {
    type: "VALIDATION_REQUIRED",
    title: lu === "NON_SOUMIS" ? "BAT d'un support à contrôler" : lu === "EXPIREE" ? "Visa d'un support à renouveler" : "BAT corrigé d'un support à contrôler",
    body: `${art.catalogue.reference} — « ${libelle} » : conformité à vérifier (stock promotionnel).`,
    link: lienConformiteSupport(art.id),
  }).catch(sansBloquer("promo-conformite.transmettre.notifyRoles"));
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Stock promotionnel", entityId: art.id,
    summary: `BAT du support « ${libelle} » transmis à l'information médicale pour contrôle de conformité.`,
  });
  rafraichir();
  return { ok: true, id: art.id, message: "BAT transmis à l'information médicale." };
}

/** DÉCIDER DE LA CONFORMITÉ D'UN SUPPORT — l'information médicale : conforme (visa), ou non conforme (motif). */
export async function deciderConformiteSupport(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  if (!estInfoMed(user)) return { ok: false, error: REFUS_CONFORMITE.decider };
  const id = fdStr(formData, "id");
  const v = validerDecisionConformite({
    decision: fdStr(formData, "decision") ?? "", visa: fdStr(formData, "visa") ?? "",
    valableJusquau: fdStr(formData, "valableJusquau") ?? "", note: fdStr(formData, "note") ?? "",
  });
  if (!v.ok) return { ok: false, error: v.erreur };
  // porte d'écriture : la porte étroite du pharmacien (`entity-access/conformite-bat.ts`) — son rôle, et un support dont
  // un BAT lui a été transmis ; rien d'autre du stock ne s'écrit par ici.
  const art = id ? await prisma.promoStockItem.findFirst({
    where: { id, conformiteStatut: { not: null } },
    select: {
      id: true, conformiteDemandeeParId: true,
      catalogue: { select: { nom: true, reference: true } },
      produits: { select: { product: { select: { canonicalName: true } } } },
    },
  }) : null;
  if (!art) return { ok: false, error: "Support introuvable." };
  const pris = await prisma.promoStockItem.updateMany({
    where: { id: art.id, conformiteStatut: "EN_CONTROLE" },
    data: {
      conformiteStatut: v.statut, conformiteVisa: v.visa, conformiteValableJusquau: v.valableJusquau,
      conformiteNote: v.note, conformiteDecideeAt: new Date(), conformiteParId: user.id,
    },
  });
  if (pris.count === 0) return { ok: false, error: REFUS_CONFORMITE.rienAControler };

  const libelle = libelleArticleStock(art.catalogue.nom, art.produits.map((p) => p.product.canonicalName));
  const verdict = v.statut === "CONFORME"
    ? `conforme — visa ${v.visa}${v.valableJusquau ? `, valable jusqu'au ${v.valableJusquau.toLocaleDateString("fr-FR", { timeZone: "UTC" })}` : ""}`
    : `non conforme — ${v.note}`;
  if (art.conformiteDemandeeParId) {
    await notifyUser({
      userId: art.conformiteDemandeeParId, type: "GENERIC",
      title: v.statut === "CONFORME" ? "Support conforme" : "BAT d'un support non conforme",
      body: `${art.catalogue.reference} — « ${libelle} » : ${verdict}`, link: CHEMIN_STOCK_PROMO,
    }).catch(sansBloquer("promo-conformite.decider.notifyUser"));
  }
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Stock promotionnel", entityId: art.id,
    summary: `Conformité du support « ${libelle} » : ${verdict}.`,
  });
  rafraichir();
  return {
    ok: true, id: art.id,
    message: v.statut === "CONFORME" ? "Support déclaré conforme." : "Déclaré non conforme : la Direction Marketing fait corriger le BAT.",
  };
}
