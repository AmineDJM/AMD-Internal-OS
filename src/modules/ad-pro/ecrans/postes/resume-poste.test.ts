import { describe, expect, it } from "vitest";
import type { ItemRow } from "../items-panel";
import type { BcDePoste, PieceDePoste } from "../../infra/pieces-poste";
import type { AgenceVue, FaitsAgence } from "../../domaine/parcours-agence";
import { decritLesPostes, trancheLaDemande, type ClesDuModule, type PorteurDeCles } from "../../domaine/cles-de-geste";
import { ouEnEstLePoste, porteMixte, porteSignalSeule, posteQuiVousAttend, type DroitsDesPostes } from "./resume-poste";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « — CHEZ VOUS » ET LA CARTE « À VOUS » DIT QUI TIENT LE GESTE, PAS QUI A LA CLÉ (recette 03/12/2026, défaut 21).
 *
 * AUT-2026-002 telle que la production l'a montrée le 01/12/2026 (entre 14 h 20 et 14 h 21) à Radia Kebir, assistante de
 * direction : l'abonnement payé en direct sur pro forma (accordé, budget choisi, total validé par le DG) et les tirés à part
 * par une agence, dont le BC généré attendait qu'elle le finalise. La ligne de l'abonnement lui disait « Joindre la proforma …
 * et demander le paiement — chez vous », et la carte « À vous » lui proposait ce geste — celui de la Direction Marketing (AU12,
 * joué par Assia Abdelaziz) —, à la place du sien (AU13, « Finaliser le bon de commande »).
 *
 * Les droits de la fiche se lisent sur la règle des actions (`droitsSurLesPostes`) : `decritLesPostes` / `trancheLaDemande`
 * sur les clés d'un GESTE. Ce banc les recompose de la même façon, d'après les clés de la console et des rôles.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const RADIA = "cmqxmqcne0072ryi0lzwb7sn7";
const ASSIA = "cmqv3yfyc007juzohwic8hh64";
const toutes: ClesDuModule = { creer: true, modifier: true, valider: true };
const aucune: ClesDuModule = { creer: false, modifier: false, valider: false };

/**
 * La console de production : toutes les clés Ad & Pro pour les deux ; seule la Direction Marketing les tient par son rôle. Aucun
 * n'a déposé AUT-2026-002 (Leila Sahridj, déléguée) : `demandeur` à faux.
 */
const porteurs: Record<string, PorteurDeCles> = {
  [RADIA]: { roles: ["DIRECTION_ASSISTANT", null], vueGlobale: false, console: toutes, parSesRoles: aucune, demandeur: false },
  [ASSIA]: { roles: ["PRODUCT_MANAGER", "MEDICAL_PROMOTION_MANAGER"], vueGlobale: false, console: toutes, parSesRoles: toutes, demandeur: false },
  BRAHIM: { roles: ["NATIONAL_SALES", null], vueGlobale: false, console: { creer: true, modifier: true, valider: false }, parSesRoles: { creer: true, modifier: true, valider: false }, demandeur: false },
  YACINE: { roles: ["DIRECTION", "OPERATIONS_DIRECTOR"], vueGlobale: true, console: toutes, parSesRoles: toutes, demandeur: false },
};

/**
 * Les droits que la fiche donne au panneau des postes — `droitsSurLesPostes`, recomposé ; `cles` : la règle d'avant, la console
 * seule ; `demandeur` : la personne a déposé la demande.
 */
function droits(qui: string, o: { marketing?: boolean; cles?: "console"; demandeur?: boolean } = {}): DroitsDesPostes {
  const p = { ...porteurs[qui]!, demandeur: o.demandeur ?? false };
  const arbitre = o.cles === "console" ? p.vueGlobale || p.console.valider : trancheLaDemande(p);
  const decrit = o.cles === "console" ? p.vueGlobale || p.console.creer || p.console.modifier : decritLesPostes(p);
  return {
    canEdit: decrit || arbitre, canAllocate: arbitre, canViserBC: false, canIssueOrder: false, fige: false, decided: true,
    contexte: {
      validation: { operations: false, marketing: o.marketing ?? false }, secondTempsParOperations: false, userId: qui, superAdmin: false,
      porteDg: { etat: "VALIDEE", phrase: null, total: 1_457_750, seuil: 1_000_000, note: null, peutStatuer: false }, infoMed: false, suiviSimple: false,
    },
  };
}

const piece = (o: Partial<PieceDePoste> = {}): PieceDePoste => ({
  id: "piece", titre: "Pièce", reference: null, montant: null, annulee: false, fichiers: 1, fichierId: null, aussiPour: [],
  emis: { docx: false, pdf: false }, controle: null, fichiersListe: [], nonRetenu: null, ...o,
});

const bc = (etape: BcDePoste["etape"]): BcDePoste => ({
  ...piece({ id: "bc", titre: "BC 062/DG/2026" }), etape, copieSignee: null, revision: null, creeLe: "2026-12-01T14:22:00.000Z", signeLe: null,
});

function poste(o: Partial<ItemRow>): ItemRow {
  return {
    id: "poste", kind: "OTHER", voie: null, principal: false, conformiteRequise: false, agence: null, label: "Poste", notes: null, supplier: null,
    amountEstimated: null, amountGranted: null, addedAfterDecision: false, promoMaterialId: null, promoMaterial: null,
    expenseOrderId: null, expenseOrder: null, status: "DRAFT", budgetKind: "INCLUDED", decisionNote: null, decidedAt: null,
    budgetCategoryId: null, budgetCategoryLabel: null, demandes: [], travauxBc: [], bcEtablis: [], refusAnnulationBc: null,
    documentCount: 0, demandesDevis: [], orderStage: "NONE", orderNote: null, orderDecisionNote: null, decisions: [], decisionsTotal: 0,
    lignesStock: [], repartitionId: null, reservation: null, voyageurs: [], hebergements: [], priseEnChargeIndirecte: false,
    nomsSuggeres: [], opsDecidedAt: null, opsDecisionNote: null, pieces: { devis: [], bc: null, bcs: [], factures: [] },
    demandeBC: null, devisLignes: [], ...o,
  };
}

function parAgence(faits: Partial<FaitsAgence>, assistanteId: string | null = RADIA): AgenceVue {
  return {
    faits: {
      prospectionDemandee: true, devisTransmis: false, agenceRetenue: false, brouillonBc: false, bcSoumis: false, signatureMarketing: false,
      bcEnvoye: false, conformiteRequise: true, conformite: null, receptionFaite: false, assistante: "Radia Kebir", ...faits,
    },
    assistanteId, cahierDesCharges: "3 000 tirés à part FR/AR.", agenceDevisId: null, agenceNom: null, conformiteNote: null, receptionNote: null,
    receptionReserve: false, bcId: null, signatures: [], bat: null,
  };
}

/** OD-2026-058 avant sa demande : l'abonnement payé en direct, accordé à 285 600 DZD, budget choisi, pro forma sur le poste. */
const abonnement = poste({
  id: "cmx4qyble093lnrva2jige0xa", label: "Abonnement institutionnel 2027 — Revue Maghrébine d'Hépatologie", kind: "OTHER", voie: "DIRECT",
  status: "APPROVED", amountGranted: 285_600, budgetCategoryId: "budget-autres", supplier: "Éditions Médicales du Maghreb",
  pieces: { devis: [piece({ id: "proforma", titre: "Facture pro forma", montant: 285_600 })], bc: null, bcs: [], factures: [] },
});

/** Les tirés à part : agence retenue, BC généré du devis — chez l'assistante pour finalisation (AU13). */
const tiresAPart = poste({
  id: "cmx4s4s1900klcgwnwqhvuo6j", label: "Tirés à part ALGÉ-HEP — 3 000 exemplaires FR/AR", kind: "PRINTING", voie: "AGENCE",
  status: "APPROVED", amountGranted: 1_172_150, budgetCategoryId: "budget-autres", orderStage: "NONE",
  agence: parAgence({ devisTransmis: true, agenceRetenue: true, brouillonBc: true }),
});

describe("AUT-2026-002 — l'abonnement payé en direct : le geste de la Direction Marketing", () => {
  it("à la Direction Marketing : « Joindre la proforma et demander le paiement — chez vous », et la carte « À vous »", () => {
    const d = droits(ASSIA, { marketing: true });
    expect(ouEnEstLePoste(abonnement, d)).toMatchObject({ phrase: "Joindre la proforma et demander le paiement — chez vous", aVous: true });
    expect(posteQuiVousAttend([abonnement], d)).toEqual({ id: abonnement.id, titre: abonnement.label, geste: "Joindre la proforma et demander le paiement" });
  });

  it("à l'assistante de direction, malgré toutes ses clés Ad & Pro : ni « chez vous », ni carte « À vous » pour ce geste", () => {
    const d = droits(RADIA);
    expect(d).toMatchObject({ canEdit: false, canAllocate: false });
    const ligne = ouEnEstLePoste(abonnement, d);
    expect(ligne.aVous).toBe(false);
    expect(ligne.phrase).not.toMatch(/chez vous/);
    expect(posteQuiVousAttend([abonnement], d)).toBeNull();
  });

  it("ce que la recette a vu : lue sur la seule console, la clé lui disait « chez vous »", () => {
    expect(ouEnEstLePoste(abonnement, droits(RADIA, { cles: "console" }))).toMatchObject({ aVous: true, geste: "Joindre la proforma et demander le paiement" });
  });

  it("sa carte « À vous » porte SON geste — finaliser le BC des tirés à part —, plus celui de l'abonnement listé avant", () => {
    expect(posteQuiVousAttend([abonnement, tiresAPart], droits(RADIA))).toEqual({ id: tiresAPart.id, titre: tiresAPart.label, geste: "Finaliser le bon de commande" });
    // La règle d'avant mettait l'abonnement devant : la carte proposait le paiement de la Direction Marketing.
    expect(posteQuiVousAttend([abonnement, tiresAPart], droits(RADIA, { cles: "console" }))?.id).toBe(abonnement.id);
  });
});

describe("les gestes de l'assistante de direction disent toujours « chez vous » — à elle seule", () => {
  const prospection = poste({ id: "prospection", label: "Kakémonos", kind: "PRINTING", voie: "AGENCE", status: "PENDING", agence: parAgence({}) });
  const aCorriger = poste({
    id: "a-corriger", label: "Stand 9 m²", kind: "STAND", voie: "AGENCE", status: "APPROVED", amountGranted: 450_000, budgetCategoryId: "b",
    orderStage: "DIRECTION_OK", agence: parAgence({ devisTransmis: true, agenceRetenue: true, brouillonBc: true, bcSoumis: true, signatureMarketing: true }),
    pieces: { devis: [], bc: bc("A_CORRIGER"), bcs: [bc("A_CORRIGER")], factures: [] },
  });

  it("la prospection qu'on lui a confiée : « Déposer les devis des agences — chez vous »", () => {
    expect(ouEnEstLePoste(prospection, droits(RADIA))).toMatchObject({ phrase: "Déposer les devis des agences — chez vous", aVous: true });
    expect(ouEnEstLePoste(prospection, droits(ASSIA, { marketing: true }))).toMatchObject({ phrase: "Prospection d'agences — chez Radia Kebir", aVous: false });
  });

  it("le BC d'agence généré : « Finaliser le bon de commande — chez vous »", () => {
    expect(ouEnEstLePoste(tiresAPart, droits(RADIA))).toMatchObject({ phrase: "Finaliser le bon de commande — chez vous", aVous: true });
    expect(ouEnEstLePoste(tiresAPart, droits(ASSIA, { marketing: true })).aVous).toBe(false);
  });

  it("le BC renvoyé par les Finances : « Corriger le bon de commande renvoyé — chez vous »", () => {
    expect(ouEnEstLePoste(aCorriger, droits(RADIA))).toMatchObject({ phrase: "Corriger le bon de commande renvoyé — chez vous", aVous: true });
    expect(posteQuiVousAttend([abonnement, aCorriger], droits(RADIA))?.geste).toBe("Corriger le bon de commande renvoyé");
  });

  it("la prospection confiée à une AUTRE assistante n'est pas « chez vous »", () => {
    const autre = poste({ ...prospection, agence: parAgence({ assistante: "Donna Haddad" }, "une-autre-assistante") });
    expect(ouEnEstLePoste(autre, droits(RADIA))).toMatchObject({ phrase: "Prospection d'agences — chez Donna Haddad", aVous: false });
  });
});

describe("les autres gestes du demandeur et de l'arbitre : à qui les tient, plus à l'assistante par ses clés", () => {
  const brouillon = poste({ id: "brouillon", label: "Traiteur", kind: "CATERING", status: "DRAFT" });
  const stock = poste({ id: "stock", label: "Kakémonos du magasin", kind: "STOCK_MATERIAL", status: "PENDING" });
  const bcADemander = poste({ id: "bc", label: "Salle", kind: "VENUE", status: "APPROVED", amountGranted: 120_000, budgetCategoryId: "b" });

  it("soumettre un poste : au National Sales qui l'a ajouté — plus à l'assistante", () => {
    expect(ouEnEstLePoste(brouillon, droits("BRAHIM"))).toMatchObject({ geste: "Soumettre pour validation", aVous: true });
    expect(ouEnEstLePoste(brouillon, droits(RADIA)).aVous).toBe(false);
    expect(ouEnEstLePoste(brouillon, droits(RADIA, { cles: "console" })).aVous).toBe(true);
  });

  it("décider un poste « Matériel du stock » : à la Direction — plus à l'assistante par sa clé « valider »", () => {
    expect(ouEnEstLePoste(stock, droits("YACINE"))).toMatchObject({ geste: "Décider de ce poste", aVous: true });
    expect(ouEnEstLePoste(stock, droits(RADIA))).toMatchObject({ phrase: "En attente de la décision de la Direction.", aVous: false });
    expect(ouEnEstLePoste(stock, droits(RADIA, { cles: "console" })).aVous).toBe(true);
  });

  it("demander l'émission du BC : au demandeur — l'assistante est celle qui l'établit, pas celle qui le demande", () => {
    expect(ouEnEstLePoste(bcADemander, droits("BRAHIM"))).toMatchObject({ geste: "Demander l'émission du BC", aVous: true });
    expect(ouEnEstLePoste(bcADemander, droits(RADIA)).aVous).toBe(false);
  });

  it("rien n'attend l'assistante sur ces postes : pas de carte « À vous »", () => {
    expect(posteQuiVousAttend([abonnement, brouillon, stock, bcADemander], droits(RADIA))).toBeNull();
  });
});

describe("SUR SA PROPRE DEMANDE, l'assistante est la demandeuse : les gestes du demandeur sont « chez vous » (recette 03/12/2026, suite)", () => {
  it("le paiement direct d'un poste de la demande qu'elle a déposée : « Joindre la proforma et demander le paiement — chez vous »", () => {
    expect(ouEnEstLePoste(abonnement, droits(RADIA, { demandeur: true }))).toMatchObject({ phrase: "Joindre la proforma et demander le paiement — chez vous", aVous: true });
    expect(posteQuiVousAttend([abonnement], droits(RADIA, { demandeur: true }))?.geste).toBe("Joindre la proforma et demander le paiement");
  });

  it("soumettre son poste, en demander le BC : à elle, sur sa demande", () => {
    const brouillon = poste({ id: "brouillon", label: "Traiteur", kind: "CATERING", status: "DRAFT" });
    const bcADemander = poste({ id: "bc", label: "Salle", kind: "VENUE", status: "APPROVED", amountGranted: 120_000, budgetCategoryId: "b" });
    expect(ouEnEstLePoste(brouillon, droits(RADIA, { demandeur: true }))).toMatchObject({ geste: "Soumettre pour validation", aVous: true });
    expect(ouEnEstLePoste(bcADemander, droits(RADIA, { demandeur: true }))).toMatchObject({ geste: "Demander l'émission du BC", aVous: true });
  });
});

describe("la porte du DG d'une demande MIXTE (recette 06/12/2026, R10)", () => {
  type P = Pick<ItemRow, "voie" | "kind" | "status">;
  const agence: P = { voie: "AGENCE", kind: "STAND" as ItemRow["kind"], status: "APPROVED" as ItemRow["status"] };
  const direct: P = { voie: "DIRECT" as ItemRow["voie"], kind: "OTHER" as ItemRow["kind"], status: "APPROVED" as ItemRow["status"] };
  it("le stand par une agence + l'association versée directement : mixte — ni « tout bloqué », ni « pour information »", () => {
    expect(porteMixte([agence, agence, direct])).toBe(true);
    expect(porteSignalSeule([agence, agence, direct])).toBe(false);
  });
  it("tout par une agence : signal seul, pas mixte ; rien par une agence : la porte d'avant", () => {
    expect(porteMixte([agence, agence])).toBe(false);
    expect(porteSignalSeule([agence, agence])).toBe(true);
    expect(porteMixte([direct])).toBe(false);
    // Un poste direct REFUSÉ ne compte plus : la demande redevient « tout par une agence ».
    expect(porteMixte([agence, { ...direct, status: "REJECTED" as ItemRow["status"] }])).toBe(false);
  });
});
