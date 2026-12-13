-- La conformité de chaque support du stock promotionnel (Direction, 13/12/2026) : la Direction Marketing transmet le BAT
-- à l'information médicale, qui le déclare conforme (visa publicitaire, fin de validité) ou non conforme (motif).
-- Le BAT est une pièce rattachée au support (`PROMO_STOCK_ITEM`). Idempotent.
ALTER TYPE "EntityType" ADD VALUE IF NOT EXISTS 'PROMO_STOCK_ITEM';
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteStatut" TEXT;
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteVisa" TEXT;
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteValableJusquau" TIMESTAMP(3);
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteNote" TEXT;
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteDemandeeAt" TIMESTAMP(3);
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteDemandeeParId" TEXT;
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteDecideeAt" TIMESTAMP(3);
ALTER TABLE "PromoStockItem" ADD COLUMN IF NOT EXISTS "conformiteParId" TEXT;
CREATE INDEX IF NOT EXISTS "PromoStockItem_conformiteStatut_idx" ON "PromoStockItem"("conformiteStatut");
