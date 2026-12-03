-- LES « PLANS » HEBDOMADAIRES DU DÉLÉGUÉ RETIRÉS (lot 3 du plan CRM & délégués, décision du Super Admin du 03/12/2026).
--
-- `MedicalDelegatePlan` (cibles de visites par semaine) n'avait plus d'écran depuis le plan de tournée (`TourPlan`) ;
-- seul l'assistant Adam pouvait encore en créer, modifier, dupliquer ou supprimer — sous le nom trompeur de « plan de
-- tournée ». Relevé de production du 03/12/2026 : 0 ligne. Ses opérations, ses actions et la table partent ensemble.
--
-- Idempotente : rejouée, elle ne fait rien. La clé étrangère vers "User" part avec la table.
DROP TABLE IF EXISTS "MedicalDelegatePlan";
