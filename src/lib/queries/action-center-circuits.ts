import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/rbac";
import { ficheScopedWhere, predicatEntitePermise } from "@/lib/company";
import { getAppSettings } from "@/lib/settings";
import { sansBloquer } from "@/lib/journal";
import { formatCurrency, toNumber } from "@/lib/utils";
import { posteDeLOrdre } from "@/lib/labels";
import { lienBonDeCommande } from "@/lib/chemins/bons-de-commande";
import { lienLigneCentreAdPro } from "@/lib/chemins/ad-pro";
import { lienCentreDePaiement } from "@/lib/chemins/finances";
import { fileBonsDeCommande } from "@/lib/queries/bons-de-commande";
import { bcsPromoAVerifier } from "@/lib/queries/promo-circuit";
import { tientLaFileDesSignatures } from "@/lib/bons-de-commande/signataires";
import { etatMarketingDesBC } from "@/lib/signature-en-ligne/signer-bc";
import { demandesAuCentreAdPro, tachesAchatsPec, tachesPostesDirects } from "@/modules/ad-pro/api";
import { siegeAuCentreAdPro } from "@/modules/ad-pro/partage";
import { approbateursEnAmontDesOrdres } from "@/modules/finances/api";
import { peutSignerDocumentsRh, tachesSignatureRh } from "@/modules/rh/api";
import { ENTITE_SANS, ORDRE_NON_ANNULE, refusOrdreFerme, refusSeparationDesTaches, sitsOnPaymentCentre } from "@/modules/finances/partage";
import type { ActionItem } from "./action-center";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « MON ESPACE » — LES CIRCUITS QU'IL NE DISAIT PAS (recette du 06/12/2026, défaut R3).
 *
 * Chaque écran ci-dessous disait « À vous » (ou nommait la personne), et « Aujourd'hui » restait muet : il fallait ouvrir
 * la bonne page pour découvrir qu'on vous attendait. Chaque famille lit la RÈGLE DE SON ÉCRAN, pas une copie (§118.5) :
 *   • les BC à signer — la file des Finances (`fileBonsDeCommande`), pour qui elle est le MÉTIER (`tientLaFileDesSignatures`,
 *     la règle de la notification « Bon de commande à signer »), sans ceux qui attendent d'abord la Direction Marketing ;
 *   • les BC à viser — les lignes « BC » du centre Ad & Pro (`demandesAuCentreAdPro`), pour qui y siège, sur ses entités ;
 *   • les paiements à autoriser — la file du centre de paiement, pour qui y siège, MOINS ceux que la séparation des tâches
 *     lui refuserait (« Approbateur = décideur ») : on ne propose pas un bouton grisé ;
 *   • les aperçus de BC d'un matériel promotionnel — chez son demandeur (`bcsPromoAVerifier`) ;
 *   • le circuit d'achat des prises en charge — la Direction Marketing et l'assistante (`tachesAchatsPec`) ;
 *   • les postes accordés en direct dont le demandeur doit demander le paiement (`tachesPostesDirects`).
 * Les gestes du PARCOURS AGENCE (BC à viser ou à signer, paiement à autoriser d'un poste d'agence) restent dans leur lot
 * (`tachesAgence`) : ils sont écartés ici, pour qu'un même BC ne se lise pas deux fois.
 * Une famille qui ne se lit pas n'éteint pas les autres (`sansBloquer`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Au-delà, la page de la file prend le relais (« tout voir ») — la file d'« Aujourd'hui » ne se veut pas exhaustive. */
const PLAFOND = 60;

const lignesVides: ActionItem[] = [];

/** Les BC dont le parcours agence porte déjà le geste (« Viser le BC », « Signer et cacheter le BC ») — `tachesAgence`. */
async function bcDuParcoursAgence(legalIds: readonly string[]): Promise<Set<string>> {
  if (legalIds.length === 0) return new Set();
  const pieces = await prisma.adProItemPiece.findMany({
    where: { legalDocumentId: { in: [...legalIds] }, nature: "BON_DE_COMMANDE", item: { voie: "AGENCE" } },
    select: { legalDocumentId: true },
  });
  return new Set(pieces.map((p) => p.legalDocumentId).filter((x): x is string => Boolean(x)));
}

/** LES BC À SIGNER ET CACHETER — la file des Finances, telle que la page « Bons de commande » la montre à cette personne. */
async function lignesBCASigner(user: SessionUser): Promise<ActionItem[]> {
  if (!(await tientLaFileDesSignatures(user))) return lignesVides;
  const file = await fileBonsDeCommande(user, { signesRecents: 0 });
  if (!file || file.aSigner.length === 0) return lignesVides;
  const ids = file.aSigner.map((l) => l.id);
  const [marketing, agence] = await Promise.all([
    etatMarketingDesBC(ids, { id: user.id, role: user.role, secondaryRole: user.secondaryRole ?? null }),
    bcDuParcoursAgence(ids),
  ]);
  return file.aSigner
    // Pas un BC qui attend d'abord la Direction Marketing, ni celui qu'elle a signé pour elle (deux signatures, deux personnes).
    .filter((l) => !marketing[l.id]?.attend && !marketing[l.id]?.refus && !agence.has(l.id))
    .slice(0, PLAFOND)
    .map((l) => ({
      key: `bc-signer-${l.id}`, objet: `LEGAL_DOCUMENT:${l.id}`, title: l.title,
      subtitle: [l.reference, l.counterparty, l.montant != null ? formatCurrency(l.montant) : null].filter(Boolean).join(" · "),
      module: "Bons de commande", href: lienBonDeCommande(l.id), kind: "validation" as const, priority: null, deadline: null,
      // Depuis quand il est À SIGNER, la file ne le date pas : on ne fabrique pas une ancienneté (§118.16).
      // La partie est déjà dans le sous-titre : la reprendre en « owner » la faisait lire deux fois sur la ligne (recette 06/12).
      depuis: null, owner: "", statusLabel: "À signer et cacheter", statusTone: "warning" as const, montant: l.montant,
    }));
}

/** LES BC À VISER AU CENTRE AD & PRO — les lignes « BC » du centre (un poste, une pièce du registre), pour qui y siège. */
async function lignesBCAViser(user: SessionUser): Promise<ActionItem[]> {
  if (!siegeAuCentreAdPro(user)) return lignesVides;
  // Le BC d'un matériel promotionnel se décide sur son dossier, pas par un visa : seules les deux formes que le centre vise.
  const lignes = (await demandesAuCentreAdPro()).filter((r) => r.forme === "BC_LEGAL" || r.forme === "BC_POSTE");
  if (lignes.length === 0) return lignesVides;
  const legalIds = lignes.filter((r) => r.forme === "BC_LEGAL").map((r) => r.entityId);
  const posteIds = lignes.filter((r) => r.forme === "BC_POSTE").map((r) => r.entityId);
  const societe = { select: { companyId: true } } as const;
  const [legaux, postes, agence, permise] = await Promise.all([
    legalIds.length ? prisma.legalDocument.findMany({ where: { id: { in: legalIds } }, select: { id: true, companyId: true } }) : Promise.resolve([]),
    posteIds.length
      ? prisma.adProItem.findMany({
        where: { id: { in: posteIds } },
        select: { id: true, voie: true, sponsoring: societe, congressNational: societe, congressInternational: societe, event: societe, otherRequest: societe },
      })
      : Promise.resolve([]),
    bcDuParcoursAgence(legalIds),
    predicatEntitePermise(user.id),
  ]);
  // L'ENTITÉ DE LA LIGNE, comme le centre la lit (`contexteDuCentreAdPro`) : la pièce, ou la demande du poste.
  const societeDe = new Map<string, string | null>(legaux.map((d) => [d.id, d.companyId]));
  const posteDAgence = new Set<string>();
  for (const p of postes) {
    const parent = p.sponsoring ?? p.congressNational ?? p.congressInternational ?? p.event ?? p.otherRequest;
    societeDe.set(p.id, parent?.companyId ?? null);
    if (p.voie === "AGENCE") posteDAgence.add(p.id);
  }
  return lignes
    .filter((r) => permise(societeDe.get(r.entityId) ?? null) && !agence.has(r.entityId) && !posteDAgence.has(r.entityId))
    .slice(0, PLAFOND)
    .map((r) => ({
      key: `bc-viser-${r.entityId}`, objet: r.forme === "BC_LEGAL" ? `LEGAL_DOCUMENT:${r.entityId}` : `AD_PRO_ITEM:${r.entityId}`, title: r.intitule,
      subtitle: [r.reference, r.prestataire, r.montant != null ? formatCurrency(r.montant) : null].filter(Boolean).join(" · "),
      module: "Ad & Pro", href: lienLigneCentreAdPro(r.entityId), kind: "validation" as const, priority: null, deadline: null,
      depuis: r.depuis, owner: r.demandeur ?? "", statusLabel: "Viser le BC", statusTone: "warning" as const, montant: r.montant,
    }));
}

/** LES PAIEMENTS À AUTORISER — la file du centre de paiement, moins ce que la séparation des tâches refuserait à CETTE personne. */
async function lignesPaiementsAAutoriser(user: SessionUser): Promise<ActionItem[]> {
  if (!sitsOnPaymentCentre(user as Parameters<typeof sitsOnPaymentCentre>[0])) return lignesVides;
  const ordres = await prisma.expenseOrder.findMany({
    where: await ficheScopedWhere(user.id, { centralStatus: "AWAITING", ...ORDRE_NON_ANNULE }),
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }], take: PLAFOND,
    select: {
      id: true, reference: true, label: true, amount: true, beneficiary: true, dueDate: true, createdAt: true, status: true, category: true,
      companyId: true, requestedById: true, centralDecidedById: true, sourceType: true, sourceId: true,
    },
  });
  if (ordres.length === 0) return lignesVides;
  // La règle de l'action (`decidePayment`) : son réglage, le Super Admin exempté, les approbateurs en amont lus en lot.
  const active = (await getAppSettings()).separationTachesPaiement;
  const superAdmin = user.role === "SUPER_ADMIN";
  const [amont, agence] = await Promise.all([
    active && !superAdmin ? approbateursEnAmontDesOrdres(ordres) : Promise.resolve(new Map<string, string[]>()),
    prisma.adProItem.findMany({ where: { expenseOrderId: { in: ordres.map((o) => o.id) }, voie: "AGENCE" }, select: { expenseOrderId: true } }),
  ]);
  const duParcoursAgence = new Set(agence.map((a) => a.expenseOrderId));
  return ordres
    .filter((o) => !duParcoursAgence.has(o.id) && !refusOrdreFerme(String(o.status))
      && !refusSeparationDesTaches("AUTORISER", { requestedById: o.requestedById, centralDecidedById: o.centralDecidedById, approbateursEnAmont: amont.get(o.id) ?? [] }, user.id, active, superAdmin))
    .map((o) => ({
      key: `autoriser-${o.id}`, objet: `EXPENSE_ORDER:${o.id}`, title: o.label, subtitle: `${o.reference} · ${formatCurrency(toNumber(o.amount))}`,
      module: "Centre de paiement", href: `${lienCentreDePaiement(o.companyId ?? ENTITE_SANS)}&ordre=${encodeURIComponent(o.id)}`,
      kind: "validation" as const, priority: null, deadline: o.dueDate?.toISOString() ?? null,
      // L'ordre naît en attente du centre (ou y entre au dépôt de sa pièce) : sa création est le plus sûr qu'on ait.
      depuis: o.createdAt.toISOString(), owner: o.beneficiary ?? "", statusLabel: "À autoriser", statusTone: "warning" as const,
      montant: toNumber(o.amount), famille: posteDeLOrdre(String(o.category), o.sourceType),
    }));
}

/** LES APERÇUS DE BC D'UN MATÉRIEL PROMOTIONNEL — chez son demandeur, une ligne par dossier (lot « matériel promotionnel »). */
async function lignesBCPromoAVerifier(user: SessionUser): Promise<ActionItem[]> {
  return (await bcsPromoAVerifier(user)).map((d) => ({
    key: `promo-bc-${d.id}`, objet: `PROMO_MATERIAL:${d.id}`, title: d.title,
    subtitle: [d.reference, d.fournisseurs.length ? `BC à vérifier : ${d.fournisseurs.join(", ")}` : "BC à vérifier"].filter(Boolean).join(" · "),
    module: "Matériel promotionnel", href: `/promo-material/${d.id}`, kind: "request" as const, priority: "HIGH", deadline: null,
    depuis: d.depuis.toISOString(), owner: "", statusLabel: "BC à vérifier et envoyer aux Finances", statusTone: "warning" as const,
  }));
}

/** LE CIRCUIT D'ACHAT DES PRISES EN CHARGE — la Direction Marketing (montants, achats, BC) et l'assistante (chiffrages). */
async function lignesAchatsPec(user: SessionUser): Promise<ActionItem[]> {
  return (await tachesAchatsPec(user)).map((t) => ({
    key: t.key, objet: t.objet, title: t.title, subtitle: t.subtitle, module: "Ad & Pro", href: t.href, kind: "request" as const, priority: "HIGH",
    deadline: t.echeance, depuis: t.depuis, owner: "", statusLabel: t.statusLabel, statusTone: "warning" as const, montant: t.montant,
  }));
}

/** LES POSTES ACCORDÉS EN DIRECT — la proforma à joindre et le paiement à demander, chez le demandeur. */
async function lignesPostesDirects(user: SessionUser): Promise<ActionItem[]> {
  return (await tachesPostesDirects(user)).map((t) => ({
    key: t.key, objet: t.objet, title: t.title, subtitle: t.subtitle, module: t.module, href: t.href, kind: "request" as const, priority: "HIGH",
    deadline: null, depuis: t.depuis, owner: "", statusLabel: t.statusLabel, statusTone: "warning" as const,
  }));
}

/**
 * LES DOCUMENTS RH À SIGNER (Direction, 20/12/2026) — « Signer — <type> de <salarié> », chez la personne DÉSIGNÉE à la
 * génération (le Super Admin peut signer en suppléance, mais la tâche n'est pas la sienne). Datée de la génération.
 */
async function lignesDocumentsRhASigner(user: SessionUser): Promise<ActionItem[]> {
  if (!peutSignerDocumentsRh(user)) return lignesVides;
  return (await tachesSignatureRh(user.id)).slice(0, PLAFOND).map((t) => ({
    key: `rh-signer-${t.requestId}`, objet: `HR_REQUEST:${t.requestId}`, title: t.titre, subtitle: t.sousTitre,
    module: "Ressources humaines", href: `/rh/demandes/${t.requestId}#signature`, kind: "validation" as const, priority: null, deadline: null,
    depuis: t.depuis, owner: "", statusLabel: "À signer et cacheter", statusTone: "warning" as const,
  }));
}

/** Toutes les familles, de la décision au geste ; une famille qui ne se lit pas n'éteint pas les autres. */
export async function lignesDesCircuits(user: SessionUser): Promise<ActionItem[]> {
  const familles = await Promise.all([
    lignesBCAViser(user).catch(sansBloquer("action-center.lignesBCAViser", lignesVides)),
    lignesPaiementsAAutoriser(user).catch(sansBloquer("action-center.lignesPaiementsAAutoriser", lignesVides)),
    lignesBCASigner(user).catch(sansBloquer("action-center.lignesBCASigner", lignesVides)),
    lignesAchatsPec(user).catch(sansBloquer("action-center.lignesAchatsPec", lignesVides)),
    lignesBCPromoAVerifier(user).catch(sansBloquer("action-center.lignesBCPromoAVerifier", lignesVides)),
    lignesPostesDirects(user).catch(sansBloquer("action-center.lignesPostesDirects", lignesVides)),
    lignesDocumentsRhASigner(user).catch(sansBloquer("action-center.lignesDocumentsRhASigner", lignesVides)),
  ]);
  return familles.flat();
}
