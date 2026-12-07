import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: React.ReactNode } & Record<string, unknown>) =>
    React.createElement("a", { href, ...rest }, children),
}));

import type { DevisDePosteVue } from "../../infra/requetes/devis-poste";
import type { AgenceVue, FaitsAgence, RegardAgence } from "../../domaine/parcours-agence";
import { refusValidationLigne } from "../../domaine/devis-poste";
import { SIGNATURE_RIEN_DE_PRET } from "@/lib/signature-en-ligne/partage";
import type { ItemRow } from "../items-panel";
import { PanneauLignesDevis } from "../devis-bc-poste";
import { ChoixLignesAgences } from "./choix-lignes-agences";
import { ParcoursAgence } from "./parcours-agence";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « ON ME DIT D'AJOUTER LES QUANTITÉS, ET IL N'Y A AUCUN MOYEN » (Super Admin, 07/12/2026) — LE GESTE EST LÀ OÙ L'ON BUTE.
 *
 * Le choix des lignes de la Direction Marketing montrait la ligne lue sans quantité, sa case désactivée, et « saisissez-la depuis
 * le devis » — sans rien pour la saisir. On rend les VRAIS écrans : le choix offre « Corriger les lignes » sur chaque devis et
 * « Compléter depuis le devis » sur la ligne ; la carte du parcours offre la correction à l'assistante pendant que la Direction
 * Marketing compare, puis à l'une et à l'autre jusqu'au BC émis ; la saisie d'une commande retenue demande l'attestation et ne
 * touche pas aux lignes d'un autre poste. Personne d'autre ne voit le geste (un bouton offert est un geste que l'action accepte).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const run = async () => {};
const rendre = (el: React.ReactElement) => renderToStaticMarkup(el);
const enHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

type Ligne = DevisDePosteVue["lignes"][number];
const ligne = (id: string, reference: string, quantity: number | null, unitPrice: number | null, o: Partial<Ligne> = {}): Ligne => ({
  id, position: 0, reference, unit: null, quantity, unitPrice, totalHt: quantity != null && unitPrice != null ? quantity * unitPrice : null,
  lue: 1, aVerifier: null, validee: false, valideeAilleurs: null, refusValidation: refusValidationLigne({ reference, quantity, unitPrice }), bcReference: null, ...o,
});
const devis = (pieceId: string, lignes: Ligne[], o: Partial<DevisDePosteVue> = {}): DevisDePosteVue => ({
  pieceId, titre: `Devis ${pieceId}`, reference: `DV-${pieceId}`, fournisseur: `Agence ${pieceId}`, fournisseurId: null, fournisseurLu: null, annule: false,
  fichierId: null, structure: true,
  entete: { tvaRate: 19, extraTaxLabel: null, extraTaxRate: null, announcedTotal: null, quoteDate: null, lectureNote: null, lectureId: null },
  lignes, ecartTotal: null, totalDevisHt: 0, nbValidees: lignes.filter((l) => l.validee).length, totalValideHt: 0, totalValideTtc: 0,
  bc: null, etat: "AUCUNE_LIGNE", nbAjoutees: 0, nbRetirees: 0, refus: null, brouillon: null, miseAPart: null, doublonProbableDe: null, voyageur: null,
  depose: { id: "radia", nom: "Radia" }, ...o,
});
const SANS_QUANTITE = devis("alpha", [ligne("a1", "Stand modulaire", 1, 900_000), ligne("a2", "Montage", null, 150_000), ligne("a3", "Écran LED", 1, 300_000)]);

const faits = (o: Partial<FaitsAgence> = {}): FaitsAgence => ({
  prospectionDemandee: true, devisTransmis: true, agenceRetenue: false, brouillonBc: false, bcSoumis: false, signatureMarketing: false, bcEnvoye: false,
  conformiteRequise: false, conformite: null, receptionFaite: false, assistante: "Radia", ...o,
});
/** Un poste « agence » tel que la carte le lit — les champs que le parcours et ses faits lisent. */
function poste(o: { faits?: Partial<FaitsAgence>; status?: ItemRow["status"]; bc?: boolean; devis?: DevisDePosteVue[]; agenceDevisId?: string | null } = {}): ItemRow {
  const agence: AgenceVue = {
    faits: faits(o.faits), assistanteId: "radia", cahierDesCharges: null, agenceDevisId: o.agenceDevisId ?? null, agenceNom: null,
    conformiteNote: null, receptionNote: null, receptionReserve: false, bcId: null, signatures: [], bat: null,
  };
  return {
    id: "poste-1", label: "Stand", kind: "STAND", status: o.status ?? "PENDING", orderStage: "NONE", voie: "AGENCE", agence,
    pieces: { bc: o.bc ? { id: "bc-1", annulee: false, etape: "A_SIGNER" } : null, bcs: [], factures: [], devis: [] },
    expenseOrderId: null, expenseOrder: null, orderDecisionNote: null, budgetCategoryId: null,
    devisLignes: o.devis ?? [SANS_QUANTITE],
  } as unknown as ItemRow;
}
const regard = (o: Partial<RegardAgence>): RegardAgence => ({ marketing: false, assistante: false, infoMed: false, centre: false, fige: false, ...o });
const parcours = (item: ItemRow, r: RegardAgence) => rendre(React.createElement(ParcoursAgence, {
  item, regard: r, assistantes: [], signature: SIGNATURE_RIEN_DE_PRET, busy: null, run, ouvrir: () => {},
}));

describe("le choix des lignes de la Direction Marketing — la ligne sans quantité se complète d'ici", () => {
  const choix = (peutCorriger: boolean) => rendre(React.createElement(ChoixLignesAgences, {
    itemId: "poste-1", devis: [SANS_QUANTITE], enCours: false, onRetenir: () => {}, onAnnuler: () => {}, peutCorriger, busy: null, run,
  }));

  it("la ligne reste non cochable — et le devis offre « Corriger les lignes », la ligne « Compléter depuis le devis »", () => {
    const html = choix(true);
    expect(html).toContain(enHtml("la quantité est illisible ou nulle"));
    expect(html).toContain("Corriger les lignes (1 à compléter)");
    expect(html).toContain("Compléter depuis le devis");
    // Pas de <form> autour : la saisie y est imbriquée, « Entrée » dans un champ ne retient pas les agences.
    expect(html).not.toContain("<form");
  });

  it("sans le droit de corriger, aucun geste n'est offert", () => {
    const html = choix(false);
    expect(html).not.toContain("Corriger les lignes");
    expect(html).not.toContain("Compléter depuis le devis");
  });

  it("le parcours passe le droit de corriger au choix des lignes (point d'appel)", () => {
    const source = readFileSync(join(__dirname, "parcours-agence.tsx"), "utf8");
    expect(source).toMatch(/<ChoixLignesAgences[\s\S]{0,200}peutCorriger=\{peutCorriger\}/);
  });
});

describe("la carte du parcours agence — qui voit « Corriger les lignes », et jusqu'à quand", () => {
  it("l'assistante, pendant que la Direction Marketing compare les devis transmis", () => {
    expect(parcours(poste(), regard({ assistante: true }))).toContain(enHtml("Corriger les lignes d'un devis"));
  });
  it("la Direction Marketing qui compare corrige depuis le choix des lignes — pas un second bouton", () => {
    const html = parcours(poste(), regard({ marketing: true }));
    expect(html).toContain("Comparer les devis et choisir l&#x27;agence");
    expect(html).not.toContain(enHtml("Corriger les lignes d'un devis"));
  });
  it("l'agence choisie, l'une et l'autre corrigent le devis retenu tant que le BC n'est pas émis", () => {
    const retenu = devis("alpha", [ligne("a1", "Stand modulaire", 1, 900_000, { validee: true })]);
    const choisi = poste({ status: "APPROVED", faits: { agenceRetenue: true, brouillonBc: true }, devis: [retenu], agenceDevisId: "alpha" });
    expect(parcours(choisi, regard({ assistante: true }))).toContain("Corriger les lignes du devis retenu");
    expect(parcours(choisi, regard({ marketing: true }))).toContain("Corriger les lignes du devis retenu");
    const emis = poste({ status: "APPROVED", faits: { agenceRetenue: true, signatureMarketing: true }, devis: [retenu], agenceDevisId: "alpha", bc: true });
    expect(parcours(emis, regard({ marketing: true })), "le BC émis : le remède est « Annuler la demande de BC »").not.toContain("Corriger les lignes");
  });
  it("personne d'autre (le délégué suit sans les détails, une autre assistante), ni une demande close", () => {
    expect(parcours(poste(), regard({}))).not.toContain("Corriger les lignes");
    expect(parcours(poste(), regard({ assistante: true, fige: true }))).not.toContain("Corriger les lignes");
  });
});

describe("la saisie d'une commande retenue — l'attestation, et les lignes d'un autre poste", () => {
  it("une ligne retenue lue par la plateforme : l'attestation « J'ai comparé » est demandée ; la ligne d'un autre poste ne se saisit pas", () => {
    const retenu = devis("alpha", [
      ligne("a1", "Stand modulaire", 1, 900_000, { validee: true }),
      ligne("a2", "Kakémonos", 2, 10_000, { valideeAilleurs: "Stand — Beta" }),
    ]);
    const html = rendre(React.createElement(PanneauLignesDevis, {
      itemId: "poste-1", devis: retenu, peutEditer: true, peutValider: false, enEdition: true, retenuesGardees: true, busy: null, run, onClose: () => {},
    }));
    expect(html).toContain(enHtml("J'ai comparé ces lignes au devis (les lignes retenues viennent de la lecture du fichier"));
    expect(html).toContain("Une ligne retenue corrigée reste commandée");
    expect(html).toContain(enHtml("Retenue pour le poste « Stand — Beta » : elle se corrige depuis lui."));
    expect((html.match(/disabled=""/g) ?? []).length, "les quatre champs de la ligne d'un autre poste").toBeGreaterThanOrEqual(4);
  });
  it("l'assistante corrige, elle ne coche pas la commande : pas de case active ni de « Valider »", () => {
    const retenu = devis("alpha", [ligne("a1", "Stand modulaire", 1, 900_000, { validee: true }), ligne("a2", "Transport", 2, 20_000)]);
    const html = rendre(React.createElement(PanneauLignesDevis, {
      itemId: "poste-1", devis: retenu, peutEditer: true, peutValider: false, retenuesGardees: true, busy: null, run, onClose: () => {},
    }));
    expect(html).toContain("Corriger les lignes");
    expect(html).not.toContain("Tout valider");
    expect(html).not.toContain("Valider les lignes cochées");
  });
});
