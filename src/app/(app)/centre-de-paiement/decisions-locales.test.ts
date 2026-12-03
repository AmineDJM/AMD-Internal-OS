import { describe, it, expect } from "vitest";
import { bandeauDeDecision, referenceDeLOrdre, repereFicheSuivante, statutAffiche, type DecisionsLocales } from "./decisions-locales";

/**
 * LA DÉCISION DU CENTRE SE VOIT AUSSITÔT, ET NE SE COMPTE QU'UNE FOIS (recette sponsoring, 23/11/2026).
 *
 * Le DG autorisait, la feuille se refermait, et la carte restait « En attente » avec son bouton
 * « Autoriser » jusqu'au rechargement : il recliquait. La carte montre désormais l'état confirmé
 * par le serveur — mais seulement tant que le serveur montre encore l'état d'avant : ses nouvelles
 * données arrivées, ce sont elles qui parlent.
 */

describe("statutAffiche — la carte", () => {
  const decisions: DecisionsLocales = { a: { depuis: "AWAITING", statut: "APPROVED", montant: 100_000 } };

  it("montre l'autorisation confirmée tant que le serveur montre encore « en attente »", () => {
    expect(statutAffiche("a", "AWAITING", decisions)).toBe("APPROVED");
  });

  it("rend la parole au serveur dès que ses nouvelles données sont là", () => {
    expect(statutAffiche("a", "APPROVED", decisions)).toBe("APPROVED");
    // Un autre état venu du serveur (corrigé ailleurs, rouvert) l'emporte sur la décision locale.
    expect(statutAffiche("a", "CHANGES_REQUESTED", decisions)).toBe("CHANGES_REQUESTED");
  });

  it("ne touche pas aux ordres sur lesquels on n'a rien décidé", () => {
    expect(statutAffiche("b", "AWAITING", decisions)).toBe("AWAITING");
  });
});

describe("la fiche suivante ne se confond pas avec l'ordre décidé (recette 01/12/2026)", () => {
  const od058 = { id: "o58", reference: "OD-2026-058 · AUT-2026-002", objet: "Stand — impression", beneficiaire: "EDP Print" };
  const od039 = { reference: "OD-2026-039 · SPO-2026-011", objet: "Salle de conférence" };

  it("la référence de l'ORDRE, sans celle de sa demande", () => {
    expect(referenceDeLOrdre(od058.reference)).toBe("OD-2026-058");
    expect(referenceDeLOrdre("OD-2026-001")).toBe("OD-2026-001");
  });

  it("le bandeau dit ce qui vient d'être décidé, en entier : référence, objet, montant, bénéficiaire", () => {
    const b = bandeauDeDecision("APPROVED", od058, "120 000,00 DZD");
    expect(b).toMatchObject({ id: "o58", reference: "OD-2026-058", statut: "APPROVED" });
    expect(b.texte).toBe("Autorisé : OD-2026-058 — Stand — impression, 120 000,00 DZD à EDP Print. Le paiement part chez les Finances (Banque & paiements).");
    expect(bandeauDeDecision("REFUSED", od058, "120 000,00 DZD").texte).toMatch(/^Refusé : OD-2026-058 — .* le demandeur est prévenu/i);
  });

  it("la fiche ouverte d'office dit qu'elle est une AUTRE que celle qu'on vient d'autoriser", () => {
    const b = bandeauDeDecision("APPROVED", od058, "120 000,00 DZD");
    expect(repereFicheSuivante(b, od039)).toBe("Fiche suivante : OD-2026-039 — Salle de conférence. Ce n'est pas OD-2026-058, que vous venez d'autoriser.");
    expect(repereFicheSuivante({ reference: "OD-2026-058", statut: "REFUSED" }, od039)).toMatch(/que vous venez de refuser\.$/);
  });
});
