-- LA LECTURE D'UNE DISCUSSION (Direction, 06/12/2026) : la bulle de discussion d'une demande Ad & Pro montre un point rouge
-- quand un message des autres est arrivé depuis la dernière ouverture. Une ligne par personne et par fil. Idempotent.
CREATE TABLE IF NOT EXISTS "DiscussionLecture" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "entityType" "EntityType" NOT NULL,
  "entityId" TEXT NOT NULL,
  "luLe" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DiscussionLecture_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "DiscussionLecture_userId_entityType_entityId_key" ON "DiscussionLecture"("userId", "entityType", "entityId");
CREATE INDEX IF NOT EXISTS "DiscussionLecture_entityType_entityId_idx" ON "DiscussionLecture"("entityType", "entityId");
