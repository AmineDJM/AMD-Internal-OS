import { prisma } from "@/lib/prisma";
import { formatDateTime } from "@/lib/utils";
import { clauseSalariesVisibles } from "@/lib/queries/visibilite-listes";
import { nomsDesSignatairesEnAttente } from "../signature-rh/remise";
import { attachThreads, mapReq, type HrQueueItem } from "./hr-documents";

/**
 * LA FICHE D'UNE DEMANDE RH (20/12/2026) — `/rh/demandes/<id>` : la demande, ses pièces, son traitement, son historique,
 * son fil. La file ne montrait que les demandes ouvertes (et « Prêtes » sur 30 jours) : une demande refusée, annulée ou
 * ancienne n'avait plus d'adresse. Ici, TOUS les statuts et tous les âges — mais LA MÊME CLAUSE que la file
 * (`clauseSalariesVisibles`) : la fiche ne s'ouvre pas plus large que la liste. Hors périmètre : `null` (la page répond
 * « introuvable », sans rien dire de l'existence de la demande).
 *
 * L'HISTORIQUE se lit dans le JOURNAL D'AUDIT (lignes `HR_REQUEST` + id de la demande) et dans les DATES que la demande
 * porte elle-même (dépôt, marche du N+1, originaux, entrevue, document joint) — rien n'est reconstitué ni deviné. Ce que
 * le journal n'a pas rattaché à la demande est DIT (`manques`), pas inventé.
 */

export interface EvenementDemandeRh {
  /** ISO. */
  at: string;
  /** Ce qui s'est passé, en une phrase. */
  texte: string;
  /** Qui l'a fait, quand on le sait. */
  par: string | null;
  /** D'où vient la ligne : le journal d'audit, ou un champ daté de la demande. */
  source: "journal" | "demande";
}

export interface DemandeRhDetail extends HrQueueItem {
  employeeCompany: string | null;
  /** Le compte du salarié (pour savoir s'il est l'auteur d'un message, et s'il est joignable). */
  employeeUserId: string | null;
  /** Le document remis (généré ou déposé) — sa visibilité côté salarié se lit ici. */
  fulfilment: { id: string; name: string; mime: string; visibleToEmployee: boolean; createdAt: string; uploadedBy: string | null } | null;
  handledByName: string | null;
  handledAt: string | null;
  managerName: string | null;
  managerNote: string | null;
  managerDecidedAt: string | null;
  updatedAt: string;
  historique: EvenementDemandeRh[];
  /** Ce que l'historique ne peut pas montrer — écrit pour l'écran, jamais comblé par une estimation. */
  manques: string[];
}

/**
 * Le jour où les décisions (accord d'un congé, décision d'une note de frais, accusé des originaux, confirmation
 * d'entrevue) ont commencé à porter l'id de leur demande dans le journal. Avant : un résumé sans rattachement.
 */
const JOURNAL_RATTACHE_DEPUIS = new Date("2026-12-20T00:00:00+01:00");

export async function lireDemandeRh(userId: string, id: string): Promise<DemandeRhDetail | null> {
  if (!id) return null;
  const perimetre = await clauseSalariesVisibles(userId);
  const r = await prisma.hrDocumentRequest.findFirst({
    where: { id, employee: perimetre },
    include: {
      employee: { select: { id: true, fullName: true, position: true, userId: true, company: { select: { name: true } } } },
      fulfilment: { select: { id: true, name: true, mime: true, visibleToEmployee: true, createdAt: true, uploadedById: true } },
    },
  });
  if (!r) return null;

  // QUI DOIT SIGNER (revue, 22/12/2026) : la même lecture que la file — sans elle, la frise et « Pièces » diraient « Document
  // joint » / « remis » d'un PDF qui attend encore sa signature, quand la liste dit « À signer — <nom> ».
  const aSigner = await nomsDesSignatairesEnAttente([r]);
  const base: HrQueueItem = {
    ...mapReq(r), employeeId: r.employee.id, employeeName: r.employee.fullName, employeePosition: r.employee.position, aSignerPar: aSigner.get(r.id) ?? null,
  };
  const [journal] = await Promise.all([
    prisma.auditLog.findMany({
      where: { entityType: "HR_REQUEST", entityId: id },
      orderBy: { createdAt: "asc" },
      select: { id: true, action: true, field: true, summary: true, createdAt: true, actor: { select: { name: true } } },
      take: 200,
    }),
    attachThreads([base]),
  ]);

  // Les noms des personnes que la demande cite par leur id (traitant, N+1, auteur du dépôt, accusé des originaux).
  const ids = [...new Set([r.handledById, r.managerUserId, r.fulfilment?.uploadedById, r.originalsAckById, r.meetingProposedById].filter((v): v is string => Boolean(v)))];
  const comptes = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nom = (uid: string | null | undefined) => (uid ? comptes.find((c) => c.id === uid)?.name ?? null : null);

  // UN ÉVÉNEMENT, UNE LIGNE (20/12/2026). Depuis que les décisions portent l'id de la demande au journal, la même décision
  // se lirait deux fois : sa ligne d'audit et la date que la demande porte (originaux reçus, entrevue confirmée, traitée).
  // La ligne du journal l'emporte (elle dit qui) ; la date de la demande ne sert que si aucune ligne du journal ne
  // l'accompagne — même geste, écrit par la même action, à moins d'une minute d'écart. Le dépôt se lit sur la demande
  // (« Demande déposée ») : la ligne CREATE du journal, qui ne porte que le code du type, n'est pas reprise.
  const journalLu = journal.filter((a) => a.action !== "CREATE");
  const couvertParLeJournal = (quand: Date) => journalLu.some((a) => Math.abs(a.createdAt.getTime() - quand.getTime()) <= 60_000);

  const historique: EvenementDemandeRh[] = [
    { at: r.createdAt.toISOString(), texte: "Demande déposée", par: r.employee.fullName, source: "demande" },
  ];
  if (r.managerDecidedAt && r.managerGate && r.managerGate !== "PENDING") {
    historique.push({
      at: r.managerDecidedAt.toISOString(),
      texte: `${r.managerGate === "APPROVED" ? "Validée" : "Refusée"} par le N+1${r.managerNote ? ` — « ${r.managerNote} »` : ""}`,
      par: nom(r.managerUserId), source: "demande",
    });
  }
  if (r.originalsAckAt && !couvertParLeJournal(r.originalsAckAt)) {
    historique.push({ at: r.originalsAckAt.toISOString(), texte: "Originaux reçus", par: nom(r.originalsAckById), source: "demande" });
  }
  if (r.meetingConfirmedAt && r.meetingAt && !couvertParLeJournal(r.meetingConfirmedAt)) {
    historique.push({ at: r.meetingConfirmedAt.toISOString(), texte: `Entrevue confirmée pour le ${formatDateTime(r.meetingAt)}`, par: null, source: "demande" });
  }
  if (r.fulfilment) {
    historique.push({ at: r.fulfilment.createdAt.toISOString(), texte: `Document joint : ${r.fulfilment.name}`, par: nom(r.fulfilment.uploadedById), source: "demande" });
  }
  for (const a of journalLu) {
    historique.push({ at: a.createdAt.toISOString(), texte: a.summary ?? `${a.action}${a.field ? ` (${a.field})` : ""}`, par: a.actor?.name ?? null, source: "journal" });
  }
  // La date de traitement, seulement si aucune ligne du journal ne la porte déjà (changement de statut, décision).
  if (r.handledAt && !couvertParLeJournal(r.handledAt)) {
    historique.push({ at: r.handledAt.toISOString(), texte: "Traitée par les RH", par: nom(r.handledById), source: "demande" });
  }
  historique.sort((a, b) => a.at.localeCompare(b.at));

  const manques: string[] = [];
  if (r.createdAt < JOURNAL_RATTACHE_DEPUIS) {
    manques.push("Avant le 20/12/2026, les décisions (accord, décision d'une note de frais, accusé des originaux, confirmation d'entrevue) n'étaient pas rattachées à la demande dans le journal : seules les dates que la demande porte elle-même apparaissent ici.");
  }
  if (r.type === "MISSION_ORDER") {
    manques.push("La génération d'un ordre de mission est inscrite au journal de la fiche du salarié, pas à celui de la demande : seul le document joint apparaît ici.");
  }

  return {
    ...base,
    // Les pièces et le fil chargés par `attachThreads` (même lecture que la file).
    employeeCompany: r.employee.company?.name ?? null,
    employeeUserId: r.employee.userId,
    fulfilment: r.fulfilment
      ? { id: r.fulfilment.id, name: r.fulfilment.name, mime: r.fulfilment.mime, visibleToEmployee: r.fulfilment.visibleToEmployee, createdAt: r.fulfilment.createdAt.toISOString(), uploadedBy: nom(r.fulfilment.uploadedById) }
      : null,
    handledByName: nom(r.handledById),
    handledAt: r.handledAt?.toISOString() ?? null,
    managerName: nom(r.managerUserId),
    managerNote: r.managerNote,
    managerDecidedAt: r.managerDecidedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    historique,
    manques,
  };
}
