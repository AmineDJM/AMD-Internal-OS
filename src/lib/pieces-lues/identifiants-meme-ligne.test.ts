import { describe, expect, it } from "vitest";
import { identiteEmetteurDuTexte, fusionnerIdentite, IDENTITE_VIDE } from "./emetteur";
import { emetteurEtDestinataire } from "./emetteur-destinataire";
import { identiteLocaleDuDevis } from "./fournisseur";

/**
 * RECETTE 01/12/2026 — le devis d'El Djazair Print (AU-9) imprimait « RC 16/00-TEST-4471 · NIF 0016TEST44710 » : tout finissait
 * dans le RC du bon de commande 062/DG/2026, le NIF restait vide. Les en-têtes ci-dessous sont ceux des PDF de la recette, tels
 * que leur texte se lit (ligne à part, ou collée à l'adresse et à l'e-mail). La règle pure : `annuaires/identifiants-tiers`.
 */
const EL_DJAZAIR = "El Djazair Print SARL\nZone industrielle Oued Smar, Alger\nRC 16/00-TEST-4471 · NIF 0016TEST44710\ndevis@eldjazair-print.test\n\nDEVIS";
const EL_DJAZAIR_COLLE = "El Djazair Print SARL\nZone industrielle Oued Smar, Alger RC 16/00-TEST-4471 · NIF 0016TEST44710 devis@eldjazair-print.test\n\nDEVIS";
const TASSILI = "Imprimerie Tassili Graphic SARL\nZone d'activité Ben Boulaïd, lot 14 — Blida\nTél. 025 40 12 34 · devis@tassili-graphic.test\nNIF 000916019876543 · RC 09/00-0123456 B 16\n\nDEVIS";
/** Un pied de page complet, identifiants VALIDES, sur une seule ligne. */
const PIED = "INSIGNE SARL\nRC 16/00-0987654 B 12 · NIF 001216098700412 · NIS 001216010203040 · AI 16015432101\n";
const GROUPE = [{ id: "adv", noms: ["Adventum Pharma"], nifs: [], rcs: [] }];

describe("la lecture du papier : RC, NIF, NIS et AI d'une même ligne ne se mélangent plus", () => {
  it("le devis d'El Djazair Print : le RC s'arrête au NIF — et le NIF de test, qui n'a pas 15 chiffres, n'est pas un NIF", () => {
    for (const texte of [EL_DJAZAIR, EL_DJAZAIR_COLLE]) {
      expect(emetteurEtDestinataire({ texte, nomFichier: "AU-9-devis-1-El-Djazair-Print.pdf", groupe: GROUPE }).emetteur).toMatchObject({ rc: "16/00-TEST-4471", nif: null });
      const { identite } = identiteLocaleDuDevis(texte, "AU-9-devis-1-El-Djazair-Print.pdf", { societes: GROUPE });
      expect(identite).toMatchObject({ rc: "16/00-TEST-4471", nif: null, email: "devis@eldjazair-print.test" });
    }
    expect(identiteLocaleDuDevis(EL_DJAZAIR, "AU-9-devis-1-El-Djazair-Print.pdf", { societes: GROUPE }).identite.nom).toBe("El Djazair Print SARL");
    expect(identiteEmetteurDuTexte(EL_DJAZAIR)).toMatchObject({ rc: "16/00-TEST-4471", nif: null });
  });

  it("deux identifiants valides sur une ligne : chacun à sa place, dans les deux ordres", () => {
    expect(identiteEmetteurDuTexte(TASSILI)).toMatchObject({ nif: "000916019876543", rc: "09/00-0123456 B 16", telephone: "025 40 12 34" });
    expect(identiteEmetteurDuTexte(PIED)).toMatchObject({ rc: "16/00-0987654 B 12", nif: "001216098700412" });
    const e = emetteurEtDestinataire({ texte: PIED, nomFichier: "devis.pdf", groupe: GROUPE }).emetteur;
    expect(e).toMatchObject({ rc: "16/00-0987654 B 12", nif: "001216098700412", nis: "001216010203040", ai: "16015432101" });
  });

  it("une étiquette seule garde sa valeur sur la ligne suivante, coupée elle aussi", () => {
    expect(identiteEmetteurDuTexte("RC :\n16/00-0987654 B 12 · NIF 001216098700412\n")).toMatchObject({ rc: "16/00-0987654 B 12", nif: "001216098700412" });
  });

  it("le modèle qui rend « RC … · NIF … » d'un tenant est séparé lui aussi", () => {
    const f = fusionnerIdentite(IDENTITE_VIDE, { nom: "INSIGNE", rc: "16/00-0987654 B 12 · NIF 001216098700412" });
    expect(f).toMatchObject({ rc: "16/00-0987654 B 12", nif: "001216098700412" });
  });
});
