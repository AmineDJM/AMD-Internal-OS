import { describe, expect, it } from "vitest";
import { clesDeGeste, decritLesPostes, trancheLaDemande, type ClesDuModule, type PorteurDeCles } from "./cles-de-geste";

/**
 * LES CLÉS QUI OUVRENT LES GESTES DES POSTES (recette 03/12/2026, défaut 21) — l'assistante de direction garde ses accès Ad & Pro
 * (toutes les clés, accordées le 02/11/2026 dans la console) ; ils ne font pas d'elle la demandeuse ni l'arbitre des postes.
 */
const toutes: ClesDuModule = { creer: true, modifier: true, valider: true };
const aucune: ClesDuModule = { creer: false, modifier: false, valider: false };
const porteur = (o: Partial<PorteurDeCles>): PorteurDeCles => ({ roles: [], vueGlobale: false, console: aucune, parSesRoles: aucune, demandeur: false, ...o });

/** Radia Kebir telle que la production la porte : assistante de direction, toutes les clés Ad & Pro dans la console. */
const radia = porteur({ roles: ["DIRECTION_ASSISTANT", null], console: toutes, parSesRoles: aucune });
/** Assia Abdelaziz : la Direction Marketing (`PRODUCT_MANAGER`), qui tient le module par son rôle. */
const assia = porteur({ roles: ["PRODUCT_MANAGER", "MEDICAL_PROMOTION_MANAGER"], console: toutes, parSesRoles: toutes });

describe("clesDeGeste — les clés qui comptent pour un geste des postes", () => {
  it("l'assistante de direction : ses clés Ad & Pro de la console ne comptent pas — aucune n'est tenue par son rôle", () => {
    expect(clesDeGeste(radia)).toEqual(aucune);
    expect(decritLesPostes(radia)).toBe(false);
    expect(trancheLaDemande(radia)).toBe(false);
  });

  it("la Direction Marketing : ses clés, comme avant", () => {
    expect(clesDeGeste(assia)).toEqual(toutes);
    expect(decritLesPostes(assia)).toBe(true);
    expect(trancheLaDemande(assia)).toBe(true);
  });

  it("toute autre personne : la clé de la console, même au-delà de son rôle — rien ne change pour elle", () => {
    // Un National Sales dont la console ouvre « valider » sur un module (au-delà de CONTRIBUTE) : la console fait foi.
    const ns = porteur({ roles: ["NATIONAL_SALES"], console: toutes, parSesRoles: { creer: true, modifier: true, valider: false } });
    expect(clesDeGeste(ns)).toEqual(toutes);
    expect(trancheLaDemande(ns)).toBe(true);
    // Et une clé retirée dans la console reste retirée.
    const bloque = porteur({ roles: ["NATIONAL_SALES"], console: aucune, parSesRoles: toutes });
    expect(decritLesPostes(bloque)).toBe(false);
  });

  it("une assistante qui porte aussi un rôle qui tient le module (Direction Marketing en second rôle) : ce rôle les lui rend", () => {
    const double = porteur({ roles: ["DIRECTION_ASSISTANT", "PRODUCT_MANAGER"], console: toutes, parSesRoles: toutes });
    expect(decritLesPostes(double)).toBe(true);
    expect(trancheLaDemande(double)).toBe(true);
  });

  it("…mais une clé bloquée dans la console reste bloquée, même si son rôle la tient", () => {
    const bloquee = porteur({ roles: ["DIRECTION_ASSISTANT", "PRODUCT_MANAGER"], console: { creer: true, modifier: true, valider: false }, parSesRoles: toutes });
    expect(clesDeGeste(bloquee)).toEqual({ creer: true, modifier: true, valider: false });
    expect(trancheLaDemande(bloquee)).toBe(false);
  });

  it("une assistante qui porte aussi la vue globale (Direction en second rôle) tient tout", () => {
    const direction = porteur({ roles: ["DIRECTION_ASSISTANT", "DIRECTION"], vueGlobale: true, console: toutes, parSesRoles: aucune });
    expect(decritLesPostes(direction)).toBe(true);
    expect(trancheLaDemande(direction)).toBe(true);
  });

  it("le rôle d'assistante se lit en principal comme en secondaire", () => {
    const secondaire = porteur({ roles: ["NATIONAL_SALES", "DIRECTION_ASSISTANT"], console: toutes, parSesRoles: { creer: true, modifier: true, valider: false } });
    // Son rôle de National Sales décrit les postes ; aucun de ses rôles ne tranche : la clé « valider » de la console ne compte pas.
    expect(decritLesPostes(secondaire)).toBe(true);
    expect(trancheLaDemande(secondaire)).toBe(false);
  });
});

describe("SUR SA PROPRE DEMANDE, l'assistante de direction est la demandeuse (recette 03/12/2026, suite)", () => {
  it("la demande qu'elle a déposée : ses clés de la console y comptent, comme avant — décrire, et trancher si la console le lui donne", () => {
    const saDemande = { ...radia, demandeur: true };
    expect(clesDeGeste(saDemande)).toEqual(toutes);
    expect(decritLesPostes(saDemande)).toBe(true);
    expect(trancheLaDemande(saDemande)).toBe(true);
  });

  it("…sans rien lui ouvrir de plus que la console : la clé « créer » seule décrit, et ne tranche pas", () => {
    // Le banc de la clôture d'un sponsoring : une assistante qui n'a, dans la console, que « voir » et « créer ».
    const creeSeulement = porteur({ roles: ["DIRECTION_ASSISTANT"], console: { creer: true, modifier: false, valider: false }, demandeur: true });
    expect(decritLesPostes(creeSeulement)).toBe(true);
    expect(trancheLaDemande(creeSeulement)).toBe(false);
    // Et une demandeuse que la console a bloquée le reste.
    expect(decritLesPostes(porteur({ roles: ["DIRECTION_ASSISTANT"], console: aucune, demandeur: true }))).toBe(false);
  });

  it("la demande d'un autre : rien de changé — ses clés ne comptent pas", () => {
    expect(decritLesPostes({ ...radia, demandeur: false })).toBe(false);
  });

  it("pour toute autre personne, être le demandeur ne change rien : la console fait foi", () => {
    expect(clesDeGeste({ ...assia, demandeur: true })).toEqual(clesDeGeste(assia));
    const ns = porteur({ roles: ["NATIONAL_SALES"], console: { creer: true, modifier: true, valider: false }, parSesRoles: toutes, demandeur: true });
    expect(trancheLaDemande(ns)).toBe(false);
  });
});
