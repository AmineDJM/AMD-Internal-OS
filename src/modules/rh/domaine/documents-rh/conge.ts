import { accords, dateCourteFr, dateLongueFr, estDateIso, type Civilite } from "../attestation-travail/regles";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE TITRE DE CONGÉ ET L'ATTESTATION DE CONGÉ — LES RÈGLES (Direction, 20/12/2026).
 *
 * « Nouveaux générateurs : titre de congé / attestation de congé » — comme l'attestation de travail : les RH ouvrent le
 * formulaire sur la demande du salarié, il s'ouvre PRÉREMPLI, tout reste modifiable, la plateforme remplit le modèle sur le
 * papier à en-tête, le signataire (qui tient le droit « Signer les documents RH ») le signe et le cachette en ligne, et le
 * salarié ne le reçoit qu'alors.
 *
 * CES DEMANDES NE PORTENT PAS DE PÉRIODE : le document parle d'un CONGÉ ACCORDÉ (`LeaveRequest` APPROUVÉ) que les RH
 * choisissent dans la liste des congés accordés du salarié (le plus récent par défaut). La DATE DE REPRISE se propose au
 * lendemain du dernier jour, et se CORRIGE : elle ignore les week-ends et les jours fériés. Le SOLDE n'est prérempli que
 * quand il se lit sans deviner (voir `soldeApresConge`).
 *
 * PUR : le formulaire (navigateur) et le serveur lisent la même règle (CLAUDE.md, frontière client).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type NatureDocumentConge = "TITRE" | "ATTESTATION";
export const NATURE_DOCUMENT_CONGE: Readonly<Record<string, NatureDocumentConge>> = { LEAVE_TITLE: "TITRE", LEAVE_CERTIFICATE: "ATTESTATION" };
export const LIBELLE_DOCUMENT_CONGE: Readonly<Record<NatureDocumentConge, string>> = { TITRE: "Titre de congé", ATTESTATION: "Attestation de congé" };
/** Le type au registre commun NNN/DG/AAAA (`registre.ts` › TYPES_REFERENCE). */
export const REGISTRE_DOCUMENT_CONGE = { TITRE: "TITRE_CONGE", ATTESTATION: "ATTESTATION_CONGE" } as const satisfies Record<NatureDocumentConge, string>;

/** Ce que porte le document. Les dates sont en `AAAA-MM-JJ` ; `jours` et `solde` tels que saisis (« 15 », « 2,5 »). */
export interface ChampsDocumentConge {
  reference: string;
  civilite: Civilite | "";
  salarie: string;
  poste: string;
  /** Facultative : « depuis le … » ne s'imprime que si elle est dite. */
  dateEmbauche: string;
  societe: string;
  societeSignature: string;
  /** « congé annuel », « congé exceptionnel »… */
  typeConge: string;
  du: string;
  au: string;
  jours: string;
  dateReprise: string;
  /** Le solde de congé restant — vide : la ligne ne s'imprime pas. */
  solde: string;
  signataireCivilite: Civilite | "";
  signataire: string;
  signataireFonction: string;
  lieuSignature: string;
  dateSignature: string;
}

export const CHAMPS_DOCUMENT_CONGE = [
  "reference", "civilite", "salarie", "poste", "dateEmbauche", "societe", "societeSignature", "typeConge", "du", "au", "jours",
  "dateReprise", "solde", "signataireCivilite", "signataire", "signataireFonction", "lieuSignature", "dateSignature",
] as const satisfies readonly (keyof ChampsDocumentConge)[];

/** Le libellé du type de congé, tel qu'il s'imprime (`LeaveType`). */
export const LIBELLE_TYPE_CONGE: Readonly<Record<string, string>> = {
  ANNUAL: "congé annuel",
  SICK: "congé de maladie",
  UNPAID: "congé sans solde",
  MATERNITY: "congé de maternité",
  SPECIAL: "congé exceptionnel",
  RECOVERY: "congé de récupération",
  OTHER: "congé",
};

/** Un congé ACCORDÉ du salarié, tel que le formulaire le propose. */
export interface CongeAccorde {
  id: string;
  type: string;
  /** `AAAA-MM-JJ` (Alger). */
  du: string;
  au: string;
  jours: number;
  /** L'instant de l'accord (`decidedAt`, ISO) — c'est lui qui a débité le solde ; absent, on retombe sur `du`. */
  accordeLe?: string | null;
}

/** 15 → « 15 » ; 2.5 → « 2,5 ». */
export function nombreFr(n: number): string {
  if (!Number.isFinite(n)) return "";
  return (Math.round(n * 10) / 10).toString().replace(".", ",");
}

/** « 15 » → « 15 jours » ; « 1 » → « 1 jour » ; « 2,5 » → « 2,5 jours ». Autre chose : tel quel. */
export function joursEnToutesLettres(saisie: string): string {
  const t = saisie.trim();
  const n = Number(t.replace(",", "."));
  if (!t || !Number.isFinite(n)) return t;
  return `${t} ${n > 0 && n <= 1 ? "jour" : "jours"}`;
}

/** Le lendemain d'une date `AAAA-MM-JJ` — la reprise proposée (elle ignore week-ends et jours fériés : les RH la corrigent). */
export function lendemain(iso: string): string {
  if (!estDateIso(iso)) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  return new Date(d.getTime() + 86_400_000).toISOString().slice(0, 10);
}

/** « Congé annuel du 01/07/2026 au 15/07/2026 — 15 jours » : la ligne de la liste. */
export function libelleCongeAccorde(c: CongeAccorde): string {
  const type = LIBELLE_TYPE_CONGE[c.type] ?? "congé";
  return `${type.charAt(0).toUpperCase()}${type.slice(1)} du ${dateCourteFr(c.du)} au ${dateCourteFr(c.au)} — ${joursEnToutesLettres(nombreFr(c.jours))}`;
}

/**
 * LE SOLDE APRÈS CE CONGÉ — seulement quand il se lit sans deviner : un congé ANNUEL accordé a déjà été débité du solde de la
 * fiche (`decideLeave`), donc le solde de la fiche EST le solde après lui… s'il est le DERNIER congé annuel accordé (un congé
 * accordé depuis l'aurait débité aussi). Sinon : `null`, le champ reste vide et les RH le complètent ou le laissent.
 */
export function soldeApresConge(choisi: CongeAccorde, accordes: readonly CongeAccorde[], soldeFiche: number | null): number | null {
  if (choisi.type !== "ANNUAL" || soldeFiche == null || !Number.isFinite(soldeFiche)) return null;
  // Le DERNIER ACCORDÉ, pas le dernier à commencer : un congé plus ancien accordé après aurait débité la fiche lui aussi.
  const cle = (c: CongeAccorde): string => c.accordeLe || c.du;
  const dernierAnnuel = [...accordes].filter((c) => c.type === "ANNUAL").sort((a, b) => cle(b).localeCompare(cle(a)))[0];
  return dernierAnnuel?.id === choisi.id ? soldeFiche : null;
}

/** Les champs du congé choisi — ce que le choix d'une ligne de la liste remplit. */
export function champsDuConge(c: CongeAccorde, solde: number | null): Pick<ChampsDocumentConge, "typeConge" | "du" | "au" | "jours" | "dateReprise" | "solde"> {
  return {
    typeConge: LIBELLE_TYPE_CONGE[c.type] ?? "congé",
    du: c.du, au: c.au, jours: nombreFr(c.jours), dateReprise: lendemain(c.au),
    solde: solde == null ? "" : nombreFr(solde),
  };
}

/** Ce qu'il manque pour générer — `null` si tout y est. La référence est l'affaire du serveur (registre). */
export function refusDocumentConge(nature: NatureDocumentConge, c: ChampsDocumentConge): string | null {
  const manque: string[] = [];
  if (!c.civilite) manque.push("la civilité du salarié");
  if (!c.salarie.trim()) manque.push("le nom du salarié");
  if (!c.poste.trim()) manque.push("le poste");
  if (c.dateEmbauche.trim() && !estDateIso(c.dateEmbauche)) manque.push("une date d'embauche valide");
  if (!c.societe.trim()) manque.push("la société");
  if (!c.typeConge.trim()) manque.push("le type de congé");
  if (!estDateIso(c.du) || !estDateIso(c.au)) manque.push("la période du congé (du … au …)");
  else if (c.au < c.du) manque.push("une période dont la fin ne précède pas le début");
  const jours = Number(c.jours.trim().replace(",", "."));
  if (!c.jours.trim() || !Number.isFinite(jours) || jours <= 0) manque.push("le nombre de jours");
  if (!estDateIso(c.dateReprise)) manque.push("la date de reprise");
  else if (estDateIso(c.au) && c.dateReprise <= c.au) manque.push("une date de reprise postérieure au dernier jour de congé");
  if (c.solde.trim() && !Number.isFinite(Number(c.solde.trim().replace(",", ".")))) manque.push("un solde chiffré (ou laissez-le vide)");
  if (!c.signataire.trim()) manque.push("le signataire");
  if (!c.signataireFonction.trim()) manque.push("la fonction du signataire");
  if (!c.lieuSignature.trim()) manque.push("le lieu (« Fait à »)");
  if (!estDateIso(c.dateSignature)) manque.push("la date (« Fait à … le »)");
  const quoi = nature === "TITRE" ? "le titre de congé" : "l'attestation de congé";
  return manque.length > 0 ? `Pour générer ${quoi}, indiquez ${manque.join(", ")}.` : null;
}

/** « Titre de congé 041-DG-2026 — KACI Lina (v2) ». */
export function nomDocumentConge(nature: NatureDocumentConge, reference: string, salarie: string, version = 1): string {
  const ref = reference.replace(/[\\/:*?"<>|]+/g, "-").trim();
  const qui = salarie.replace(/[\\/:*?"<>|]+/g, "").trim();
  return `${LIBELLE_DOCUMENT_CONGE[nature]}${ref ? ` ${ref}` : ""}${qui ? ` — ${qui}` : ""}${version > 1 ? ` (v${version})` : ""}`;
}

export const MARQUEURS_TITRE_CONGE = [
  "REFERENCE_LIGNE", "SOUSSIGNE", "SIGNATAIRE_CIVILITE", "SIGNATAIRE", "SIGNATAIRE_FONCTION", "CIVILITE", "SALARIE", "EMPLOYE",
  "SOCIETE", "POSTE", "EMBAUCHE", "TYPE_CONGE", "JOURS", "DU", "AU", "REPRISE", "SOLDE_LIGNE", "INTERESSE_MAJ", "TENU",
  "LIEU_SIGNATURE", "DATE_SIGNATURE", "SOCIETE_SIGNATURE",
] as const;
export const MARQUEURS_ATTESTATION_CONGE = [
  "REFERENCE_LIGNE", "SOUSSIGNE", "SIGNATAIRE_CIVILITE", "SIGNATAIRE", "SIGNATAIRE_FONCTION", "CIVILITE", "SALARIE", "EMPLOYE",
  "SOCIETE", "POSTE", "EMBAUCHE", "BENEFICIE", "TYPE_CONGE", "JOURS", "DU", "AU", "REPRISE", "SOLDE_LIGNE", "INTERESSE",
  "LIEU_SIGNATURE", "DATE_SIGNATURE", "SOCIETE_SIGNATURE",
] as const;

/** Les valeurs des marqueurs — tout ce qui s'imprime, calculé ici, testé ici. */
export function valeursDocumentConge(c: ChampsDocumentConge): Record<string, string> {
  const a = accords(c.civilite);
  const s = accords(c.signataireCivilite);
  const f = c.civilite === "Madame";
  const solde = c.solde.trim();
  return {
    REFERENCE_LIGNE: c.reference.trim() ? `Réf. : ${c.reference.trim()}` : "",
    SOUSSIGNE: s.soussigne,
    SIGNATAIRE_CIVILITE: c.signataireCivilite ? `${c.signataireCivilite} ` : "",
    SIGNATAIRE: c.signataire.trim(),
    SIGNATAIRE_FONCTION: c.signataireFonction.trim(),
    CIVILITE: c.civilite ? `${c.civilite} ` : "",
    SALARIE: c.salarie.trim(),
    EMPLOYE: a.employe,
    SOCIETE: c.societe.trim(),
    POSTE: c.poste.trim(),
    EMBAUCHE: estDateIso(c.dateEmbauche) ? ` depuis le ${dateCourteFr(c.dateEmbauche)}` : "",
    TYPE_CONGE: c.typeConge.trim(),
    JOURS: joursEnToutesLettres(c.jours),
    DU: dateLongueFr(c.du),
    AU: dateLongueFr(c.au),
    REPRISE: dateLongueFr(c.dateReprise),
    SOLDE_LIGNE: solde ? `Solde de congé restant : ${joursEnToutesLettres(solde)}` : "",
    INTERESSE: a.interesse,
    INTERESSE_MAJ: f ? "L'intéressée" : "L'intéressé",
    TENU: f ? "tenue" : "tenu",
    // Le congé fini au jour de l'attestation : « a bénéficié » ; en cours ou à venir : « bénéficie ».
    BENEFICIE: estDateIso(c.au) && estDateIso(c.dateSignature) && c.au < c.dateSignature ? "a bénéficié" : "bénéficie",
    LIEU_SIGNATURE: c.lieuSignature.trim(),
    DATE_SIGNATURE: dateLongueFr(c.dateSignature),
    SOCIETE_SIGNATURE: c.societeSignature.trim() || c.societe.trim(),
  };
}
