/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * MODULE VISITE MÉDICALE — LA PORTE SERVEUR (lot 4 du plan CRM & délégués, 12/2026).
 *
 * Hors de `src/modules/visite-medicale/`, on importe CE fichier (ou `./partage` pour les règles pures, ou un
 * `./actions-*` pour une action serveur), jamais `domaine/` ni `infra/` : ESLint et `src/modules/frontieres.test.ts`.
 * Les actions du module importent leurs dépendances PAR ICI (`@/modules/visite-medicale/api`) : le scanner du contrat
 * suit une porte, pas un relatif. Ce qui n'est pas exporté ici est un détail d'implémentation.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export * from "./partage";
