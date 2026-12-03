import { describe, expect, it } from "vitest";
import { reserveDeLAiguillage, type PorteBC } from "@/lib/bons-de-commande/regle";
import { phraseBrouillonBcEnregistre, suiteDeLaMarcheDuBC } from "./phrases-bc-poste";

/**
 * LES PHRASES DU BC D'UN POSTE — recette du 01/12/2026 : « Sous le seuil… » dit deux fois, et un brouillon d'agence
 * renvoyé vers un bouton qui n'existe pas dans son circuit.
 */

const compter = (texte: string, motif: string) => texte.split(motif).length - 1;

describe("suiteDeLaMarcheDuBC — « Sous le seuil de validation… » une seule fois", () => {
  // La réserve RÉELLE d'un BC de poste émis sous le seuil : porte du poste posée sans centre, BC à signer.
  const porteSousLeSeuil: PorteBC = { centre: "AD_PRO", etat: "VALIDE", source: "POSTE", sansCentre: true };
  const reserve = reserveDeLAiguillage({ porte: porteSousLeSeuil, etape: "A_SIGNER", seuil: 500_000 });

  it("le BC émis le dit déjà : la marche du poste ne le répète pas", () => {
    expect(reserve).toMatch(/^Sous le seuil de validation des bons de commande/);
    const message = `1 bon de commande généré : 062/DG/2026 — 120 000,00 DZD TTC. ${reserve}${suiteDeLaMarcheDuBC({ sousLeSeuil: true, seuilBC: 500_000 }, [reserve])}`;
    expect(compter(message, "Sous le seuil de validation")).toBe(1);
    expect(message, "la réserve gardée dit aussi d'attendre la signature des Finances").toMatch(/signature des Finances/);
  });

  it("aucun BC ne le dit (réserve absente) : la marche le dit, une fois", () => {
    const suite = suiteDeLaMarcheDuBC({ sousLeSeuil: true, seuilBC: 500_000 }, [null]);
    expect(compter(suite, "Sous le seuil de validation")).toBe(1);
    expect(suite).toMatch(/500.000 DZD/);
  });

  it("au-dessus du seuil, rien ne change : le centre Ad & Pro les vise avec le poste", () => {
    expect(suiteDeLaMarcheDuBC({ sousLeSeuil: false, seuilBC: 500_000 }, [reserve])).toBe(" Le centre de validation Ad & Pro les vise avec le poste.");
  });

  it("sans marche prise (BC régénéré), rien n'est ajouté", () => {
    expect(suiteDeLaMarcheDuBC(null, [reserve])).toBe("");
  });
});

describe("phraseBrouillonBcEnregistre — le geste suivant selon le circuit du BC", () => {
  it("circuit direct : la phrase d'avant, inchangée", () => {
    expect(phraseBrouillonBcEnregistre({ voie: null, soumis: false })).toBe("Brouillon enregistré : relisez l'aperçu, puis « Valider et envoyer aux Finances ».");
    expect(phraseBrouillonBcEnregistre({ voie: "DIRECT", soumis: false })).toBe("Brouillon enregistré : relisez l'aperçu, puis « Valider et envoyer aux Finances ».");
  });

  it("parcours agence, pas encore soumis : « Soumettre à la Direction Marketing », jamais « Valider et envoyer aux Finances »", () => {
    const p = phraseBrouillonBcEnregistre({ voie: "AGENCE", soumis: false });
    expect(p).toMatch(/« Soumettre à la Direction Marketing » sur la carte du poste/);
    expect(p).toMatch(/le valide, le signe et le cachette/);
    expect(p).not.toMatch(/Valider et envoyer aux Finances/);
  });

  it("parcours agence, déjà soumis : le geste suivant est à la Direction Marketing", () => {
    const p = phraseBrouillonBcEnregistre({ voie: "AGENCE", soumis: true });
    expect(p).toMatch(/déjà soumis à la Direction Marketing/);
    expect(p).not.toMatch(/Valider et envoyer aux Finances|« Soumettre/);
  });
});
