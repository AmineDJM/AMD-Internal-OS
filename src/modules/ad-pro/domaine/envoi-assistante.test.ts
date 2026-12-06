import { describe, expect, it } from "vitest";
import { envoiALAssistante, PHRASE_ENVOI, type FaitsEnvoi } from "./envoi-assistante";

const base: FaitsEnvoi = {
  kind: "PRINTING", status: "DRAFT", voie: "AGENCE", creationValideeLe: null, prospectionDemandee: false, demandesOuvertes: [],
};

/**
 * ENVOYER LE POSTE À L'ASSISTANTE (Direction, 06/12/2026) — « tout poste ajouté par une autre personne qu'Assia attend la
 * prévalidation d'Assia ; ensuite, on peut l'envoyer à Radia ».
 */
describe("envoiALAssistante — ce que le créateur d'un poste peut envoyer à l'assistante", () => {
  it("rien ne part avant la validation de la création par la Direction Marketing", () => {
    expect(envoiALAssistante(base)).toEqual({ etat: "A_VALIDER" });
    expect(envoiALAssistante({ ...base, voie: "DIRECT" })).toEqual({ etat: "A_VALIDER" });
  });

  it("validé : un poste « par une agence » part en prospection, tout autre en demande de devis", () => {
    const valide = { ...base, creationValideeLe: "2026-12-06T10:00:00.000Z" };
    expect(envoiALAssistante(valide)).toEqual({ etat: "A_ENVOYER", geste: "PROSPECTION" });
    expect(envoiALAssistante({ ...valide, voie: "DIRECT" })).toEqual({ etat: "A_ENVOYER", geste: "DEVIS" });
    expect(envoiALAssistante({ ...valide, voie: null })).toEqual({ etat: "A_ENVOYER", geste: "DEVIS" });
  });

  it("déjà chez l'assistante : la prospection demandée, ou une demande de devis encore ouverte", () => {
    const valide = { ...base, creationValideeLe: "2026-12-06T10:00:00.000Z" };
    expect(envoiALAssistante({ ...valide, prospectionDemandee: true, status: "PENDING" })).toEqual({ etat: "ENVOYE" });
    expect(envoiALAssistante({ ...valide, voie: "DIRECT", demandesOuvertes: ["DEVIS"] })).toEqual({ etat: "ENVOYE" });
    // Une facture réclamée n'est pas une demande de devis : le devis reste à demander.
    expect(envoiALAssistante({ ...valide, voie: "DIRECT", demandesOuvertes: ["FACTURE"] })).toEqual({ etat: "A_ENVOYER", geste: "DEVIS" });
  });

  it("sans objet : le matériel du stock, et un poste déjà décidé", () => {
    expect(envoiALAssistante({ ...base, kind: "STOCK_MATERIAL" })).toEqual({ etat: "SANS_OBJET" });
    expect(envoiALAssistante({ ...base, status: "APPROVED", creationValideeLe: "2026-12-06T10:00:00.000Z" })).toEqual({ etat: "SANS_OBJET" });
    expect(envoiALAssistante({ ...base, status: "REJECTED" })).toEqual({ etat: "SANS_OBJET" });
  });

  it("un poste en révision ou soumis se prépare encore : la règle de la création ne s'applique qu'au brouillon", () => {
    expect(envoiALAssistante({ ...base, status: "REVISION", voie: "DIRECT" })).toEqual({ etat: "A_ENVOYER", geste: "DEVIS" });
    expect(envoiALAssistante({ ...base, status: "PENDING", voie: "AGENCE" })).toEqual({ etat: "A_ENVOYER", geste: "PROSPECTION" });
  });

  it("chaque état a sa phrase, sauf celui qui ne dit rien", () => {
    expect(PHRASE_ENVOI.A_VALIDER).toMatch(/Direction Marketing/);
    expect(PHRASE_ENVOI.A_ENVOYER).toMatch(/assistante/);
    expect(PHRASE_ENVOI.ENVOYE).toMatch(/assistante/);
    expect(PHRASE_ENVOI.SANS_OBJET).toBe("");
  });
});
