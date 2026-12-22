import { readFile } from "fs/promises";
import type { ReferenceProchaine } from "@/lib/references/registre";
import { isoAlger } from "../attestation-travail/modele";
import { signataireRhChoisi, type SignataireRhOption } from "../signature-rh/signataires";
import {
  dateHeureAlger, LIBELLE_CONVOCATION, nomConvocation, refusConvocation, REGISTRE_CONVOCATION, type ChampsConvocation,
} from "../../domaine/documents-rh/convocation";
import { FICHIER_MODELE_CONVOCATION, remplirConvocation } from "./modele";
import {
  cheminModeleRh, contexteDemandeRh, messageGeneration, preparationCommune, rattacherPourSignature, referenceDeLaGeneration,
  signataireDuFormulaire, STATUTS_FERMES, versionsGenerees, type ContexteDemandeRh, type Echec,
} from "./generation";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CONVOCATION À UN ENTRETIEN RH, GÉNÉRÉE PUIS SIGNÉE (Direction, 20/12/2026) — sur une demande d'entrevue (`HR_INTERVIEW`)
 * dont la date est CONFIRMÉE (`meetingAt` + `meetingConfirmedAt`) : avant, il n'y a rien à convoquer.
 *
 *   • PRÉPARER (lecture seule) : la date et l'heure du rendez-vous (à Alger), l'objet (ce que le salarié a écrit), le lieu
 *     (le siège social de la société, modifiable), la société, les signataires possibles, le registre ;
 *   • GÉNÉRER : comme les autres documents RH (PDF caché au salarié, signataire désigné), À UNE DIFFÉRENCE PRÈS (revue,
 *     22/12/2026) : l'entrevue confirmée RESTE « prête » — son statut dit le rendez-vous, la règle des statuts ne la rouvre
 *     pas, et le salarié ne doit pas pouvoir annuler une entrevue confirmée. La signature remet la convocation au salarié et
 *     la joint à l'archive de la demande, déjà faite à la confirmation.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export const CHAMP_AUDIT_CONVOCATION = "convocation_entretien";
export const REFUS_ENTREVUE_NON_CONFIRMEE = "L'entrevue n'est pas encore confirmée : la convocation se génère une fois la date acceptée par les deux parties.";

export interface PreparationConvocation {
  ok: true;
  champs: ChampsConvocation;
  signataires: SignataireRhOption[];
  signataireId: string | null;
  registre: ReferenceProchaine;
  referenceExistante: string | null;
  version: number;
}

function refusDeLaDemande(ctx: ContexteDemandeRh | null): string | null {
  if (!ctx) return "Demande introuvable.";
  if (ctx.demande.type !== "HR_INTERVIEW") return "Cette demande n'est pas une demande d'entrevue.";
  if ((STATUTS_FERMES as string[]).includes(ctx.demande.status)) return "Cette demande est close (annulée ou refusée).";
  if (!ctx.demande.meetingAt || !ctx.demande.meetingConfirmedAt) return REFUS_ENTREVUE_NON_CONFIRMEE;
  return null;
}

export async function preparerConvocation(_acteurId: string, requestId: string, opts: { maintenant?: Date } = {}): Promise<PreparationConvocation | Echec> {
  const ctx = await contexteDemandeRh(requestId);
  const refus = refusDeLaDemande(ctx);
  if (refus || !ctx) return { ok: false, error: refus ?? "Demande introuvable." };
  const commun = await preparationCommune(requestId, ctx.companyId, REGISTRE_CONVOCATION, CHAMP_AUDIT_CONVOCATION);
  const sig = signataireDuFormulaire(commun.signataires, ctx.signataireSociete);
  const rdv = dateHeureAlger(ctx.demande.meetingAt);
  const champs: ChampsConvocation = {
    reference: commun.referenceExistante ?? "",
    civilite: ctx.employe.civilite,
    salarie: ctx.employe.fullName,
    poste: ctx.employe.position ?? "",
    societe: ctx.societe.societe,
    societeSignature: ctx.societe.societeSignature,
    dateEntretien: rdv.date,
    heureEntretien: rdv.heure,
    lieu: ctx.societe.siege,
    objet: ctx.demande.details?.trim() ?? "",
    signataireCivilite: sig.signataireCivilite,
    signataire: sig.signataire,
    signataireFonction: sig.signataireFonction,
    lieuSignature: "Alger",
    dateSignature: isoAlger(opts.maintenant ?? new Date()),
  };
  return {
    ok: true, champs, signataires: commun.signataires, signataireId: sig.signataireId, registre: commun.registre,
    referenceExistante: commun.referenceExistante, version: commun.version,
  };
}

export async function genererEtRattacherConvocation(
  acteurId: string, requestId: string, saisis: ChampsConvocation,
  opts: { referenceSuggeree?: string | null; signataireId?: string | null } = {},
): Promise<{ ok: true; message: string; employeeId: string; version: number; reference: string } | Echec> {
  const ctx = await contexteDemandeRh(requestId);
  const refusDemande = refusDeLaDemande(ctx);
  if (refusDemande || !ctx) return { ok: false, error: refusDemande ?? "Demande introuvable." };
  const refus = refusConvocation(saisis);
  if (refus) return { ok: false, error: refus };
  const choix = await signataireRhChoisi(ctx.companyId, opts.signataireId);
  if (!choix.ok) return choix;
  const signataire = choix.signataire;
  const ref = await referenceDeLaGeneration({
    acteurId, requestId, societeImprimee: saisis.societeSignature || saisis.societe, docType: REGISTRE_CONVOCATION, saisie: saisis.reference, suggeree: opts.referenceSuggeree,
  });
  if (!ref.ok) return ref;
  const champs: ChampsConvocation = {
    ...saisis, reference: ref.reference, signataire: signataire.nom, signataireFonction: saisis.signataireFonction.trim() || signataire.fonction,
  };
  const docx = await remplirConvocation(await readFile(cheminModeleRh(FICHIER_MODELE_CONVOCATION)), champs);
  const version = (await versionsGenerees(requestId, CHAMP_AUDIT_CONVOCATION)) + 1;
  const salarie = ctx.employe.fullName;
  const r = await rattacherPourSignature({
    acteurId, requestId, type: ctx.demande.type, employeeId: ctx.demande.employeeId, salarie, docx, nom: nomConvocation(champs.reference, champs.salarie, version),
    category: "OTHER", libelle: LIBELLE_CONVOCATION, champAudit: CHAMP_AUDIT_CONVOCATION, reference: champs.reference, version, signataire,
    signataireFonction: champs.signataireFonction, precision: `entretien le ${champs.dateEntretien} à ${champs.heureEntretien}, ${champs.lieu}`,
  });
  if (!r.ok) return r;
  return {
    ok: true, employeeId: ctx.demande.employeeId, version, reference: champs.reference,
    message: messageGeneration({ libelle: LIBELLE_CONVOCATION, reference: champs.reference, salarie, version, signataire, acteurId }),
  };
}
