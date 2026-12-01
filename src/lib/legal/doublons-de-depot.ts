/**
 * UN FICHIER DÉJÀ DANS LEGAL — ce que « Déclarer un document légal » dit AVANT de lire (Direction, 30/11/2026 :
 * « ce document existe déjà, vous l'ajoutez ? » — la personne vérifie, puis l'ajoute quand même ou en choisit un autre).
 *
 * Le MÊME fichier, octet pour octet : son empreinte SHA-256 (celle du stockage, `FileBlob.sha256`) est déjà celle d'une
 * pièce jointe d'un document Legal, ou d'un fichier du Drive qu'un document Legal référence. Un document que la personne
 * ne peut pas ouvrir n'est JAMAIS cité — dire qu'un document existe, c'est déjà en dire trop (la fiche rend 404).
 *
 * Le signal n'interdit rien : deux déclarations d'un même fichier peuvent être voulues (une copie pour une autre
 * société). Le refus des factures en double reste celui de `factures/connues.ts`, à l'enregistrement.
 *
 * Module PUR, sans import : le formulaire (composant client) le lit, l'action serveur le remplit.
 */

/** Les empreintes vérifiées en une fois : un dépôt de quelques dizaines de fichiers, pas un dossier entier. */
export const DOUBLONS_MAX_FICHIERS = 50;

export interface DocumentDejaConnu {
  id: string;
  titre: string;
  /** La nature, déjà en toutes lettres (« Contrat »). */
  nature: string;
  /** Date de dépôt, ISO. */
  deposeLe: string;
  deposePar: string | null;
}

/** Une empreinte SHA-256 hexadécimale — rien d'autre ne part au serveur. */
export const estEmpreinte = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

/** Les empreintes à vérifier : bien formées, sans doublon, bornées. */
export function empreintesAVerifier(brutes: readonly unknown[]): string[] {
  return [...new Set(brutes.filter(estEmpreinte))].slice(0, DOUBLONS_MAX_FICHIERS);
}

const jour = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Algiers" });
};

/** « Contrat « Contrat MANA PHARMA », déposé le 12 novembre 2026 par Amel Amrani ». */
export function phraseDocumentDejaConnu(d: DocumentDejaConnu): string {
  const quand = jour(d.deposeLe);
  return `${d.nature} « ${d.titre} »${quand ? `, déposé le ${quand}` : ""}${d.deposePar ? ` par ${d.deposePar}` : ""}`;
}

/** La phrase d'en-tête d'un fichier déjà connu (un ou plusieurs documents le portent). */
export function phraseFichierDejaDansLegal(connus: readonly DocumentDejaConnu[]): string {
  if (connus.length === 0) return "";
  return connus.length === 1
    ? "Ce fichier est déjà dans Legal :"
    : `Ce fichier est déjà dans Legal, sur ${connus.length} documents :`;
}
