/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA SIGNATURE ET LE CACHET EN LIGNE DES DOCUMENTS RH (Direction, 20/12/2026) — les RÈGLES, PURES (navigateur compris).
 *
 * Les décisions de la Direction :
 *   • SIGNER est un droit à part, « Signer les documents RH » (module `HR_SIGNATURE`, case « Modifier »), que le Super
 *     Admin donne dans Administration › Accès ; personne ne l'a par défaut, le Super Admin peut toujours signer ;
 *   • le CACHET est celui de la personne qui signe (sa signature et son cachet, déposés dans Mon espace › Ma signature,
 *     comme pour les bons de commande) ; le signataire IMPRIMÉ sur le document est la personne qui signera ;
 *   • le salarié ne reçoit un document GÉNÉRÉ (attestation de travail, ordre de mission, titre ou attestation de congé,
 *     convocation) qu'une fois signé et cacheté : jusque-là la demande reste « en cours » (l'entrevue confirmée reste
 *     « prête » : `statutAttendSignature`) et le PDF lui est caché.
 *
 * OÙ VIT LA DÉSIGNATION, SANS MIGRATION : une ligne du journal d'audit de la demande (`HR_REQUEST`, champ
 * `CHAMP_DESIGNATION_SIGNATAIRE_RH`), écrite DANS la transaction qui attache le PDF à signer, dont la valeur nouvelle porte
 * le signataire et la pièce (`DesignationSignataireRh`, JSON). Elle ne vaut que pour CETTE pièce : un document remplacé
 * (régénéré, ou déposé à la main déjà signé) n'attend plus personne. La signature posée a sa ligne (`CHAMP_SIGNATURE_RH`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le champ d'audit de la désignation du signataire (une ligne par génération). */
export const CHAMP_DESIGNATION_SIGNATAIRE_RH = "signataire_rh";
/** Le champ d'audit de la signature posée. */
export const CHAMP_SIGNATURE_RH = "signature_rh";

/**
 * Les demandes dont le document est GÉNÉRÉ par la plateforme, donc signé en ligne avant d'être remis — les générateurs qui
 * existent : l'attestation de travail, l'ordre de mission, et depuis le Lot B (20/12/2026) le titre et l'attestation de congé et la
 * convocation à un entretien (`infra/documents-rh/`). Un nouveau générateur s'ajoute ici en même temps qu'il passe par
 * `designerSignataireRh`.
 */
export const TYPES_SIGNES_EN_LIGNE = ["WORK_CERTIFICATE", "MISSION_ORDER", "LEAVE_TITLE", "LEAVE_CERTIFICATE", "HR_INTERVIEW"] as const;
export const estSigneEnLigne = (type: string): boolean => (TYPES_SIGNES_EN_LIGNE as readonly string[]).includes(type);

/**
 * LE STATUT D'UNE DEMANDE DONT LE DOCUMENT PEUT ATTENDRE SA SIGNATURE (revue, 22/12/2026) — la demande ouverte (« soumise »
 * ou « en cours ») ; et l'ENTREVUE CONFIRMÉE, « prête » : son statut dit le rendez-vous, pas la convocation. La règle des
 * statuts (`hr-request-flow.ts`) ne connaît aucune sortie d'une entrevue « prête » : générer la convocation ne la rouvre pas
 * (sinon le salarié pourrait annuler une entrevue confirmée, et la convocation signée manquerait à l'archive).
 */
export function statutAttendSignature(type: string, status: string): boolean {
  return status === "PENDING" || status === "IN_PROGRESS" || (type === "HR_INTERVIEW" && status === "READY");
}

/** La génération rouvre-t-elle la demande « en cours » ? Oui, sauf l'entrevue : son statut suit le rendez-vous (22/12/2026). */
export const generationRouvreLaDemande = (type: string): boolean => type !== "HR_INTERVIEW";

/** Ce que la génération écrit : qui doit signer, quelle pièce. */
export interface DesignationSignataireRh {
  signataireId: string;
  signataireNom: string;
  /** La fonction imprimée sous le nom (« Directrice des Ressources Humaines »). */
  signataireFonction: string;
  /** La pièce à signer (`EmployeeDocument`, le PDF attaché à la demande, caché au salarié). */
  documentId: string;
}

/** Ce que la signature écrit au journal. */
export interface SignatureRhPosee {
  signataireId: string;
  signataireNom: string;
  titre: string;
  /** Le PDF non signé, relu (gardé au dossier RH, retiré de la demande). */
  documentNonSigneId: string;
  /** Le PDF signé et cacheté, remis au salarié. */
  documentSigneId: string;
  /** L'empreinte SHA-256 du PDF relu — celle que le sceau imprime (ses 8 premiers caractères). */
  empreinteRelu: string;
  /** L'empreinte SHA-256 du PDF signé. */
  empreinteSigne: string;
  signedAt: string;
  ip: string | null;
}

const objet = (brut: string | null | undefined): Record<string, unknown> | null => {
  if (!brut) return null;
  try {
    const v = JSON.parse(brut) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};
const texte = (o: Record<string, unknown>, k: string): string => (typeof o[k] === "string" ? (o[k] as string) : "");

export function ecrireDesignation(d: DesignationSignataireRh): string {
  return JSON.stringify(d);
}

/** La désignation relue au journal ; `null` si la ligne est illisible ou incomplète (jamais devinée). */
export function lireDesignation(brut: string | null | undefined): DesignationSignataireRh | null {
  const o = objet(brut);
  if (!o) return null;
  const d = { signataireId: texte(o, "signataireId"), signataireNom: texte(o, "signataireNom"), signataireFonction: texte(o, "signataireFonction"), documentId: texte(o, "documentId") };
  return d.signataireId && d.documentId ? d : null;
}

export function lireSignaturePosee(brut: string | null | undefined): SignatureRhPosee | null {
  const o = objet(brut);
  if (!o) return null;
  const s: SignatureRhPosee = {
    signataireId: texte(o, "signataireId"), signataireNom: texte(o, "signataireNom"), titre: texte(o, "titre"),
    documentNonSigneId: texte(o, "documentNonSigneId"), documentSigneId: texte(o, "documentSigneId"),
    empreinteRelu: texte(o, "empreinteRelu"), empreinteSigne: texte(o, "empreinteSigne"), signedAt: texte(o, "signedAt"),
    ip: typeof o.ip === "string" ? o.ip : null,
  };
  return s.signataireId && s.documentSigneId ? s : null;
}

export const REFUS_DROIT_SIGNATURE_RH = "Vous n'avez pas le droit de signer les documents RH : le Super Admin l'attribue dans Administration › Accès (« Signer les documents RH »).";
export const PHRASE_AUCUN_SIGNATAIRE_RH = "Aucun signataire RH désigné : le Super Admin l'attribue dans Administration › Accès (« Signer les documents RH »).";
export const REFUS_RELECTURE_RH = "Cochez « J'ai relu ce document » : on ne signe que ce qu'on a relu.";

/**
 * QUI PEUT SIGNER CETTE PIÈCE — la personne désignée à la génération, si elle tient toujours le droit ; le Super Admin
 * aussi, EN SUPPLÉANCE (le PDF dit alors « Super Admin, en suppléance de <désigné> », comme pour un BC : son nom, sa
 * signature, son cachet — jamais ceux de la personne désignée). Rend le refus, ou `null`.
 */
export function refusSignataireRh(p: { userId: string; estSuperAdmin: boolean; aLeDroit: boolean; designe: { id: string; nom: string } }): string | null {
  if (!p.aLeDroit && !p.estSuperAdmin) return REFUS_DROIT_SIGNATURE_RH;
  if (p.userId !== p.designe.id && !p.estSuperAdmin) {
    return `Ce document est à signer par ${p.designe.nom || "la personne désignée à la génération"} : seule elle (ou le Super Admin, en suppléance) peut le signer. Pour changer de signataire, régénérez le document.`;
  }
  return null;
}

/**
 * LE SIGNATAIRE PROPOSÉ D'OFFICE (20/12/2026) — la seule personne désignée dont la fiche RH est dans la société du salarié ;
 * à défaut, la seule désignée tout court ; sinon personne (les RH choisissent). Le Super Admin n'est jamais proposé d'office :
 * il peut signer, ce n'est pas son rôle. Pure : le formulaire de l'ordre de mission et la préparation de l'attestation
 * proposent le même nom.
 */
export function signataireRhPropose<T extends { designe: boolean; deLaSociete: boolean }>(options: readonly T[]): T | null {
  const designes = options.filter((s) => s.designe);
  const deLaSociete = designes.filter((s) => s.deLaSociete);
  if (deLaSociete.length === 1) return deLaSociete[0];
  return designes.length === 1 ? designes[0] : null;
}

export const enSuppleanceRh = (p: { userId: string; estSuperAdmin: boolean; designeId: string }): boolean => p.estSuperAdmin && p.userId !== p.designeId;

/** Ce que le sceau écrit sous le nom : la fonction imprimée, ou la suppléance du Super Admin. */
export function titreSignataireRh(fonction: string | null | undefined, suppleanceDe: string | null): string {
  if (suppleanceDe) return `Super Admin, en suppléance de ${suppleanceDe}`;
  return fonction?.trim() || "Ressources humaines";
}

/**
 * LA MENTION DU SCEAU D'UN DOCUMENT RH — « Signé électroniquement par <nom>, <titre> — <date heure Alger> — empreinte
 * <8 caractères> ». En lignes (`\n`) : entière, elle ne tiendrait pas dans le sceau. AUCUNE adresse de vérification : une
 * page publique montrerait les données d'un salarié (Direction, 20/12/2026). L'empreinte est celle du PDF RELU.
 */
export function mentionSceauRh(p: { nom: string; titre: string; quand: string; empreinte: string }): string {
  return [`Signé électroniquement par ${p.nom}, ${p.titre}`, `${p.quand} — empreinte ${p.empreinte.slice(0, 8)}`].join("\n");
}

/** Le nom de la pièce signée : « Attestation de travail … (signé).pdf ». */
export function nomDuDocumentSigne(nom: string): string {
  return `${nom.replace(/\.pdf$/i, "").replace(/\s*\(signé\)$/i, "")} (signé).pdf`;
}

/** Ce que l'écran d'une demande dit de sa signature (fiche de la demande, carte « Signature »). */
export interface EtatSignatureRh {
  /** La pièce attend sa signature. */
  attente: { signataireId: string; signataireNom: string; signataireFonction: string; documentId: string; documentNom: string; depuis: string } | null;
  /** La dernière signature posée sur la pièce remise. */
  signee: { signataireId: string; signataireNom: string; titre: string; le: string; empreinte: string } | null;
}
