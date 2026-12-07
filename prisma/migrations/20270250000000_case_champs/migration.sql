-- Fenêtres complètes du tableau d'une prise en charge (07/12/2026) : les valeurs d'une case qui n'ont pas de colonne à
-- elles (classe et heure de retour d'un billet, préférences, type et statut d'inscription, nombre de jours, type de visa,
-- type de déplacement, précision ou détail). Idempotent.
ALTER TABLE "CareCell" ADD COLUMN IF NOT EXISTS "champs" JSONB;
