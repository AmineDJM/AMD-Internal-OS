import { describe, expect, it } from "vitest";
import {
  categoriesQuiConviennent, moduleDeLaCategorie, naturesSansCategorie, phraseAucuneCategorie, refusCategoriePourDemande,
  type CategorieDeLEnveloppe, type CategoriePourControle, type DemandePourControle,
} from "./categorie-budgetaire";

/**
 * LA CATÉGORIE BUDGÉTAIRE CONVIENT À LA DEMANDE (point 9, 27/10) — nature, exercice, Business Unit.
 */

const enveloppe = (p: Partial<CategoriePourControle["enveloppe"]> = {}): CategoriePourControle["enveloppe"] => ({
  nom: "Ad & Pro 2026", isActive: true, modules: ["SPONSORING", "EVENTS", "CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "PROMO_MATERIAL", "AD_PRO_OTHER"],
  module: null, periodStart: new Date("2026-01-01T00:00:00Z"), periodEnd: new Date("2026-12-31T00:00:00Z"), businessUnitId: null, ...p,
});
const categorie = (p: Partial<CategoriePourControle> = {}): CategoriePourControle => ({
  nom: "Événements", module: "EVENTS", businessUnitId: null, ancetres: [], enveloppe: enveloppe(), ...p,
});
const demande = (p: Partial<DemandePourControle> = {}): DemandePourControle => ({
  nature: "CONGRESS_NATIONAL", date: new Date("2026-10-27T10:00:00Z"), businessUnitId: null, ...p,
});

describe("la nature de la demande", () => {
  it("« Événements » sur une PEC nationale est REFUSÉE, et le refus dit quoi choisir", () => {
    const r = refusCategoriePourDemande(categorie(), demande());
    expect(r).toMatch(/réservée aux dépenses « Événements »/);
    expect(r).toMatch(/prise en charge nationale/);
    expect(r).toMatch(/Prises en charge nationales/);
  });

  it("chaque nature passe sur sa catégorie", () => {
    const cas: [DemandePourControle["nature"], string][] = [
      ["SPONSORING", "SPONSORING"], ["CONGRESS_NATIONAL", "CONGRESS_NATIONAL"], ["CONGRESS_INTERNATIONAL", "CONGRESS_INTERNATIONAL"],
      ["EVENT", "EVENTS"], ["AD_PRO_OTHER", "AD_PRO_OTHER"], ["PROMO_MATERIAL", "PROMO_MATERIAL"],
    ];
    for (const [nature, module] of cas) expect(refusCategoriePourDemande(categorie({ module }), demande({ nature })), nature).toBeNull();
  });

  it("une PEC internationale ne pèse pas sur la catégorie des PEC nationales", () => {
    expect(refusCategoriePourDemande(categorie({ nom: "Congrès nationaux", module: "CONGRESS_NATIONAL" }), demande({ nature: "CONGRESS_INTERNATIONAL" }))).not.toBeNull();
  });

  it("une sous-catégorie sans module hérite de la nature de sa parente", () => {
    const sous = categorie({ nom: "Table ronde", module: null, ancetres: [{ nom: "Événements", module: "EVENTS", businessUnitId: null }] });
    expect(moduleDeLaCategorie(sous)).toBe("EVENTS");
    expect(refusCategoriePourDemande(sous, demande({ nature: "EVENT" }))).toBeNull();
    expect(refusCategoriePourDemande(sous, demande({ nature: "SPONSORING" }))).not.toBeNull();
  });

  it("sans module sur la catégorie, les modules de l'enveloppe décident", () => {
    const libre = categorie({ nom: "Divers", module: null, enveloppe: enveloppe({ nom: "Regulatory", modules: ["REGULATORY"] }) });
    expect(refusCategoriePourDemande(libre, demande())).toMatch(/ne couvre pas les dépenses « Prises en charge nationales »/);
    expect(refusCategoriePourDemande(categorie({ module: null, enveloppe: enveloppe({ modules: ["CONGRESS_NATIONAL"] }) }), demande())).toBeNull();
    // Le module principal (déprécié) compte aussi.
    expect(refusCategoriePourDemande(categorie({ module: null, enveloppe: enveloppe({ modules: [], module: "EVENTS" }) }), demande())).not.toBeNull();
  });

  it("une catégorie et une enveloppe qui ne disent AUCUNE nature ne contredisent rien", () => {
    expect(refusCategoriePourDemande(categorie({ module: null, enveloppe: enveloppe({ modules: [] }) }), demande())).toBeNull();
  });
});

describe("l'exercice de la demande", () => {
  const cat = categorie({ module: "CONGRESS_NATIONAL" });
  it("une demande de 2027 ne pèse pas sur l'enveloppe 2026", () => {
    expect(refusCategoriePourDemande(cat, demande({ date: new Date("2027-01-03T09:00:00Z") }))).toMatch(/exercice du 01\/01\/2026 au 31\/12\/2026/);
  });
  it("les bornes comptent au jour près (le 31/12 à 18 h est dans l'exercice)", () => {
    expect(refusCategoriePourDemande(cat, demande({ date: new Date("2026-12-31T18:00:00Z") }))).toBeNull();
    expect(refusCategoriePourDemande(cat, demande({ date: new Date("2026-01-01T00:00:00Z") }))).toBeNull();
    expect(refusCategoriePourDemande(cat, demande({ date: new Date("2025-12-31T23:00:00Z") }))).not.toBeNull();
  });
  it("une enveloppe désactivée ne reçoit plus rien", () => {
    expect(refusCategoriePourDemande(categorie({ module: "CONGRESS_NATIONAL", enveloppe: enveloppe({ isActive: false }) }), demande())).toMatch(/désactivée/);
  });
});

describe("la Business Unit du demandeur, quand elle est connue", () => {
  const cat = (p: Partial<CategoriePourControle> = {}) => categorie({ module: "CONGRESS_NATIONAL", ...p });
  it("une enveloppe d'une autre gamme est refusée ; la sienne passe", () => {
    const env = enveloppe({ businessUnitId: "bu-onco" });
    expect(refusCategoriePourDemande(cat({ enveloppe: env }), demande({ businessUnitId: "bu-cardio" }))).toMatch(/autre Business Unit/);
    expect(refusCategoriePourDemande(cat({ enveloppe: env }), demande({ businessUnitId: "bu-onco" }))).toBeNull();
  });
  it("une (sous-)catégorie rattachée à une autre gamme est refusée, même dans une enveloppe commune", () => {
    expect(refusCategoriePourDemande(cat({ businessUnitId: "bu-onco" }), demande({ businessUnitId: "bu-cardio" }))).not.toBeNull();
    expect(refusCategoriePourDemande(cat({ module: null, ancetres: [{ nom: "PEC", module: "CONGRESS_NATIONAL", businessUnitId: "bu-onco" }] }), demande({ businessUnitId: "bu-cardio" }))).not.toBeNull();
  });
  it("sans BU connue, ou sur une enveloppe commune, rien n'est refusé pour la gamme", () => {
    expect(refusCategoriePourDemande(cat({ enveloppe: enveloppe({ businessUnitId: "bu-onco" }) }), demande({ businessUnitId: null }))).toBeNull();
    expect(refusCategoriePourDemande(cat(), demande({ businessUnitId: "bu-cardio" }))).toBeNull();
  });
});

describe("le menu « Choisir le budget » ne propose que ce que la règle accepte (recette 01/12/2026)", () => {
  // La recette : « Ad & Pro 2026 » couvre cinq natures, pas les autres demandes ; ses catégories ne déclarent aucune nature.
  const adPro2026 = enveloppe({ modules: ["SPONSORING", "CONGRESS_INTERNATIONAL", "CONGRESS_NATIONAL", "EVENTS", "PROMO_MATERIAL"] });
  const materiel = categorie({ nom: "Materiel Promotionnel", module: null, enveloppe: adPro2026 });
  const autres = categorie({ nom: "Autres", module: "AD_PRO_OTHER", enveloppe: adPro2026 });
  const de2027 = categorie({ nom: "Divers 2027", module: null, enveloppe: enveloppe({ nom: "Ad & Pro 2027", periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd: new Date("2027-12-31T00:00:00Z") }) });
  const faits = new Map<string, CategoriePourControle | null>([["mat", materiel], ["aut", autres], ["d27", de2027], ["disparue", null]]);
  const options = [{ id: "mat", label: "Ad & Pro 2026 › Materiel Promotionnel" }, { id: "d27", label: "Ad & Pro 2027 › Divers 2027" }, { id: "aut", label: "Ad & Pro 2026 › Autres" }, { id: "disparue", label: "?" }, { id: "inconnue", label: "?" }];

  it("une autre demande Ad & Pro ne se voit pas proposer une enveloppe qui ne couvre pas sa nature — ni l'exercice d'après", () => {
    // Le refus vu en recette est bien celui que le menu évite désormais.
    expect(refusCategoriePourDemande(materiel, demande({ nature: "AD_PRO_OTHER" }))).toMatch(/ne couvre pas les dépenses « Autres demandes Ad & Pro »/);
    expect(categoriesQuiConviennent(options, faits, demande({ nature: "AD_PRO_OTHER" })).map((o) => o.id)).toEqual(["aut"]);
  });

  it("un événement garde « Materiel Promotionnel » (l'enveloppe couvre sa nature), dans l'ordre de la liste", () => {
    expect(categoriesQuiConviennent(options, faits, demande({ nature: "EVENT" })).map((o) => o.id)).toEqual(["mat"]);
  });

  it("une catégorie introuvable n'est jamais proposée (l'action la refuserait)", () => {
    const tout = categoriesQuiConviennent(options, faits, demande({ nature: "EVENT", date: new Date("2027-03-01T00:00:00Z") }));
    expect(tout.map((o) => o.id)).toEqual(["d27"]);
    expect(categoriesQuiConviennent([], faits, demande())).toEqual([]);
  });

  it("aucune catégorie : la phrase nomme les dépenses de la demande et où les ajouter", () => {
    expect(phraseAucuneCategorie("AD_PRO_OTHER")).toBe("Aucune catégorie de budget ne couvre les dépenses « Autres demandes Ad & Pro » de cette demande : en ajouter une dans Budget Marketing › Réglages (« Nouvelle catégorie », module associé à cette nature).");
    expect(phraseAucuneCategorie("EVENT")).toMatch(/« Événements »/);
    expect(phraseAucuneCategorie("CONGRESS_NATIONAL")).toMatch(/« Prises en charge nationales »/);
  });
});

/**
 * BUDGET MARKETING › RÉGLAGES (recette 01/12/2026) — « Ad & Pro 2026 » ne couvrait pas « Autres » et aucune catégorie n'y
 * était liée : l'écran doit le DIRE, avec la règle même du refus, et le geste qui complète ne doit créer que ce manque.
 */
describe("les natures qu'une enveloppe ne sait porter nulle part", () => {
  const cinq = ["SPONSORING", "CONGRESS_INTERNATIONAL", "CONGRESS_NATIONAL", "EVENTS", "PROMO_MATERIAL"];
  const adPro2026 = enveloppe({ modules: cinq });
  const cat = (id: string, nom: string, module: string | null, p: Partial<CategorieDeLEnveloppe> = {}): CategorieDeLEnveloppe => ({
    id, nom, module, parentId: null, businessUnitId: null, ...p,
  });
  // Telle que la recette l'a trouvée : des catégories qui ne déclarent aucune nature.
  const libres = [cat("m", "Materiel Promotionnel", null), cat("s", "Sponsoring", null), cat("e", "Événements", null)];
  const natures = (r: ReturnType<typeof naturesSansCategorie>) => r.map((n) => n.nature);

  it("« Ad & Pro 2026 » : seules les autres demandes ne trouvent aucune catégorie", () => {
    expect(naturesSansCategorie(adPro2026, libres)).toEqual([{ nature: "AD_PRO_OTHER", module: "AD_PRO_OTHER", libelle: "Autres demandes Ad & Pro" }]);
  });

  it("une catégorie liée au module ferme le manque, quel que soit son nom (« Autres demandes », créée à la main)", () => {
    expect(naturesSansCategorie(adPro2026, [...libres, cat("x", "Autres demandes", "AD_PRO_OTHER")])).toEqual([]);
  });

  it("le nom ne compte pas : une « Autres » sans module ne couvre pas ce que l'enveloppe ne couvre pas", () => {
    expect(natures(naturesSansCategorie(adPro2026, [...libres, cat("x", "Autres", null)]))).toEqual(["AD_PRO_OTHER"]);
  });

  it("une sous-catégorie porte la nature de sa parente — comme au refus", () => {
    const sans = enveloppe({ modules: [] });
    const arbre = [cat("p", "Autres", "AD_PRO_OTHER"), cat("f", "Divers", null, { parentId: "p" })];
    expect(natures(naturesSansCategorie(sans, arbre))).toEqual(["SPONSORING", "CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "EVENT", "PROMO_MATERIAL"]);
    // Une boucle de rattachement ne fait pas tourner l'écran.
    const boucle = [cat("a", "A", null, { parentId: "b" }), cat("b", "B", "EVENTS", { parentId: "a" })];
    expect(natures(naturesSansCategorie(sans, boucle))).toEqual(["SPONSORING", "CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "AD_PRO_OTHER", "PROMO_MATERIAL"]);
  });

  it("sans catégorie, aucune nature ne se porte — même celles que l'enveloppe couvre", () => {
    expect(natures(naturesSansCategorie(adPro2026, []))).toEqual(["SPONSORING", "CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "EVENT", "AD_PRO_OTHER", "PROMO_MATERIAL"]);
  });

  it("une enveloppe qui couvre toute la famille, ou le module principal (déprécié) : la couverture compte", () => {
    expect(naturesSansCategorie(enveloppe(), libres)).toEqual([]);
    expect(natures(naturesSansCategorie(enveloppe({ modules: [], module: "SPONSORING" }), [cat("d", "Divers", null)])))
      .toEqual(["CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "EVENT", "AD_PRO_OTHER", "PROMO_MATERIAL"]);
  });

  it("ni l'exercice ni la Business Unit de l'enveloppe ne fabriquent de manque", () => {
    const de2027 = enveloppe({ modules: cinq, businessUnitId: "bu-1", periodStart: new Date("2027-01-01T00:00:00Z"), periodEnd: new Date("2027-12-31T00:00:00Z") });
    expect(naturesSansCategorie(de2027, [...libres, cat("x", "Autres demandes", "AD_PRO_OTHER", { businessUnitId: "bu-2" })])).toEqual([]);
  });

  it("rien à dire d'une enveloppe désactivée, ni d'une enveloppe Marketing qui n'est pas Ad & Pro", () => {
    expect(naturesSansCategorie(enveloppe({ modules: cinq, isActive: false }), libres)).toEqual([]);
    expect(naturesSansCategorie(enveloppe({ modules: [] }), [])).toEqual([]);
    expect(naturesSansCategorie(enveloppe({ modules: [] }), [cat("d", "Digital", null), cat("r", "Relations presse", "COMMUNICATION")])).toEqual([]);
  });
});

describe("les points d'appel — partout où une catégorie est choisie pour une dépense Ad & Pro", () => {
  const appels: [fichier: string, n: number][] = [
    ["src/modules/ad-pro/actions-postes-decision.ts", 1], // accorder un poste
    ["src/modules/ad-pro/actions-postes.ts", 1], // changer son budget
    ["src/lib/actions/budget-depense-poste-actions.ts", 1], // imputer / changer le budget d'une dépense de poste
    ["src/modules/ad-pro/actions-congres.ts", 1], // validation définitive d'une PEC (ancien parcours)
    ["src/lib/actions/promo-budget-actions.ts", 1], // imputer un matériel promotionnel
  ];
  for (const [fichier, n] of appels) {
    it(`${fichier} appelle la règle (${n}×)`, async () => {
      const { readFileSync } = await import("node:fs");
      const src = readFileSync(fichier, "utf8");
      expect((src.match(/refusCategoriePourLaDemande\(/g) ?? []).length).toBe(n);
    });
  }
});
