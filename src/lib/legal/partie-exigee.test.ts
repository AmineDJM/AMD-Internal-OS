import { describe, expect, it } from "vitest";
import { LIBELLE_DOCUMENT_INTERNE, peutEtreInterne, refusSansPartie } from "./partie-exigee";

/**
 * LA PARTIE D'UNE PIÈCE LEGAL — la règle pure (recette du 10/12/2026, « Demande RH » : une pièce propre à la société
 * ne trouvait pas de partie à choisir, et ne s'enregistrait pas).
 */
describe("refusSansPartie — exigée, sauf devis, héritage et document interne", () => {
  it("une partie choisie : rien à redire, quelle que soit la case", () => {
    expect(refusSansPartie({ kind: "CONTRACT", parties: 1 })).toBeNull();
    expect(refusSansPartie({ kind: "INVOICE", parties: 2, documentInterne: true })).toBeNull();
  });

  it("le devis (§118.175) et la pièce d'avant l'annuaire (héritage) s'enregistrent sans partie", () => {
    expect(refusSansPartie({ kind: "QUOTE", parties: 0 })).toBeNull();
    expect(refusSansPartie({ kind: "CONTRACT", parties: 0, heritage: true })).toBeNull();
  });

  it("LE DOCUMENT INTERNE : la case cochée suffit — document RH (« Autre »), contrat, procès-verbal, statuts", () => {
    for (const kind of ["OTHER", "CONTRACT", "MINUTES", "STATUTES", "AGREEMENT"]) {
      expect(refusSansPartie({ kind, parties: 0, documentInterne: true }), kind).toBeNull();
    }
  });

  it("le bon de commande et la facture gardent leur partie, même la case cochée — et le refus dit pourquoi", () => {
    expect(peutEtreInterne("PURCHASE_ORDER")).toBe(false);
    expect(peutEtreInterne("INVOICE")).toBe(false);
    expect(refusSansPartie({ kind: "PURCHASE_ORDER", parties: 0, documentInterne: true })).toMatch(/^Un bon de commande ne peut pas être un document interne/);
    expect(refusSansPartie({ kind: "INVOICE", parties: 0, documentInterne: true })).toMatch(/^Une facture ne peut pas être un document interne/);
  });

  it("la case offerte mais décochée : le refus nomme la case — c'est le remède de qui n'a pas de partie", () => {
    const refus = refusSansPartie({ kind: "OTHER", parties: 0, documentInterne: false });
    expect(refus).toMatch(/^Choisissez au moins une partie/);
    expect(refus).toContain(`Cochez « ${LIBELLE_DOCUMENT_INTERNE} »`);
    // Pas sur une facture : la case ne la sauverait pas.
    expect(refusSansPartie({ kind: "INVOICE", parties: 0, documentInterne: false })).not.toContain("Cochez");
  });

  it("un formulaire SANS la case (« Pièces liées » d'une fiche) : la phrase d'avant, sans nommer une case absente", () => {
    const refus = refusSansPartie({ kind: "CONTRACT", parties: 0 });
    expect(refus).toBe("Choisissez au moins une partie dans l'annuaire de l'entreprise (« Créer un contact » l'y ajoute si elle en est absente).");
  });
});
