import type { EntityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * LA PASTILLE DE LA BULLE DE DISCUSSION (Direction, 06/12/2026) — combien de messages compte le fil d'une demande, et
 * combien des AUTRES sont arrivés depuis la dernière ouverture de la personne (`DiscussionLecture`, écrite par
 * `marquerDiscussionLue`). Jamais ouverte : tous les messages des autres sont nouveaux. Ses propres messages ne comptent
 * jamais.
 */
export async function etatDeLaDiscussion(
  userId: string, entityType: EntityType, entityId: string,
): Promise<{ total: number; nonLus: number }> {
  const lecture = await prisma.discussionLecture.findUnique({
    where: { userId_entityType_entityId: { userId, entityType, entityId } },
    select: { luLe: true },
  });
  const [total, nonLus] = await Promise.all([
    prisma.comment.count({ where: { entityType, entityId } }),
    prisma.comment.count({
      where: { entityType, entityId, authorId: { not: userId }, ...(lecture ? { createdAt: { gt: lecture.luLe } } : {}) },
    }),
  ]);
  return { total, nonLus };
}
