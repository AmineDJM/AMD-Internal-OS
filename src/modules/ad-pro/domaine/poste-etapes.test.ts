import { describe, it, expect } from "vitest";
import { lireSources } from "@/platform/source";
import { faitsDuPoste, etapesDuPoste, prochainPas, pasBudget, budgetAffiche, ATTENTE_BUDGET, ATTENTE_BUDGET_SA_DEMANDE, facturePourPayer, grouperParRepartition, resumeRepartition, toutEstFacture, LIBELLE_JUSTIFICATIF_DIRECT, justificatifDirect, caseDuGeste, caseAOuvrir, type FaitsPoste, type RegardPoste } from "./poste-etapes";

/**
 * LE GESTE SUIVANT D'UN POSTE (§118.175, §118.204) — un seul, ou ce qu'on attend et de qui.
 *
 * Chaque cas nomme la situation qui ferait tomber la règle (§118.17). Le banc de bout en bout
 * (`ad-pro-postes-flow.test.ts`, `postes-chaine-flow.test.ts`) rejoue chaque geste rendu par la VRAIE
 * action : ici, on tient la CARTE ; là-bas, qu'elle ne propose rien que l'action refuserait.
 *
 * Depuis le 27/10/2026 : un poste d'argent est accepté en UN SEUL temps, par la Direction Marketing
 * (montant ET budget) — le Directeur des opérations a déjà validé la DEMANDE en amont et ne revalide
 * plus chaque poste (§118.204 abandonné). Le bon de commande passe par l'assistante de direction puis
 * la signature des Finances, le paiement part de la FACTURE du demandeur, et au-dessus du seuil la
 * PORTE DU DG sur le total de la demande retient tout engagement.
 */

const poste = (p: Partial<FaitsPoste> = {}): FaitsPoste => ({
  kind: "STAND", status: "DRAFT", amountEstimated: null, amountGranted: null,
  budgetCategoryId: null, orderStage: "NONE", expenseOrderId: null, expenseOrderStatus: null, lignesStock: 0, ...p,
});
const regard = (r: Partial<RegardPoste> = {}): RegardPoste => ({
  canEdit: false, canAllocate: false, canViserBC: false, canEmettre: false, fige: false, operationDecidee: true, ...r,
});
const DEMANDEUR = regard({ canEdit: true });
const OPERATIONS = regard({ canAllocate: true, validation: { operations: true, marketing: false } });
const MARKETING = regard({ canAllocate: true, validation: { operations: false, marketing: true } });
const pret = (p: Partial<FaitsPoste> = {}) => poste({ status: "APPROVED", amountGranted: 120_000, budgetCategoryId: "cat", opsDecidedAt: "2026-10-01", ...p });

describe("le geste suivant d'un poste", () => {
  it("un poste « Matériel du stock » : pas de frise d'argent, mais le même ACCORD — soumettre puis décider", () => {
    const vide = poste({ kind: "STOCK_MATERIAL" });
    expect(etapesDuPoste(vide)).toEqual([]);
    expect(prochainPas(vide, DEMANDEUR)).toEqual({ geste: null, attente: "Ajoutez au moins un article du magasin pour soumettre ce poste." });
    expect(prochainPas(poste({ kind: "STOCK_MATERIAL", lignesStock: 2 }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
    // Le stock garde sa décision UNIQUE : `canAllocate` décide, pas les deux temps.
    expect(prochainPas(poste({ kind: "STOCK_MATERIAL", status: "PENDING", lignesStock: 2 }), regard({ canAllocate: true })).geste?.cle).toBe("DECIDER");
    expect(prochainPas(poste({ kind: "STOCK_MATERIAL", status: "APPROVED", lignesStock: 2 }), MARKETING)).toEqual({ geste: null, attente: null });
  });

  it("un sponsoring indirect non réparti : le SEUL geste est de le répartir — même chiffré", () => {
    const p = poste({ kind: "INDIRECT_SUPPORT", amountEstimated: 400_000 });
    expect(prochainPas(p, DEMANDEUR).geste?.cle).toBe("REPARTIR");
    expect(prochainPas(p, DEMANDEUR).geste?.cle).not.toBe("SOUMETTRE");
    expect(prochainPas(p, regard()).attente).toMatch(/répartir/);
    expect(prochainPas(p, regard({ canEdit: true, fige: true })).geste).toBeNull();
  });

  it("un sponsoring indirect NÉ À LA PRÉVALIDATION, en attente : la Direction Marketing le répartit — jamais « Accorder » d'un seul tenant (24/11/2026)", () => {
    const p = poste({ kind: "INDIRECT_SUPPORT", status: "PENDING", amountEstimated: 400_000 });
    expect(prochainPas(p, regard({ canEdit: true, canAllocate: true, validation: { operations: false, marketing: true } })).geste?.cle).toBe("REPARTIR");
    const demandeur = prochainPas(p, DEMANDEUR);
    expect(demandeur.geste, "le demandeur ne change pas la forme d'un poste qui attend la Direction Marketing").toBeNull();
    expect(demandeur.attente).toMatch(/la Direction Marketing répartit/);
    expect(prochainPas(p, regard({ canEdit: true, validation: { operations: false, marketing: true }, fige: true })).geste).toBeNull();
  });

  it("un brouillon se soumet — et qui ne peut pas le voit attendre le demandeur", () => {
    // LE MONTANT VIENT DES PIÈCES (Direction, 23/11/2026) : un brouillon non chiffré se soumet.
    expect(prochainPas(poste(), DEMANDEUR).geste).toEqual({ cle: "SOUMETTRE", libelle: "Soumettre pour validation" });
    // La frise ne laisse pas « Soumis » en cours sous une Direction Marketing qui l'est aussi.
    expect(etapesDuPoste(poste({ status: "PENDING" }))[0]).toMatchObject({ cle: "CHIFFRE", libelle: "Soumis", etat: "FAIT" });
    expect(etapesDuPoste(poste())[0]?.etat).toBe("EN_COURS");
    expect(prochainPas(poste({ amountEstimated: 120_000 }), DEMANDEUR).geste).toEqual({ cle: "SOUMETTRE", libelle: "Soumettre pour validation" });
    expect(prochainPas(poste({ status: "REVISION", amountEstimated: 120_000 }), DEMANDEUR).geste?.libelle).toBe("Resoumettre pour validation");
    expect(prochainPas(poste({ amountEstimated: 120_000 }), regard()).attente).toMatch(/demandeur/);
  });

  it("UN SEUL TEMPS (27/10/2026) : un poste soumis est chez la Direction Marketing — la Direction des opérations n'a plus de geste", () => {
    // Un poste resté en attente du premier temps sous l'ancienne règle (`opsDecidedAt` vide) passe lui aussi
    // directement à la Direction Marketing.
    for (const opsDecidedAt of [null, "2026-10-01"]) {
      const p = poste({ status: "PENDING", amountEstimated: 120_000, opsDecidedAt });
      // VALIDER, PUIS CHOISIR LE BUDGET (recette 24/11/2026) : le geste ne demande plus que le montant.
      expect(prochainPas(p, MARKETING).geste).toEqual({ cle: "DECIDER", libelle: "Valider le poste (montant)" });
      // Ce qui ferait tomber la règle : proposer encore « Valider (Direction des opérations) ».
      expect(prochainPas(p, OPERATIONS)).toEqual({ geste: null, attente: "En attente — chez la Direction Marketing (montant et budget)." });
      expect(prochainPas(p, regard({ canAllocate: true, validation: { operations: true, marketing: true } })).geste?.cle).toBe("DECIDER");
      expect(prochainPas(p, DEMANDEUR).geste).toBeNull();
      // `canAllocate` seul ne suffit pas : sans droit sur le temps, rien n'est proposé.
      expect(prochainPas(p, regard({ canAllocate: true })).geste).toBeNull();
      expect(prochainPas(p, regard({ ...MARKETING, fige: true })).geste).toBeNull();
    }
  });

  it("UN SEUL TEMPS : l'ancien « second temps par la Direction des opérations » ne change plus la phrase — on attend la Direction Marketing", () => {
    const p = poste({ status: "PENDING", amountEstimated: 120_000, opsDecidedAt: "2026-10-01" });
    expect(prochainPas(p, regard({ secondTempsParOperations: true })).attente).toBe("En attente — chez la Direction Marketing (montant et budget).");
    expect(prochainPas(p, regard({ secondTempsParOperations: true })).attente).not.toMatch(/Direction des opérations/);
    // Accordé sans budget : c'est la Direction Marketing qui le choisit — EN PARALLÈLE du BC (recette 24/11/2026).
    expect(pasBudget(poste({ status: "APPROVED", amountGranted: 120_000 }), regard({ secondTempsParOperations: true })))
      .toEqual({ geste: null, attente: ATTENTE_BUDGET });
    expect(ATTENTE_BUDGET).toBe("En attente — la Direction Marketing choisit le budget.");
  });

  // RECETTE 03/12/2026 — AUT-2026-005, déposée par Assia (seule Direction Marketing en production) : son poste lui disait
  // « En attente — chez la Direction Marketing (montant et budget). », sans bouton — elle-même. On n'accepte pas les postes de
  // sa propre demande (`peutTenir`) : la phrase nomme qui le fait à sa place.
  it("LA DIRECTION MARKETING SUR SA PROPRE DEMANDE : la phrase nomme un autre membre de la Direction Marketing ou le Super Admin", () => {
    const sienne = regard({ canEdit: true, canAllocate: true, validation: { operations: false, marketing: false, marketingSurSaDemande: true } });
    const p = poste({ status: "PENDING", amountEstimated: 285_600 });
    expect(prochainPas(p, sienne)).toEqual({
      geste: null,
      attente: "En attente — chez un autre membre de la Direction Marketing ou le Super Admin (montant et budget) : on n'accepte pas les postes de sa propre demande.",
    });
    // Accordé : le budget, lui aussi, se choisit par un autre.
    const accorde = poste({ status: "APPROVED", amountGranted: 285_600 });
    expect(pasBudget(accorde, sienne)).toEqual({ geste: null, attente: ATTENTE_BUDGET_SA_DEMANDE });
    expect(ATTENTE_BUDGET_SA_DEMANDE).toBe("En attente — un autre membre de la Direction Marketing ou le Super Admin choisit le budget.");
    expect(prochainPas(poste({ status: "APPROVED", amountGranted: null }), sienne).attente).toBe("Un autre membre de la Direction Marketing ou le Super Admin affecte le montant accordé à ce poste.");
    expect(prochainPas(poste({ kind: "INDIRECT_SUPPORT", status: "PENDING" }), sienne).attente)
      .toBe("En attente — un autre membre de la Direction Marketing ou le Super Admin répartit ce sponsoring indirect par nature, puis accorde chaque poste.");
    // Le TÉMOIN : tout autre regard garde « chez la Direction Marketing », mot pour mot.
    expect(prochainPas(p, DEMANDEUR).attente).toBe("En attente — chez la Direction Marketing (montant et budget).");
    expect(pasBudget(accorde, DEMANDEUR)?.attente).toBe(ATTENTE_BUDGET);
  });

  it("la frise d'un poste n'a plus d'étape « Direction des opérations » : « Direction Marketing » est EN COURS dès la soumission", () => {
    const soumis = etapesDuPoste(poste({ status: "PENDING", amountEstimated: 120_000 }));
    expect(soumis.map((e) => e.cle)).not.toContain("OPERATIONS");
    expect(soumis.find((e) => e.cle === "MARKETING")?.etat).toBe("EN_COURS");
    expect(etapesDuPoste(poste({ amountEstimated: 120_000 })).find((e) => e.cle === "MARKETING")?.etat).toBe("A_VENIR");
    expect(etapesDuPoste(pret()).find((e) => e.cle === "MARKETING")?.etat).toBe("FAIT");
    expect(etapesDuPoste(pret()).map((e) => e.cle)).toEqual(["CHIFFRE", "MARKETING", "BC", "FACTURE", "PAIEMENT"]);
  });

  it("LA PORTE DU DG (27/10/2026) : fermée, ni BC ni paiement ne sont proposés et l'attente nomme le Directeur Général", () => {
    const phrase = "Total de 1 200 000 DZD au-dessus du seuil de 1 000 000 DZD";
    const ferme = pret({ porteDg: "EN_ATTENTE", porteDgPhrase: phrase });
    expect(prochainPas(ferme, DEMANDEUR)).toEqual({ geste: null, attente: `En attente — le Directeur Général valide le total de la demande (${phrase}).` });
    const aRevoir = pret({ porteDg: "A_REVOIR" });
    expect(prochainPas(aRevoir, DEMANDEUR).geste).toBeNull();
    expect(prochainPas(aRevoir, DEMANDEUR).attente).toMatch(/^Renvoyée par le Directeur Général/);
    // Un versement direct non plus ne se paie pas porte fermée.
    expect(prochainPas(pret({ kind: "ASSOCIATION_SUPPORT", porteDg: "EN_ATTENTE" }), DEMANDEUR).geste).toBeNull();
    // Le témoin : porte validée ou non requise, le geste revient.
    expect(prochainPas(pret({ porteDg: "VALIDEE" }), DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    expect(prochainPas(pret({ porteDg: "NON_REQUISE" }), DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    // La porte ne passe pas avant l'accord : un poste soumis reste chez la Direction Marketing.
    expect(prochainPas(poste({ status: "PENDING", amountEstimated: 5, porteDg: "EN_ATTENTE" }), MARKETING).geste?.cle).toBe("DECIDER");
  });

  it("LA PORTE DU DG dans la frise : absente quand elle n'est pas requise, puis à venir, en cours, faite ou refusée", () => {
    expect(etapesDuPoste(pret({ porteDg: "NON_REQUISE" })).map((e) => e.cle)).not.toContain("DG");
    expect(etapesDuPoste(pret()).map((e) => e.cle)).not.toContain("DG");
    const dg = (p: FaitsPoste) => etapesDuPoste(p).find((e) => e.cle === "DG");
    expect(etapesDuPoste(pret({ porteDg: "EN_ATTENTE" })).map((e) => e.cle)).toEqual(["CHIFFRE", "MARKETING", "DG", "BC", "FACTURE", "PAIEMENT"]);
    expect(dg(pret({ porteDg: "EN_ATTENTE" }))?.etat).toBe("EN_COURS");
    expect(dg(poste({ status: "PENDING", amountEstimated: 5, porteDg: "EN_ATTENTE" }))?.etat).toBe("A_VENIR");
    expect(dg(pret({ porteDg: "VALIDEE" }))?.etat).toBe("FAIT");
    expect(dg(pret({ porteDg: "A_REVOIR" }))?.etat).toBe("REFUSE");
  });

  it("LE BUDGET EN PARALLÈLE DU BC (recette 24/11/2026) : montant d'abord ; puis le BC n'attend pas le budget — le paiement, si", () => {
    const sansMontant = poste({ status: "APPROVED", amountEstimated: 120_000 });
    expect(prochainPas(sansMontant, MARKETING).geste?.cle).toBe("MONTANT");
    const sansBudget = poste({ status: "APPROVED", amountGranted: 120_000 });
    // Le BC suit son chemin sans budget…
    expect(prochainPas(sansBudget, DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    // …et « Choisir le budget » s'offre à côté, à la Direction Marketing seule ; les autres lisent qui on attend.
    expect(pasBudget(sansBudget, MARKETING)).toEqual({ geste: { cle: "BUDGET", libelle: "Choisir le budget" }, attente: null });
    expect(pasBudget(sansBudget, DEMANDEUR)).toEqual({ geste: null, attente: "En attente — la Direction Marketing choisit le budget." });
    expect(pasBudget(sansBudget, regard({ ...MARKETING, fige: true }))?.geste).toBeNull();
    expect(pasBudget(pret(), MARKETING)).toBeNull();
    expect(pasBudget(poste({ status: "PENDING", amountEstimated: 5 }), MARKETING)).toBeNull();
    // LE PAIEMENT ATTEND LE BUDGET : un BC signé sans budget ne propose pas « Déposer la facture et demander le paiement ».
    expect(prochainPas({ ...sansBudget, bc: "SIGNE" }, DEMANDEUR)).toEqual({ geste: null, attente: "En attente — la Direction Marketing choisit le budget." });
    expect(prochainPas({ ...sansBudget, bc: "SIGNE" }, MARKETING).geste?.cle).toBe("BUDGET");
    expect(prochainPas(pret(), DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    expect(prochainPas(pret(), regard()).attente).toMatch(/demandeur/);
  });

  it("« CHOISIR LE BUDGET » À CÔTÉ DU PAS PRINCIPAL (recette du 01/12/2026) : un geste ne se cache jamais derrière un autre — seule une redite se tait", () => {
    // La billetterie accordée de la recette : qui regarde demande le BC ET tient la Direction Marketing.
    const billetterie = poste({ kind: "TICKETING", status: "APPROVED", amountGranted: 120_000 });
    const lesDeux = regard({ canEdit: true, canAllocate: true, validation: { operations: false, marketing: true } });
    const pas = prochainPas(billetterie, lesDeux);
    const budget = pasBudget(billetterie, lesDeux);
    expect(pas.geste?.libelle).toBe("Demander l'émission du BC");
    // Ce qui faisait tomber la règle d'avant : deux gestes, deux attentes `null` — comparées égales, le budget se taisait.
    expect(pas.attente).toBeNull();
    expect(budget?.attente).toBeNull();
    // (1) Geste principal + geste du budget : les deux boutons.
    expect(budgetAffiche(pas, budget)).toEqual({ geste: { cle: "BUDGET", libelle: "Choisir le budget" }, attente: null });
    // Le geste du demandeur, et sous lui l'attente du budget ; une attente principale AUTRE, et le bouton de la Direction Marketing.
    expect(budgetAffiche(prochainPas(billetterie, DEMANDEUR), pasBudget(billetterie, DEMANDEUR))).toEqual({ geste: null, attente: ATTENTE_BUDGET });
    expect(prochainPas(billetterie, MARKETING).attente).toMatch(/demandeur/);
    expect(budgetAffiche(prochainPas(billetterie, MARKETING), pasBudget(billetterie, MARKETING))?.geste?.cle).toBe("BUDGET");
    // (2) Deux attentes, la même phrase (BC signé : le paiement attend le budget) — dite une fois.
    const bcSigne = { ...billetterie, bc: "SIGNE" as const };
    expect(prochainPas(bcSigne, DEMANDEUR).attente).toBe(ATTENTE_BUDGET);
    expect(budgetAffiche(prochainPas(bcSigne, DEMANDEUR), pasBudget(bcSigne, DEMANDEUR))).toBeNull();
    // (3) Le pas principal EST « Choisir le budget » : un seul bouton.
    expect(prochainPas(bcSigne, lesDeux).geste?.cle).toBe("BUDGET");
    expect(budgetAffiche(prochainPas(bcSigne, lesDeux), pasBudget(bcSigne, lesDeux))).toBeNull();
    // (4) Rien à choisir (budget posé, poste non accordé) : rien à montrer.
    expect(budgetAffiche(prochainPas(pret(), lesDeux), pasBudget(pret(), lesDeux))).toBeNull();
    expect(budgetAffiche({ geste: null, attente: "En attente — chez la Direction Marketing (montant et budget)." }, null)).toBeNull();
    // L'attente déjà dite AUTREMENT par le pas principal (le parcours agence, à la facture) se tait — le geste, jamais.
    const parcours = { geste: null, attente: "Réceptionné — le paiement attend le budget : la Direction Marketing le choisit." };
    expect(budgetAffiche(parcours, pasBudget(billetterie, DEMANDEUR), true)).toBeNull();
    expect(budgetAffiche(parcours, pasBudget(billetterie, DEMANDEUR))?.attente).toBe(ATTENTE_BUDGET);
    expect(budgetAffiche(parcours, pasBudget(billetterie, lesDeux), true)?.geste?.cle).toBe("BUDGET");
  });

  it("la demande du BC est un geste d'EXÉCUTION : elle reste offerte sur une demande clôturée (§118.151)", () => {
    expect(prochainPas(pret(), regard({ canEdit: true, fige: true })).geste?.cle).toBe("DEMANDER_BC");
  });

  it("un BC refusé par le centre se redemande — le libellé le dit", () => {
    expect(prochainPas(pret({ orderStage: "REFUSED" }), DEMANDEUR).geste?.libelle).toBe("Redemander l'émission du BC");
  });

  it("le BC : centre (au-dessus du seuil), assistante, vérification par le demandeur, signature des Finances", () => {
    const auCentre = pret({ orderStage: "REQUESTED", demandeBC: "CHEZ_ASSISTANTE" });
    expect(prochainPas(auCentre, regard({ canViserBC: true })).geste?.cle).toBe("VISER_BC");
    expect(prochainPas(auCentre, DEMANDEUR).attente).toMatch(/centre Ad & Pro/);
    const chezElle = pret({ orderStage: "DIRECTION_OK", demandeBC: "CHEZ_ASSISTANTE" });
    expect(prochainPas(chezElle, DEMANDEUR).attente).toMatch(/chez l'assistante de direction/);
    const depose = { ...chezElle, demandeBC: "DEPOSE" as const };
    expect(prochainPas(depose, regard({ canEdit: true, verifieLeBC: true })).geste?.cle).toBe("VERIFIER_BC");
    // Le demandeur d'un autre — pas celui qui a demandé le BC — ne vérifie pas.
    expect(prochainPas(depose, DEMANDEUR).geste).toBeNull();
    const aSigner = pret({ orderStage: "DIRECTION_OK", bc: "A_SIGNER" });
    expect(prochainPas(aSigner, DEMANDEUR)).toEqual({ geste: null, attente: "En attente de signature — chez les Finances." });
    // Signé : le demandeur dépose la facture. C'est le SEUL chemin qui ouvre le paiement d'un poste à BC.
    const signe = pret({ orderStage: "DIRECTION_OK", bc: "SIGNE" });
    expect(prochainPas(signe, DEMANDEUR).geste?.cle).toBe("DEMANDER_PAIEMENT");
    expect(prochainPas(signe, regard()).attente).toMatch(/facture/);
  });

  /**
   * DÉFAUT NOMMÉ (§118.204, rapporté et NON corrigé ici — `prochainPas`) : un poste d'AVANT la règle, visé
   * (`DIRECTION_OK`) sans demande de pièce ouverte, attend « l'assistante » pour toujours. L'action accepte
   * de lui envoyer la demande (`requestAdProItemOrder`, branche « demande d'avant la règle » —
   * `postes-chaine-flow.test.ts` le joue), mais la carte ne propose pas ce geste : un geste accepté que
   * l'écran n'offre jamais (§118.83, à l'envers). Réparé : la carte le propose.
   */
  it("un BC visé d'avant la règle, sans demande à l'assistante : la carte propose de la lui envoyer", () => {
    const avant = pret({ orderStage: "DIRECTION_OK", demandeBC: "AUCUNE" });
    expect(prochainPas(avant, DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
  });

  /**
   * SPONSORING DIRECT : LA PIÈCE EXIGÉE EST LA PROFORMA / LETTRE (Direction, 05/10). La frise nomme ce qui
   * est exigé et le dit FAIT dès que la pièce est là ; le geste le dit aussi ; la facture n'est nulle part
   * obligatoire — et le sponsoring INDIRECT garde son « Facture » : sans ce témoin, un libellé qui dirait
   * « Pro forma » partout passerait.
   */
  it("un sponsoring DIRECT nomme la proforma / lettre — la facture n'y est plus exigée ; l'INDIRECT garde la facture", () => {
    const p = pret({ kind: "ASSOCIATION_SUPPORT", amountGranted: 300_000 });
    expect(etapesDuPoste(p).find((e) => e.cle === "FACTURE")?.libelle).toBe("Pro forma / lettre");
    expect(prochainPas(p, DEMANDEUR).geste?.libelle).toMatch(/proforma \/ lettre de demande/);
    expect(prochainPas(p, DEMANDEUR).geste?.libelle).not.toMatch(/facture/i);
    expect(prochainPas(p, regard({ canAllocate: true })).attente).toMatch(/proforma ou la lettre de demande/);
    // La pièce posée (un devis non annulé au poste) : l'étape est FAITE sans qu'aucune facture existe.
    expect(etapesDuPoste({ ...p, devis: 1, factures: 0 }).find((e) => e.cle === "FACTURE")?.etat).toBe("FAIT");
    expect(etapesDuPoste({ ...p, devis: 0, factures: 0 }).find((e) => e.cle === "FACTURE")?.etat).not.toBe("FAIT");
    // Le TÉMOIN : un sponsoring indirect (poste d'un autre genre) garde le mot « Facture ».
    const autre = pret({ kind: "OTHER", orderStage: "DIRECTION_OK", bc: "SIGNE" });
    expect(etapesDuPoste(autre).find((e) => e.cle === "FACTURE")?.libelle).toBe("Facture");
    expect(prochainPas(autre, DEMANDEUR).geste?.libelle).toMatch(/Déposer la facture/);
  });

  it("CLIQUET — la carte d'un poste direct demande la proforma / lettre (fichier exigé), et la facture n'y est qu'un second champ facultatif", async () => {
    const { readFileSync } = await import("node:fs");
    const src = lireSources("src/modules/ad-pro/ecrans/items-panel.tsx", "src/modules/ad-pro/ecrans/postes/").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(src, "le libellé vient de la source unique, selon la nature du poste").toMatch(/libelleFichier=\{direct \? justificatif : undefined\}/);
    expect(src).toMatch(/const justificatif = justificatifDirect\(item\);/);
    expect(src, "le fichier de la proforma est exigé sauf s'il est déjà sur le poste").toMatch(/fichierObligatoire=\{!\(direct && /);
    expect(src, "la facture est un champ facultatif propre au sponsoring direct").toMatch(/factureFacultative=\{direct\}/);
    expect(src, "un second champ fichier porte la facture facultative").toContain('name="facture"');
    expect(src, "le texte de la carte dit que la facture est facultative").toMatch(/la facture est facultative/);
    expect(src, "et que le sponsoring indirect la garde obligatoire").toMatch(/La facture est obligatoire\./);
  });

  it("`facturePourPayer` : exigée partout SAUF pour un versement direct à l'association", () => {
    expect(facturePourPayer("ASSOCIATION_SUPPORT")).toBe(false);
    for (const k of ["OTHER", "TRAVEL", "CATERING", "PRINTING"] as const) expect(facturePourPayer(k), k).toBe(true);
    expect(LIBELLE_JUSTIFICATIF_DIRECT).toBe("Proforma / lettre de demande de sponsoring");
  });

  // RECETTE 01/12/2026 — l'abonnement d'une autre demande, payé en direct sur pro forma : « Joindre la proforma / lettre de
  // demande de sponsoring » lui demandait une pièce qui n'existe pas. La lettre n'est nommée que pour le sponsoring direct.
  it("un poste payé en direct par sa VOIE (pas un sponsoring) demande la proforma — jamais la lettre de demande de sponsoring", () => {
    expect(justificatifDirect({ kind: "ASSOCIATION_SUPPORT" })).toBe(LIBELLE_JUSTIFICATIF_DIRECT);
    expect(justificatifDirect({ kind: "OTHER" })).toBe("Proforma");
    const abonnement = pret({ kind: "OTHER", voie: "DIRECT", amountGranted: 285_600 });
    expect(prochainPas(abonnement, DEMANDEUR).geste).toEqual({ cle: "DEMANDER_PAIEMENT", libelle: "Joindre la proforma et demander le paiement" });
    expect(prochainPas(abonnement, regard({ canAllocate: true })).attente).toBe("Le demandeur joint la proforma pour demander le paiement.");
    expect(prochainPas(abonnement, regard({ canEdit: true, operationDecidee: false })).attente).toBe("La proforma se joindra quand l'opération sera accordée.");
    expect(etapesDuPoste(abonnement).find((e) => e.cle === "FACTURE")?.libelle).toBe("Pro forma");
    // Le TÉMOIN : le sponsoring direct garde sa lettre, mot pour mot.
    const sponsoring = pret({ kind: "ASSOCIATION_SUPPORT", voie: "DIRECT", amountGranted: 300_000 });
    expect(prochainPas(sponsoring, DEMANDEUR).geste?.libelle).toBe("Joindre la proforma / lettre de demande et demander le paiement");
    expect(prochainPas(sponsoring, regard({ canEdit: true, operationDecidee: false })).attente).toBe("La proforma ou la lettre de demande se joindra quand l'opération sera accordée.");
    expect(etapesDuPoste(sponsoring).find((e) => e.cle === "FACTURE")?.libelle).toBe("Pro forma / lettre");
  });

  it("DES LIGNES DE DEVIS VALIDÉES : le BC est né, le geste est « Vérifier et valider le BC » (« les BC (N) » pour plusieurs devis, Direction 11/2026), jamais « demander » — et il cède à une demande déjà chez l'assistante (§118.206)", () => {
    const avec = (n: number, extra = {}) => faitsDuPoste({
      kind: "PRINTING", status: "APPROVED", amountEstimated: 10, amountGranted: 9, budgetCategoryId: "b", orderStage: "NONE",
      expenseOrderId: null, expenseOrder: null, lignesStock: [], orderSansCentre: false, opsDecidedAt: "2026-10-01", demandeBC: null,
      devisLignes: Array.from({ length: n }, () => ({ etat: "A_GENERER" })), ...extra,
    });
    expect(prochainPas(avec(1), DEMANDEUR).geste).toEqual({ cle: "GENERER_BC", libelle: "Vérifier et valider le BC" });
    expect(prochainPas(avec(3), DEMANDEUR).geste).toEqual({ cle: "GENERER_BC", libelle: "Vérifier et valider les BC (3)" });
    // Aucun devis à générer (aucune ligne validée, ou tous à jour) : le geste d'avant, demander le BC.
    expect(prochainPas(avec(0), DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    expect(prochainPas(avec(0, { devisLignes: [{ etat: "A_JOUR" }, { etat: "AUCUNE_LIGNE" }] }), DEMANDEUR).geste?.cle).toBe("DEMANDER_BC");
    // Seul le demandeur génère (la même porte que « demander le BC »).
    expect(prochainPas(avec(2), regard({ canEdit: false })).geste?.cle).not.toBe("GENERER_BC");
    // Une demande déjà chez l'assistante : on n'offre pas un second chemin pour le même BC.
    // (une demande ouverte a toujours pris la marche : le poste est « demandé », jamais « à demander »).
    expect(prochainPas(avec(2, { orderStage: "REQUESTED", demandeBC: { etat: "CHEZ_ASSISTANTE" as const } }), DEMANDEUR).geste?.cle).not.toBe("GENERER_BC");
    expect(prochainPas(avec(2, { orderStage: "DIRECTION_OK", demandeBC: { etat: "DEPOSE" as const } }), DEMANDEUR).geste?.cle).not.toBe("GENERER_BC");
    // Un poste dont la marche est prise par une génération (« demandé », sans demande chez l'assistante) : la suite se génère encore.
    expect(prochainPas(avec(1, { orderStage: "DIRECTION_OK" }), DEMANDEUR).geste?.cle).toBe("GENERER_BC");
  });

  // RECETTE 01/12/2026 — après « Tout valider (2) », « Vérifier et valider le BC » ne se voyait qu'après F5 : le geste n'a pas de
  // bouton en tête de carte, et la chaîne des pièces restait sur l'onglet « Devis » ouvert pour valider les lignes.
  it("LE GESTE QUI NAÎT D'UN AUTRE Y CONDUIT : un geste de case qui apparaît ouvre sa case ; un rafraîchissement sans changement ne déplace rien", () => {
    expect(caseDuGeste("GENERER_BC")).toBe("bc");
    expect(caseDuGeste("PAIEMENT_A_DEMANDER")).toBe("paiement");
    for (const cle of ["DEMANDER_BC", "DEMANDER_PAIEMENT", "SOUMETTRE", "BUDGET"] as const) expect(caseDuGeste(cle), cle).toBeNull();
    expect(caseDuGeste(null)).toBeNull();
    // La validation des lignes fait naître le BC à vérifier : la carte va à la case « Bon de commande ».
    expect(caseAOuvrir("DEMANDER_BC", "GENERER_BC")).toBe("bc");
    expect(caseAOuvrir(null, "GENERER_BC")).toBe("bc");
    expect(caseAOuvrir("GENERER_BC", "PAIEMENT_A_DEMANDER")).toBe("paiement");
    // Le même geste après un rafraîchissement : la personne reste où elle est.
    expect(caseAOuvrir("GENERER_BC", "GENERER_BC")).toBeNull();
    // Un geste qui a son bouton, ou plus de geste : rien ne s'ouvre.
    expect(caseAOuvrir("GENERER_BC", "DEMANDER_BC")).toBeNull();
    expect(caseAOuvrir("GENERER_BC", null)).toBeNull();
  });

  it("un sponsoring DIRECT se paie sur facture, sans BC — et jamais avant que l'opération soit accordée", () => {
    const p = pret({ kind: "ASSOCIATION_SUPPORT", amountGranted: 300_000 });
    expect(etapesDuPoste(p).map((e) => e.cle)).toEqual(["CHIFFRE", "MARKETING", "FACTURE", "PAIEMENT"]);
    expect(prochainPas(p, DEMANDEUR).geste?.cle).toBe("DEMANDER_PAIEMENT");
    expect(prochainPas(p, regard({ canEdit: true, operationDecidee: false })).geste).toBeNull();
    // Jamais « demander un BC » sur un versement direct.
    expect(prochainPas(p, DEMANDEUR).geste?.cle).not.toBe("DEMANDER_BC");
    expect(prochainPas(poste({ kind: "ASSOCIATION_SUPPORT" }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
  });

  it("le paiement demandé : le poste attend le centre de paiement, puis il est arrivé au bout", () => {
    const emis = pret({ orderStage: "ISSUED", expenseOrderId: "o", expenseOrderStatus: "PENDING", bc: "SIGNE", factures: 1 });
    expect(prochainPas(emis, MARKETING)).toEqual({ geste: null, attente: "Paiement en cours — chez le centre de paiement." });
    expect(prochainPas({ ...emis, expenseOrderStatus: "PAID" }, MARKETING)).toEqual({ geste: null, attente: null });
    expect(etapesDuPoste({ ...emis, expenseOrderStatus: "PAID" }).every((e) => e.etat === "FAIT")).toBe(true);
    // Sans facture, l'étape « Facture » n'est pas faite : on ne dit pas « fait » ce qui n'a pas eu lieu.
    expect(etapesDuPoste({ ...emis, factures: 0 }).find((e) => e.cle === "FACTURE")?.etat).not.toBe("FAIT");
  });

  it("la frise dit un refus là où il a eu lieu — à l'accord de la Direction Marketing (un seul temps), ou au BC", () => {
    // Avec ou sans `opsDecidedAt` (un refus d'avant la règle au « premier temps »), le refus se lit au seul accord.
    for (const opsDecidedAt of [null, "2026-10-01"]) {
      const refuse = etapesDuPoste(poste({ status: "REJECTED", amountEstimated: 5, opsDecidedAt }));
      expect(refuse.find((e) => e.cle === "MARKETING")?.etat).toBe("REFUSE");
      expect(refuse.map((e) => e.cle)).not.toContain("OPERATIONS");
    }
    expect(etapesDuPoste(pret({ orderStage: "REFUSED" })).find((e) => e.cle === "BC")?.etat).toBe("REFUSE");
  });
});

describe("la traduction des faits d'un poste — une seule, lue par l'écran et par le banc (§118.175)", () => {
  it("garde ce qui DÉCIDE de l'étape : le BC sous le seuil, l'ordre, les articles, le premier temps, la demande de BC, les pièces", () => {
    // Ce qui le ferait tomber : perdre `orderSansCentre` (l'écran dirait « validé » d'un BC qu'aucun
    // centre n'a vu, §118.149), le statut de l'ordre, `opsDecidedAt` (la Direction Marketing verrait
    // DECIDER avant les opérations), l'état de la demande de BC ou l'étape du BC au registre.
    const brut = {
      kind: "STAND" as const, status: "APPROVED" as const, amountEstimated: 10, amountGranted: 9, budgetCategoryId: "b",
      orderStage: "DIRECTION_OK" as const, expenseOrderId: "e", expenseOrder: { status: "PAID" }, lignesStock: [{}, {}], orderSansCentre: true,
      opsDecidedAt: "2026-10-01", demandeBC: { etat: "DEPOSE" as const }, pieces: { bc: { etape: "SIGNE" as const }, factures: [{}] },
    };
    const f = faitsDuPoste(brut);
    expect(f).toEqual({
      kind: "STAND", voie: null, status: "APPROVED", amountEstimated: 10, amountGranted: 9, budgetCategoryId: "b",
      orderStage: "DIRECTION_OK", expenseOrderId: "e", expenseOrderStatus: "PAID", expenseOrderCentral: null, lignesStock: 2, orderSansCentre: true,
      opsDecidedAt: "2026-10-01", demandeBC: "DEPOSE", bc: "SIGNE", factures: 1, devis: 0, devisAGenerer: 0,
    });
    // La décision du centre de paiement voyage aussi (audit Ad & Pro, 14/10) : un ordre refusé n'est pas « en cours ».
    expect(faitsDuPoste({ ...brut, expenseOrder: { status: "PENDING", centralStatus: "REFUSED" } }).expenseOrderCentral).toBe("REFUSED");
    const vide = faitsDuPoste({ ...brut, expenseOrder: null, lignesStock: [], demandeBC: null, pieces: undefined, opsDecidedAt: null });
    expect(vide).toMatchObject({ expenseOrderStatus: null, demandeBC: "AUCUNE", bc: null, factures: 0, opsDecidedAt: null });
    // Un BC au registre dont l'étape ne se lit pas (hors circuit) reste un BC : « pas de BC » serait faux.
    expect(faitsDuPoste({ ...brut, pieces: { bc: { etape: null }, factures: [] } }).bc).toBe("HORS_CIRCUIT");
    // La proforma / lettre d'un sponsoring direct est un DEVIS du poste : seuls les devis NON annulés comptent.
    expect(faitsDuPoste({ ...brut, pieces: { bc: null, factures: [], devis: [{ annulee: false }, { annulee: true }, {}] } }).devis).toBe(2);
    // LES FICHES PAR PERSONNE (Direction, 06/10) : comptées quand le chargeur les rend, jamais devinées sinon.
    expect(faitsDuPoste(brut).fichesPersonnes).toBeUndefined();
    expect(faitsDuPoste({ ...brut, voyageurs: [{}, {}], hebergements: [] }).fichesPersonnes).toBe(2);
    expect(faitsDuPoste({ ...brut, voyageurs: [], hebergements: [{}], priseEnChargeIndirecte: true })).toMatchObject({ fichesPersonnes: 1, priseEnChargeIndirecte: true });
  });
});

describe("une fiche par personne avant de soumettre (Direction, 06/10)", () => {
  const chiffre = { amountEstimated: 50_000 };
  it("billetterie sans voyageur, hôtellerie sans fiche : « Soumettre » n'est pas offert — l'attente dit quoi faire", () => {
    const billet = prochainPas(poste({ kind: "TICKETING", ...chiffre, fichesPersonnes: 0 }), DEMANDEUR);
    expect(billet.geste).toBeNull();
    expect(billet.attente).toMatch(/au moins un voyageur/);
    const hotel = prochainPas(poste({ kind: "ACCOMMODATION", ...chiffre, fichesPersonnes: 0 }), DEMANDEUR);
    expect(hotel.geste).toBeNull();
    expect(hotel.attente).toMatch(/au moins une fiche hôtellerie/);
  });
  it("une fiche suffit ; en sponsoring indirect, aucune n'est exigée", () => {
    expect(prochainPas(poste({ kind: "TICKETING", ...chiffre, fichesPersonnes: 1 }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
    expect(prochainPas(poste({ kind: "ACCOMMODATION", ...chiffre, fichesPersonnes: 0, priseEnChargeIndirecte: true }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
    // Témoin : une autre nature sans fiche se soumet.
    expect(prochainPas(poste({ kind: "STAND", ...chiffre, fichesPersonnes: 0 }), DEMANDEUR).geste?.cle).toBe("SOUMETTRE");
  });
  it("plus de « chiffrer » : un poste non chiffré sans sa fiche attend la fiche, pas un montant", () => {
    // Sans chiffre, la fiche reste exigée : le montant viendra des devis, les personnes logées non (23/11/2026).
    expect(prochainPas(poste({ kind: "ACCOMMODATION", fichesPersonnes: 0 }), DEMANDEUR).geste).toBeNull();
  });
});

describe("un poste payé directement n'a pas d'étape « Bon de commande » (recette 21/11/2026)", () => {
  it("le verrou du paiement direct (orderStage ISSUED, sans pièce BC) ne fait pas naître de BC", () => {
    const paye = pret({ kind: "ASSOCIATION_SUPPORT", voie: "DIRECT", amountGranted: 300_000, orderStage: "ISSUED", expenseOrderId: "od", expenseOrderStatus: "PAID", devis: 1 });
    const cles = etapesDuPoste(paye).map((e) => e.cle);
    expect(cles).not.toContain("BC");
    expect(etapesDuPoste(paye).find((e) => e.cle === "PAIEMENT")?.etat).toBe("FAIT");
  });

  it("un poste sans BC qui en a vraiment un (pièce, ou demande en cours) le montre toujours", () => {
    expect(etapesDuPoste(pret({ kind: "ASSOCIATION_SUPPORT", orderStage: "REQUESTED" })).map((e) => e.cle)).toContain("BC");
    expect(etapesDuPoste(pret({ kind: "ASSOCIATION_SUPPORT", orderStage: "ISSUED", bc: "SIGNE" })).map((e) => e.cle)).toContain("BC");
  });
});

describe("la facture déposée : le geste devient « Demander le paiement » (recette du 23/11/2026)", () => {
  /*
   * Ce qui le ferait tomber : la carte qui garde « Déposer la facture et demander le paiement » une fois la facture là — le
   * bouton ne rouvrait que la case « Facture », et « Demander le paiement » restait caché sous l'onglet « Paiement ».
   */
  const bc = (id: string, etape: "SIGNE" | "A_SIGNER" = "SIGNE") => ({ id, etape });
  const facture = (bcIds: string[], annulee = false) => ({ annulee, controle: { bcIds } });

  it("`toutEstFacture` : chaque BC vivant signé est couvert par une facture non annulée — sinon non", () => {
    expect(toutEstFacture({ bcs: [], factures: [] }), "pas de BC : rien à facturer ici").toBe(false);
    expect(toutEstFacture({ bcs: [bc("a")], factures: [] })).toBe(false);
    expect(toutEstFacture({ bcs: [bc("a")], factures: [facture(["a"])] })).toBe(true);
    expect(toutEstFacture({ bcs: [bc("a")], factures: [facture(["a"], true)] }), "une facture annulée ne couvre rien").toBe(false);
    expect(toutEstFacture({ bcs: [bc("a")], factures: [{ annulee: false, controle: null }] }), "une facture sans contrôle ne dit pas quel BC elle couvre").toBe(false);
    expect(toutEstFacture({ bcs: [bc("a"), bc("b")], factures: [facture(["a"])] }), "deux BC, une seule facture : il en manque une").toBe(false);
    expect(toutEstFacture({ bcs: [bc("a"), bc("b")], factures: [facture(["a", "b"])] }), "une facture pour deux BC").toBe(true);
    expect(toutEstFacture({ bcs: [bc("a"), bc("b", "A_SIGNER")], factures: [facture(["a", "b"])] }), "un BC pas encore signé").toBe(false);
  });

  it("la traduction des faits lit la couverture quand le chargeur rend les BC — jamais devinée sinon", () => {
    const brut = {
      kind: "TICKETING" as const, status: "APPROVED" as const, amountEstimated: null, amountGranted: 80_000, budgetCategoryId: "b",
      orderStage: "DIRECTION_OK" as const, expenseOrderId: null, expenseOrder: null, lignesStock: [],
    };
    expect(faitsDuPoste({ ...brut, pieces: { bc: { etape: "SIGNE" }, factures: [facture(["a"])] } }).toutFacture).toBeUndefined();
    expect(faitsDuPoste({ ...brut, pieces: { bc: { etape: "SIGNE" }, bcs: [bc("a")], factures: [facture(["a"])] } }).toutFacture).toBe(true);
    expect(faitsDuPoste({ ...brut, pieces: { bc: { etape: "SIGNE" }, bcs: [bc("a")], factures: [] } }).toutFacture).toBe(false);
  });

  it("BC signé, facture déposée : « Demander le paiement » pour le demandeur, l'attente le dit aux autres ; la case Paiement est en cours", () => {
    const signe = pret({ kind: "TICKETING", orderStage: "DIRECTION_OK", bc: "SIGNE", factures: 0 });
    expect(prochainPas(signe, DEMANDEUR).geste).toEqual({ cle: "DEMANDER_PAIEMENT", libelle: "Déposer la facture et demander le paiement" });
    const facturee = { ...signe, factures: 1, toutFacture: true };
    expect(prochainPas(facturee, DEMANDEUR).geste).toEqual({ cle: "PAIEMENT_A_DEMANDER", libelle: "Demander le paiement" });
    expect(prochainPas(facturee, regard())).toEqual({ geste: null, attente: "Facture déposée — le demandeur demande le paiement." });
    const etapes = etapesDuPoste(facturee);
    expect(etapes.find((e) => e.cle === "FACTURE")?.etat).toBe("FAIT");
    expect(etapes.find((e) => e.cle === "PAIEMENT")?.etat, "l'onglet « Paiement » s'ouvre de lui-même").toBe("EN_COURS");
    expect(etapesDuPoste(signe).find((e) => e.cle === "PAIEMENT")?.etat).toBe("A_VENIR");
    // Une facture d'un BC sur deux : le geste reste de déposer celle qui manque.
    expect(prochainPas({ ...signe, factures: 1, toutFacture: false }, DEMANDEUR).geste?.cle).toBe("DEMANDER_PAIEMENT");
    // Le paiement demandé : le poste attend le centre, plus aucun geste.
    expect(prochainPas({ ...facturee, expenseOrderId: "o", expenseOrderStatus: "PENDING" }, DEMANDEUR).geste).toBeNull();
  });

  it("un poste payé sans BC garde son geste d'un seul tenant (justificatif + demande)", () => {
    const direct = pret({ kind: "ASSOCIATION_SUPPORT", voie: "DIRECT", orderStage: "DIRECTION_OK", bc: "SIGNE", toutFacture: true });
    expect(prochainPas(direct, DEMANDEUR).geste?.cle).toBe("DEMANDER_PAIEMENT");
    expect(etapesDuPoste(direct).find((e) => e.cle === "PAIEMENT")?.etat).toBe("A_VENIR");
  });
});

describe("l'en-tête d'un groupe « Sponsoring indirect » (recette du 23/11/2026, SPO-2026-021)", () => {
  const p = (id: string, kind: "TICKETING" | "STAND" | "PRINTING", amountGranted: number | null, amountEstimated: number | null = null, repartitionId: string | null = "r") =>
    ({ id, kind, amountGranted, amountEstimated, repartitionId });

  it("un stand scindé par agence compte dans le groupe : 80 000 + 1 309 000 + 217 770 = 1 606 770 DZD, 2 natures, 3 postes", () => {
    const items = [p("billets", "TICKETING", 80_000), p("stand", "STAND", 1_309_000), p("direct", "PRINTING", 280_000, null, null), p("stand-expo", "STAND", 217_770)];
    const groupes = grouperParRepartition(items);
    expect(groupes.map((g) => g.items.map((i) => i.id))).toEqual([["billets", "stand", "stand-expo"], ["direct"]]);
    expect(resumeRepartition(groupes[0]!.items)).toEqual({ total: 1_606_770, natures: 2, postes: 3 });
  });

  it("le total prend l'accordé, sinon l'estimé, sinon rien", () => {
    expect(resumeRepartition([p("a", "STAND", null, 50_000), p("b", "PRINTING", 20_000, 99_000), p("c", "PRINTING", null, null)])).toEqual({ total: 70_000, natures: 2, postes: 3 });
    expect(resumeRepartition([])).toEqual({ total: 0, natures: 0, postes: 0 });
  });
});
