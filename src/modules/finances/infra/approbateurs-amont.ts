import type { EntityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MARQUE_ETAPE_VALIDEE, validationsDuJournal } from "@/lib/promo-material/circuit";
import { ETAPE_PORTE_DG, SLUG_PORTE_DG, type ApprobationEnAmont } from "../domaine/approbations-amont";
import { origineDeLaPiece } from "../domaine/fractionnement";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * QUI A APPROUVÉ CETTE DEMANDE EN AMONT ? — la lecture que la séparation des tâches attend au centre de paiement.
 *
 * Garde-fous de l'argent (Super Admin, 24/11/2026) : « qui décide n'autorise pas au centre ». Un ordre de dépense naît de
 * vingt circuits ; ce qui y vaut APPROBATION est déjà écrit, chacun à sa place :
 *   • une étape de validation APPROUVÉE (`ValidationStep`, centre de validations, demandes de validation directes) ;
 *   • une étape de circuit APPROUVÉE (`WorkflowStepEvent` APPROVE — Ad & Pro, porte DG comprise, achats) ;
 *   • la validation du TOTAL par le Directeur Général (`AdProPorteDg` VALIDEE) et le visa du centre Ad & Pro
 *     (`AdProGateVisa` APPROVED) ;
 *   • l'accord d'un poste Ad & Pro (Direction des opérations puis Direction Marketing, `AdProItem`) ;
 *   • une étape VALIDÉE du circuit d'un matériel promotionnel — son journal seul la garde (`validationsDuJournal`).
 * On les lit sur la source de l'ordre, sur la demande de paiement qui l'accompagne et sur le dossier auquel celle-ci est
 * rattachée — pour un poste, sur sa demande parente ; pour une pièce Legal (la facture d'un matériel promotionnel envoyée
 * au règlement), sur son DOSSIER (recette 03/12/2026). Le « bon à payer » des Finances n'en est pas : il vient APRÈS le
 * centre, et la règle du règlement le tient déjà.
 *
 * Lecture seule. Une source inconnue ne rend personne : la règle ne refuse rien qu'elle ne peut pas montrer.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

interface Cible { entityType: EntityType; entityId: string }

/** La demande Ad & Pro qui porte un poste — la porte DG, le visa et le circuit vivent sur elle. */
function parentDuPoste(p: {
  sponsoringId: string | null; congressNationalId: string | null; congressInternationalId: string | null;
  eventId: string | null; otherRequestId: string | null; trainingId: string | null;
}): Cible | null {
  if (p.sponsoringId) return { entityType: "SPONSORING", entityId: p.sponsoringId };
  if (p.congressNationalId) return { entityType: "CONGRESS_NATIONAL", entityId: p.congressNationalId };
  if (p.congressInternationalId) return { entityType: "CONGRESS_INTERNATIONAL", entityId: p.congressInternationalId };
  if (p.eventId) return { entityType: "EVENT", entityId: p.eventId };
  if (p.otherRequestId) return { entityType: "AD_PRO_OTHER", entityId: p.otherRequestId };
  if (p.trainingId) return { entityType: "TRAINING", entityId: p.trainingId };
  return null;
}

type OrdreSource = { id: string; sourceType: EntityType | string | null; sourceId: string | null };
const cle = (c: Cible) => `${c.entityType}:${c.entityId}`;

/**
 * LES APPROBATIONS EN AMONT, DÉTAILLÉES — qui, quoi, quand, pour combien. C'est LA lecture : la séparation des tâches en
 * tire ses approbateurs (`approbateursEnAmontDesOrdres`), la fiche du centre en tire sa liste « Déjà validé »
 * (`approbationsEnAmontDesOrdres`). Deux lectures du même fait divergeaient : la garde bloquait le DG (« Approbateur =
 * décideur ») sur une prise en charge dont la fiche disait « Aucune validation en amont connue » (recette 01/12/2026).
 *
 * EN LOT (la file du centre) : une poignée de requêtes pour tous les ordres, jamais une série par ordre (§118.102b).
 */
async function lireApprobations(ordres: readonly OrdreSource[]): Promise<Map<string, ApprobationEnAmont[]>> {
  const resultat = new Map<string, ApprobationEnAmont[]>();
  if (ordres.length === 0) return resultat;
  const ids = ordres.map((o) => o.id);
  const ciblesDe = new Map<string, Cible[]>(ordres.map((o) => [o.id, o.sourceType && o.sourceId ? [{ entityType: o.sourceType as EntityType, entityId: o.sourceId }] : []]));
  const directs = new Map<string, ApprobationEnAmont[]>(ordres.map((o) => [o.id, []]));

  // La demande de paiement qui accompagne l'ordre (ou dont il est né), et le dossier auquel elle est rattachée.
  const prSources = ordres.filter((o) => o.sourceType === "PAYMENT_REQUEST" && o.sourceId).map((o) => o.sourceId as string);
  const pieceIds = [...new Set(ordres.filter((o) => o.sourceType === "LEGAL_DOCUMENT" && o.sourceId).map((o) => o.sourceId as string))];
  const [demandes, pieces] = await Promise.all([
    prisma.paymentRequest.findMany({
      where: { OR: [{ expenseOrderId: { in: ids } }, ...(prSources.length ? [{ id: { in: prSources } }] : [])] },
      select: { id: true, expenseOrderId: true, entityType: true, entityId: true },
    }),
    pieceIds.length
      ? prisma.legalDocument.findMany({
          where: { id: { in: pieceIds } },
          select: { id: true, sourceType: true, sourceId: true, chainFrom: { select: { sourceType: true, sourceId: true } } },
        })
      : Promise.resolve([]),
  ]);
  // UNE PIÈCE LEGAL SE LIT AUSSI SUR SON DOSSIER (recette 03/12/2026). La facture d'un matériel promotionnel envoyée au
  // règlement est la SOURCE de son ordre (`LEGAL_DOCUMENT`), et elle ne porte pas les validations du dossier : elles vivent
  // sur le dossier — sa source, sinon celle du BC dont elle découle (la règle de l'anti-fractionnement, `origineDeLaPiece`).
  // Sans ce pas, OD-2026-061/062 (MP-2026-014) disaient « Aucune validation en amont connue », et le Directeur Général qui
  // avait validé le dossier au-dessus du seuil n'était pas écarté de l'autorisation de ses paiements. La pièce elle-même
  // reste lue comme avant ; une pièce sans dossier connu n'ajoute rien.
  for (const o of ordres) {
    const piece = o.sourceType === "LEGAL_DOCUMENT" ? pieces.find((p) => p.id === o.sourceId) : undefined;
    const dossier = piece ? origineDeLaPiece(piece) : null;
    if (dossier) ciblesDe.get(o.id)!.push({ entityType: dossier.sourceType as EntityType, entityId: dossier.sourceId });
  }
  for (const o of ordres) {
    for (const d of demandes.filter((d) => d.expenseOrderId === o.id || (o.sourceType === "PAYMENT_REQUEST" && o.sourceId === d.id))) {
      ciblesDe.get(o.id)!.push({ entityType: "PAYMENT_REQUEST", entityId: d.id });
      if (d.entityType && d.entityId) ciblesDe.get(o.id)!.push({ entityType: d.entityType, entityId: d.entityId });
    }
  }

  // Les postes Ad & Pro : leur accord en deux temps, et leur demande parente.
  const postesIds = [...ciblesDe.values()].flat().filter((c) => c.entityType === "AD_PRO_ITEM").map((c) => c.entityId);
  const postes = await prisma.adProItem.findMany({
    where: { OR: [{ expenseOrderId: { in: ids } }, ...(postesIds.length ? [{ id: { in: postesIds } }] : [])] },
    select: {
      id: true, expenseOrderId: true, status: true, decidedById: true, decidedAt: true, opsDecidedById: true, opsDecidedAt: true, amountGranted: true,
      sponsoringId: true, congressNationalId: true, congressInternationalId: true, eventId: true, otherRequestId: true, trainingId: true,
    },
  });
  for (const o of ordres) {
    const siens = postes.filter((p) => p.expenseOrderId === o.id || ciblesDe.get(o.id)!.some((c) => c.entityType === "AD_PRO_ITEM" && c.entityId === p.id));
    for (const p of siens) {
      // Le « premier temps » du poste n'est plus une validation du Directeur des opérations depuis le 27/10/2026 (il est
      // franchi d'office ; celui qui le porte encore est la Direction Marketing qui a lancé la prospection d'agences) : il
      // compte pour la garde, il ne se nomme pas « directeur des opérations » (recette 01/12/2026).
      if (p.opsDecidedById) directs.get(o.id)!.push({ acteurId: p.opsDecidedById, nom: null, nature: "POSTE_PREMIER_TEMPS", etape: "Poste transmis à la Direction Marketing", le: p.opsDecidedAt, montant: null });
      if (p.decidedById && p.status === "APPROVED") {
        directs.get(o.id)!.push({ acteurId: p.decidedById, nom: null, nature: "POSTE_ACCORD", etape: "Poste accordé", le: p.decidedAt, montant: p.amountGranted != null ? Number(p.amountGranted) : null });
      }
      ciblesDe.get(o.id)!.push({ entityType: "AD_PRO_ITEM", entityId: p.id });
      const parent = parentDuPoste(p);
      if (parent) ciblesDe.get(o.id)!.push(parent);
    }
  }

  // Les approbations écrites sur ces dossiers, lues une fois pour toute la file.
  const toutes = [...new Map([...ciblesDe.values()].flat().map((c) => [cle(c), c])).values()];
  const parCible = new Map<string, ApprobationEnAmont[]>();
  const note = (c: Cible, a: Omit<ApprobationEnAmont, "acteurId"> & { acteurId: string | null }) => {
    if (!a.acteurId) return;
    parCible.set(cle(c), [...(parCible.get(cle(c)) ?? []), { ...a, acteurId: a.acteurId }]);
  };
  if (toutes.length > 0) {
    const ou = toutes.map((c) => ({ entityType: c.entityType, entityId: c.entityId }));
    const promos = toutes.filter((c) => c.entityType === "PROMO_MATERIAL").map((c) => c.entityId);
    const [etapes, circuits, portes, visas, journalPromo, dossiersPromo] = await Promise.all([
      prisma.validationStep.findMany({
        where: { status: "APPROVED", request: { OR: ou } },
        select: { validatorId: true, decidedAt: true, request: { select: { entityType: true, entityId: true, reference: true, amount: true } } },
      }),
      prisma.workflowStepEvent.findMany({
        where: { action: "APPROVE", instance: { OR: ou } },
        select: { actorId: true, actorName: true, stepSlug: true, stepTitle: true, amount: true, createdAt: true, instance: { select: { entityType: true, entityId: true } } },
      }),
      prisma.adProPorteDg.findMany({
        where: { statut: "VALIDEE", decideParId: { not: null }, OR: ou },
        select: { decideParId: true, decideLe: true, montant: true, entityType: true, entityId: true },
      }),
      prisma.adProGateVisa.findMany({
        where: { status: "APPROVED", decidedById: { not: null }, OR: ou },
        select: { decidedById: true, decidedAt: true, amount: true, entityType: true, entityId: true },
      }),
      // LE MATÉRIEL PROMOTIONNEL : son circuit ne garde qui a validé quoi que dans son journal (recette 03/12/2026).
      promos.length
        ? prisma.auditLog.findMany({
            where: { entityType: "PROMO_MATERIAL", entityId: { in: promos }, summary: { contains: MARQUE_ETAPE_VALIDEE } },
            select: { entityId: true, actorId: true, summary: true, createdAt: true },
          })
        : Promise.resolve([]),
      promos.length ? prisma.promoMaterial.findMany({ where: { id: { in: promos } }, select: { id: true, chosenAmount: true } }) : Promise.resolve([]),
    ]);
    const num = (d: unknown) => (d == null ? null : Number(d));
    for (const e of etapes) {
      if (!e.request.entityType || !e.request.entityId) continue;
      note({ entityType: e.request.entityType, entityId: e.request.entityId }, {
        acteurId: e.validatorId, nom: null, nature: "ETAPE_VALIDATION", etape: `Centre de validations · ${e.request.reference}`, le: e.decidedAt, montant: num(e.request.amount),
      });
    }
    for (const c of circuits) {
      note(c.instance, {
        acteurId: c.actorId, nom: c.actorName, nature: c.stepSlug === SLUG_PORTE_DG ? "PORTE_DG" : "CIRCUIT", etape: c.stepSlug === SLUG_PORTE_DG ? ETAPE_PORTE_DG : c.stepTitle,
        le: c.createdAt, montant: num(c.amount),
      });
    }
    for (const p of portes) note(p, { acteurId: p.decideParId, nom: null, nature: "PORTE_DG", etape: ETAPE_PORTE_DG, le: p.decideLe, montant: num(p.montant) });
    for (const v of visas) note(v, { acteurId: v.decidedById, nom: null, nature: "VISA_CENTRE", etape: "Visa du centre Ad & Pro", le: v.decidedAt, montant: num(v.amount) });
    // Les validations du circuit (la demande, la Direction Marketing, le DG au-dessus du seuil…), pas le choix du demandeur.
    for (const pm of promos) {
      const lignes = journalPromo.filter((j) => j.entityId === pm).map((j) => ({ acteurId: j.actorId, resume: j.summary, le: j.createdAt }));
      const retenu = num(dossiersPromo.find((d) => d.id === pm)?.chosenAmount);
      for (const v of validationsDuJournal(lignes, retenu)) {
        note({ entityType: "PROMO_MATERIAL", entityId: pm }, { acteurId: v.acteurId, nom: null, nature: "CIRCUIT", etape: v.etape, le: v.le, montant: v.montant });
      }
    }
  }
  for (const o of ordres) {
    const cibles = [...new Set(ciblesDe.get(o.id)!.map(cle))];
    resultat.set(o.id, [...directs.get(o.id)!, ...cibles.flatMap((c) => parCible.get(c) ?? [])]);
  }
  return resultat;
}

/** QUI a approuvé en amont — la séparation des tâches au centre (la file, en lot). */
export async function approbateursEnAmontDesOrdres(ordres: readonly OrdreSource[]): Promise<Map<string, string[]>> {
  const lues = await lireApprobations(ordres);
  return new Map([...lues].map(([id, a]) => [id, [...new Set(a.map((x) => x.acteurId))]]));
}

/** Pour UN ordre — le geste du centre (`decidePayment`). */
export async function approbateursEnAmont(ordre: OrdreSource): Promise<string[]> {
  return (await approbateursEnAmontDesOrdres([ordre])).get(ordre.id) ?? [];
}

/** LES APPROBATIONS EN AMONT, NOMMÉES — la liste « Déjà validé » de la fiche du centre (la même lecture que la garde). */
export async function approbationsEnAmontDesOrdres(ordres: readonly OrdreSource[]): Promise<Map<string, ApprobationEnAmont[]>> {
  const lues = await lireApprobations(ordres);
  const sansNom = [...new Set([...lues.values()].flat().filter((a) => !a.nom).map((a) => a.acteurId))];
  if (sansNom.length === 0) return lues;
  const noms = new Map((await prisma.user.findMany({ where: { id: { in: sansNom } }, select: { id: true, name: true } })).map((u) => [u.id, u.name] as const));
  return new Map([...lues].map(([id, a]) => [id, a.map((x) => (x.nom ? x : { ...x, nom: noms.get(x.acteurId) ?? null }))]));
}
