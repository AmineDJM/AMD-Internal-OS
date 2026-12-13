import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/rbac";
import type { BlocHistorique as VueBloc } from "@/lib/budget-marketing/integration-serveur";
import { formatCentimes } from "@/lib/budget-marketing/integration-2026";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « LE CIRCUIT ET SES DÉTAILS EN HAUT, PUIS LA DEMANDE, PUIS LE RESTE COMME IL EST » (recette 07/12/2026, prise en charge
 * nationale réalisée, fichier « Dépenses AP » L32).
 *
 * Le bloc « Historique 2026 » était posé AVANT la barre d'étapes : sur une demande intégrée, on ouvrait la fiche sur lui, et
 * le circuit, « À vous » et « La demande » ne venaient qu'après. Il se range maintenant SOUS « La demande », au cadre et au
 * titre des autres cartes, son contenu inchangé (postes payés, écriture de trésorerie, pièces attendues). On rend le VRAI
 * bloc sur une demande historique (lectures simulées), puis on lit l'ordre dans lequel chaque fiche le monte.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const lu = vi.hoisted(() => ({ bloc: null as unknown, rapprochees: [] as unknown[] }));
vi.mock("@/lib/budget-marketing/integration-serveur", () => ({ blocHistoriqueDe: vi.fn(async () => lu.bloc) }));
vi.mock("@/lib/budget-marketing/rapprochement-serveur", () => ({ ecrituresRapprochees: vi.fn(async () => lu.rapprochees) }));
vi.mock("@/lib/actions/integration-adpro-actions", () => ({
  joindrePiecesIntegration: vi.fn(), rattacherPieceIntegration: vi.fn(), relierEcritureIntegration: vi.fn(),
}));
vi.mock("@/components/shared/use-rafraichir", () => ({ useRafraichir: () => ({ enCours: false, rafraichir: () => {} }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement("a", { href, ...rest }, children),
}));

import { BlocHistorique } from "./bloc-historique";
import { CarteLaDemande } from "./fiche";

const user = { id: "u-1", role: "SUPER_ADMIN" } as unknown as SessionUser;
const enHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

/** La prise en charge nationale de la recette : créée par le lot, une billetterie payée, trois pièces attendues. */
const HISTORIQUE: VueBloc = {
  demandeRowId: "row-l32", lotId: "lot-1", mode: "CREEE", badge: true, demandeurAffiche: "Direction Marketing", lignes: [32], montant: 124_750,
  postes: [{ id: "p-1", libelle: "Billetterie (6 voyageurs)", montant: 124_750, ligne: 32, payeLe: "2026-10-31T00:00:00.000Z", imputation: "Prise en charge Nationale", repris: false }],
  pieces: [
    { cle: "proforma", libelle: "Pro forma / facture Genius Travel", fournie: false, fichiers: [] },
    { cle: "billets", libelle: "Billets émis", fournie: false, fichiers: [] },
    { cle: "facture", libelle: "Facture finale", fournie: false, fichiers: [] },
  ],
  manquantes: 3, ecriture: null, rattachables: [], peutJoindre: true, href: "/congress-national/pec-1", fichesVoyageurs: true,
};

async function rendre(): Promise<string> {
  const el = await BlocHistorique({ user, type: "CONGRESS_NATIONAL", id: "pec-1" });
  return el ? renderToStaticMarkup(el as React.ReactElement) : "";
}

describe("le bloc « Historique 2026 » — une carte de la fiche, son contenu inchangé", () => {
  beforeEach(() => { lu.bloc = HISTORIQUE; lu.rapprochees = []; });

  it("au cadre et au titre des autres cartes (« La demande », « Postes ») : le libellé du badge en est le titre", async () => {
    const html = await rendre();
    const section = /^<section[^>]*>/.exec(html)?.[0] ?? "";
    expect(section).toContain('id="historique-2026"');
    expect(section).toContain("rounded-[var(--radius)] border border-border bg-card");
    expect(section, "plus de cadre violet à part").not.toContain("border-purple-200");
    expect(html).toMatch(/<h2 id="historique-2026-titre" class="[^"]*text-base font-semibold[^"]*">[\s\S]*?Historique 2026<\/h2>/);
  });

  it("tout le contenu d'avant y est, DANS la carte : fichier et ligne, montant, demandeur, rappel, postes payés, relier l'écriture, fiches voyageurs, pièces attendues", async () => {
    const html = await rendre();
    const fin = html.lastIndexOf("</section>");
    const dedans = (t: string) => {
      const i = html.indexOf(enHtml(t));
      expect(i, `« ${t} » doit être rendu`).toBeGreaterThan(-1);
      expect(i, `« ${t} » doit être dans la carte`).toBeLessThan(fin);
      return i;
    };
    dedans("Fichier « Dépenses AP », ligne L32");
    dedans(`${formatCentimes(12_475_000)} DZD`);
    dedans("Direction Marketing");
    dedans("Déjà réalisée et payée : cette demande ne repasse par aucun circuit");
    const postes = dedans("Postes payés");
    dedans("Billetterie (6 voyageurs)");
    dedans("Prise en charge Nationale · payé le 31/10/2026 · L32");
    dedans("Écriture de trésorerie qui l'a payée (facultatif, lecture seule)");
    dedans("Les fiches voyageurs s'ajoutent à tout moment");
    const pieces = dedans("Pièces attendues");
    expect(pieces, "les postes payés, puis les pièces attendues").toBeGreaterThan(postes);
    dedans("3 pièces manquantes");
    for (const p of HISTORIQUE.pieces) dedans(p.libelle);
    expect(html.split("Joindre").length - 1, "un « Joindre » par pièce").toBe(3);
    expect(html.endsWith("</section>"), "une seule carte : rien ne déborde du bloc").toBe(true);
  });

  it("rien pour une demande qu'aucun lot actif ne porte — la fiche reste celle d'avant", async () => {
    lu.bloc = null;
    expect(await BlocHistorique({ user, type: "SPONSORING", id: "spo-1" })).toBeNull();
  });
});

// ─────────────────────────────── L'ORDRE DANS LEQUEL CHAQUE FICHE LE MONTE ───────────────────────────────

const lire = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
/** Les positions, dans le source, des balises dans l'ordre attendu — chacune présente, chacune après la précédente. */
function dansLOrdre(src: string, fichier: string, balises: string[], depuis = 0) {
  let avant = depuis - 1;
  for (const b of balises) {
    const i = src.indexOf(b, avant + 1);
    expect(i, `${fichier} : ${b} doit venir après ${balises[balises.indexOf(b) - 1] ?? "le début"}`).toBeGreaterThan(avant);
    avant = i;
  }
}

describe("sur une demande historique, la fiche s'ouvre sur le circuit — le bloc vient SOUS « La demande »", () => {
  it.each([
    "src/app/(app)/sponsoring/[id]/page.tsx",
    "src/app/(app)/events/[id]/page.tsx",
  ])("%s : en-tête → barre et « Détails du circuit » → « À vous » → « La demande » → bloc historique → postes", (fichier) => {
    const src = lire(fichier);
    expect(src.split("<BlocHistorique ").length - 1, "le bloc est monté une fois").toBe(1);
    dansLOrdre(src, fichier, ["<PageHeader", "<BarreEtapes", "details={(", "<CarteAVous", "<CarteLaDemande", "</CarteLaDemande>", "<BlocHistorique ", "<CartePostes>"]);
  });

  it("prise en charge : « La demande » est dans « ⋯ » › « Information sur l'événement » (Direction, 13/12/2026) — le bloc vient sous « À vous »", () => {
    const f = "src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx";
    const src = lire(f);
    expect(src.split("<BlocHistorique ").length - 1, "le bloc est monté une fois").toBe(1);
    expect(src, "plus de carte « La demande » dans le corps de la fiche").not.toContain("<CarteLaDemande");
    expect(src.split("{informationSurLEvenement}").length - 1, "le panneau est monté une fois").toBe(1);
    dansLOrdre(src, f, [
      "<BoutonInformationEvenement", "</BoutonInformationEvenement>",
      "<PageHeader", "<MenuDossier>", "{informationSurLEvenement}", "</MenuDossier>",
      "<BarreEtapes", "details={(", "<CarteAVous", "<BlocHistorique ", "<CartePostes>",
    ]);
  });

  it("information médicale : la frise et « ce qu'il reste à faire » d'abord, puis le bloc, puis le détail", () => {
    const f = "src/app/(app)/information-medicale/[id]/page.tsx";
    dansLOrdre(lire(f), f, ["<Frise ", "Ce qu&apos;il reste à faire", "<BlocHistorique ", "<Repli titre=\"L'événement\">"]);
  });

  it("matériel promotionnel : sous la frise et la demande (articles, ou informations de l'ancien parcours), avant les devis et les pièces", () => {
    const f = "src/app/(app)/promo-material/[id]/page.tsx";
    const src = lire(f);
    expect(src.split("<BlocHistorique ").length - 1, "un bloc par parcours").toBe(2);
    dansLOrdre(src, f, ["<PromoStatutCard", "<PromoArticlesCard", "<BlocHistorique ", "<PromoQuotesCard"]);
    const ancien = src.indexOf("L'ANCIEN PARCOURS ET LE CIRCUIT 1");
    dansLOrdre(src, f, ["<PageHeader", "<DateBesoin", "Suivi du circuit", "<CardTitle>Informations</CardTitle>", "<BlocHistorique ", "<LinkedRecords"], ancien);
  });
});

// ─────────────────────────────── « DÉTAILS DE LA DEMANDE » REMONTE DANS « LA DEMANDE » ───────────────────────────────

/**
 * « Le "Détails de la demande" qui est dans "Plus d'informations", on le fait remonter dans "La demande" » (recette
 * 07/12/2026). Ses faits rejoignent la grille de la carte — une seule fois chacun, aux mêmes conditions —, ses notes la
 * suivent ; la section repliée disparaît de « Plus d'informations », qui garde le reste (médecins, pièces, équipe…).
 */
describe("« Détails de la demande » remonte dans « La demande »", () => {
  /**
   * Le JSX de la carte « La demande » : de son ouverture à sa fermeture (ou aux postes, quand elle se ferme seule) — sur une
   * prise en charge, le panneau « Information sur l'événement » du menu « ⋯ », qui la remplace (Direction, 13/12/2026).
   */
  const carte = (src: string) => {
    const [ouverture, fermeture] = src.includes("<BoutonInformationEvenement")
      ? ["<BoutonInformationEvenement", "</BoutonInformationEvenement>"]
      : ["<CarteLaDemande", "</CarteLaDemande>"];
    const debut = src.indexOf(ouverture);
    const fin = src.indexOf(fermeture, debut);
    return src.slice(debut, fin > -1 ? fin : src.indexOf("<CartePostes", debut));
  };
  const FICHES: [string, string[], string[]][] = [
    ["src/app/(app)/sponsoring/[id]/page.tsx", ["Nature", "Importance", "Référent Direction Marketing", "Validé par"], ["Appréciation du délégué"]],
    ["src/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge.tsx", ["Demandeur", "Référent Direction Marketing", "Validée par", "Mode (dossier détaillé)"], ["notes.map("]],
    ["src/app/(app)/ad-pro/autres/[id]/page.tsx", ["Entité", "Demandeur", "Décidée par", "Décidée le", "Médecins", "Motif de la décision"], []],
    ["src/app/(app)/events/[id]/page.tsx", ["Responsable", "Portée", "Format", "Spécialité", "Médecins", "Organisateur", "Webinar"], ["e.stats.bySpecialty"]],
  ];

  it.each(FICHES)("%s : plus de section « Détails », ses faits et ses notes dans la carte, chacun une fois", (fichier, faits, notes) => {
    const src = lire(fichier);
    expect(src, "la section repliée a disparu").not.toMatch(/titre="Détails de (la demande|l'événement)"/);
    expect(src, "plus aucun fait hors de la carte").not.toMatch(/<Fait\b/);
    const c = carte(src);
    for (const f of faits) {
      expect(c, `« ${f} » dans « La demande »`).toContain(`label: "${f}"`);
      expect(src.split(`label: "${f}"`).length - 1, `« ${f} » une seule fois`).toBe(1);
    }
    for (const n of notes) expect(c, `${n} dans « La demande »`).toContain(n);
    // « PLUS D'INFORMATIONS » N'EST PAS VIDE : il garde au moins les pièces — et les médecins concernés, SAUF sur une prise
    // en charge, où « Professionnels · N » les dit déjà (Direction, 07/12/2026).
    const plus = src.slice(src.indexOf("<PlusDInformations"), src.indexOf("</PlusDInformations>"));
    if (fichier.includes("prise-en-charge")) {
      expect(src, "une prise en charge n'a plus « Médecins concernés »").not.toContain("<MedecinsConcernesSection");
      expect(src, "« Professionnels » les dit").toContain("<Professionnels");
    } else {
      expect(plus).toContain("<MedecinsConcernesSection");
    }
    expect(plus).toContain("<SectionPieces");
  });

  it("un fait `large` (un motif, un lien) prend toute la ligne ; les autres gardent la grille d'avant", () => {
    const html = renderToStaticMarkup(React.createElement(CarteLaDemande, {
      faits: [{ label: "Entité", valeur: "Adventum" }, { label: "Motif de la décision", valeur: "Hors budget", large: true }],
    }));
    expect(html).toContain('<div class="min-w-0"><dt class="text-xs text-muted-foreground">Entité</dt>');
    expect(html).toContain('<div class="min-w-0 col-span-full"><dt class="text-xs text-muted-foreground">Motif de la décision</dt>');
  });
});
