import { prisma } from "@/lib/prisma";

/**
 * PRISE EN CHARGE — L'ENVOI AUX FINANCES LAISSE UNE TRACE QU'ON RELIT (Direction, 27/10).
 *
 * « Transmettre aux Finances » n'écrit aucun statut : il prévient les Finances et le journal d'audit le garde.
 * « Marquer réalisée » ne s'ouvre qu'APRÈS cet envoi : on relit donc le journal. L'entrée d'envoi porte
 * désormais le champ `ENVOI_FINANCES_CHAMP` ; les envois plus anciens ne portaient que leur phrase, relue
 * telle quelle (rien n'est réécrit dans le journal).
 */
export const ENVOI_FINANCES_CHAMP = "careSentToFinance";
export const ENVOI_FINANCES_RESUME = "Dossier complet transmis aux Finances.";

const MODULE = { NATIONAL: "CONGRESS_NATIONAL", INTERNATIONAL: "CONGRESS_INTERNATIONAL" } as const;

/** La date du PREMIER envoi aux Finances de cette prise en charge, ou `null` si elle n'est jamais partie. */
export async function envoiAuxFinances(scope: "NATIONAL" | "INTERNATIONAL", requestId: string): Promise<Date | null> {
  const e = await prisma.auditLog.findFirst({
    where: {
      entityType: MODULE[scope], entityId: requestId,
      OR: [{ field: ENVOI_FINANCES_CHAMP }, { summary: ENVOI_FINANCES_RESUME }],
    },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  return e?.createdAt ?? null;
}

/**
 * L'ENVOI AUX FINANCES, UNE SEULE FOIS (recette 03/12/2026) — `envoyer` ne s'exécute que si la demande n'a encore aucune trace
 * d'envoi, sous un verrou de la base propre à la demande : deux clics, deux onglets ou deux processus se suivent, et le second
 * lit la trace que le premier a laissée. Rend `{ deja }` (la date du premier envoi) sans rien exécuter, sinon `{ fait }`.
 */
export async function envoyerAuxFinancesUneFois<T>(
  scope: "NATIONAL" | "INTERNATIONAL", requestId: string, envoyer: () => Promise<T>,
): Promise<{ deja: Date } | { fait: T }> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pec-finances'), hashtext(${requestId}))`;
    const deja = await envoiAuxFinances(scope, requestId);
    return deja ? { deja } : { fait: await envoyer() };
  }, { timeout: 60_000, maxWait: 15_000 });
}
