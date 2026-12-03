import { describe, expect, it } from "vitest";
import { attenteDuTemps, droitsValidation, estMarketingSurSaDemande } from "./validation-poste";

/**
 * LA DIRECTION MARKETING SUR SA PROPRE DEMANDE (recette 03/12/2026) — AUT-2026-005, déposée par Assia (Direction Marketing,
 * seule à porter ce rôle en production) : son poste lui disait « En attente — chez la Direction Marketing », sans bouton. On
 * n'accepte pas les postes de sa propre demande (`peutTenir`) : un autre membre de la Direction Marketing, ou le Super Admin.
 */
const assia = { id: "assia", role: "PRODUCT_MANAGER" };
const autreDm = { id: "dm2", role: "PRODUCT_MANAGER" };
const delegue = { id: "leila", role: "MEDICAL_DELEGATE" };
const superAdmin = { id: "djalil", role: "SUPER_ADMIN" };

describe("la Direction Marketing sur sa propre demande", () => {
  it("elle porte le rôle, la demande est la sienne : c'est le cas — et seulement celui-là", () => {
    expect(estMarketingSurSaDemande(assia, assia)).toBe(true);
    expect(estMarketingSurSaDemande({ id: "x", role: "DIRECTION", secondaryRole: "PRODUCT_MANAGER" }, { id: "x", role: "DIRECTION" }), "rôle secondaire").toBe(true);
    expect(estMarketingSurSaDemande(assia, delegue), "la demande d'un autre : elle en accepte les postes").toBe(false);
    expect(estMarketingSurSaDemande(autreDm, assia), "un autre membre accepte les siens").toBe(false);
    expect(estMarketingSurSaDemande(delegue, delegue), "sans le rôle, rien à dire de plus").toBe(false);
    expect(estMarketingSurSaDemande(superAdmin, superAdmin), "le Super Admin accepte partout, même sa demande").toBe(false);
    expect(estMarketingSurSaDemande(assia, null), "demandeur inconnu : la règle de la porte").toBe(false);
  });

  it("les droits que l'écran reçoit le disent, sans rien ouvrir de plus", () => {
    expect(droitsValidation(assia, assia)).toEqual({ operations: false, marketing: false, marketingSurSaDemande: true });
    expect(droitsValidation(assia, delegue)).toEqual({ operations: false, marketing: true, marketingSurSaDemande: false });
    expect(droitsValidation(superAdmin, superAdmin)).toEqual({ operations: true, marketing: true, marketingSurSaDemande: false });
  });

  it("le message de la soumission nomme qui accepte à sa place", () => {
    expect(attenteDuTemps("MARKETING", assia, assia))
      .toBe("en attente d'un autre membre de la Direction Marketing ou du Super Admin (montant et budget) : on n'accepte pas les postes de sa propre demande");
    // Le TÉMOIN : tout autre demandeur garde la phrase d'avant.
    expect(attenteDuTemps("MARKETING", delegue, delegue)).toBe("en attente de la Direction Marketing (montant et budget)");
    expect(attenteDuTemps("MARKETING", autreDm, assia), "un autre membre qui soumet le poste d'Assia : c'est lui qui l'accepte").toBe("en attente de la Direction Marketing (montant et budget)");
  });
});
