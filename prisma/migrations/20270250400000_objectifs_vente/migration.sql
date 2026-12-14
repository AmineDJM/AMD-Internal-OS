-- LOT 8 DU PLAN CRM & DÉLÉGUÉS (12/2026) — les objectifs de vente mensuels par délégué (DZD livrés, canal PCH).
-- Idempotente : rejouable sans erreur.
CREATE TABLE IF NOT EXISTS "ObjectifVente" (
    "id" TEXT NOT NULL,
    "repId" TEXT NOT NULL,
    "annee" INTEGER NOT NULL,
    "mois" INTEGER NOT NULL,
    "cibleDzd" DECIMAL(16,2) NOT NULL,
    "fixeParId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ObjectifVente_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ObjectifVente_repId_annee_mois_key" ON "ObjectifVente"("repId", "annee", "mois");
