-- LE POINTAGE À LA VISITE (lot 6 du plan CRM & délégués, décisions du Super Admin du 14/12/2026).
--
-- Sur la visite : la position du téléphone prise À L'ENVOI du compte rendu (jamais en continu), après la notice de
-- « Ma journée » et l'accord du téléphone ; nulle = « sans position ». Effacée au bout de 12 mois par la tâche
-- `terrain.positions-retention` (la visite reste). Le superviseur n'en voit que la distance à l'établissement.
-- Sur l'établissement : ses coordonnées validées (par le superviseur, sur proposition d'un premier pointage, ou saisies
-- par un administrateur), et la proposition en attente.
--
-- Idempotente : rejouée, elle ne fait rien. Colonnes facultatives, sans valeur par défaut : aucune ligne réécrite.
ALTER TABLE "MedicalVisit" ADD COLUMN IF NOT EXISTS "positionLat" DOUBLE PRECISION;
ALTER TABLE "MedicalVisit" ADD COLUMN IF NOT EXISTS "positionLng" DOUBLE PRECISION;
ALTER TABLE "MedicalVisit" ADD COLUMN IF NOT EXISTS "positionPrecisionM" DOUBLE PRECISION;
ALTER TABLE "MedicalVisit" ADD COLUMN IF NOT EXISTS "positionLe" TIMESTAMP(3);

ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "latitude" DOUBLE PRECISION;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "longitude" DOUBLE PRECISION;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "coordonneesOrigine" TEXT;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "coordonneesValideesLe" TIMESTAMP(3);
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "coordonneesValideesParId" TEXT;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "propositionLat" DOUBLE PRECISION;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "propositionLng" DOUBLE PRECISION;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "propositionPrecisionM" DOUBLE PRECISION;
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "propositionLe" TIMESTAMP(3);
ALTER TABLE "MedicalInstitution" ADD COLUMN IF NOT EXISTS "propositionVisitId" TEXT;

-- La tâche de rétention lit les positions par date.
CREATE INDEX IF NOT EXISTS "MedicalVisit_positionLe_idx" ON "MedicalVisit" ("positionLe");
