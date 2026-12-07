import { describe, expect, it } from "vitest";
import { creationEnAttente, laDirectionDeposeUnDevis, pasAgence, suiteDuDevisDeLaDirection, type FaitsAgence, type FaitsPosteAgence, type RegardAgence } from "./parcours-agence";
import { envoiALAssistante, envoiParFiches, fichesDeLEnvoi, PHRASE_ENVOI, PHRASE_SANS_FICHE, type FaitsEnvoi } from "./envoi-assistante";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE DÉLÉGUÉ ENVOIE SES POSTES À L'ASSISTANTE — les deux trous du 07/12/2026 (Direction, 06/12, redit le 07/12).
 *
 *   1. Un poste « par une agence » ajouté par le délégué : la Direction Marketing n'avait que « Demander la prospection
 *      d'agences », qui validait et envoyait d'un coup — le délégué ne l'envoyait jamais. Désormais : SON geste est « Valider la
 *      création du poste » (et personne ne demande la prospection avant) ; validé, le délégué l'envoie (« Envoyer à
 *      l'assistante ») ; la Direction Marketing garde la prospection en secours.
 *   2. Une billetterie / hôtellerie : son « Envoyer à l'assistante » ouvrait une demande de DEVIS au lieu d'envoyer les fiches.
 *      Désormais : les fiches prêtes partent (le geste de « Envoyer les fiches prêtes »), et celles qui ne le sont pas se disent.
 *   + La Direction Marketing dépose elle-même le devis d'une agence : il est accepté — seul, retenu en entier ; plusieurs, comparés.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const agence = (a: Partial<FaitsAgence> = {}): FaitsAgence => ({
  prospectionDemandee: false, devisTransmis: false, agenceRetenue: false, brouillonBc: false, bcSoumis: false,
  signatureMarketing: false, bcEnvoye: false, conformiteRequise: false, conformite: null, receptionFaite: false, assistante: null, ...a,
});
const poste = (p: Partial<FaitsPosteAgence> = {}, a: Partial<FaitsAgence> = {}): FaitsPosteAgence => ({
  status: "DRAFT", orderStage: "NONE", bc: null, factures: 0, expenseOrderId: null, expenseOrderStatus: null, agence: agence(a), ...p,
});
const regard = (r: Partial<RegardAgence> = {}): RegardAgence => ({ marketing: false, assistante: false, infoMed: false, centre: false, fige: false, ...r });
const LEILA = regard({ auteur: true });
const ASSIA = regard({ marketing: true, auteur: true });
const RADIA = regard({ assistante: true });

describe("1. le poste « par une agence » ajouté par le délégué — la création d'abord, l'envoi par son auteur", () => {
  const enAttente = poste({ creationValidee: false });
  const valide = poste({ creationValidee: true });

  it("création en attente : le geste de la Direction Marketing est « Valider la création du poste » — plus la prospection", () => {
    expect(creationEnAttente(enAttente)).toBe(true);
    expect(pasAgence(enAttente, ASSIA).geste).toEqual({ cle: "VALIDER_CREATION", libelle: "Valider la création du poste" });
    // Sur SA demande aussi (elle valide la création ; seul l'accord du montant lui y est fermé).
    expect(pasAgence(enAttente, regard({ valideCreation: true })).geste?.cle).toBe("VALIDER_CREATION");
    // Une demande figée ne propose rien.
    expect(pasAgence(enAttente, regard({ marketing: true, fige: true })).geste).toBeNull();
  });

  it("création en attente : personne n'a la prospection — le délégué, l'assistante lisent qui on attend", () => {
    for (const r of [LEILA, RADIA, regard()]) {
      const pas = pasAgence(enAttente, r);
      expect(pas.geste).toBeNull();
      expect(pas.attente).toMatch(/la Direction Marketing valide la création de ce poste ; le demandeur l'enverra ensuite à l'assistante/);
    }
    expect(laDirectionDeposeUnDevis(enAttente, ASSIA), "ni dépôt de devis avant la validation").toBe(false);
  });

  it("validée : le délégué « Envoyer à l'assistante » (la prospection) ; la Direction Marketing la demande en secours", () => {
    expect(creationEnAttente(valide)).toBe(false);
    expect(pasAgence(valide, LEILA).geste).toEqual({ cle: "DEMANDER_PROSPECTION", libelle: "Envoyer à l'assistante" });
    expect(pasAgence(valide, ASSIA).geste).toEqual({ cle: "DEMANDER_PROSPECTION", libelle: "Demander la prospection d'agences" });
    expect(pasAgence(valide, RADIA).geste, "l'assistante attend").toBeNull();
    // Les postes de la Direction Marketing, validés d'office, et ceux d'avant (création non lue) : la règle d'avant.
    expect(pasAgence(poste(), ASSIA).geste?.cle).toBe("DEMANDER_PROSPECTION");
    expect(pasAgence(poste(), regard()).geste).toBeNull();
  });

  it("le suivi simple du délégué : la phrase d'attente, puis la prospection à envoyer (cahier des charges et assistante)", () => {
    const f: FaitsEnvoi = { kind: "PRINTING", status: "DRAFT", voie: "AGENCE", creationValideeLe: null, prospectionDemandee: false, demandesOuvertes: [] };
    expect(envoiALAssistante(f)).toEqual({ etat: "A_VALIDER" });
    expect(envoiALAssistante({ ...f, creationValideeLe: "2026-12-07T09:00:00.000Z" })).toEqual({ etat: "A_ENVOYER", geste: "PROSPECTION" });
    expect(envoiALAssistante({ ...f, status: "PENDING", creationValideeLe: "2026-12-07T09:00:00.000Z", prospectionDemandee: true })).toEqual({ etat: "ENVOYE" });
  });
});

describe("2. la billetterie / l'hôtellerie du délégué — ses fiches prêtes partent, et ce qui manque se dit", () => {
  const base: FaitsEnvoi = { kind: "TICKETING", status: "DRAFT", voie: null, creationValideeLe: "2026-12-07T09:00:00.000Z", prospectionDemandee: false, demandesOuvertes: [] };
  const fiches = (l: { nom: string; etat: string | null; manques?: string[]; motif?: string | null }[]) => fichesDeLEnvoi(l.map((x) => ({ manques: [], ...x })));

  it("les natures qui partent fiche par fiche : billetterie et hôtellerie, et elles seules", () => {
    expect(envoiParFiches("TICKETING")).toBe(true);
    expect(envoiParFiches("ACCOMMODATION")).toBe(true);
    expect(envoiParFiches("PRINTING")).toBe(false);
    expect(envoiParFiches("CATERING")).toBe(false);
  });

  it("le résumé des fiches : la même lecture que « Envoyer les fiches prêtes » (prête ou modifiée, rien qui manque)", () => {
    const r = fiches([
      { nom: "Dr Benali", etat: "PRETE" },
      { nom: "Dr Saadi", etat: "MODIFIEE_APRES_ENVOI" },
      { nom: "Dr Kaci", etat: "BROUILLON", manques: ["date de départ"] },
      { nom: "Dr Haddad", etat: "ENVOYEE" },
      { nom: "Dr Amrani", etat: "RESERVEE" },
      { nom: "Dr Ziani", etat: "MANQUE_SIGNALE", motif: "le numéro de passeport est illisible" },
    ]);
    expect(r.total).toBe(6);
    expect(r.pretes).toBe(2);
    expect(r.parties).toBe(2);
    expect(r.incompletes).toEqual([
      { nom: "Dr Kaci", manques: ["date de départ"] },
      { nom: "Dr Ziani", manques: ["le numéro de passeport est illisible"] },
    ]);
  });

  it("rien avant la validation de la création ; validée, des fiches prêtes : « Envoyer à l'assistante » envoie LES FICHES — plus un devis", () => {
    const deux = fiches([{ nom: "Dr Benali", etat: "PRETE" }, { nom: "Dr Saadi", etat: "PRETE" }]);
    expect(envoiALAssistante({ ...base, creationValideeLe: null, fiches: deux })).toEqual({ etat: "A_VALIDER" });
    expect(envoiALAssistante({ ...base, fiches: deux })).toEqual({ etat: "A_ENVOYER", geste: "FICHES" });
    expect(envoiALAssistante({ ...base, kind: "ACCOMMODATION", fiches: deux })).toEqual({ etat: "A_ENVOYER", geste: "FICHES" });
    // Une demande de devis ouverte n'y change rien : ce sont les fiches qui font naître les lignes « Billet » / « Hôtel ».
    expect(envoiALAssistante({ ...base, demandesOuvertes: ["DEVIS"], fiches: deux }).etat).toBe("A_ENVOYER");
  });

  it("aucune prête : « à compléter » (avec la liste) ; aucune fiche : la phrase le dit ; toutes parties : chez l'assistante", () => {
    expect(envoiALAssistante({ ...base, fiches: fiches([{ nom: "Dr Kaci", etat: "BROUILLON", manques: ["dates"] }]) })).toEqual({ etat: "A_COMPLETER" });
    expect(envoiALAssistante({ ...base, fiches: fiches([]) })).toEqual({ etat: "A_COMPLETER" });
    expect(envoiALAssistante({ ...base })).toEqual({ etat: "A_COMPLETER" });
    expect(envoiALAssistante({ ...base, status: "PENDING", fiches: fiches([{ nom: "Dr Benali", etat: "PRISE" }]) })).toEqual({ etat: "ENVOYE" });
    expect(PHRASE_ENVOI.A_COMPLETER).toMatch(/complétez les fiches/);
    expect(PHRASE_SANS_FICHE).toMatch(/Aucune fiche/);
  });

  it("les fiches vivent après l'accord : une fiche renvoyée « à compléter » revient au délégué ; refusé, rien", () => {
    const manque = fiches([{ nom: "Dr Benali", etat: "MANQUE_SIGNALE", motif: "dates à confirmer" }]);
    expect(envoiALAssistante({ ...base, status: "APPROVED", fiches: manque })).toEqual({ etat: "A_COMPLETER" });
    expect(envoiALAssistante({ ...base, status: "REJECTED", fiches: manque })).toEqual({ etat: "SANS_OBJET" });
    // Un poste d'une autre nature, décidé, n'a plus rien à envoyer (la règle d'avant).
    expect(envoiALAssistante({ ...base, kind: "PRINTING", status: "APPROVED" })).toEqual({ etat: "SANS_OBJET" });
  });
});

describe("+ la Direction Marketing dépose elle-même le devis d'une agence — il est accepté (07/12/2026)", () => {
  it("elle seule, tant que l'agence n'est pas choisie : prospection à lancer, en cours, ou devis à comparer", () => {
    expect(laDirectionDeposeUnDevis(poste({ creationValidee: true }), ASSIA)).toBe(true);
    expect(laDirectionDeposeUnDevis(poste({ status: "PENDING" }, { prospectionDemandee: true }), ASSIA)).toBe(true);
    expect(laDirectionDeposeUnDevis(poste({ status: "PENDING" }, { prospectionDemandee: true, devisTransmis: true }), ASSIA)).toBe(true);
    expect(laDirectionDeposeUnDevis(poste({ status: "APPROVED" }, { prospectionDemandee: true, devisTransmis: true, agenceRetenue: true }), ASSIA), "l'agence choisie").toBe(false);
    expect(laDirectionDeposeUnDevis(poste({ status: "PENDING" }, { prospectionDemandee: true }), RADIA), "l'assistante a son propre geste").toBe(false);
    expect(laDirectionDeposeUnDevis(poste({ status: "PENDING" }, { prospectionDemandee: true }), LEILA)).toBe(false);
    expect(laDirectionDeposeUnDevis(poste({ status: "PENDING" }, { prospectionDemandee: true }), regard({ marketing: true, fige: true }))).toBe(false);
  });

  it("la suite : seul (et seul de son dépôt), ses lignes lues → retenu en entier ; sans lignes → à saisir ; plusieurs → à comparer", () => {
    expect(suiteDuDevisDeLaDirection({ devisDuPoste: 1, devisDuDepot: 1, lignesLues: 3 })).toBe("RETENIR");
    expect(suiteDuDevisDeLaDirection({ devisDuPoste: 1, devisDuDepot: 1, lignesLues: 0 })).toBe("LIGNES");
    expect(suiteDuDevisDeLaDirection({ devisDuPoste: 2, devisDuDepot: 1, lignesLues: 3 }), "l'assistante en avait déposé un").toBe("COMPARER");
    expect(suiteDuDevisDeLaDirection({ devisDuPoste: 1, devisDuDepot: 3, lignesLues: 3 }), "le premier de trois cartes").toBe("COMPARER");
  });

  it("après son dépôt (devis transmis, sans transmission par l'assistante), son geste est le choix de l'agence", () => {
    const apres = poste({ status: "PENDING" }, { prospectionDemandee: true, devisTransmis: true });
    expect(pasAgence(apres, ASSIA).geste).toEqual({ cle: "CHOISIR_AGENCE", libelle: "Comparer les devis et choisir l'agence" });
  });
});
