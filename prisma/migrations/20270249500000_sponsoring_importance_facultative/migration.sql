-- L'importance stratégique d'un sponsoring devient FACULTATIVE (Direction, 06/12/2026) : laissée vide à la création,
-- elle reste vide (plus de « Moyenne » que personne n'a choisie). Idempotent : DROP NOT NULL sur une colonne déjà
-- facultative ne change rien.
ALTER TABLE "SponsoringRequest" ALTER COLUMN "strategicImportance" DROP NOT NULL;
