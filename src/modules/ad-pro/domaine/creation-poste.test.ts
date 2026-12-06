import { describe, expect, it } from "vitest";
import { canSubmitItem, creationAValider, REFUS_CREATION_NON_VALIDEE } from "./postes";
import { faitsDuPoste, prochainPas, type FaitsPoste, type RegardPoste } from "./poste-etapes";

/**
 * LA CRÉATION D'UN POSTE ATTEND LA DIRECTION MARKETING (Direction, 06/12/2026) — « si quelqu'un crée un poste, il ne peut ni
 * le soumettre ni l'envoyer à l'assistante tant que la Direction Marketing ne l'a pas validé ».
 *
 * La règle est UNE (`creationAValider`) : la carte la lit pour ne rien proposer que l'action refuserait (§118.83), l'action
 * de soumission, la demande de devis et l'envoi des fiches la tiennent.
 */

const poste = (p: Partial<FaitsPoste> = {}): FaitsPoste => ({
  kind: "STAND", status: "DRAFT", amountEstimated: null, amountGranted: null,
  budgetCategoryId: null, orderStage: "NONE", expenseOrderId: null, expenseOrderStatus: null, lignesStock: 0, ...p,
});
const regard = (r: Partial<RegardPoste> = {}): RegardPoste => ({
  canEdit: false, canAllocate: false, canViserBC: false, canEmettre: false, fige: false, operationDecidee: true, ...r,
});
const DEMANDEUR = regard({ canEdit: true });
const MARKETING = regard({ canAllocate: true, validation: { operations: false, marketing: true } });

describe("la création d'un poste attend la Direction Marketing (06/12/2026)", () => {
  it("la règle : un BROUILLON dont la création est LUE et nulle — ni absente, ni validée, ni sortie du brouillon, ni du stock", () => {
    expect(creationAValider({ status: "DRAFT", kind: "STAND", creationValideeLe: null })).toBe(true);
    // Absente = non lue par l'appelant : on ne refuse pas ce qu'on n'a pas lu (l'action, elle, la lit toujours).
    expect(creationAValider({ status: "DRAFT", kind: "STAND" })).toBe(false);
    expect(creationAValider({ status: "DRAFT", kind: "STAND", creationValideeLe: new Date() })).toBe(false);
    expect(creationAValider({ status: "PENDING", kind: "STAND", creationValideeLe: null })).toBe(false);
    expect(creationAValider({ status: "REVISION", kind: "STAND", creationValideeLe: null })).toBe(false);
    expect(creationAValider({ status: "DRAFT", kind: "STOCK_MATERIAL", creationValideeLe: null }), "le stock n'engage pas d'argent").toBe(false);
  });

  it("l'action de soumission refuse le brouillon non validé, en nommant qui on attend — et laisse passer le validé", () => {
    const refus = canSubmitItem({ status: "DRAFT", kind: "STAND", creationValideeLe: null });
    expect(refus).toEqual({ ok: false, reason: REFUS_CREATION_NON_VALIDEE });
    expect(REFUS_CREATION_NON_VALIDEE).toMatch(/Direction Marketing/);
    expect(REFUS_CREATION_NON_VALIDEE).toMatch(/assistante/);
    expect(canSubmitItem({ status: "DRAFT", kind: "STAND", creationValideeLe: "2026-12-06T10:00:00.000Z" }).ok).toBe(true);
    expect(canSubmitItem({ status: "DRAFT", kind: "STAND" }).ok, "non lue : la règle d'avant").toBe(true);
  });

  it("la carte : le demandeur n'a plus « Soumettre » — il lit qu'on attend la Direction Marketing ; elle, valide", () => {
    const enAttente = poste({ creationValidee: false });
    const demandeur = prochainPas(enAttente, DEMANDEUR);
    expect(demandeur.geste, "ni « Soumettre » avant la validation").toBeNull();
    expect(demandeur.attente).toMatch(/la Direction Marketing valide la création de ce poste/);
    expect(demandeur.attente).toMatch(/assistante/);
    expect(prochainPas(enAttente, MARKETING).geste).toEqual({ cle: "VALIDER_CREATION", libelle: "Valider la création du poste" });
    // Sur SA propre demande aussi : seul l'accord du montant lui y est fermé.
    expect(prochainPas(enAttente, regard({ canAllocate: true, validation: { operations: false, marketing: false, marketingSurSaDemande: true } })).geste?.cle).toBe("VALIDER_CREATION");
    // Une demande figée (close, refusée) ne propose rien.
    expect(prochainPas(enAttente, regard({ ...MARKETING, fige: true })).geste).toBeNull();
    // Validée : le geste d'avant revient.
    expect(prochainPas(poste({ creationValidee: true }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
    // Non lue (une autre lecture de poste) : la règle d'avant — l'action garde la porte de toute façon.
    expect(prochainPas(poste(), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
  });

  it("le stock et le sponsoring indirect gardent leur geste — la règle ne les concerne pas", () => {
    expect(prochainPas(poste({ kind: "STOCK_MATERIAL", lignesStock: 2, creationValidee: false }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
    // Un sponsoring indirect se RÉPARTIT d'abord ; ce sont ses postes nés de la répartition qui attendront la validation.
    expect(prochainPas(poste({ kind: "INDIRECT_SUPPORT", creationValidee: false }), DEMANDEUR).geste?.cle).toBe("REPARTIR");
  });

  it("la lecture du poste porte la création validée jusqu'à la carte", () => {
    const base = {
      kind: "STAND" as const, status: "DRAFT" as const, amountEstimated: null, amountGranted: null, budgetCategoryId: null,
      orderStage: "NONE" as const, expenseOrderId: null, expenseOrder: null, lignesStock: [],
    };
    expect(faitsDuPoste({ ...base, creationValideeLe: null }).creationValidee).toBe(false);
    expect(faitsDuPoste({ ...base, creationValideeLe: "2026-12-06T10:00:00.000Z" }).creationValidee).toBe(true);
    expect(faitsDuPoste(base).creationValidee).toBeUndefined();
  });
});
