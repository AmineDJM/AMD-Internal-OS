# Module `visite-medicale` — tournée, rapport de visite, journée du délégué (lot 4 du plan CRM & délégués, 12/2026)

Le travail du délégué médical et de son superviseur : le **plan de tournée** (grille, soumission, validation), le
**rapport de visite** — planifiée ou hors plan, dans les 48 h, produits de la gamme et messages exigés —, **« Ma
journée »** (la liste du jour, les brouillons hors ligne), la **relecture du superviseur**, et la **lecture IA des
comptes rendus** qui signale un possible cas de pharmacovigilance (elle prévient, elle ne crée jamais de cas).

| Porte / dossier | Rôle |
|---|---|
| `partage.ts` | **Porte pure** (navigateur compris) : règles de la tournée (`tournee.ts`), du rapport (`rapport-visite.ts`), de la journée, de la grille, des brouillons… |
| `api.ts` | **Porte serveur** : tout `partage.ts` + ce que lisent les écrans et la tâche de fond |
| `actions-*.ts` | Actions serveur, chacune sous sa **clé historique** (`src/lib/actions/parc.ts`) ; `actions-rapports-terrain.ts` = le rapport terrain dicté (`FieldReport`, clé `field-report-actions`) |
| `domaine/` | Règles pures et leurs tests (millisecondes) |
| `infra/` | Prisma : requêtes de la tournée et de la journée, lecture IA (`visite-pv-ia.ts`) |

- **Tables** : `TourPlan`, `MedicalVisit` (et ses liens produits, messages, supports), `MedicalVisitProduct`,
  `MedicalVisitMessage`, `FieldReport` (le rapport dicté) — la fiche praticien (`MedicalDoctor`) reste aux annuaires.
- **Hors du module, appelés par leurs adresses** : le périmètre de la force de vente (`lib/sfe.ts`), les territoires et
  secteurs (`lib/sfe/territoire-kam`, `bu-department`…), le panel du KAM (`queries/panel-kam`), la pharmacovigilance,
  la segmentation, les remises de matériel — la dette est nommée dans `src/modules/frontieres.test.ts`.
- **Consommateurs** : les pages `/medical/*` et `/planning`, l'assistant Adam (opérations terrain), la tâche de fond
  `terrain.pv-visites`, Admin › IA.
