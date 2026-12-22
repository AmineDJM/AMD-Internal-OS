-- LE BROUILLON D'UN BC DE PRISE EN CHARGE (recette du 20/12/2026, PN12).
--
-- « Préparer le BC » ne numérote plus : il crée un brouillon ("CarePecBcBrouillon") qui retient ses cases
-- ("CarePecBcBrouillonCase", "cellId" unique — une case dans un seul brouillon). La Direction Marketing relit l'aperçu
-- (« N° à attribuer à la confirmation »), le corrige, le supprime (rien n'est consommé) ou le confirme : le numéro
-- NNN/DG/AAAA, le Word et le PDF naissent alors, et le brouillon s'efface.
--
-- Idempotente et additive : deux tables neuves, leurs index et clés étrangères ; aucune ligne existante modifiée.
CREATE TABLE IF NOT EXISTS "CarePecBcBrouillon" (
  "id" TEXT NOT NULL,
  "congressNationalId" TEXT,
  "congressInternationalId" TEXT,
  "origine" TEXT NOT NULL DEFAULT 'TABLEAU',
  "fournisseur" TEXT NOT NULL,
  "fournisseurId" TEXT,
  "budgetCategoryId" TEXT,
  "empreinte" TEXT NOT NULL,
  "corrections" JSONB,
  "lignes" JSONB,
  "creeParId" TEXT NOT NULL,
  "modifieParId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CarePecBcBrouillon_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "CarePecBcBrouillon_congressNationalId_idx" ON "CarePecBcBrouillon"("congressNationalId");
CREATE INDEX IF NOT EXISTS "CarePecBcBrouillon_congressInternationalId_idx" ON "CarePecBcBrouillon"("congressInternationalId");

CREATE TABLE IF NOT EXISTS "CarePecBcBrouillonCase" (
  "id" TEXT NOT NULL,
  "brouillonId" TEXT NOT NULL,
  "cellId" TEXT NOT NULL,
  "montantDzd" DECIMAL(14,2) NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "CarePecBcBrouillonCase_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CarePecBcBrouillonCase_cellId_key" ON "CarePecBcBrouillonCase"("cellId");
CREATE INDEX IF NOT EXISTS "CarePecBcBrouillonCase_brouillonId_idx" ON "CarePecBcBrouillonCase"("brouillonId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarePecBcBrouillon_congressNationalId_fkey') THEN
    ALTER TABLE "CarePecBcBrouillon"
      ADD CONSTRAINT "CarePecBcBrouillon_congressNationalId_fkey"
      FOREIGN KEY ("congressNationalId") REFERENCES "CongressNational"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarePecBcBrouillon_congressInternationalId_fkey') THEN
    ALTER TABLE "CarePecBcBrouillon"
      ADD CONSTRAINT "CarePecBcBrouillon_congressInternationalId_fkey"
      FOREIGN KEY ("congressInternationalId") REFERENCES "CongressInternational"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarePecBcBrouillonCase_brouillonId_fkey') THEN
    ALTER TABLE "CarePecBcBrouillonCase"
      ADD CONSTRAINT "CarePecBcBrouillonCase_brouillonId_fkey"
      FOREIGN KEY ("brouillonId") REFERENCES "CarePecBcBrouillon"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'CarePecBcBrouillonCase_cellId_fkey') THEN
    ALTER TABLE "CarePecBcBrouillonCase"
      ADD CONSTRAINT "CarePecBcBrouillonCase_cellId_fkey"
      FOREIGN KEY ("cellId") REFERENCES "CareCell"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
