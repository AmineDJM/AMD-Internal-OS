import { formatCurrency } from "@/lib/utils";
import { refusBcFige, refusValidationLigne, type BcActifDuDevis } from "./devis-poste";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CORRIGER LES LIGNES D'UN DEVIS D'AGENCE APRÈS SA TRANSMISSION (Super Admin, 07/12/2026) — module PUR.
 *
 * « À la génération du BC, on me dit d'ajouter les quantités, et je ne peux pas : il n'y a aucun moyen. Il faut pouvoir
 * modifier les lignes après la validation de Radia et leur envoi — qu'elle corrige si elle s'est trompée —, sans recréer le
 * poste. » Une ligne lue sans quantité ne se cochait pas dans le choix de la Direction Marketing (« saisissez-la depuis le
 * devis »), et rien, à cette étape, ne la laissait saisir ; une ligne retenue corrigée perdait sa validation, le montant du
 * poste ne suivait pas, et le BC se refusait pour un « dépassement ».
 *
 * LES RÈGLES, lues par l'action (`enregistrerLignesDuDevis`, `validerLignesDuDevis`) ET par l'écran :
 *
 *   1. QUI : l'assistante chargée de la prospection, la Direction Marketing, le Super Admin — et personne d'autre une fois
 *      les devis transmis (le délégué suit sans les détails). Cocher une ligne de PLUS dans la commande reste le choix de la
 *      Direction Marketing.
 *   2. JUSQU'À QUAND : tant que le BC n'est pas émis — dans le parcours agence, il l'est quand la Direction Marketing le
 *      valide et le signe. Émis, la correction passe par « Annuler la demande de BC » (le BC, que les Finances n'ont pas
 *      signé, s'annule avec elle). Signé par les Finances ou facturé : figé.
 *   3. UNE LIGNE RETENUE CORRIGÉE RESTE RETENUE — complète, et sur l'attestation « J'ai comparé ces lignes au devis » quand
 *      elle vient de la lecture du fichier. Le montant du poste suit ses lignes retenues (`montantDesLignesRetenues`).
 *   4. CHAQUE CORRECTION SE DIT : qui, quelle ligne, avant → après (`changementsDesLignes`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une ligne telle qu'elle était (avec son identifiant) ou telle qu'elle est saisie (`id` nul : une ligne neuve). */
export interface LigneComparable {
  id: string | null;
  reference: string;
  unit: string | null;
  quantity: number | null;
  unitPrice: number | null;
}

export type ChampDeLigne = "désignation" | "unité" | "quantité" | "prix unitaire HT";

export interface ChangementDeLigne {
  /** La désignation, telle qu'elle est désormais (ou telle qu'elle était, pour une ligne retirée). */
  ligne: string;
  geste: "AJOUTEE" | "RETIREE" | "CORRIGEE";
  champs: { champ: ChampDeLigne; avant: string; apres: string }[];
}

const nombre = (n: number | null): string => (n === null ? "vide" : n.toLocaleString("fr-FR", { maximumFractionDigits: 3 }));
const prix = (n: number | null): string => (n === null ? "vide" : formatCurrency(n));
const egal = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-9);

/**
 * CE QUI A CHANGÉ ENTRE LES LIGNES D'AVANT ET CELLES QU'ON ENREGISTRE — dans l'ordre de la saisie, puis les lignes retirées.
 * Une ligne gardée sans rien de changé n'y figure pas.
 */
export function changementsDesLignes(avant: readonly (LigneComparable & { id: string })[], apres: readonly LigneComparable[]): ChangementDeLigne[] {
  const parId = new Map(avant.map((l) => [l.id, l]));
  const gardees = new Set<string>();
  const res: ChangementDeLigne[] = [];
  for (const l of apres) {
    const a = l.id ? parId.get(l.id) : undefined;
    if (!a) {
      res.push({ ligne: l.reference, geste: "AJOUTEE", champs: [{ champ: "quantité", avant: "—", apres: nombre(l.quantity) }, { champ: "prix unitaire HT", avant: "—", apres: prix(l.unitPrice) }] });
      continue;
    }
    gardees.add(a.id);
    const champs: ChangementDeLigne["champs"] = [];
    if (a.reference !== l.reference) champs.push({ champ: "désignation", avant: a.reference, apres: l.reference });
    if ((a.unit ?? null) !== (l.unit ?? null)) champs.push({ champ: "unité", avant: a.unit ?? "—", apres: l.unit ?? "—" });
    if (!egal(a.quantity, l.quantity)) champs.push({ champ: "quantité", avant: nombre(a.quantity), apres: nombre(l.quantity) });
    if (!egal(a.unitPrice, l.unitPrice)) champs.push({ champ: "prix unitaire HT", avant: prix(a.unitPrice), apres: prix(l.unitPrice) });
    if (champs.length > 0) res.push({ ligne: l.reference, geste: "CORRIGEE", champs });
  }
  for (const a of avant) if (!gardees.has(a.id)) res.push({ ligne: a.reference, geste: "RETIREE", champs: [] });
  return res;
}

const court = (s: string): string => `« ${s.trim().slice(0, 60)} »`;

/** « de la quantité », « du prix unitaire HT » — le champ, tel que la phrase sans valeurs le nomme. */
const DU_CHAMP: Record<ChampDeLigne, string> = { "désignation": "de la désignation", "unité": "de l'unité", "quantité": "de la quantité", "prix unitaire HT": "du prix unitaire HT" };

/** « a », « a et b », « a, b et c ». */
const enumerer = (l: readonly string[]): string => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} et ${l[l.length - 1]}`);

/**
 * LES CHANGEMENTS EN PHRASES — avec leurs valeurs (le journal, la Direction Marketing, l'assistante), ou SANS les montants
 * ni les quantités (la discussion du poste, que le délégué lit aussi : il suit ses postes sans les détails).
 */
export function phrasesDesChangements(changements: readonly ChangementDeLigne[], o: { valeurs: boolean }): string[] {
  return changements.map((c) => {
    if (c.geste === "RETIREE") return `${court(c.ligne)} retirée du devis`;
    if (c.geste === "AJOUTEE") return o.valeurs ? `${court(c.ligne)} ajoutée (quantité ${c.champs[0]!.apres}, prix unitaire HT ${c.champs[1]!.apres})` : `${court(c.ligne)} ajoutée`;
    if (!o.valeurs) return `${court(c.ligne)} : correction ${enumerer(c.champs.map((x) => DU_CHAMP[x.champ]))}`;
    return `${court(c.ligne)} : ${c.champs.map((x) => `${x.champ} ${x.avant} → ${x.apres}`).join(", ")}`;
  });
}

/** L'en-tête du devis tel que la correction le change (une clé absente : le champ n'a pas été envoyé). */
export interface EnteteComparable { tvaRate?: number | null; extraTaxRate?: number | null; announcedTotal?: number | null }

const taux = (n: number | null | undefined): string => (n == null ? "non indiquée" : `${n.toLocaleString("fr-FR")} %`);

/** Ce qui a changé dans l'en-tête (TVA, taxe additionnelle, total imprimé), en phrases avec leurs valeurs. */
export function changementsDeLEntete(avant: EnteteComparable, apres: EnteteComparable): string[] {
  const res: string[] = [];
  if ("tvaRate" in apres && !egal(avant.tvaRate ?? null, apres.tvaRate ?? null)) res.push(`TVA ${taux(avant.tvaRate)} → ${taux(apres.tvaRate)}`);
  if ("extraTaxRate" in apres && !egal(avant.extraTaxRate ?? null, apres.extraTaxRate ?? null)) res.push(`taxe additionnelle ${taux(avant.extraTaxRate)} → ${taux(apres.extraTaxRate)}`);
  if ("announcedTotal" in apres && !egal(avant.announcedTotal ?? null, apres.announcedTotal ?? null)) res.push(`total HT imprimé ${prix(avant.announcedTotal ?? null)} → ${prix(apres.announcedTotal ?? null)}`);
  return res;
}

/**
 * CE QU'UNE CORRECTION A CHANGÉ, DIT DEUX FOIS — `details` avec les valeurs (le journal, la Direction Marketing, l'assistante),
 * `resume` sans elles (la discussion du poste). Vides : rien n'a changé.
 */
export function ceQuiAChange(
  avant: readonly (LigneComparable & { id: string })[], apres: readonly LigneComparable[], enteteAvant: EnteteComparable, enteteApres: EnteteComparable,
): { details: string[]; resume: string[] } {
  const lignes = changementsDesLignes(avant, apres);
  const entete = changementsDeLEntete(enteteAvant, enteteApres);
  return {
    details: [...phrasesDesChangements(lignes, { valeurs: true }), ...entete],
    resume: [...phrasesDesChangements(lignes, { valeurs: false }), ...(entete.length > 0 ? ["en-tête du devis corrigé (TVA, taxe ou total imprimé)"] : [])],
  };
}

/** Le CONTENU d'une ligne a-t-il changé — désignation, unité, quantité, prix ? (Une quantité en base arrive en `Decimal`.) */
export function contenuChange(
  a: { reference: string; unit: string | null; quantity: unknown; unitPrice: unknown },
  l: { reference: string; unit: string | null; quantity: number | null; unitPrice: number | null },
): boolean {
  return a.reference !== l.reference || (a.unit ?? null) !== l.unit
    || (a.quantity != null ? Number(a.quantity) : null) !== l.quantity
    || (a.unitPrice != null ? Number(a.unitPrice) : null) !== l.unitPrice;
}

// ───────────────────────── Qui corrige, et jusqu'à quand ─────────────────────────

/** Après la transmission, les lignes se corrigent par l'assistante du poste ou la Direction Marketing (ou le Super Admin). */
export const REFUS_CORRECTION_AGENCE =
  "Les devis de ce poste sont transmis : leurs lignes se corrigent par l'assistante chargée de la prospection ou par la Direction Marketing (ou le Super Admin).";

/** Cocher ou décocher une ligne de la commande d'un poste dont l'agence est choisie : le choix de la Direction Marketing. */
export const REFUS_CHOIX_DES_LIGNES =
  "L'agence est choisie : les lignes commandées se cochent par la Direction Marketing. Corrigez la ligne (« Corriger les lignes ») — elle est prévenue, et la cochera si elle la commande.";

/** Une ligne retenue corrigée, venue de la lecture du fichier, reste commandée sur l'attestation de la personne qui corrige. */
export const REFUS_ATTESTATION_RETENUES =
  "Cochez « J'ai comparé ces lignes au devis » : des lignes retenues que vous corrigez viennent de la lecture du fichier — corrigées, elles restent commandées sur votre attestation.";

/** Toutes les lignes retenues retirées, ce n'est plus une correction : c'est renoncer à la commande. */
export const REFUS_TOUTES_RETIREES =
  "Il ne resterait aucune ligne commandée sur ce poste : pour changer d'agence ou de commande, la Direction Marketing revoit la décision du poste (« Revoir la décision »).";

/** Une ligne retenue ne reste pas incomplète : elle sortirait de la commande en silence. */
export function refusLigneRetenueIncomplete(l: { reference: string; quantity: number | null; unitPrice: number | null }): string | null {
  const refus = refusValidationLigne(l);
  if (!refus) return null;
  return `${refus.replace(/ — saisissez-l[ae] depuis le devis avant de valider la ligne\.$/, ".")} Cette ligne est retenue pour ce poste : sa quantité et son prix unitaire restent obligatoires — pour la retirer de la commande, la Direction Marketing la décoche.`;
}

/** Une ligne retenue pour un AUTRE poste (le choix scindé) se corrige depuis ce poste-là. */
export const refusLigneDAilleurs = (reference: string, poste: string): string =>
  `${court(reference)} est retenue pour le poste « ${poste} » : elle se corrige depuis ce poste-là, jamais d'ici.`;

/** Le BC d'un devis d'agence, tel que la correction de ses lignes le lit. */
export interface BcDuDevisAgence extends Pick<BcActifDuDevis, "reference" | "signe" | "facture"> {
  /** La Direction Marketing l'a signé (en ligne). */
  signeMarketing: boolean;
}

/**
 * LE BC EST ÉMIS : LES LIGNES DE SON DEVIS NE SE CORRIGENT PLUS D'ICI. Signé par les Finances ou facturé, il engage la
 * société (`refusBcFige`). Sinon — validé et signé par la Direction Marketing, ou refusé au centre —, le remède est
 * « Annuler la demande de BC » : le BC s'annule avec elle, et les lignes corrigées en font naître un nouveau.
 */
export function refusCorrectionSousBc(bc: BcDuDevisAgence): string {
  if (bc.signe || bc.facture) return `${refusBcFige({ reference: bc.reference, signe: bc.signe, facture: bc.facture, id: "", etape: null })} Les lignes de son devis ne se corrigent plus.`;
  const nom = bc.reference?.trim() || "du devis";
  const etat = bc.signeMarketing ? "validé et signé par la Direction Marketing" : "émis";
  return `Le bon de commande ${nom} est ${etat} : les lignes de son devis ne se corrigent plus d'ici. Pour corriger, `
    + "la Direction Marketing annule la demande de BC (menu ⋯ du poste › « Annuler la demande de BC ») — le BC, que les Finances n'ont pas signé, "
    + "s'annule avec elle ; les lignes se corrigent alors, et le BC se prépare de nouveau d'après elles, chez l'assistante.";
}

/** La phrase du montant qui suit les lignes retenues — dite à la personne et à la Direction Marketing. */
export function phraseMontantSuivi(avant: number | null, apres: number, ttc: boolean): string {
  const unite = ttc ? "TTC" : "HT, sans TVA";
  return avant === null
    ? `Montant du poste : ${formatCurrency(apres)} ${unite} (ses lignes retenues).`
    : `Montant du poste : ${formatCurrency(avant)} → ${formatCurrency(apres)} ${unite} (ses lignes retenues).`;
}
