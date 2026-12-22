import JSZip from "jszip";
import { MARQUEURS_ATTESTATION_CONGE, MARQUEURS_TITRE_CONGE, valeursDocumentConge, type ChampsDocumentConge, type NatureDocumentConge } from "../../domaine/documents-rh/conge";
import { MARQUEURS_CONVOCATION, valeursConvocation, type ChampsConvocation } from "../../domaine/documents-rh/convocation";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES MODÈLES WORD DES DOCUMENTS RH GÉNÉRÉS (Direction, 20/12/2026) — titre de congé, attestation de congé, convocation à
 * un entretien.
 *
 * Chacun est BÂTI sur le papier à en-tête de l'attestation de travail (`modele-attestation-de-travail.docx`) : le même
 * paquet (en-tête, pied, logo, styles, mise en page), seul le corps de `word/document.xml` change. Ses champs variables sont
 * des marqueurs `{{…}}`, et son bloc de signature se termine par la mention « Signature et cachet » : c'est l'ANCRE que la
 * signature en ligne cherche pour poser la signature et le cachet du signataire (`signature-en-ligne/incruster.ts`).
 *
 * Module pur (aucune lecture de fichier) : le serveur lui passe les octets du modèle ; les bancs aussi.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export const FICHIER_MODELE_CONGE: Readonly<Record<NatureDocumentConge, string>> = {
  TITRE: "modele-titre-de-conge.docx",
  ATTESTATION: "modele-attestation-de-conge.docx",
};
export const FICHIER_MODELE_CONVOCATION = "modele-convocation-entretien.docx";
/** La mention qui finit le bloc de signature — l'ancre du cachet en ligne. */
export const ANCRE_SIGNATURE = "Signature et cachet";

const echapper = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const valeurXml = (v: string): string => v.split(/\r?\n/).map(echapper).join('</w:t><w:br/><w:t xml:space="preserve">');

/** REMPLIT un modèle : chaque marqueur reçoit sa valeur ; un marqueur oublié est une erreur, jamais un « {{X}} » imprimé. */
export async function remplirModeleRh(modele: Buffer, marqueurs: readonly string[], valeurs: Record<string, string>, quoi: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(modele);
  const fichier = zip.file("word/document.xml");
  if (!fichier) throw new Error(`Modèle ${quoi} illisible.`);
  let xml = await fichier.async("string");
  for (const m of marqueurs) xml = xml.split(`{{${m}}}`).join(valeurXml(valeurs[m] ?? ""));
  if (/\{\{[A-Z_]+\}\}/.test(xml)) throw new Error(`Un champ du modèle ${quoi} n'a pas été rempli.`);
  zip.file("word/document.xml", xml);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

export function remplirDocumentConge(modele: Buffer, nature: NatureDocumentConge, c: ChampsDocumentConge): Promise<Buffer> {
  const marqueurs = nature === "TITRE" ? MARQUEURS_TITRE_CONGE : MARQUEURS_ATTESTATION_CONGE;
  return remplirModeleRh(modele, marqueurs, valeursDocumentConge(c), nature === "TITRE" ? "du titre de congé" : "de l'attestation de congé");
}

export function remplirConvocation(modele: Buffer, c: ChampsConvocation): Promise<Buffer> {
  return remplirModeleRh(modele, MARQUEURS_CONVOCATION, valeursConvocation(c), "de la convocation");
}
