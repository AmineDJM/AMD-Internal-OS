-- Le budget d'une prise en charge (Direction, 08/12/2026) : la (sous-)catégorie budgétaire choisie une fois par la Direction
-- Marketing en tête du tableau ; chaque BC et chaque paiement direct du tableau y est imputé, sauf choix contraire pour ce BC
-- ou ce paiement. Référence texte (comme `CarePecBc.budgetCategoryId`), sans clé étrangère : l'enveloppe mise à la corbeille
-- la vide puis la rétablit (`REFERENCES_TEXTE`). Idempotent.
ALTER TABLE "CongressNational" ADD COLUMN IF NOT EXISTS "budgetCategoryId" TEXT;
ALTER TABLE "CongressInternational" ADD COLUMN IF NOT EXISTS "budgetCategoryId" TEXT;
