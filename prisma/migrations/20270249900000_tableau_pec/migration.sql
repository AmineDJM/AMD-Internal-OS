-- Tableau de la prise en charge (Direction, 07/12/2026) : une ligne par professionnel, une colonne par nature.
-- Idempotent : rejouable sans erreur.
ALTER TYPE "CareServiceKind" ADD VALUE IF NOT EXISTS 'ACTIVITY';

ALTER TABLE "CareBeneficiary" ADD COLUMN IF NOT EXISTS "estGroupe" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "CareCell" ADD COLUMN IF NOT EXISTS "repasCompris" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "CareCell" ADD COLUMN IF NOT EXISTS "repas" JSONB;
ALTER TABLE "CareCell" ADD COLUMN IF NOT EXISTS "caseValideeLe" TIMESTAMP(3);
ALTER TABLE "CareCell" ADD COLUMN IF NOT EXISTS "caseValideeParId" TEXT;

ALTER TABLE "CareQuote" ADD COLUMN IF NOT EXISTS "typePiece" TEXT NOT NULL DEFAULT 'DEVIS';
ALTER TABLE "CareQuote" ADD COLUMN IF NOT EXISTS "accepteeDOffice" BOOLEAN NOT NULL DEFAULT false;
