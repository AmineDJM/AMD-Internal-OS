import { describe, expect, it } from "vitest";
import {
  peutRouvrir, peutRouvrirLeContrat, refusReouverture, refusReouvertureContrat, REOUVERTURE, type NatureReouvrable,
} from "./reouverture";
import { peutCloturer, type FaitsCloturant, type QuiCloture } from "./cloture-sponsoring";
import { nextConsultingStatus } from "./consulting";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * ROUVRIR UNE DEMANDE VALIDÉE ET CLÔTURÉE — la règle pure (Direction, 06/12/2026).
 *
 * « Quand une demande est validée et clôturée, elle peut être réouverte par la Direction Marketing. » Les bancs de flux
 * (`infra/reouverture-flow.test.ts`) éprouvent les actions ; celui-ci tient la règle qu'elles lisent toutes, et l'écran avec.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const faits = (o: Partial<FaitsCloturant> = {}): FaitsCloturant => ({
  estSuperAdmin: false, porteLeRoleQuiTranche: false, aLaVueGlobale: false, estLeDemandeur: false, ...o,
});

describe("qui rouvre — la Direction Marketing, le Super Admin, jamais l'auteur", () => {
  it("la Direction Marketing rouvre ; personne d'autre sans son rôle (pas même la vue globale, sur la règle générale)", () => {
    expect(peutRouvrir(faits({ porteLeRoleQuiTranche: true }), "DIRECTION_MARKETING")).toBe(true);
    expect(peutRouvrir(faits({ aLaVueGlobale: true }), "DIRECTION_MARKETING")).toBe(false);
    expect(peutRouvrir(faits(), "DIRECTION_MARKETING")).toBe(false);
  });

  it("JAMAIS L'AUTEUR, fût-il de la Direction Marketing : un autre membre de la Direction Marketing, ou le Super Admin, rouvre", () => {
    expect(peutRouvrir(faits({ porteLeRoleQuiTranche: true, estLeDemandeur: true }), "DIRECTION_MARKETING")).toBe(false);
    expect(peutRouvrir(faits({ aLaVueGlobale: true, estLeDemandeur: true }), "DIRECTION")).toBe(false);
  });

  it("le Super Admin toujours — même sur une demande qu'il a déposée", () => {
    for (const qui of ["DIRECTION_MARKETING", "DIRECTION"] as const) {
      expect(peutRouvrir(faits({ estSuperAdmin: true }), qui), qui).toBe(true);
      expect(peutRouvrir(faits({ estSuperAdmin: true, estLeDemandeur: true }), qui), qui).toBe(true);
    }
  });

  it("un parcours gelé qui s'arrêtait à la Direction (demande de la Direction Marketing d'avant le 27/10) : la Direction rouvre", () => {
    expect(peutRouvrir(faits({ aLaVueGlobale: true }), "DIRECTION")).toBe(true);
    expect(peutRouvrir(faits({ porteLeRoleQuiTranche: true }), "DIRECTION")).toBe(false);
  });

  it("UNE SEULE AUTORITÉ : rouvrir, c'est l'autorité de la clôture du sponsoring, sur toutes les combinaisons (§118.5)", () => {
    const bool = [false, true];
    for (const estSuperAdmin of bool) for (const porteLeRoleQuiTranche of bool) for (const aLaVueGlobale of bool) for (const estLeDemandeur of bool) {
      for (const qui of ["DIRECTION_MARKETING", "DIRECTION"] as QuiCloture[]) {
        const f = { estSuperAdmin, porteLeRoleQuiTranche, aLaVueGlobale, estLeDemandeur };
        expect(peutRouvrir(f, qui), `${JSON.stringify(f)} / ${qui}`).toBe(peutCloturer(f, qui));
      }
    }
  });

  it("le refus nomme qui rouvre, et dit que l'auteur ne le peut pas", () => {
    expect(refusReouverture("DIRECTION_MARKETING")).toMatch(/^La réouverture de cette demande revient à la Direction Marketing \(ou au Super Admin\) — jamais à son auteur\.$/);
    expect(refusReouverture("DIRECTION")).toMatch(/la Direction \(la demande vient de la Direction Marketing elle-même\)/);
  });
});

describe("ce qui se rouvre — l'état d'avant la clôture, jamais une annulation", () => {
  it("chaque clôture rend l'état qui la précédait", () => {
    const attendu: Record<NatureReouvrable, [string, string]> = {
      SPONSORING: ["CLOSED", "PRE_VALIDATED"],
      AD_PRO_OTHER: ["DONE", "APPROVED"],
      CONGRESS_NATIONAL: ["COMPLETED", "APPROVED"],
      CONGRESS_INTERNATIONAL: ["COMPLETED", "APPROVED"],
      CONSULTING_CONTRACT: ["EXPIRED", "ACTIVE"],
    };
    for (const [nature, [close, rouverte]] of Object.entries(attendu)) {
      expect(REOUVERTURE[nature as NatureReouvrable], nature).toMatchObject({ close, rouverte });
      // Rouvrir n'est pas une impasse : la phrase nomme le geste qui referme.
      expect(REOUVERTURE[nature as NatureReouvrable].consequence, nature).toMatch(/referme/);
    }
  });

  it("aucune ANNULATION ne se rouvre : aucune clôture de la table n'est un `CANCELLED`", () => {
    for (const r of Object.values(REOUVERTURE)) expect(r.close).not.toBe("CANCELLED");
  });

  it("le contrat de consulting : la table et son cycle de vie disent la même chose", () => {
    const { close, rouverte } = REOUVERTURE.CONSULTING_CONTRACT;
    expect(nextConsultingStatus(close, "REOPEN")).toBe(rouverte);
    expect(nextConsultingStatus("CANCELLED", "REOPEN"), "rompre est définitif").toBeNull();
  });
});

describe("le contrat de consulting — la Direction Marketing sur le pôle Ad & Pro seulement", () => {
  it("pôle Ad & Pro : la Direction Marketing rouvre, jamais le porteur ; pôle RH : le Super Admin seul", () => {
    expect(peutRouvrirLeContrat(faits({ porteLeRoleQuiTranche: true }), "AD_PRO")).toBe(true);
    expect(peutRouvrirLeContrat(faits({ porteLeRoleQuiTranche: true, estLeDemandeur: true }), "AD_PRO")).toBe(false);
    expect(peutRouvrirLeContrat(faits({ porteLeRoleQuiTranche: true }), "RH")).toBe(false);
    expect(peutRouvrirLeContrat(faits({ estSuperAdmin: true }), "RH")).toBe(true);
    expect(refusReouvertureContrat("RH")).toMatch(/suivi par les Ressources humaines/);
    expect(refusReouvertureContrat("AD_PRO")).toBe(refusReouverture("DIRECTION_MARKETING"));
  });
});
