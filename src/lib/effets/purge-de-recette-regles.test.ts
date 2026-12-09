import { describe, expect, it } from "vitest";
import {
  aTenterApres, apresLeCurseur, curseurDe, curseurDePurge, issueDesDependants, MODELES_LAISSES, ordreDePurge, raisonDeLaisser, regrouper,
  type CibleDePurge,
} from "./recette-a-defaire";

/**
 * « PURGER TOUTE LA RECETTE » (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde rien ») — les
 * règles PURES : l'ordre de la purge, la reprise d'une vague, ce qui attend et ce qui garde, ce que la clôture laisse.
 */

const t = (minutes: number) => new Date(Date.UTC(2026, 11, 9, 8, minutes));
const cible = (modele: string, id: string, nature: CibleDePurge["nature"], minutes: number): CibleDePurge => ({ modele, id, nature, creeLe: t(minutes) });
const cles = (xs: readonly CibleDePurge[]) => xs.map((c) => `${c.nature}:${c.modele}:${c.id}`);

describe("l'ordre de la purge", () => {
  it("les traces d'abord (rectificatifs, notifications orphelines, écritures « à récupérer », corbeille), puis les fiches nées", () => {
    const ordre = ordreDePurge([
      cible("SponsoringRequest", "s1", "NEE", 1),
      cible("DeletedRecord", "d1", "CORBEILLE", 2),
      cible("FinanceTransaction", "f1", "COMPENSATION", 3),
      cible("Notification", "n1", "NOTIFICATION", 4),
      cible("Notification", "r1", "RECTIFICATIF", 5),
    ]);
    expect(cles(ordre)).toEqual([
      "RECTIFICATIF:Notification:r1", "NOTIFICATION:Notification:n1", "COMPENSATION:FinanceTransaction:f1",
      "CORBEILLE:DeletedRecord:d1", "NEE:SponsoringRequest:s1",
    ]);
  });

  it("les fiches nées, de la plus récente à la plus ancienne : l'enfant, créé après son parent, part avant lui", () => {
    const ordre = ordreDePurge([cible("SponsoringRequest", "parent", "NEE", 1), cible("LegalDocument", "enfant", "NEE", 9), cible("Comment", "milieu", "NEE", 5)]);
    expect(ordre.map((c) => c.id)).toEqual(["enfant", "milieu", "parent"]);
  });

  it("une ligne désignée deux fois (née ET orpheline) n'est tentée qu'une fois, à son rang le plus tôt", () => {
    const ordre = ordreDePurge([cible("Notification", "n1", "NEE", 3), cible("Notification", "n1", "NOTIFICATION", 3), cible("Notification", "n2", "NEE", 1)]);
    expect(cles(ordre)).toEqual(["NOTIFICATION:Notification:n1", "NEE:Notification:n2"]);
  });

  it("deux fiches du même instant se départagent par leur clé : l'ordre ne dépend pas de la lecture", () => {
    const a = ordreDePurge([cible("Notification", "b", "NEE", 2), cible("Notification", "a", "NEE", 2)]);
    const b = ordreDePurge([cible("Notification", "a", "NEE", 2), cible("Notification", "b", "NEE", 2)]);
    expect(a.map((c) => c.id)).toEqual(["a", "b"]);
    expect(b.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("la reprise d'une vague (curseur)", () => {
  const liste = ordreDePurge([
    cible("Notification", "r1", "RECTIFICATIF", 5),
    cible("SponsoringRequest", "s3", "NEE", 30),
    cible("SponsoringRequest", "s2", "NEE", 20),
    cible("SponsoringRequest", "s1", "NEE", 10),
  ]);

  it("la tranche suivante reprend APRÈS la dernière fiche tentée — gardées ou en attente, elles ne sont pas retentées", () => {
    expect(apresLeCurseur(liste, curseurDePurge(liste[1]!)).map((c) => c.id)).toEqual(["s2", "s1"]);
  });

  it("même quand la fiche du curseur est partie entre-temps (purgée), la reprise tient", () => {
    const sansS3 = liste.filter((c) => c.id !== "s3");
    expect(apresLeCurseur(sansS3, curseurDePurge(liste[1]!)).map((c) => c.id)).toEqual(["s2", "s1"]);
  });

  it("une trace apparue AVANT le curseur (une notification devenue orpheline) attend la vague suivante", () => {
    const avecOrpheline = ordreDePurge([...liste, cible("Notification", "n9", "NOTIFICATION", 40)]);
    expect(apresLeCurseur(avecOrpheline, curseurDePurge(liste[1]!)).map((c) => c.id)).toEqual(["s2", "s1"]);
  });

  it("sans curseur, ou un curseur illisible : depuis le début", () => {
    expect(apresLeCurseur(liste, null)).toHaveLength(4);
    expect(apresLeCurseur(liste, "n'importe quoi")).toHaveLength(4);
  });

  it("la clôture reprend de la même façon, et garde ce que portent ses gestes (travail de fond)", () => {
    const gestes = [
      { id: "g3", creeLe: t(30), libelle: "c", ecritures: [], travailDeFond: false },
      { id: "g2", creeLe: t(20), libelle: "b", ecritures: [], travailDeFond: true },
      { id: "g1", creeLe: t(10), libelle: "a", ecritures: [], travailDeFond: false },
    ];
    const reste = aTenterApres(gestes, curseurDe(gestes[0]!));
    expect(reste.map((g) => g.id)).toEqual(["g2", "g1"]);
    expect(reste[0]!.travailDeFond).toBe(true);
  });
});

describe("ce qui, dehors, renvoie à une cible", () => {
  it("une autre fiche de la recette : la cible ATTEND (la vague suivante la reprend) ; une fiche réelle : la cible est GARDÉE", () => {
    const r = issueDesDependants(
      [
        { cle: "LegalDocument:bc-test", quoi: "le BC de test y renvoie" },
        { cle: "ExpenseOrder:od-reel", quoi: "l'ordre réel y renvoie" },
        { cle: "ExpenseOrder:od-reel", quoi: "l'ordre réel y renvoie" },
      ],
      new Set(["LegalDocument:bc-test"]),
    );
    expect(r).toEqual({ attend: ["le BC de test y renvoie"], garde: ["l'ordre réel y renvoie"] });
  });
});

describe("ce que la clôture laisse tel quel", () => {
  const nees = new Set(["SponsoringRequest:s1"]);
  const ecriture = (modele: string | null, operation: string | null, enregistrementId: string | null) => ({ type: "ECRITURE", modele, operation, enregistrementId });

  it("le travail de fond capté sous « Agir comme », les écritures SQL, le système, les écritures en lot : laissés", () => {
    expect(raisonDeLaisser(ecriture("Conversation", "UPDATE", "c1"), { travailDeFond: true, nees })).toMatch(/travail de fond/);
    expect(raisonDeLaisser(ecriture("SerieReference", "SQL", null), { travailDeFond: false, nees })).toMatch(/SQL/);
    expect(raisonDeLaisser(ecriture("KnowledgeItem", "CREATE", "k1"), { travailDeFond: false, nees })).toMatch(/système/);
    expect(raisonDeLaisser(ecriture("Notification", "UPDATE", null), { travailDeFond: false, nees })).toMatch(/en lot/);
  });

  it("l'index de la bibliothèque se recalcule depuis sa pièce : jamais défait (il retirerait l'index d'une pièce réelle)", () => {
    expect(MODELES_LAISSES.has("BibliothequeFiche")).toBe(true);
    expect(MODELES_LAISSES.has("BibliothequePassage")).toBe(true);
    expect(raisonDeLaisser(ecriture("BibliothequeFiche", "CREATE", "p1"), { travailDeFond: false, nees })).toMatch(/système/);
  });

  it("les octets d'un fichier (`StoredFile` comme le blob) : jamais une cible, jamais défaits — la purge des orphelins s'en charge", () => {
    for (const m of ["StoredFile", "FileBlob", "FileBlobChunk"]) expect(MODELES_LAISSES.has(m), m).toBe(true);
    expect(raisonDeLaisser(ecriture("StoredFile", "CREATE", "uploads/test.pdf"), { travailDeFond: false, nees })).toMatch(/système/);
  });

  it("une fiche née de la recette : la purge l'a réglée (retirée, ou gardée en le disant) — l'effet est laissé", () => {
    expect(raisonDeLaisser(ecriture("SponsoringRequest", "UPDATE", "s1"), { travailDeFond: false, nees })).toMatch(/née de la recette/);
  });

  it("une fiche RÉELLE que le test a touchée : défaite (remise) — sauf si le Super Admin a choisi de la laisser", () => {
    expect(raisonDeLaisser(ecriture("Conversation", "UPDATE", "c1"), { travailDeFond: false, nees })).toBeNull();
    expect(raisonDeLaisser(ecriture("Conversation", "UPDATE", "c1"), { travailDeFond: false, nees, forcer: true })).toMatch(/demande du Super Admin/);
  });

  it("un effet qui n'est pas une écriture (une poussée, un courriel) : rendu au moteur, qui sait le compenser", () => {
    expect(raisonDeLaisser({ type: "EXTERNE", modele: null, operation: null, enregistrementId: null }, { travailDeFond: true, nees })).toBeNull();
  });
});

describe("le bilan regroupe ses phrases", () => {
  it("« 3 × … » pour une phrase répétée, la plus fréquente d'abord, et pas plus que demandé", () => {
    expect(regrouper(["BC signé", "OD réglé", "BC signé", "BC signé", "OD réglé", "virement"], 2)).toEqual(["3 × BC signé", "2 × OD réglé"]);
    expect(regrouper([])).toEqual([]);
  });
});
