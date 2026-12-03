import { describe, expect, it } from "vitest";
import { devinerAction, proposerLigne, rapprocherArticle, type ArticlePourRapprochement } from "@/lib/promo-material/proposition-ligne-devis";

const article = (id: string, nom: string, quantite: number | null, actions: ArticlePourRapprochement["actions"] = [], promus: string[] = []): ArticlePourRapprochement =>
  ({ id, reference: `CAT-${id}`, nom, quantite, actions, promus });

describe("l'action d'une ligne lue se propose depuis sa désignation (Direction, 07/10)", () => {
  it("le verbe imprimé d'abord — le premier qui apparaît", () => {
    expect(devinerAction("Impression fiche posologique A4 recto verso")).toBe("IMPRESSION");
    expect(devinerAction("Conception et impression de dépliants")).toBe("CONCEPTION");
    expect(devinerAction("Création graphique — maquette du kakémono")).toBe("CONCEPTION");
    expect(devinerAction("Frais de livraison Alger")).toBe("LIVRAISON");
    expect(devinerAction("Transport et montage du stand")).toBe("LIVRAISON");
    expect(devinerAction("Montage et démontage du stand")).toBe("INSTALLATION");
    expect(devinerAction("Location stand 3x3 (2 jours)")).toBe("LOCATION");
    expect(devinerAction("Fabrication présentoir comptoir")).toBe("FABRICATION");
  });

  it("sinon la nature de l'objet ; rien quand rien ne la dit", () => {
    expect(devinerAction("Dépliant 3 volets 135 g")).toBe("IMPRESSION");
    expect(devinerAction("Présentoir de comptoir en PVC")).toBe("FABRICATION");
    expect(devinerAction("Kakémono 80x200")).toBe("FABRICATION");
    expect(devinerAction("Stylos personnalisés logo")).toBe("ACHAT");
    expect(devinerAction("Clé USB 16 Go")).toBe("ACHAT");
    expect(devinerAction("Divers")).toBeNull();
    expect(devinerAction("")).toBeNull();
  });
});

describe("l'article demandé se rapproche — un ex æquo ne choisit pas", () => {
  const articles = [
    article("k1", "Fiche posologique", 5000, ["CONCEPTION", "IMPRESSION"], ["Nivolex"]),
    article("k2", "Présentoir de comptoir", 20, ["FABRICATION"]),
    article("k3", "Stylo", 1000, ["ACHAT"]),
  ];

  it("par les mots partagés avec le nom (ou ce qu'il promeut)", () => {
    expect(rapprocherArticle({ designation: "Impression fiches posologiques A4", quantite: 2000 }, articles)).toBe("k1");
    expect(rapprocherArticle({ designation: "Présentoir comptoir PVC", quantite: 10 }, articles)).toBe("k2");
    expect(rapprocherArticle({ designation: "Dépliant Nivolex", quantite: 300 }, articles)).toBe("k1");
  });

  it("par la référence catalogue citée, ou une quantité égale à la quantité demandée", () => {
    expect(rapprocherArticle({ designation: "Article CAT-k3 personnalisé", quantite: 5 }, articles)).toBe("k3");
    expect(rapprocherArticle({ designation: "Objet publicitaire", quantite: 1000 }, articles)).toBe("k3");
  });

  it("rien de reconnaissable, ou deux articles à égalité : la ligne reste « en plus »", () => {
    expect(rapprocherArticle({ designation: "Frais de dossier", quantite: 1 }, articles)).toBeNull();
    const jumeaux = [article("x", "Affiche A3", 100), article("y", "Affiche A2", 100)];
    expect(rapprocherArticle({ designation: "Affiche", quantite: 100 }, jumeaux)).toBeNull();
    expect(rapprocherArticle({ designation: "Frais de dossier", quantite: 1 }, [])).toBeNull();
  });

  it("un seul article demandé sur le dossier : toute ligne le chiffre", () => {
    expect(rapprocherArticle({ designation: "Livraison", quantite: 1 }, [articles[0]])).toBe("k1");
  });

  it("sans verbe ni objet reconnu, l'action UNIQUE que l'article demande", () => {
    expect(proposerLigne({ designation: "Présentoir comptoir", quantite: 20 }, articles)).toEqual({ action: "FABRICATION", articleId: "k2" });
    expect(proposerLigne({ designation: "Article CAT-k3", quantite: 1000 }, articles)).toEqual({ action: "ACHAT", articleId: "k3" });
    expect(proposerLigne({ designation: "Article CAT-k1", quantite: 5000 }, articles)).toEqual({ action: null, articleId: "k1" });
  });
});

describe("recette 01/12/2026 — MP-2026-013 : une brochure à concevoir et imprimer, des sacs à fabriquer", () => {
  // Les deux articles DEMANDÉS du dossier, tels qu'en base (production), et les trois lignes de chacun des trois devis.
  const fiche: ArticlePourRapprochement = {
    id: "fiche", reference: "CAT-0003", nom: "Fiche conseils", quantite: 5000, actions: ["CONCEPTION", "IMPRESSION"],
    commentaire: "A4 recto-verso, quadri, papier couché 135 g",
  };
  const sacs: ArticlePourRapprochement = {
    id: "sacs", reference: "CAT-0019", nom: "Sac kraft brandé Adventum", quantite: 2000, actions: ["FABRICATION"],
    commentaire: "Logo Adventum recto, impression 2 couleurs",
    horsCatalogue: { description: "Sac kraft poignées torsadées, 32x25x11 cm, logo 2 couleurs" },
  };
  const dossier = [fiche, sacs];

  it("la conception de la brochure va à la fiche, en « Conception » — plus « en plus (non demandé) »", () => {
    expect(proposerLigne({ designation: "Conception graphique brochure A4 (maquette + BAT)", quantite: 1, unite: "forfait" }, dossier))
      .toEqual({ action: "CONCEPTION", articleId: "fiche" });
  });

  it("l'impression va à la fiche, même quand la quantité ne s'est pas lue", () => {
    for (const quantite of [5000, null, 4000]) {
      expect(proposerLigne({ designation: "Impression brochure A4 recto-verso quadri, couché 135 g", quantite }, dossier))
        .toEqual({ action: "IMPRESSION", articleId: "fiche" });
    }
  });

  it("le sac sur mesure va aux sacs, en « Fabrication » — ce que l'article demande, pas un « achat » de sac", () => {
    expect(proposerLigne({ designation: "Sac kraft brandé Adventum, poignées torsadées, 32x25x11 cm", quantite: 2000 }, dossier))
      .toEqual({ action: "FABRICATION", articleId: "sacs" });
    // L'objet nommé avant un verbe qui dit son marquage : la façon de l'obtenir reste celle que l'article demande.
    expect(proposerLigne({ designation: "Sac kraft brandé, impression logo 2 couleurs", quantite: 2000 }, dossier))
      .toEqual({ action: "FABRICATION", articleId: "sacs" });
    // Seul article du dossier : la même règle.
    expect(proposerLigne({ designation: "Sac kraft brandé Adventum, poignées torsadées, 32x25x11 cm", quantite: 2000 }, [sacs]))
      .toEqual({ action: "FABRICATION", articleId: "sacs" });
  });

  it("un objet d'une autre nature que l'article garde la sienne — même rattaché parce que le dossier n'a qu'un article", () => {
    expect(proposerLigne({ designation: "Sac kraft 32x25x11 cm", quantite: 500 }, [fiche])).toEqual({ action: "ACHAT", articleId: "fiche" });
    expect(proposerLigne({ designation: "Présentoir de comptoir", quantite: 10 }, [sacs])).toEqual({ action: "FABRICATION", articleId: "sacs" });
    expect(proposerLigne({ designation: "Stylos logo Adventum", quantite: 10 }, [sacs])).toEqual({ action: "ACHAT", articleId: "sacs" });
  });

  it("ce que la règle ne change pas : un verbe imprimé que l'article demande, une prestation, une ligne étrangère", () => {
    // Une impression qu'il demande reste une impression ; une livraison reste une livraison.
    expect(proposerLigne({ designation: "Brochure A4, impression quadri", quantite: 5000 }, dossier)).toEqual({ action: "IMPRESSION", articleId: "fiche" });
    expect(proposerLigne({ designation: "Frais de livraison", quantite: 1 }, dossier)).toEqual({ action: "LIVRAISON", articleId: null });
    // Un objet que personne n'a demandé, d'une autre nature que l'article qui demande l'action imprimée : « en plus ».
    expect(rapprocherArticle({ designation: "Impression kakémono 80x200", quantite: 3 }, dossier, "IMPRESSION")).toBeNull();
    // La même nature seule ne rapproche pas : un flyer n'est pas, d'office, la fiche demandée.
    expect(rapprocherArticle({ designation: "Flyers A5", quantite: 1000 }, dossier, "IMPRESSION")).toBeNull();
    // Sans article rapproché, la nature de l'objet reste la proposition.
    expect(proposerLigne({ designation: "Stylos personnalisés", quantite: 300 }, dossier)).toEqual({ action: "ACHAT", articleId: null });
  });

  it("l'action imprimée qu'un seul article demande désigne cet article ; à deux, elle ne tranche pas", () => {
    expect(rapprocherArticle({ designation: "Conception graphique", quantite: 1 }, dossier, "CONCEPTION")).toBe("fiche");
    const deuxConceptions = [fiche, { ...sacs, actions: ["CONCEPTION", "FABRICATION"] as ArticlePourRapprochement["actions"] }];
    expect(rapprocherArticle({ designation: "Conception graphique", quantite: 1 }, deuxConceptions, "CONCEPTION")).toBeNull();
  });

  it("un mot du nom d'un autre article l'emporte sur l'action qu'un seul demande : la conception de l'affiche va à l'affiche", () => {
    const affiche: ArticlePourRapprochement = { id: "affiche", reference: "CAT-0007", nom: "Affiche", quantite: 100, actions: ["IMPRESSION"] };
    expect(rapprocherArticle({ designation: "Conception graphique affiche A3", quantite: 1 }, [fiche, affiche], "CONCEPTION")).toBe("affiche");
  });
});
