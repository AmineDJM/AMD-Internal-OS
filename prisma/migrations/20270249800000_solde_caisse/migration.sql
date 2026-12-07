-- LE SOLDE D'UNE CAISSE D'AVANCE ET SON RAPPORT RECAPITULATIF (Super Admin, 07/12/2026 : « quand Radia fait "Solder la
-- caisse", je veux un rapport recapitulatif en PDF montrant tous les details, tous les bons et tout — le financier le voit
-- aussi »).
--
--   1. `PettyCashSolde` : une fiche par solde, ecrite par `closePettyCash` dans la transaction qui clot les remises — qui a
--      solde, quand, et les totaux du fond figes a cet instant (remis, dont rallonges, en main, depense, reliquat, nombre de
--      remises et de depenses).
--   2. `PettyCashAllotment.soldeId` : le solde qui a arrete la remise — ce que le rapport couvre. Les remises soldees avant
--      cette migration n'en ont pas (et n'ont pas de rapport) : rien n'est reconstitue.
--
-- Idempotent : IF NOT EXISTS partout, contraintes dans un bloc qui ignore le doublon.

CREATE TABLE IF NOT EXISTS "PettyCashSolde" (
    "id" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "remitted" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "topUpAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "received" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "spent" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "remaining" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "remittanceCount" INTEGER NOT NULL DEFAULT 0,
    "expenseCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PettyCashSolde_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "PettyCashSolde_departmentId_closedAt_idx" ON "PettyCashSolde"("departmentId", "closedAt");
CREATE INDEX IF NOT EXISTS "PettyCashSolde_closedById_idx" ON "PettyCashSolde"("closedById");

ALTER TABLE "PettyCashAllotment" ADD COLUMN IF NOT EXISTS "soldeId" TEXT;
CREATE INDEX IF NOT EXISTS "PettyCashAllotment_soldeId_idx" ON "PettyCashAllotment"("soldeId");

DO $$ BEGIN
  ALTER TABLE "PettyCashSolde" ADD CONSTRAINT "PettyCashSolde_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PettyCashSolde" ADD CONSTRAINT "PettyCashSolde_closedById_fkey"
    FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "PettyCashAllotment" ADD CONSTRAINT "PettyCashAllotment_soldeId_fkey"
    FOREIGN KEY ("soldeId") REFERENCES "PettyCashSolde"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
