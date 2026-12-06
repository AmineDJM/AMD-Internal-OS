import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  aTenterApres, auteursDeLaDemande, curseurDe, derivesAPurger, gesteDeRecette, gestesADefaire, naissanceDeRecette, REFUS_PURGE_RESERVEE,
  REFUS_PURGE_SOUS_VUE, refusPurgeDeRecette, type CompteLu, type CreationLue, type GesteLu,
} from "./recette-a-defaire";

/** Défaire une recette (Direction, 06/12/2026) — ce qui se défait, de qui, dans quel ordre, et ce qui ne se défait jamais. */

let n = 0;
const geste = (libelle: string, minutes: number, ecritures: GesteLu["ecritures"], auteurId?: string): GesteLu => ({
  id: `g${String(++n).padStart(3, "0")}`, libelle, creeLe: new Date(Date.UTC(2026, 11, 6, 0, minutes)), ecritures, auteurId,
});
const cree = (modele: string, id: string) => ({ modele, enregistrementId: id, operation: "CREATE" });
const maj = (modele: string, id: string) => ({ modele, enregistrementId: id, operation: "UPDATE" });

const moi: CompteLu = { id: "sa-moi", name: "Djalil", role: "SUPER_ADMIN" };
const amine: CompteLu = { id: "sa-amine", name: "Amine Djouamai", role: "SUPER_ADMIN" };
const leila: CompteLu = { id: "u-leila", name: "Leila", role: "MEDICAL_DELEGATE" };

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

  it("les index dérivés à retirer d'abord : ceux des fichiers du Drive et des pièces NÉS du geste, jamais d'autres", () => {
    const g = geste("Action sur /api/documents/upload — en tant que Alla", 50, [
      cree("DriveNode", "n1"), cree("DriveNode", "n1"), cree("Piece", "p1"), cree("BibliothequeFiche", "p2"), maj("Piece", "p-ancienne"),
    ]);
    expect(derivesAPurger(g)).toEqual({ noeuds: ["n1"], pieces: ["p1", "p2"] });
    const src = readFileSync("src/lib/actions/impersonation-actions.ts", "utf8");
    expect(src).toMatch(/driveTextIndex\.deleteMany\(\{ where: \{ nodeId: \{ in: noeuds \} \} \}\)/);
    expect(src).toMatch(/bibliothequeFiche\.deleteMany\(\{ where: \{ pieceId: \{ in: pieces \} \} \}\)/);
  });
});

describe("défaire la recette — de QUI : vous par défaut, un autre Super Admin sur choix explicite, jamais une personne ordinaire", () => {
  it("sans auteur demandé, c'est le Super Admin connecté — rien ne change pour lui", () => {
    expect(auteursDeLaDemande(moi, [], [])).toEqual({ auteurs: [moi] });
    expect(auteursDeLaDemande(moi, ["  ", ""], [])).toEqual({ auteurs: [moi] });
  });

  it("un compte qui n'est PAS Super Admin est refusé, en le disant — et toute la demande avec lui", () => {
    const r = auteursDeLaDemande(moi, [leila.id], [leila]);
    expect(r).toEqual({ error: "Leila n'est pas Super Admin : seuls les gestes de recette d'un Super Admin se défont d'ici." });
    expect("error" in auteursDeLaDemande(moi, [amine.id, leila.id], [amine, leila]), "un intrus refuse tout").toBe(true);
    expect(auteursDeLaDemande(moi, ["inconnu"], [])).toEqual({ error: "Ce compte est introuvable : rechargez la page, puis relancez." });
  });

  it("un autre Super Admin, choisi : ses gestes ; les deux comptes ensemble : les deux, chacun une fois", () => {
    expect(auteursDeLaDemande(moi, [amine.id], [amine])).toEqual({ auteurs: [amine] });
    expect(auteursDeLaDemande(moi, [moi.id, amine.id, amine.id], [amine])).toEqual({ auteurs: [moi, amine] });
  });

  it("un appelant qui n'est pas Super Admin n'obtient rien, pas même les siens", () => {
    expect(auteursDeLaDemande(leila, [], [])).toEqual({ error: "Réservé au Super Admin." });
  });

  it("l'action vérifie l'auteur AVANT de lire le journal, et le journal se lit pour CET auteur-là", () => {
    const action = readFileSync("src/lib/actions/impersonation-actions.ts", "utf8");
    const choix = action.indexOf("auteursDeLaDemande({ id: r.u.id, name: r.u.name, role: r.u.role }, demandes, comptes)");
    const lecture = action.indexOf("gestesDeRecette(choix.auteurs.map((a) => a.id))");
    expect(action).toMatch(/const demandes = formData\.getAll\("auteurId"\)/);
    expect(choix, "la demande passe par la vérification").toBeGreaterThan(0);
    expect(lecture, "le journal se lit APRÈS, pour les auteurs vérifiés seulement").toBeGreaterThan(choix);
    expect(action).toMatch(/if \("error" in choix\) return \{ ok: false, error: choix\.error \}/);
    const journal = readFileSync("src/lib/effets/agir-comme-liste.ts", "utf8");
    expect(journal).toMatch(/lireGestes\(\{ parVueExacteId: auteurId \}, auteurId\)/);
    expect(journal).toMatch(/lireGestes\(\{ principalId: auteurId, parVueExacteId: null, creeLe: \{ gte: debut \} \}, auteurId\)/);
  });
});

describe("défaire la recette — DEUX comptes ensemble : un seul passage, du plus récent au plus ancien", () => {
  // La recette jouée à deux : le premier crée un ordre en « Agir comme », le second l'autorise de son compte, puis le premier
  // le complète — l'ordre de passage doit entrelacer les deux comptes.
  const creation = geste("Action sur /demandes — en tant que Leila", 100, [cree("ExpenseOrder", "od9")], moi.id);
  const autorisation = geste("Décider d'un paiement au centre", 110, [maj("ExpenseOrder", "od9")], amine.id);
  const complement = geste("Action sur /demandes/[id] — en tant que Leila", 120, [maj("ExpenseOrder", "od9"), cree("Comment", "c1")], moi.id);
  const ailleurs = geste("Action sur /events — en tant que Karim", 105, [cree("AdProItem", "ev1")], amine.id);

  it("entrelacés, les gestes des deux comptes passent du plus récent au plus ancien", () => {
    const liste = gestesADefaire([creation, complement, ailleurs], [autorisation]);
    expect(liste.map((g) => g.id)).toEqual([complement.id, autorisation.id, ailleurs.id, creation.id]);
  });

  it("ensemble, le geste du compte de l'un sur une fiche née de l'autre est de la recette ; seul, il n'en est pas", () => {
    expect(gestesADefaire([ailleurs], [autorisation]).map((g) => g.id), "Amine seul : l'ordre n'est pas né de SA recette").toEqual([ailleurs.id]);
    expect(gestesADefaire([creation, complement, ailleurs], [autorisation]).map((g) => g.id)).toContain(autorisation.id);
  });
});

describe("défaire la recette — les tranches de 45 s avancent dans le passage, elles ne recommencent pas", () => {
  const a = geste("A", 200, [cree("Task", "t1")]);
  const b = geste("B", 190, [cree("Task", "t2")]);
  const c1 = geste("C1", 180, [cree("Task", "t3")]);
  const c2 = geste("C2", 180, [cree("Task", "t4")]);
  const liste = gestesADefaire([a, b, c1, c2], []);

  it("même instant : l'identifiant départage, toujours de la même façon", () => {
    expect(liste.map((g) => g.libelle)).toEqual(["A", "B", "C2", "C1"]);
  });

  it("la tranche suivante reprend APRÈS le dernier geste tenté — un geste refusé n'est pas retenté dans le même passage", () => {
    expect(aTenterApres(liste, null).map((g) => g.libelle)).toEqual(["A", "B", "C2", "C1"]);
    expect(aTenterApres(liste, curseurDe(b)).map((g) => g.libelle)).toEqual(["C2", "C1"]);
    expect(aTenterApres(liste, curseurDe(c2)).map((g) => g.libelle), "même instant : après lui seulement").toEqual(["C1"]);
    expect(aTenterApres(liste, curseurDe(c1))).toEqual([]);
    // A défait entre-temps (il a quitté la liste), B refusé (il y reste) : la reprise ne revoit ni l'un ni l'autre.
    expect(aTenterApres(liste.filter((g) => g !== a), curseurDe(b)).map((g) => g.libelle)).toEqual(["C2", "C1"]);
  });

  it("un curseur illisible ne saute rien : le passage reprend du début", () => {
    expect(aTenterApres(liste, "n'importe quoi")).toHaveLength(4);
    expect(aTenterApres(liste, "|g1")).toHaveLength(4);
  });
});

describe("purge de recette — née de la recette, et elle seule ; le Super Admin réel, hors de toute vue", () => {
  const creation = (gesteId: string, minutes: number, parVueExacteId: string | null): CreationLue => ({
    gesteId, creeLe: new Date(Date.UTC(2026, 11, 1, 9, minutes)), principalId: "u-leila", parVueExacteId,
  });

  it("créée par un geste « Agir comme » : née de la recette, avec ce geste ; jamais créée au journal : non", () => {
    expect(naissanceDeRecette([creation("g1", 0, "sa-moi")])).toMatchObject({ gesteId: "g1", parVueExacteId: "sa-moi", principalId: "u-leila" });
    expect(naissanceDeRecette([])).toBeNull();
  });

  it("créée par un geste ordinaire : jamais, même si elle porte les mêmes faits", () => {
    expect(naissanceDeRecette([creation("g1", 0, null)])).toBeNull();
  });

  it("née normalement puis RE-créée sous « Agir comme » (restaurée pendant la recette) : ce n'est pas la recette qui l'a fait naître", () => {
    expect(naissanceDeRecette([creation("g2", 30, "sa-moi"), creation("g1", 0, null)])).toBeNull();
    // L'inverse : née de la recette, recréée ensuite par un geste ordinaire — elle reste née de la recette.
    expect(naissanceDeRecette([creation("g2", 30, null), creation("g1", 0, "sa-amine")])?.parVueExacteId).toBe("sa-amine");
    // Même instant : l'identifiant du geste départage, toujours de la même façon.
    expect(naissanceDeRecette([creation("gb", 0, null), creation("ga", 0, "sa-moi")])?.gesteId).toBe("ga");
  });

  it("refusée à qui n'est pas Super Admin, et au Super Admin dans une vue ou dans la peau d'une personne", () => {
    expect(refusPurgeDeRecette({ role: "SUPER_ADMIN" })).toBeNull();
    expect(refusPurgeDeRecette(null)).toBe(REFUS_PURGE_RESERVEE);
    expect(refusPurgeDeRecette({ role: "DIRECTION" })).toBe(REFUS_PURGE_RESERVEE);
    expect(refusPurgeDeRecette({ role: "SUPER_ADMIN", visualise: { id: "u-leila", name: "Leila" } })).toBe(REFUS_PURGE_SOUS_VUE);
    // En « Agir comme », la personne de la requête est celle qu'on incarne — Super Admin ou non, le refus dit la vue.
    expect(refusPurgeDeRecette({ role: "MEDICAL_DELEGATE", impersonatedBy: { id: "sa-moi", name: "Djalil" } })).toBe(REFUS_PURGE_SOUS_VUE);
  });
});
