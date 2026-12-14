import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { seChevauchent, type Creneau, type ReservationLue } from "../domaine/planning";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES RÉSERVATIONS DE SALLE, CÔTÉ BASE (14/12/2026) — lire le planning d'une salle, écrire une réservation SANS
 * CHEVAUCHEMENT, même quand deux personnes cliquent au même instant.
 *
 * Deux protections, l'une derrière l'autre :
 *   1. un VERROU transactionnel par salle (`pg_advisory_xact_lock`) : la lecture des conflits et l'écriture se font d'un
 *      bloc, la seconde demande attend la première puis voit sa réservation ;
 *   2. la CONTRAINTE D'EXCLUSION de la base (`MoyenGeneralReservation_sans_chevauchement`, migration 20270250500000) :
 *      même un chemin qui oublierait le verrou ne peut pas écrire deux réservations confirmées qui se chevauchent.
 * Jamais une action serveur : aucun appel depuis le navigateur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Tx = Prisma.TransactionClient;

const SELECT_RESA = { id: true, debut: true, fin: true, objet: true, participants: true, reserveParId: true } as const;

/** Les noms des personnes, par identifiant (« Quelqu'un » pour un compte introuvable). */
async function nomsDe(ids: readonly string[], client: Tx | typeof prisma = prisma): Promise<Map<string, string>> {
  const uniques = [...new Set(ids)].filter(Boolean);
  if (!uniques.length) return new Map();
  const lus = await client.user.findMany({ where: { id: { in: uniques } }, select: { id: true, name: true, email: true } });
  return new Map(lus.map((u) => [u.id, u.name?.trim() || u.email]));
}

async function avecNoms(lignes: { id: string; debut: Date; fin: Date; objet: string; participants: number | null; reserveParId: string }[], client: Tx | typeof prisma = prisma): Promise<ReservationLue[]> {
  const noms = await nomsDe(lignes.map((l) => l.reserveParId), client);
  return lignes.map((l) => ({ ...l, parNom: noms.get(l.reserveParId) ?? "Quelqu'un" }));
}

/** Les salles qu'on réserve : actives, de nature « salle ». */
export async function sallesReservables() {
  return prisma.moyenGeneral.findMany({
    where: { statut: "ACTIF", type: "SALLE" }, orderBy: [{ libelle: "asc" }], take: 50,
    select: { id: true, reference: true, libelle: true, capacite: true, notes: true },
  });
}

/** Les réservations CONFIRMÉES d'une salle qui touchent [du, au[, avec le nom de qui a réservé. */
export async function reservationsDeLaSalle(salleId: string, du: Date, au: Date): Promise<ReservationLue[]> {
  const lignes = await prisma.moyenGeneralReservation.findMany({
    where: { moyenId: salleId, statut: "CONFIRMEE", debut: { lt: au }, fin: { gt: du } },
    orderBy: { debut: "asc" }, take: 500, select: SELECT_RESA,
  });
  return avecNoms(lignes);
}

export interface ReservationAnnulee extends ReservationLue {
  annuleParNom: string | null;
  annuleLe: Date | null;
  motif: string | null;
}

/**
 * Les réservations ANNULÉES d'une salle sur [du, au[ — la TRACE : qui a annulé, quand, pourquoi (journal d'audit, champ
 * « annulation », écrit par `annulerReservationMoyenGeneral`).
 */
export async function annulationsDeLaSalle(salleId: string, du: Date, au: Date): Promise<ReservationAnnulee[]> {
  const lignes = await prisma.moyenGeneralReservation.findMany({
    where: { moyenId: salleId, statut: "ANNULEE", debut: { lt: au }, fin: { gt: du } },
    orderBy: { debut: "asc" }, take: 200, select: SELECT_RESA,
  });
  if (!lignes.length) return [];
  const traces = await prisma.auditLog.findMany({
    where: { entityId: { in: lignes.map((l) => l.id) }, field: "annulation" },
    orderBy: { createdAt: "desc" }, select: { entityId: true, actorId: true, createdAt: true, newValue: true },
  });
  const derniere = new Map<string, (typeof traces)[number]>();
  for (const t of traces) if (t.entityId && !derniere.has(t.entityId)) derniere.set(t.entityId, t);
  const noms = await nomsDe([...lignes.map((l) => l.reserveParId), ...traces.map((t) => t.actorId ?? "")]);
  return lignes.map((l) => {
    const t = derniere.get(l.id);
    return {
      ...l, parNom: noms.get(l.reserveParId) ?? "Quelqu'un",
      annuleParNom: t?.actorId ? noms.get(t.actorId) ?? "Quelqu'un" : null, annuleLe: t?.createdAt ?? null, motif: t?.newValue || null,
    };
  });
}

/** Les réservations CONFIRMÉES d'une salle qui chevauchent un créneau (sauf `saufId`, la réservation qu'on modifie). */
export async function conflitsDetailles(salleId: string, c: Creneau, saufId?: string | null, client: Tx | typeof prisma = prisma): Promise<ReservationLue[]> {
  const lignes = await client.moyenGeneralReservation.findMany({
    where: { moyenId: salleId, statut: "CONFIRMEE", debut: { lt: c.fin }, fin: { gt: c.debut }, ...(saufId ? { id: { not: saufId } } : {}) },
    orderBy: { debut: "asc" }, select: SELECT_RESA,
  });
  return avecNoms(lignes.filter((l) => seChevauchent(l, c)), client);
}

const texteErreur = (e: unknown) => {
  const o = e as { code?: unknown; message?: unknown; meta?: { code?: unknown; message?: unknown } } | null;
  return `${String(o?.code ?? "")} ${String(o?.meta?.code ?? "")} ${String(o?.message ?? "")} ${String(o?.meta?.message ?? "")}`;
};

/** La base a refusé : deux réservations confirmées d'une salle qui se chevauchent (contrainte d'exclusion, 23P01). */
export function estUnChevauchementRefuseParLaBase(e: unknown): boolean {
  return /23P01|exclusion constraint|contrainte d'exclusion|sans_chevauchement/i.test(texteErreur(e));
}

/**
 * Deux écritures SIMULTANÉES sur l'index d'exclusion : Postgres en interrompt une (interblocage, 40P01) plutôt que de
 * dire « chevauchement ». Hors du verrou des actions seulement ; on relit alors qui tient le créneau.
 */
export function estUnInterblocage(e: unknown): boolean {
  return /40P01|deadlock|interblocage/i.test(texteErreur(e));
}

export type IssueEcriture = { ok: true; id: string } | { ok: false; conflits: ReservationLue[] };

/**
 * ÉCRIRE UNE RÉSERVATION (création, ou modification quand `modifier` est donné) SOUS LE VERROU DE LA SALLE : les conflits
 * sont relus dans la même transaction que l'écriture. Un chevauchement rend la liste des créneaux pris (et qui les a).
 */
export async function ecrireReservation(
  salleId: string, c: Creneau,
  ecrire: { creer: Omit<Prisma.MoyenGeneralReservationUncheckedCreateInput, "moyenId" | "debut" | "fin"> } | { modifier: { id: string; data: Omit<Prisma.MoyenGeneralReservationUncheckedUpdateInput, "moyenId" | "debut" | "fin"> } },
): Promise<IssueEcriture> {
  const saufId = "modifier" in ecrire ? ecrire.modifier.id : null;
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('salle-reservation'), hashtext(${salleId}))`;
      const conflits = await conflitsDetailles(salleId, c, saufId, tx);
      if (conflits.length) return { ok: false as const, conflits };
      if ("creer" in ecrire) {
        const r = await tx.moyenGeneralReservation.create({ data: { ...ecrire.creer, moyenId: salleId, debut: c.debut, fin: c.fin }, select: { id: true } });
        return { ok: true as const, id: r.id };
      }
      await tx.moyenGeneralReservation.update({ where: { id: ecrire.modifier.id }, data: { ...ecrire.modifier.data, debut: c.debut, fin: c.fin }, select: { id: true } });
      return { ok: true as const, id: ecrire.modifier.id };
    });
  } catch (e) {
    if (!estUnChevauchementRefuseParLaBase(e) && !estUnInterblocage(e)) throw e;
    // La base a tranché (un chemin sans verrou est passé entre-temps) : on relit qui tient le créneau.
    const conflits = await conflitsDetailles(salleId, c, saufId);
    if (!conflits.length) throw e;
    return { ok: false, conflits };
  }
}
