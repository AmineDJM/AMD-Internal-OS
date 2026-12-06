import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { gesteDeRecette, gestesADefaire, type GesteLu } from "./recette-a-defaire";

/** Défaire une recette (Direction, 06/12/2026) — ce qui se défait, et ce qui ne se défait jamais. */

let n = 0;
const geste = (libelle: string, minutes: number, ecritures: GesteLu["ecritures"]): GesteLu => ({
  id: `g${++n}`, libelle, creeLe: new Date(Date.UTC(2026, 11, 6, 0, minutes)), ecritures,
});
const cree = (modele: string, id: string) => ({ modele, enregistrementId: id, operation: "CREATE" });
const maj = (modele: string, id: string) => ({ modele, enregistrementId: id, operation: "UPDATE" });

describe("défaire la recette — les gestes de la recette, et eux seuls", () => {
  it("un geste métier en « Agir comme » se défait ; le travail de fond capté avant le n° 31 et les écritures du système, jamais", () => {
    expect(gesteDeRecette(geste("Action sur /events/[id] — en tant que Assia", 1, [cree("AdProItem", "p1")]))).toBe(true);
    expect(gesteDeRecette(geste("Envoi sur /api/messaging/sync — en tant que Radia", 2, [cree("Notification", "n1"), maj("KnowledgeEntity", "k1")]))).toBe(false);
    expect(gesteDeRecette(geste("Action sur /admin/users/[id] — en tant que Leila", 3, [maj("User", "u1"), maj("TacheDeFond", "t1")]))).toBe(false);
  });

  it("un geste de SON compte qui a touché une fiche née de la recette se défait avec elle ; celui qui touche aussi le réel, non", () => {
    const creation = geste("Action sur /demandes — en tant que Leila", 10, [cree("ExpenseOrder", "od1"), cree("PaymentRequest", "pr1")]);
    const autorisation = geste("Décider d'un paiement au centre", 20, [maj("ExpenseOrder", "od1"), cree("PaymentCentreMessage", "m1")]);
    const mixte = geste("Régler un ordre de dépense", 30, [maj("ExpenseOrder", "od1"), maj("ExpenseOrder", "od-reel")]);
    const etranger = geste("Décider d'un paiement au centre", 40, [maj("ExpenseOrder", "od-reel")]);
    const liste = gestesADefaire([creation], [autorisation, mixte, etranger]);
    expect(liste.map((g) => g.libelle)).toEqual(["Décider d'un paiement au centre", "Action sur /demandes — en tant que Leila"]);
    expect(liste[0]!.creeLe > liste[1]!.creeLe, "du plus récent au plus ancien").toBe(true);
  });

  it("l'action ne lit que les gestes du Super Admin CONNECTÉ — jamais ceux d'un autre", () => {
    const src = readFileSync("src/lib/actions/impersonation-actions.ts", "utf8");
    expect(src).toMatch(/lire\(\{ parVueExacteId: r\.u\.id \}\)/);
    expect(src).toMatch(/lire\(\{ principalId: r\.u\.id, parVueExacteId: null, creeLe: \{ gte: debut \} \}\)/);
  });
});
