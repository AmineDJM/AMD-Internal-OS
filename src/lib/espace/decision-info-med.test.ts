import { describe, expect, it } from "vitest";
import { CLE_DECISION_INFO_MED, OBJET_DECISION_INFO_MED, estDecisionInfoMed } from "@/lib/medical-info/decideur";
import { NATURES, natureDe, regrouperFile, type ElementFile } from "./aujourdhui";
import { grouperAFaire } from "./a-faire";

/**
 * « MON ESPACE / AUJOURD'HUI » — LA DÉCISION D'INFORMATION MÉDICALE PORTE SON NOM (recette du 20/12/2026, PN20b).
 *
 * Le pharmacien soumet sa lecture (« à déclarer à l'ANPP ? ») ou ses bons de versement : la demande va au Directeur des
 * Opérations. Yacine la lisait « 1 validation à faire » dans « Aujourd'hui », sans reconnaître l'information médicale. Le
 * centre d'actions donne désormais à cette ligne une clé à elle (`im-decision-…`) ; la file en fait la nature
 * « declaration-decision » — chapeau « Information médicale », verbe « Trancher », une décision : « Aujourd'hui ». Le titre
 * du lot est générique, chaque ligne nomme son dossier. Les autres validations ne bougent pas.
 */

const NOW = new Date("2026-12-20T10:00:00.000Z");
const ilYA = (j: number) => new Date(NOW.getTime() - j * 86_400_000).toISOString();

const decision = (id: string, dossier: string): ElementFile => ({
  key: `${CLE_DECISION_INFO_MED}${id}`, objet: `VALIDATION_REQUEST:req-${id}`,
  title: `Information médicale — Déclarer à l'ANPP : ${dossier}`, subtitle: "Décision du Directeur des Opérations",
  module: "Information médicale", href: `/validations?focus=${id}#val-${id}`, kind: "validation",
  deadline: null, depuis: ilYA(2), owner: "Pharmacien Test", statusLabel: "À trancher",
});
const validation: ElementFile = {
  key: "val-s9", objet: "VALIDATION_REQUEST:req-s9", title: "Achat de fournitures", subtitle: "Validation du bon de commande",
  module: "Validations", href: "/validations?focus=s9#val-s9", kind: "validation", deadline: null, depuis: ilYA(1), owner: "", statusLabel: "À valider",
};

describe("estDecisionInfoMed — la demande que le pharmacien fait trancher", () => {
  it("par sa nature, ou — pour les demandes d'avant — par l'objet qu'elle porte, sans nature", () => {
    expect(estDecisionInfoMed({ objectType: OBJET_DECISION_INFO_MED, entityType: "MEDICAL_INFO_DECLARATION" })).toBe(true);
    expect(estDecisionInfoMed({ objectType: OBJET_DECISION_INFO_MED, entityType: null })).toBe(true);
    expect(estDecisionInfoMed({ objectType: "", entityType: "MEDICAL_INFO_DECLARATION" })).toBe(true);
    expect(estDecisionInfoMed({ objectType: null, entityType: "MEDICAL_INFO_DECLARATION" })).toBe(true);
  });
  it("une autre nature, ou un autre objet : une validation ordinaire", () => {
    expect(estDecisionInfoMed({ objectType: "BON_DE_COMMANDE", entityType: "MEDICAL_INFO_DECLARATION" })).toBe(false);
    expect(estDecisionInfoMed({ objectType: "", entityType: "SPONSORING" })).toBe(false);
    expect(estDecisionInfoMed({ objectType: "", entityType: null })).toBe(false);
  });
});

describe("natureDe — la clé passe avant l'objet « VALIDATION_REQUEST: »", () => {
  it("la décision d'information médicale a sa nature ; une validation ordinaire garde la sienne", () => {
    expect(natureDe(decision("s1", "Congrès de cardiologie"))).toBe("declaration-decision");
    expect(natureDe(validation)).toBe("validation");
  });
  it("la nature : chapeau « Information médicale », verbe « Trancher », une décision", () => {
    expect(NATURES["declaration-decision"]).toMatchObject({ chapeau: "Information médicale", verbe: "Trancher", decision: true });
  });
});

describe("regrouperFile / grouperAFaire — le lot nommé, rangé dans « Aujourd'hui »", () => {
  it("une seule décision : le titre de sa nature, le sous-titre nomme le dossier — et elle est dans « Aujourd'hui »", () => {
    const lots = regrouperFile([decision("s1", "Congrès de cardiologie"), validation], NOW);
    const lot = lots.find((l) => l.nature === "declaration-decision")!;
    expect(lot.titre).toBe("Décision d'information médicale à trancher");
    expect(lot.chapeau).toBe("Information médicale");
    expect(lot.sousTitre).toContain("Congrès de cardiologie");
    expect(lot.geste).toEqual({ libelle: "Trancher", href: "/validations?focus=s1#val-s1" });
    // La validation ordinaire reste un lot à part, sous son propre nom.
    expect(lots.find((l) => l.nature === "validation")?.titre).toBe("Achat de fournitures");

    const aujourdhui = grouperAFaire(lots).groupes.find((g) => g.cle === "aujourdhui")!;
    const ligne = aujourdhui.lignes.find((l) => l.titre === "Décision d'information médicale à trancher");
    expect(ligne, "la décision est dans « Aujourd'hui »").toBeTruthy();
    expect(ligne!.sousTitre).toContain("Congrès de cardiologie");
    expect(ligne!.geste.libelle).toBe("Trancher");
  });

  it("deux décisions : « 2 décisions d'information médicale à trancher », chaque sous-ligne nomme son dossier", () => {
    const lots = regrouperFile([decision("s1", "Congrès de cardiologie"), decision("s2", "Journée de pneumologie")], NOW);
    expect(lots).toHaveLength(1);
    expect(lots[0]!.titre).toBe("2 décisions d'information médicale à trancher");
    const aujourdhui = grouperAFaire(lots).groupes.find((g) => g.cle === "aujourdhui")!;
    const ligne = aujourdhui.lignes.find((l) => l.titre === "2 décisions d'information médicale à trancher")!;
    expect(ligne.n).toBe(2);
    expect(ligne.sousLignes.map((s) => s.titre).join(" | ")).toMatch(/Congrès de cardiologie.*\|.*Journée de pneumologie|Journée de pneumologie.*\|.*Congrès de cardiologie/);
  });
});
