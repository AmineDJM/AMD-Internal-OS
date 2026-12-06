import { describe, expect, it } from "vitest";
import {
  ETAT_REMISE_LABEL,
  LIBELLE_A_CONFIRMER,
  PREFIXE_REFUS_REMISE,
  REFUS_CONFIRMATION_RALLONGE,
  apparierRallonges,
  attendHorsDuFond,
  dossierDeLaRallonge,
  etatRemise,
  libelleRallongeAccordee,
  libelleRemise,
  motifDuRefus,
  rallongeComptee,
  refusConfirmationRemise,
  remiseEnAttente,
  remiseImputable,
  statutPourLeFond,
  type EtatRemise,
} from "./remise-centre";
import { estUneRallonge, ordreDeRemise } from "./remettre";
import { continuousCash } from "./continuous-cash";

/**
 * LA REMISE DE CAISSE AU CENTRE DE PAIEMENT — les règles PURES (§118.176).
 *
 * Le banc de flux (`hr/centre-paie-caisse-flow.test.ts`) les exerce par les vraies actions ; celui-ci
 * les tient une par une. L'en-tête du module annonçait « testé » avant que ce fichier existe
 * (§118.116).
 */

const ordre = (status: string, centralStatus: string) => ({ status, centralStatus });
const TOUS: EtatRemise[] = ["SANS_BON", "EN_ATTENTE", "A_VERSER", "VERSEE", "REFUSEE", "ANNULEE"];

describe("etatRemise — le livre fait foi sur l'argent sorti", () => {
  it("une remise d'AVANT la règle n'a pas d'ordre : elle est versée, et se confirme comme avant", () => {
    expect(etatRemise({ aUnOrdre: false, ordre: null, transactionId: null })).toBe("VERSEE");
  });

  it("une écriture posée vaut versement, quoi que dise l'ordre", () => {
    expect(etatRemise({ aUnOrdre: true, ordre: ordre("PENDING", "AWAITING"), transactionId: "tx" })).toBe("VERSEE");
    expect(etatRemise({ aUnOrdre: true, ordre: null, transactionId: "tx" })).toBe("VERSEE");
  });

  it("un ordre disparu SANS écriture n'a rien versé", () => {
    expect(etatRemise({ aUnOrdre: true, ordre: null, transactionId: null })).toBe("ANNULEE");
  });

  it("un ordre réglé dont le crochet n'a pas encore posé l'écriture est versé — on ne relance pas les Finances", () => {
    expect(etatRemise({ aUnOrdre: true, ordre: ordre("PAID", "APPROVED"), transactionId: null })).toBe("VERSEE");
  });

  it("annulée, refusée, autorisée, historique, en attente", () => {
    const de = (status: string, centralStatus: string) => etatRemise({ aUnOrdre: true, ordre: ordre(status, centralStatus), transactionId: null });
    expect(de("CANCELLED", "APPROVED")).toBe("ANNULEE");
    expect(de("PENDING", "REFUSED")).toBe("REFUSEE");
    expect(de("PENDING", "APPROVED")).toBe("A_VERSER");
    expect(de("PENDING", "NOT_REQUIRED")).toBe("A_VERSER");
    expect(de("PENDING", "AWAITING")).toBe("EN_ATTENTE");
  });

  it("sans bon de remise, l'ordre attend sa pièce AVANT le centre : la remise le dit (justificatif obligatoire, 24/11)", () => {
    expect(etatRemise({ aUnOrdre: true, ordre: ordre("PENDING", "AWAITING_PROOF"), transactionId: null })).toBe("SANS_BON");
    expect(ETAT_REMISE_LABEL.SANS_BON.label).toMatch(/bon de remise/);
    expect(refusConfirmationRemise("SANS_BON")).toMatch(/pas encore partie au centre de paiement/);
  });
});

describe("ce qui attend l'argent n'est ni dans le fond, ni à solder", () => {
  it("en attente et à verser attendent ; versée, refusée et annulée non", () => {
    expect(TOUS.filter(remiseEnAttente)).toEqual(["SANS_BON", "EN_ATTENTE", "A_VERSER"]);
  });

  it("chaque état a son libellé", () => {
    for (const e of TOUS) expect(ETAT_REMISE_LABEL[e].label.length).toBeGreaterThan(0);
  });
});

describe("refusConfirmationRemise — on ne confirme pas avoir reçu ce qui n'est pas parti (§118.15)", () => {
  it("versée : la détentrice confirme", () => {
    expect(refusConfirmationRemise("VERSEE")).toBeNull();
  });

  it("chaque refus nomme ce qu'on attend, et de qui", () => {
    expect(refusConfirmationRemise("SANS_BON")).toMatch(/bon de remise/);
    expect(refusConfirmationRemise("EN_ATTENTE")).toMatch(/autorisation du centre de paiement/);
    expect(refusConfirmationRemise("A_VERSER")).toMatch(/les Finances doivent encore la payer/);
    expect(refusConfirmationRemise("REFUSEE")).toMatch(/refusé/);
    expect(refusConfirmationRemise("ANNULEE")).toMatch(/annulée/);
  });
});

describe("le circuit du 24/11/2026 — payée n'est pas reçue, et c'est le caissier qui fait compter la somme", () => {
  it("les libellés disent qui l'on attend : le centre, les Finances, le caissier — et « Refusé »", () => {
    expect(libelleRemise("EN_ATTENTE", "ALLOTTED").label).toBe("En attente du centre de paiement");
    expect(libelleRemise("A_VERSER", "ALLOTTED").label).toBe("Autorisée — à payer par les Finances");
    expect(libelleRemise("REFUSEE", "CLOSED")).toEqual({ label: "Refusé", tone: "danger" });
    expect(libelleRemise("VERSEE", "ALLOTTED")).toEqual({ label: LIBELLE_A_CONFIRMER, tone: "warning" });
    expect(LIBELLE_A_CONFIRMER).toBe("Versée — à confirmer par le caissier");
    expect(libelleRemise("VERSEE", "RECEIVED").tone).toBe("success");
    expect(libelleRemise("VERSEE", "CLOSED").label).toBe("Caisse soldée");
  });

  it("le fond : versée = son statut ; en attente jamais reçue = dehors ; confirmée puis « non payée » = à confirmer (sa somme sort, ses dépenses restent)", () => {
    expect(statutPourLeFond("VERSEE", "ALLOTTED", 0)).toBe("ALLOTTED");
    expect(statutPourLeFond("VERSEE", "RECEIVED", 0)).toBe("RECEIVED");
    expect(statutPourLeFond("EN_ATTENTE", "ALLOTTED", 0)).toBeNull();
    expect(statutPourLeFond("A_VERSER", "ALLOTTED", 0)).toBeNull();
    expect(statutPourLeFond("A_VERSER", "RECEIVED", 0)).toBe("ALLOTTED");
    expect(statutPourLeFond("A_VERSER", "RECEIVED", 2)).toBe("ALLOTTED");
    expect(statutPourLeFond("A_VERSER", "ALLOTTED", 1), "des dépenses imputées ne disparaissent pas du fond").toBe("ALLOTTED");
  });

  it("le motif du refus se relit dans la note, même derrière une précision de la remise", () => {
    expect(motifDuRefus(`${PREFIXE_REFUS_REMISE}Caisse suffisante`)).toBe("Caisse suffisante");
    expect(motifDuRefus(`Achats de rentrée — ${PREFIXE_REFUS_REMISE}Pas ce mois-ci`)).toBe("Pas ce mois-ci");
    expect(motifDuRefus("Achats de rentrée")).toBeNull();
    expect(motifDuRefus(null)).toBeNull();
  });
});

describe("la rallonge compte dès son accord (Direction, 06/12/2026) — les remises mensuelles gardent la règle du 24/11", () => {
  const EN_COURS: EtatRemise[] = ["SANS_BON", "EN_ATTENTE", "A_VERSER"];

  it("elle se reconnaît à son ordre, tel que `ordreDeRemise` le rédige — l'écrivain et le lecteur sont tenus ensemble", () => {
    const d = { departement: { name: "Moyens généraux", companyId: null }, periode: "décembre 2026", amount: 1_510, holderName: "Radia", createdById: "u" };
    expect(estUneRallonge(ordreDeRemise({ ...d, nature: "RALLONGE" }))).toBe(true);
    expect(estUneRallonge(ordreDeRemise({ ...d, nature: "REMISE" })), "la remise mensuelle n'est pas une rallonge").toBe(false);
    expect(estUneRallonge(null), "sans ordre (remise d'avant le centre) : la règle de la remise").toBe(false);
    expect(estUneRallonge(undefined)).toBe(false);
  });

  it("LE FOND : en main quel que soit l'état de son argent, confirmée ou non — une seule fois", () => {
    for (const etat of [...EN_COURS, "VERSEE"] as EtatRemise[]) {
      expect(statutPourLeFond(etat, "ALLOTTED", 0, true), etat).toBe("RECEIVED");
      expect(statutPourLeFond(etat, "RECEIVED", 3, true), `${etat}, confirmée sous l'ancienne règle : comptée, pas deux fois`).toBe("RECEIVED");
    }
    // TÉMOIN : la remise mensuelle, elle, attend toujours (règle du 24/11, inchangée).
    expect(statutPourLeFond("SANS_BON", "ALLOTTED", 0)).toBeNull();
    expect(statutPourLeFond("A_VERSER", "ALLOTTED", 0, false)).toBeNull();
    expect(statutPourLeFond("VERSEE", "ALLOTTED", 0, false), "payée, la mensuelle attend la confirmation").toBe("ALLOTTED");
  });

  it("REFUSÉE OU ANNULÉE, elle sort du solde ; les dépenses déjà faites dessus restent comptées ; soldée, elle reste soldée", () => {
    expect(rallongeComptee("REFUSEE")).toBe(false);
    expect(rallongeComptee("ANNULEE")).toBe(false);
    expect(statutPourLeFond("REFUSEE", "ALLOTTED", 0, true)).toBeNull();
    expect(statutPourLeFond("ANNULEE", "ALLOTTED", 0, true)).toBeNull();
    expect(statutPourLeFond("REFUSEE", "ALLOTTED", 2, true), "sa somme sort, ses dépenses restent").toBe("ALLOTTED");
    expect(statutPourLeFond("A_VERSER", "CLOSED", 2, true)).toBe("CLOSED");
  });

  it("LE CAS DE PRODUCTION : 6 490 DZD en caisse sur 24 000, une rallonge de 1 510 accordée qui attend son bon de remise → 8 000 sur 25 510", () => {
    const mensuelle = { etat: "VERSEE" as EtatRemise, status: "RECEIVED", rallonge: false, amount: 24_000, depenses: [17_510] };
    const rallonge = { etat: "SANS_BON" as EtatRemise, status: "ALLOTTED", rallonge: true, amount: 1_510, depenses: [] as number[] };
    const fond = continuousCash([mensuelle, rallonge].flatMap((r, i) => {
      const status = statutPourLeFond(r.etat, r.status, r.depenses.length, r.rallonge);
      return status ? [{
        id: `r${i}`, period: "2026-12", remittedAt: `2026-12-0${i + 1}T09:00:00Z`, amount: r.amount, status,
        expenses: r.depenses.map((amount, j) => ({ id: `e${i}${j}`, amount })), imputable: remiseImputable(r.etat, r.rallonge),
      }] : [];
    }));
    expect([fond.remaining, fond.remitted, fond.awaitingAmount]).toEqual([8_000, 25_510, 0]);
    expect(fond.awaitingReceipt, "rien « à confirmer » pour la rallonge").toBe(false);
    expect(fond.currentId, "la prochaine dépense va sur la remise dont l'argent est versé").toBe("r0");
  });

  it("elle est dans le fond : elle ne l'attend pas, elle se solde avec lui ; une dépense ne s'y inscrit qu'une fois son argent versé", () => {
    for (const etat of EN_COURS) {
      expect(attendHorsDuFond(etat, false), `${etat} — mensuelle`).toBe(true);
      expect(attendHorsDuFond(etat, true), `${etat} — rallonge`).toBe(false);
      expect(remiseImputable(etat, true)).toBe(false);
      expect(remiseImputable(etat, false)).toBe(true);
    }
    expect(remiseImputable("VERSEE", true)).toBe(true);
  });

  it("RIEN À CONFIRMER, à aucun moment — et la refusée ou l'annulée gardent leur phrase", () => {
    for (const etat of [...EN_COURS, "VERSEE"] as EtatRemise[]) expect(refusConfirmationRemise(etat, true)).toBe(REFUS_CONFIRMATION_RALLONGE);
    expect(REFUS_CONFIRMATION_RALLONGE).toMatch(/compte dans la caisse depuis son accord/);
    expect(refusConfirmationRemise("REFUSEE", true)).toMatch(/refusé/);
    expect(refusConfirmationRemise("VERSEE"), "TÉMOIN : la mensuelle payée se confirme").toBeNull();
  });

  it("LES LIBELLÉS disent « comptée » et ce que le dossier attend encore — jamais « à confirmer », jamais que la somme est dehors", () => {
    expect(libelleRemise("SANS_BON", "ALLOTTED", true)).toEqual({ label: "Comptée — attend son bon de remise", tone: "success" });
    expect(libelleRemise("EN_ATTENTE", "ALLOTTED", true).label).toBe("Comptée — en attente du centre de paiement");
    expect(libelleRemise("A_VERSER", "ALLOTTED", true).label).toBe("Comptée — autorisée, à payer par les Finances");
    expect(libelleRemise("VERSEE", "ALLOTTED", true).label).not.toBe(LIBELLE_A_CONFIRMER);
    expect(libelleRemise("VERSEE", "ALLOTTED", true)).toEqual({ label: "Comptée — versée", tone: "success" });
    expect(libelleRemise("VERSEE", "CLOSED", true).label).toBe("Caisse soldée");
    expect(libelleRemise("A_VERSER", "CLOSED", true).label).toBe("Soldée — autorisée, à payer par les Finances");
    expect(libelleRemise("REFUSEE", "CLOSED", true)).toEqual({ label: "Refusé", tone: "danger" });
    for (const etat of EN_COURS) {
      const phrase = dossierDeLaRallonge(etat)!;
      expect(phrase, etat).toMatch(/dossier|Finances/);
      expect(phrase, etat).not.toMatch(/ne compte|hors|pas encore dans la caisse|confirm/);
    }
    expect(dossierDeLaRallonge("SANS_BON")).toMatch(/bon de remise/);
    expect(dossierDeLaRallonge("EN_ATTENTE")).toMatch(/centre de paiement/);
    expect(dossierDeLaRallonge("A_VERSER")).toMatch(/Finances/);
    expect(dossierDeLaRallonge("VERSEE"), "versée : son dossier n'attend plus rien").toBeNull();
  });

  it("LA LIGNE DE LA RALLONGE : « Accordée — 1 510 DZD · comptée dans la caisse », sauf si le centre refuse sa remise", () => {
    expect(libelleRallongeAccordee("1 510 DZD", "SANS_BON")).toEqual({ label: "Accordée — 1 510 DZD · comptée dans la caisse", tone: "success" });
    expect(libelleRallongeAccordee("1 510 DZD", "VERSEE").label).toMatch(/comptée dans la caisse$/);
    expect(libelleRallongeAccordee("1 510 DZD", "REFUSEE")).toEqual({ label: "Accordée — 1 510 DZD · refusée par le centre de paiement", tone: "danger" });
    expect(libelleRallongeAccordee("1 510 DZD", "ANNULEE").tone).toBe("neutral");
    expect(libelleRallongeAccordee("1 510 DZD", null), "remise non retrouvée : la décision seule").toEqual({ label: "Accordée — 1 510 DZD", tone: "success" });
  });

  it("chaque accord retrouve la remise qu'il a fait naître : même montant, même auteur, juste après — une remise par accord", () => {
    const t0 = new Date("2026-12-02T10:00:00Z");
    const apres = (ms: number) => new Date(t0.getTime() + ms);
    const accords = [
      { id: "a1", decidedAt: t0, decidedById: "rh", amountGranted: 1_510 },
      { id: "a2", decidedAt: apres(60_000), decidedById: "rh", amountGranted: 1_510 },
      { id: "a3", decidedAt: apres(120_000), decidedById: "rh", amountGranted: 9_999 },
      { id: "a4", decidedAt: null, decidedById: "rh", amountGranted: 1_510 },
    ];
    const remises = [
      { id: "mensuelle", createdAt: apres(300), createdById: "rh", amount: 1_510, rallonge: false },
      { id: "r1", createdAt: apres(400), createdById: "rh", amount: 1_510, rallonge: true },
      { id: "r2", createdAt: apres(60_500), createdById: "rh", amount: 1_510, rallonge: true },
      { id: "autre-auteur", createdAt: apres(120_300), createdById: "sa", amount: 9_999, rallonge: true },
      { id: "trop-tard", createdAt: apres(3_600_000), createdById: "rh", amount: 9_999, rallonge: true },
    ];
    const m = apparierRallonges(accords, remises);
    expect(Object.fromEntries(m)).toEqual({ a1: "r1", a2: "r2" });
    expect(apparierRallonges([{ id: "a", decidedAt: t0, decidedById: "rh", amountGranted: 0 }], remises).size, "accordée à zéro : aucune remise").toBe(0);
  });
});
