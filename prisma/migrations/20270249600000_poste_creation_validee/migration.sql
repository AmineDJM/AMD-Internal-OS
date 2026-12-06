-- LA CRÉATION D'UN POSTE AD & PRO, VALIDÉE PAR LA DIRECTION MARKETING (Direction, 06/12/2026) : « celui qui crée un
-- poste ne peut ni le soumettre ni l'envoyer à l'assistante tant que la Direction Marketing ne l'a pas validé ».
--
-- Idempotent. Les postes EXISTANTS sont réputés validés — la règle vaut pour les postes créés à partir de maintenant —, et
-- ce rattrapage n'a lieu qu'au moment où la colonne naît : rejouée, la migration ne valide jamais un poste qui attend.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'AdProItem' AND column_name = 'creationValideeLe'
  ) THEN
    ALTER TABLE "AdProItem" ADD COLUMN "creationValideeLe" TIMESTAMP(3);
    UPDATE "AdProItem" SET "creationValideeLe" = COALESCE("submittedAt", "createdAt");
  END IF;
END $$;

ALTER TABLE "AdProItem" ADD COLUMN IF NOT EXISTS "creationValideeParId" TEXT;
