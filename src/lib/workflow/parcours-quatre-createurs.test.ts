import { describe, expect, it } from "vitest";
import { parcoursEffectif, SLUG_DG, SLUG_DIRECTION, SLUG_MARKETING, SLUG_PRELIMINAIRE } from "./parcours";
import { adProOriginRank } from "./origin";
import { WORKFLOW_CATEGORIES } from "./types";
import type { UserRole } from "@prisma/client";

/**
 * QUI CRÉE, OÙ LA DEMANDE COMMENCE (Direction, 01/12/2026) — les quatre personnes de la recette Ad & Pro, avec les rôles
 * qu'elles portent EN PRODUCTION (lus le 01/12/2026), rôle secondaire compris :
 *
 *   Leila (Délégué médical)                    → étape 1 : National Sales → Directeur des opérations → Direction Marketing
 *   Brahim (National Sales, aussi délégué)     → étape 2 : sa propre étape n'existe pas — Directeur des opérations → DM
 *   Yacine (Direction + Directeur des opér.)   → étape 3 : ni étape 1 ni étape 2 ni la sienne — la Direction Marketing
 *   Assia (Direction Marketing)                → étape 4 : prévalidée d'office, en son nom (`ensureInstance`, dOffice)
 *
 * Le circuit continue ensuite tel quel. Chaque cas nomme ce qui le ferait tomber : un rôle secondaire de délégué qui
 * renverrait Brahim à sa propre approbation, une Direction qui ne serait plus « au sommet », une Direction Marketing
 * qui attendrait sa propre prévalidation.
 */

const SLUGS = [SLUG_PRELIMINAIRE, SLUG_DG, SLUG_DIRECTION, SLUG_MARKETING];
const personne = (role: UserRole, secondaryRole: UserRole | null = null) => ({ role, secondaryRole });
const parcoursDe = (p: { role: UserRole; secondaryRole: UserRole | null }, categorie: (typeof WORKFLOW_CATEGORIES)[number]) =>
  parcoursEffectif(p, SLUGS, adProOriginRank(p), categorie);

const LEILA = personne("MEDICAL_DELEGATE");
const BRAHIM = personne("NATIONAL_SALES", "MEDICAL_DELEGATE");
const YACINE = personne("DIRECTION", "OPERATIONS_DIRECTOR");
const ASSIA = personne("PRODUCT_MANAGER", "MEDICAL_PROMOTION_MANAGER");

describe("la demande commence au niveau de qui la crée — sponsoring, congrès, événements, autres demandes", () => {
  for (const categorie of WORKFLOW_CATEGORIES) {
    it(`${categorie} — Leila : étape 1, par le National Sales`, () => {
      const p = parcoursDe(LEILA, categorie);
      expect(p.entree).toBe(SLUG_PRELIMINAIRE);
      expect(p.ignorees).not.toContain(SLUG_PRELIMINAIRE);
      expect(p.ignorees).not.toContain(SLUG_DIRECTION);
      expect(p.dOffice).toBe(false);
    });

    it(`${categorie} — Brahim : étape 2 faite par sa création, la demande part au Directeur des opérations`, () => {
      const p = parcoursDe(BRAHIM, categorie);
      expect(p.entree).toBe(SLUG_DIRECTION);
      expect(p.ignorees).toContain(SLUG_PRELIMINAIRE);
      expect(p.ignorees).not.toContain(SLUG_MARKETING);
    });

    it(`${categorie} — Yacine : étape 3, la demande part directement à la Direction Marketing`, () => {
      const p = parcoursDe(YACINE, categorie);
      expect(p.entree).toBe(SLUG_MARKETING);
      expect(p.ignorees).toEqual(expect.arrayContaining([SLUG_PRELIMINAIRE, SLUG_DIRECTION, SLUG_DG]));
      expect(p.dOffice).toBe(false);
    });

    it(`${categorie} — Assia : étape 4, prévalidée d'office`, () => {
      const p = parcoursDe(ASSIA, categorie);
      expect(p.entree).toBe(SLUG_MARKETING);
      expect(p.ignorees).toEqual(expect.arrayContaining([SLUG_PRELIMINAIRE, SLUG_DIRECTION]));
      expect(p.dOffice).toBe(true);
    });
  }

  it("le rang de chacun : délégué 0, National Sales 1, Direction Marketing 2, Direction 3", () => {
    expect([LEILA, BRAHIM, ASSIA, YACINE].map((p) => adProOriginRank(p))).toEqual([0, 1, 2, 3]);
  });
});
