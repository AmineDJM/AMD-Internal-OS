-- LE FOURNISSEUR D'UNE PIÈCE DE PRISE EN CHARGE, RELIÉ À SA FICHE D'ANNUAIRE (recette du 20/12/2026, PN9).
--
-- "CareQuote"."fournisseurId" : la fiche choisie dans la fenêtre « Joindre une pièce » du tableau. Le BC en tire son bloc
-- fournisseur (adresse, RC, NIF, RIB, téléphone, e-mail) et les BC se regroupent par fiche. La fiche supprimée laisse la
-- pièce avec son nom (`supplier`) : ON DELETE SET NULL.
--
-- Idempotente et additive : une colonne nullable, un index, une clé étrangère ; aucune ligne existante modifiée.
ALTER TABLE "CareQuote" ADD COLUMN IF NOT EXISTS "fournisseurId" TEXT;

CREATE INDEX IF NOT EXISTS "CareQuote_fournisseurId_idx" ON "CareQuote"("fournisseurId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'CareQuote_fournisseurId_fkey'
  ) THEN
    ALTER TABLE "CareQuote"
      ADD CONSTRAINT "CareQuote_fournisseurId_fkey"
      FOREIGN KEY ("fournisseurId") REFERENCES "CompanyContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
