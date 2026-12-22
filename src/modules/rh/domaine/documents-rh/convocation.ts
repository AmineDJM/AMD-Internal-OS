import { dateLongueFr, estDateIso, type Civilite } from "../attestation-travail/regles";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CONVOCATION À UN ENTRETIEN RH — LES RÈGLES (Direction, 20/12/2026).
 *
 * Sur une demande d'entrevue (`HR_INTERVIEW`), une fois la date CONFIRMÉE par les deux parties (`meetingAt` et
 * `meetingConfirmedAt`), les RH génèrent la convocation : la date et l'heure du rendez-vous (à Alger), l'objet (ce que le
 * salarié a écrit), le lieu (le siège de la société, modifiable), le signataire — qui la signe et la cachette en ligne
 * avant qu'elle soit remise au salarié.
 *
 * PUR : le formulaire (navigateur) et le serveur lisent la même règle.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export const LIBELLE_CONVOCATION = "Convocation à un entretien";
export const REGISTRE_CONVOCATION = "CONVOCATION_ENTRETIEN" as const;

export interface ChampsConvocation {
  reference: string;
  civilite: Civilite | "";
  salarie: string;
  poste: string;
  societe: string;
  societeSignature: string;
  /** `AAAA-MM-JJ` (Alger). */
  dateEntretien: string;
  /** `HH:MM` (Alger). */
  heureEntretien: string;
  lieu: string;
  objet: string;
  signataireCivilite: Civilite | "";
  signataire: string;
  signataireFonction: string;
  lieuSignature: string;
  dateSignature: string;
}

export const CHAMPS_CONVOCATION = [
  "reference", "civilite", "salarie", "poste", "societe", "societeSignature", "dateEntretien", "heureEntretien", "lieu", "objet",
  "signataireCivilite", "signataire", "signataireFonction", "lieuSignature", "dateSignature",
] as const satisfies readonly (keyof ChampsConvocation)[];

const JOURS_FR = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"] as const;
const HEURE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const estHeure = (s: string | null | undefined): s is string => HEURE.test((s ?? "").trim());

/** `2027-01-05` → « mardi 05 janvier 2027 ». */
export function dateAvecJourFr(iso: string): string {
  if (!estDateIso(iso)) return iso;
  const j = JOURS_FR[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  return `${j} ${dateLongueFr(iso)}`;
}

/** `10:30` → « 10 h 30 » ; `09:00` → « 09 h 00 ». */
export function heureFr(hhmm: string): string {
  const m = HEURE.exec((hhmm ?? "").trim());
  return m ? `${m[1]} h ${m[2]}` : hhmm;
}

/** La date et l'heure d'un instant, À ALGER (UTC+1, sans heure d'été) : `{ date: "AAAA-MM-JJ", heure: "HH:MM" }`. */
export function dateHeureAlger(d: Date | string | null | undefined): { date: string; heure: string } {
  if (d == null || d === "") return { date: "", heure: "" };
  const t = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(t.getTime())) return { date: "", heure: "" };
  const iso = new Date(t.getTime() + 3_600_000).toISOString();
  return { date: iso.slice(0, 10), heure: iso.slice(11, 16) };
}

/** Ce qu'il manque pour générer — `null` si tout y est. */
export function refusConvocation(c: ChampsConvocation): string | null {
  const manque: string[] = [];
  if (!c.salarie.trim()) manque.push("le nom du salarié");
  if (!c.societe.trim()) manque.push("la société");
  if (!estDateIso(c.dateEntretien)) manque.push("la date de l'entretien");
  if (!estHeure(c.heureEntretien)) manque.push("l'heure de l'entretien (HH:MM)");
  if (!c.lieu.trim()) manque.push("le lieu de l'entretien");
  if (!c.objet.trim()) manque.push("l'objet de l'entretien");
  if (!c.signataire.trim()) manque.push("le signataire");
  if (!c.signataireFonction.trim()) manque.push("la fonction du signataire");
  if (!c.lieuSignature.trim()) manque.push("le lieu (« Fait à »)");
  if (!estDateIso(c.dateSignature)) manque.push("la date (« Fait à … le »)");
  return manque.length > 0 ? `Pour générer la convocation, indiquez ${manque.join(", ")}.` : null;
}

/** « Convocation à un entretien 041-DG-2026 — KACI Lina (v2) ». */
export function nomConvocation(reference: string, salarie: string, version = 1): string {
  const ref = reference.replace(/[\\/:*?"<>|]+/g, "-").trim();
  const qui = salarie.replace(/[\\/:*?"<>|]+/g, "").trim();
  return `${LIBELLE_CONVOCATION}${ref ? ` ${ref}` : ""}${qui ? ` — ${qui}` : ""}${version > 1 ? ` (v${version})` : ""}`;
}

export const MARQUEURS_CONVOCATION = [
  "REFERENCE_LIGNE", "CIVILITE", "SALARIE", "POSTE_LIGNE", "APPEL", "SOCIETE", "DATE_ENTRETIEN", "HEURE_ENTRETIEN", "LIEU", "OBJET",
  "APPEL_MIN", "LIEU_SIGNATURE", "DATE_SIGNATURE", "SOCIETE_SIGNATURE", "SIGNATAIRE", "SIGNATAIRE_FONCTION",
] as const;

/** Les valeurs des marqueurs du modèle. L'objet perd son point final (le modèle en met un). */
export function valeursConvocation(c: ChampsConvocation): Record<string, string> {
  const appel = c.civilite || "Madame, Monsieur";
  const objet = c.objet.trim().replace(/[.\s]+$/, "");
  return {
    REFERENCE_LIGNE: c.reference.trim() ? `Réf. : ${c.reference.trim()}` : "",
    CIVILITE: c.civilite ? `${c.civilite} ` : "",
    SALARIE: c.salarie.trim(),
    POSTE_LIGNE: c.poste.trim() ? `, ${c.poste.trim()}` : "",
    APPEL: appel,
    APPEL_MIN: c.civilite ? c.civilite : "Madame, Monsieur",
    SOCIETE: c.societe.trim(),
    DATE_ENTRETIEN: dateAvecJourFr(c.dateEntretien),
    HEURE_ENTRETIEN: heureFr(c.heureEntretien),
    LIEU: c.lieu.trim(),
    OBJET: objet ? `${objet}.` : "",
    LIEU_SIGNATURE: c.lieuSignature.trim(),
    DATE_SIGNATURE: dateLongueFr(c.dateSignature),
    SOCIETE_SIGNATURE: c.societeSignature.trim() || c.societe.trim(),
    SIGNATAIRE: c.signataire.trim(),
    SIGNATAIRE_FONCTION: c.signataireFonction.trim(),
  };
}
