import { readFile } from "fs/promises";
import { prisma } from "@/lib/prisma";
import type { ReferenceProchaine } from "@/lib/references/registre";
import { isoAlger } from "../attestation-travail/modele";
import { signataireRhChoisi, type SignataireRhOption } from "../signature-rh/signataires";
import {
  champsDuConge, LIBELLE_DOCUMENT_CONGE, libelleCongeAccorde, NATURE_DOCUMENT_CONGE, nomDocumentConge, refusDocumentConge,
  REGISTRE_DOCUMENT_CONGE, soldeApresConge, type ChampsDocumentConge, type CongeAccorde, type NatureDocumentConge,
} from "../../domaine/documents-rh/conge";
import { FICHIER_MODELE_CONGE, remplirDocumentConge } from "./modele";
import {
  cheminModeleRh, contexteDemandeRh, messageGeneration, preparationCommune, rattacherPourSignature, referenceDeLaGeneration,
  signataireDuFormulaire, STATUTS_FERMES, versionsGenerees, type Echec,
} from "./generation";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE TITRE DE CONGÉ ET L'ATTESTATION DE CONGÉ, GÉNÉRÉS PUIS SIGNÉS (Direction, 20/12/2026) — sur les demandes `LEAVE_TITLE`
 * et `LEAVE_CERTIFICATE` du salarié.
 *
 *   • PRÉPARER (lecture seule) : la fiche (civilité, nom, poste, date d'embauche), la société (dénomination imprimée), les
 *     CONGÉS ACCORDÉS du salarié — le plus récent d'abord, choisi par défaut ; chacun porte ses champs (période, jours,
 *     reprise proposée au lendemain, solde quand il se lit sans deviner) que le formulaire applique au choix d'une ligne —,
 *     « Fait à Alger » aujourd'hui (Alger), les signataires possibles et le registre ;
 *   • GÉNÉRER : la référence au registre (gardée d'une version à l'autre), le modèle rempli, le PDF rattaché à la demande
 *     CACHÉ au salarié, la demande « en cours », le signataire désigné et prévenu — la remise vient avec la signature.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le champ d'audit qui marque chaque génération — il compte les versions. */
export const CHAMP_AUDIT_DOCUMENT_CONGE: Readonly<Record<NatureDocumentConge, string>> = { TITRE: "titre_conge", ATTESTATION: "attestation_conge" };

export interface CongeAccordeOption extends CongeAccorde {
  /** « Congé annuel du 01/07/2026 au 15/07/2026 — 15 jours ». */
  libelle: string;
  /** Ce que le choix de ce congé remplit dans le formulaire. */
  champs: Pick<ChampsDocumentConge, "typeConge" | "du" | "au" | "jours" | "dateReprise" | "solde">;
}

export interface PreparationDocumentConge {
  ok: true;
  nature: NatureDocumentConge;
  libelle: string;
  champs: ChampsDocumentConge;
  /** Les congés accordés du salarié, le plus récent d'abord. */
  conges: CongeAccordeOption[];
  /** Le congé prérempli (le plus récent), `null` s'il n'y en a aucun. */
  congeId: string | null;
  signataires: SignataireRhOption[];
  signataireId: string | null;
  registre: ReferenceProchaine;
  referenceExistante: string | null;
  version: number;
  note: string;
}

const natureDe = (type: string): NatureDocumentConge | null => NATURE_DOCUMENT_CONGE[type] ?? null;

async function congesAccordes(employeeId: string): Promise<CongeAccorde[]> {
  const lignes = await prisma.leaveRequest.findMany({
    where: { employeeId, status: "APPROVED" }, orderBy: { startDate: "desc" }, take: 24,
    select: { id: true, type: true, startDate: true, endDate: true, days: true, decidedAt: true },
  });
  return lignes.map((l) => ({
    id: l.id, type: l.type, du: isoAlger(l.startDate), au: isoAlger(l.endDate), jours: Number(l.days), accordeLe: l.decidedAt?.toISOString() ?? null,
  }));
}

export async function preparerDocumentConge(
  _acteurId: string, requestId: string, opts: { maintenant?: Date } = {},
): Promise<PreparationDocumentConge | Echec> {
  const ctx = await contexteDemandeRh(requestId);
  if (!ctx) return { ok: false, error: "Demande introuvable." };
  const nature = natureDe(ctx.demande.type);
  if (!nature) return { ok: false, error: "Cette demande n'est ni un titre ni une attestation de congé." };
  if ((STATUTS_FERMES as string[]).includes(ctx.demande.status)) return { ok: false, error: "Cette demande est close (annulée ou refusée)." };

  const accordes = await congesAccordes(ctx.demande.employeeId);
  const conges: CongeAccordeOption[] = accordes.map((c) => ({
    ...c, libelle: libelleCongeAccorde(c), champs: champsDuConge(c, soldeApresConge(c, accordes, ctx.employe.leaveBalanceDays)),
  }));
  const choisi = conges[0] ?? null;
  const commun = await preparationCommune(requestId, ctx.companyId, REGISTRE_DOCUMENT_CONGE[nature], CHAMP_AUDIT_DOCUMENT_CONGE[nature]);
  const sig = signataireDuFormulaire(commun.signataires, ctx.signataireSociete);

  const champs: ChampsDocumentConge = {
    reference: commun.referenceExistante ?? "",
    civilite: ctx.employe.civilite,
    salarie: ctx.employe.fullName,
    poste: ctx.employe.position ?? "",
    dateEmbauche: isoAlger(ctx.employe.hireDate ?? ctx.employe.contractStart),
    societe: ctx.societe.societe,
    societeSignature: ctx.societe.societeSignature,
    typeConge: "", du: "", au: "", jours: "", dateReprise: "", solde: "",
    ...(choisi ? choisi.champs : {}),
    signataireCivilite: sig.signataireCivilite,
    signataire: sig.signataire,
    signataireFonction: sig.signataireFonction,
    lieuSignature: "Alger",
    dateSignature: isoAlger(opts.maintenant ?? new Date()),
  };
  const note = choisi
    ? "Prérempli depuis la fiche RH et le dernier congé accordé — choisissez un autre congé dans la liste au besoin."
    : "Aucun congé accordé n'est enregistré pour ce salarié : saisissez la période, le nombre de jours et la reprise.";
  return {
    ok: true, nature, libelle: LIBELLE_DOCUMENT_CONGE[nature], champs, conges, congeId: choisi?.id ?? null,
    signataires: commun.signataires, signataireId: sig.signataireId, registre: commun.registre,
    referenceExistante: commun.referenceExistante, version: commun.version, note,
  };
}

export async function genererEtRattacherDocumentConge(
  acteurId: string, requestId: string, saisis: ChampsDocumentConge,
  opts: { referenceSuggeree?: string | null; signataireId?: string | null } = {},
): Promise<{ ok: true; message: string; employeeId: string; version: number; reference: string } | Echec> {
  const ctx = await contexteDemandeRh(requestId);
  if (!ctx) return { ok: false, error: "Demande introuvable." };
  const nature = natureDe(ctx.demande.type);
  if (!nature) return { ok: false, error: "Cette demande n'est ni un titre ni une attestation de congé." };
  if ((STATUTS_FERMES as string[]).includes(ctx.demande.status)) return { ok: false, error: "Cette demande est close (annulée ou refusée)." };
  const refus = refusDocumentConge(nature, saisis);
  if (refus) return { ok: false, error: refus };
  // LE SIGNATAIRE IMPRIMÉ EST CELUI QUI SIGNERA : choisi parmi qui tient le droit, son nom remplace la saisie.
  const choix = await signataireRhChoisi(ctx.companyId, opts.signataireId);
  if (!choix.ok) return choix;
  const signataire = choix.signataire;
  const docType = REGISTRE_DOCUMENT_CONGE[nature];
  const ref = await referenceDeLaGeneration({
    acteurId, requestId, societeImprimee: saisis.societeSignature || saisis.societe, docType, saisie: saisis.reference, suggeree: opts.referenceSuggeree,
  });
  if (!ref.ok) return ref;
  const champs: ChampsDocumentConge = {
    ...saisis, reference: ref.reference, signataire: signataire.nom, signataireFonction: saisis.signataireFonction.trim() || signataire.fonction,
  };

  const libelle = LIBELLE_DOCUMENT_CONGE[nature];
  const docx = await remplirDocumentConge(await readFile(cheminModeleRh(FICHIER_MODELE_CONGE[nature])), nature, champs);
  const version = (await versionsGenerees(requestId, CHAMP_AUDIT_DOCUMENT_CONGE[nature])) + 1;
  const salarie = ctx.employe.fullName;
  const r = await rattacherPourSignature({
    acteurId, requestId, type: ctx.demande.type, employeeId: ctx.demande.employeeId, salarie, docx, nom: nomDocumentConge(nature, champs.reference, champs.salarie, version),
    category: "OTHER", libelle, champAudit: CHAMP_AUDIT_DOCUMENT_CONGE[nature], reference: champs.reference, version, signataire,
    signataireFonction: champs.signataireFonction, precision: `${champs.typeConge} du ${champs.du} au ${champs.au} (${champs.jours} j), reprise le ${champs.dateReprise}`,
  });
  if (!r.ok) return r;
  return {
    ok: true, employeeId: ctx.demande.employeeId, version, reference: champs.reference,
    message: messageGeneration({ libelle, reference: champs.reference, salarie, version, signataire, acteurId }),
  };
}
