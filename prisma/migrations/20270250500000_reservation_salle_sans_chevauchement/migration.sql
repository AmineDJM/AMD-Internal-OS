-- Réservation de la salle de réunion (14/12/2026) : la BASE refuse elle-même ce que l'écran et les actions refusent déjà.
-- Additive et idempotente : rejouée, elle ne change rien. Aucune colonne nouvelle (les tables du lot T3 suffisent).

-- 1. Une réservation finit APRÈS son début (fin avant le début, durée nulle : refusées).
--    NOT VALID : les lignes anciennes ne sont pas relues à la pose ; toute ligne écrite ensuite l'est. La validation suit,
--    et une ligne ancienne fautive la laisse simplement en attente (sans bloquer le déploiement).
DO $$ BEGIN
  ALTER TABLE "MoyenGeneralReservation" ADD CONSTRAINT "MoyenGeneralReservation_fin_apres_debut" CHECK ("fin" > "debut") NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "MoyenGeneralReservation" VALIDATE CONSTRAINT "MoyenGeneralReservation_fin_apres_debut";
EXCEPTION WHEN check_violation THEN RAISE NOTICE 'MoyenGeneralReservation_fin_apres_debut : des lignes anciennes la contredisent, contrainte laissée NOT VALID.';
END $$;

-- 2. Deux réservations CONFIRMÉES d'une même salle ne se chevauchent JAMAIS, même posées au même instant par deux personnes.
--    Intervalle [début, fin[ : deux réservations bout à bout (10:00–11:00 puis 11:00–12:00) passent. Une réservation
--    annulée ne compte plus (WHERE statut = CONFIRMEE) : son créneau est libre.
--    `btree_gist` permet d'unir l'égalité de la salle et le chevauchement de l'intervalle dans une seule contrainte. Un rôle
--    sans le droit CREATE EXTENSION passe son chemin : le verrou transactionnel des actions (`ecrireReservation`) protège
--    alors seul, comme avant cette migration.
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS btree_gist;
EXCEPTION WHEN insufficient_privilege OR undefined_file OR feature_not_supported THEN
  RAISE NOTICE 'btree_gist indisponible : la contrainte d''exclusion des réservations n''est pas posée.';
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MoyenGeneralReservation_sans_chevauchement') THEN
    ALTER TABLE "MoyenGeneralReservation" ADD CONSTRAINT "MoyenGeneralReservation_sans_chevauchement"
      EXCLUDE USING gist ("moyenId" WITH =, tsrange("debut", "fin", '[)') WITH &&) WHERE ("statut" = 'CONFIRMEE');
  END IF;
EXCEPTION WHEN exclusion_violation OR data_exception THEN
  -- Des réservations anciennes se chevauchent déjà (ou finissent avant leur début) : on ne les efface pas.
  RAISE NOTICE 'Des réservations anciennes se chevauchent : contrainte d''exclusion non posée (le verrou des actions protège).';
END $$;

-- 3. La salle de réunion, déclarée une fois (d'autres salles s'ajoutent ensuite par « Moyens généraux »).
--    Référence MG-AAAA-NNN : le numéro suivant de l'année, sur trois chiffres au moins (lpad seul tronquerait au-delà).
INSERT INTO "MoyenGeneral" ("id", "reference", "type", "libelle", "statut", "rappelJours", "createdAt", "updatedAt")
SELECT 'salle-de-reunion',
       'MG-' || to_char(CURRENT_DATE, 'YYYY') || '-' || CASE WHEN length(suivant.n) < 3 THEN lpad(suivant.n, 3, '0') ELSE suivant.n END,
       'SALLE', 'Salle de réunion', 'ACTIF', 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (
  SELECT (COALESCE(max(substring("reference" FROM '^MG-[0-9]{4}-([0-9]+)$')::int), 0) + 1)::text AS n
  FROM "MoyenGeneral" WHERE "reference" LIKE 'MG-' || to_char(CURRENT_DATE, 'YYYY') || '-%'
) AS suivant
WHERE NOT EXISTS (
  SELECT 1 FROM "MoyenGeneral" WHERE "id" = 'salle-de-reunion'
     OR ("type" = 'SALLE' AND "statut" = 'ACTIF' AND lower("libelle") = lower('Salle de réunion'))
);
