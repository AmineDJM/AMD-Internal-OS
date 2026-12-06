import type * as React from "react";
import type { EntityType } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { etatDeLaDiscussion } from "../infra/discussion-lecture";
import { AdProDiscussionCard } from "./discussion-card";
import { EspaceDiscussion } from "./espace-discussion";
import { BulleDiscussion } from "./bulle-discussion";

/**
 * LA DISCUSSION D'UNE DEMANDE, EN BULLE FLOTTANTE (Direction, 06/12/2026) — le même fil (`AdProDiscussionCard`) et les
 * échanges avec les personnes impliquées (`autres`), servis dans la bulle de messagerie au lieu d'une section de « Plus
 * d'informations ». Composant SERVEUR : la pastille rouge compte les messages des AUTRES arrivés depuis la dernière
 * ouverture de la personne (`etatDeLaDiscussion`).
 *
 * Il ne garde rien : la page qui le monte a déjà refusé qui ne lit pas la fiche, et les actions du fil revérifient.
 */
export async function DiscussionEnBulle({ entityType, entityId, user, autres }: {
  entityType: EntityType;
  entityId: string;
  user: SessionUser & { id: string };
  /** Les échanges avec les personnes impliquées, rangés sous le fil. */
  autres?: React.ReactNode;
}) {
  const { total, nonLus } = await etatDeLaDiscussion(user.id, entityType, entityId);
  return (
    <BulleDiscussion entityType={entityType} entityId={entityId} nonLus={nonLus} total={total}>
      <EspaceDiscussion>
        <AdProDiscussionCard entityType={entityType} entityId={entityId} user={user} />
        {autres}
      </EspaceDiscussion>
    </BulleDiscussion>
  );
}
