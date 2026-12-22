import { join } from "path";
import type { HrDocumentCategory, HrRequestStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { putBlob, releaseBlob } from "@/lib/drive-storage";
import { recordAudit } from "@/lib/audit";
import { docxToPdf } from "@/lib/payslip/to-pdf";
import { saisieEffective, type ReferenceProchaine, type TypeReference } from "@/lib/references/registre";
import { anneeDuRegistre, attribuerAuRegistre, etatDuRegistre, registreDe } from "@/lib/references/registre-serveur";
import { sansBloquer } from "@/lib/journal";
import { inscrireDocumentRh } from "@/modules/bibliotheque/api-inscription";
import { societeDeLOrdreDeMission } from "../ordre-mission-depot";
import { champPersonnalise, civiliteDe, MOTIF_CIVILITE, societeImprimee, type Civilite } from "../attestation-travail/modele";
import { signatairesRhPossibles, type SignataireRhOption } from "../signature-rh/signataires";
import { designerSignataireRh, prevenirSignataireRh } from "../signature-rh/remise";
import { generationRouvreLaDemande, signataireRhPropose } from "../../domaine/signature-rh";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CHAÎNE COMMUNE DES DOCUMENTS RH GÉNÉRÉS PUIS SIGNÉS (Direction, 20/12/2026) — titre de congé, attestation de congé,
 * convocation à un entretien. Le pendant de `attestation-travail-depot.ts`, écrit une fois pour les trois :
 *
 *   • LE CONTEXTE : la demande, la fiche du salarié, l'identité légale de la société (la dénomination imprimée, le siège),
 *     les signataires possibles (qui tient le droit « Signer les documents RH », puis le Super Admin) et celui qu'on propose ;
 *   • LA RÉFÉRENCE au registre commun NNN/DG/AAAA de la société qui émet — celle d'une version précédente se GARDE si les RH ne
 *     la changent pas (c'est le même document, corrigé) ;
 *   • LE RATTACHEMENT POUR SIGNATURE : le Word (aux RH) et le PDF ; une transaction qui DÉTACHE la pièce précédente de la
 *     demande (elle reste au dossier RH, cachée — jamais écrasée), rattache le PDF CACHÉ au salarié, laisse la demande « en
 *     cours » et DÉSIGNE le signataire (`designerSignataireRh`) ; ensuite le Word à la bibliothèque, le signataire prévenu
 *     (pas le salarié : il reçoit le document une fois signé, `signature-rh/signer.ts`), l'audit qui compte les versions.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MIME_PDF = "application/pdf";
export const STATUTS_FERMES: HrRequestStatus[] = ["CANCELLED", "REJECTED"];

export const cheminModeleRh = (fichier: string): string => join(process.cwd(), "src", "modules", "rh", "infra", "documents-rh", fichier);

export type Echec = { ok: false; error: string };

export interface ContexteDemandeRh {
  demande: {
    id: string; type: string; status: string; employeeId: string; details: string | null;
    meetingAt: Date | null; meetingConfirmedAt: Date | null;
  };
  employe: {
    fullName: string; position: string | null; hireDate: Date | null; contractStart: Date | null;
    civilite: Civilite | ""; leaveBalanceDays: number | null;
  };
  companyId: string | null;
  societe: { societe: string; societeSignature: string; siege: string };
  /** Le signataire des documents de la société (profil documentaire), sinon son représentant légal — un couple nom + fonction. */
  signataireSociete: { nom: string; fonction: string };
}

/** La demande et ce que le formulaire préremplit autour d'elle ; `null` si elle n'existe pas. */
export async function contexteDemandeRh(requestId: string): Promise<ContexteDemandeRh | null> {
  const d = await prisma.hrDocumentRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, type: true, status: true, employeeId: true, details: true, meetingAt: true, meetingConfirmedAt: true,
      employee: {
        select: {
          fullName: true, position: true, hireDate: true, contractStart: true, custom: true, leaveBalanceDays: true, companyId: true,
          departmentRef: { select: { companyId: true } },
        },
      },
    },
  });
  if (!d) return null;
  const e = d.employee;
  const companyId = e.companyId ?? e.departmentRef?.companyId ?? null;
  const societe = companyId
    ? await prisma.company.findUnique({
      where: { id: companyId },
      select: {
        name: true,
        legalIdentity: { select: { legalName: true, legalForm: true, managerName: true, managerTitle: true, headOffice: true } },
        documentProfile: { select: { signatoryName: true, signatoryTitle: true } },
      },
    })
    : null;
  const imprimee = societeImprimee({ legalName: societe?.legalIdentity?.legalName, legalForm: societe?.legalIdentity?.legalForm, name: societe?.name });
  const profil = societe?.documentProfile;
  const signataireSociete = profil?.signatoryName?.trim()
    ? { nom: profil.signatoryName, fonction: profil.signatoryTitle ?? "" }
    : { nom: societe?.legalIdentity?.managerName ?? "", fonction: societe?.legalIdentity?.managerTitle ?? "" };
  return {
    demande: { id: d.id, type: d.type, status: d.status, employeeId: d.employeeId, details: d.details, meetingAt: d.meetingAt, meetingConfirmedAt: d.meetingConfirmedAt },
    employe: {
      fullName: e.fullName, position: e.position, hireDate: e.hireDate, contractStart: e.contractStart,
      civilite: civiliteDe(champPersonnalise(e.custom, MOTIF_CIVILITE)) ?? "",
      leaveBalanceDays: e.leaveBalanceDays == null ? null : Number(e.leaveBalanceDays),
    },
    companyId,
    societe: { ...imprimee, siege: societe?.legalIdentity?.headOffice?.trim() ?? "" },
    signataireSociete,
  };
}

/** Le préremplissage du signataire : celui de la société s'il tient le droit, sinon `signataireRhPropose` ; à défaut, personne. */
export function signataireDuFormulaire(signataires: readonly SignataireRhOption[], signataireSociete: { nom: string; fonction: string }): {
  signataireId: string | null; signataire: string; signataireFonction: string; signataireCivilite: Civilite | "";
} {
  const nom = signataireSociete.nom.trim().toLowerCase();
  const connu = (nom ? signataires.find((s) => s.nom.trim().toLowerCase() === nom) : undefined) ?? signataireRhPropose(signataires) ?? null;
  if (!connu) return { signataireId: null, signataire: "", signataireFonction: "", signataireCivilite: "" };
  const memeNom = connu.nom.trim().toLowerCase() === nom;
  return {
    signataireId: connu.userId, signataire: connu.nom, signataireCivilite: connu.civilite,
    signataireFonction: (memeNom ? signataireSociete.fonction.trim() : "") || connu.fonction,
  };
}

/** Les versions déjà générées pour cette demande (l'audit en garde une ligne par génération). */
export function versionsGenerees(requestId: string, champAudit: string): Promise<number> {
  return prisma.auditLog.count({ where: { entityType: "HR_REQUEST", entityId: requestId, field: champAudit } });
}

/** La référence que la demande porte déjà au registre pour ce type (version précédente), s'il y en a une. */
export async function referenceDejaAttribuee(requestId: string, docType: TypeReference): Promise<string | null> {
  const r = await prisma.documentReference.findFirst({
    where: { entityType: "HR_REQUEST", entityId: requestId, docType }, orderBy: { createdAt: "desc" }, select: { reference: true },
  });
  return r?.reference ?? null;
}

/** Ce que la préparation dit du registre, des signataires et des versions. Lecture seule. */
export async function preparationCommune(requestId: string, companyId: string | null, docType: TypeReference, champAudit: string): Promise<{
  registre: ReferenceProchaine; referenceExistante: string | null; signataires: SignataireRhOption[]; version: number;
}> {
  const [referenceExistante, registre, signataires, versions] = await Promise.all([
    referenceDejaAttribuee(requestId, docType),
    etatDuRegistre(companyId).catch(sansBloquer("documents-rh.preparationCommune.etatDuRegistre", { ok: false as const, error: "Le registre n'a pas pu être lu." })),
    signatairesRhPossibles(companyId),
    versionsGenerees(requestId, champAudit),
  ]);
  return { registre, referenceExistante, signataires, version: versions + 1 };
}

/**
 * LA RÉFÉRENCE DE LA GÉNÉRATION — au registre de la société qui émet (celle que le document imprime, sinon l'employeur), si
 * elle le tient : la référence d'une version précédente se garde telle quelle ; une autre saisie est vérifiée et attribuée.
 * Hors registre : la saisie, telle quelle (facultative).
 */
export async function referenceDeLaGeneration(p: {
  acteurId: string; requestId: string; societeImprimee: string; docType: TypeReference; saisie: string; suggeree?: string | null;
}): Promise<{ ok: true; reference: string } | Echec> {
  const societeId = await societeDeLOrdreDeMission(p.requestId, p.societeImprimee);
  const annee = anneeDuRegistre();
  const registre = await registreDe(societeId, annee);
  const saisie = p.saisie.trim();
  if (!registre.actif || societeId === null) return { ok: true, reference: saisie };
  const existante = await referenceDejaAttribuee(p.requestId, p.docType);
  if (existante && saisie === existante) return { ok: true, reference: existante };
  const r = await attribuerAuRegistre({
    companyId: societeId, annee, docType: p.docType, entityType: "HR_REQUEST", entityId: p.requestId, createdById: p.acteurId,
    saisie: saisieEffective(saisie, p.suggeree),
  });
  return r.ok ? { ok: true, reference: r.reference } : { ok: false, error: r.motif };
}

/**
 * GÉNÉRER ET RATTACHER POUR SIGNATURE — le Word rempli devient un PDF ; sans PDF, rien n'est rattaché (la signature en ligne
 * s'incruste dans un PDF). Rend la version produite, ou le refus.
 */
export async function rattacherPourSignature(p: {
  acteurId: string;
  requestId: string;
  /** Le type de la demande — l'entrevue garde son statut (`generationRouvreLaDemande`). */
  type: string;
  employeeId: string;
  salarie: string;
  docx: Buffer;
  /** Le nom du fichier sans extension — « Titre de congé 041-DG-2026 — KACI Lina (v2) ». */
  nom: string;
  category: HrDocumentCategory;
  /** « Titre de congé » — ce que disent la désignation, la notification au signataire et l'audit. */
  libelle: string;
  champAudit: string;
  reference: string;
  version: number;
  signataire: SignataireRhOption;
  signataireFonction: string;
  /** Ce que l'audit ajoute (le congé, le rendez-vous…). */
  precision?: string;
}): Promise<{ ok: true; remplacees: number } | Echec> {
  const pdf = await docxToPdf(p.docx).catch(sansBloquer("documents-rh.rattacherPourSignature.docxToPdf", { ok: false as const, error: "conversion impossible" }));
  if (!pdf.ok) return { ok: false, error: `Le PDF n'a pas pu être produit (${pdf.error}) : rien n'est rattaché à la demande, réessayez.` };
  const w = await putBlob(p.docx);
  const f = await putBlob(pdf.pdf);

  let remplacees = 0;
  let wordId = "";
  try {
    await prisma.$transaction(async (tx) => {
      // UNE NOUVELLE VERSION, JAMAIS UN ÉCRASEMENT : la pièce précédente quitte la demande (et le salarié), reste au dossier.
      remplacees = (await tx.employeeDocument.updateMany({ where: { requestId: p.requestId }, data: { requestId: null, visibleToEmployee: false } })).count;
      wordId = (await tx.employeeDocument.create({
        data: { employeeId: p.employeeId, category: p.category, name: `${p.nom}.docx`, blobId: w.blobId, mime: MIME_DOCX, size: w.size, visibleToEmployee: false, uploadedById: p.acteurId },
        select: { id: true },
      })).id;
      const aSigner = await tx.employeeDocument.create({
        data: { employeeId: p.employeeId, category: p.category, name: `${p.nom}.pdf`, blobId: f.blobId, mime: MIME_PDF, size: f.size, visibleToEmployee: false, uploadedById: p.acteurId, requestId: p.requestId },
        select: { id: true },
      });
      // LA DEMANDE RESTE « EN COURS » jusqu'à la signature — même un document déjà signé (il se resigne). SAUF L'ENTREVUE
      // (revue, 22/12/2026) : confirmée, elle est « prête » et le reste — son statut dit le rendez-vous, et la règle des statuts
      // ne la rouvre pas (le salarié pourrait sinon annuler une entrevue confirmée) ; la convocation attend sa signature quand même.
      const statut = generationRouvreLaDemande(p.type) ? { status: "IN_PROGRESS" as const } : {};
      const pris = await tx.hrDocumentRequest.updateMany({ where: { id: p.requestId, status: { notIn: STATUTS_FERMES } }, data: { ...statut, handledById: p.acteurId } });
      if (pris.count !== 1) throw new Error("demande close");
      await designerSignataireRh(tx, {
        acteurId: p.acteurId, requestId: p.requestId,
        designation: { signataireId: p.signataire.userId, signataireNom: p.signataire.nom, signataireFonction: p.signataireFonction, documentId: aSigner.id },
        resume: `${p.libelle}${p.reference ? ` ${p.reference}` : ""} de ${p.salarie} (version ${p.version}) à signer par ${p.signataire.nom}`,
      });
    });
  } catch {
    await Promise.all([w.blobId, f.blobId].map((b) => releaseBlob(b).catch(sansBloquer("documents-rh.rattacherPourSignature.releaseBlob"))));
    return { ok: false, error: `${p.libelle} n'a pas pu être rattaché(e) à la demande (une autre génération était peut-être en cours, ou la demande vient d'être close) : réessayez.` };
  }
  // Le Word des RH entre à la bibliothèque, CONFIDENTIEL ; le PDF y entrera SIGNÉ, avec la remise.
  await inscrireDocumentRh({ id: wordId, blobId: w.blobId, sha256: w.sha256, nom: `${p.nom}.docx`, mime: MIME_DOCX, taille: w.size, deposeParId: p.acteurId });
  await prevenirSignataireRh({ requestId: p.requestId, signataireId: p.signataire.userId, acteurId: p.acteurId, libelle: p.libelle, salarie: p.salarie });
  await recordAudit({
    actorId: p.acteurId, action: "CREATE", module: "RH", entityType: "HR_REQUEST", entityId: p.requestId,
    field: p.champAudit, newValue: p.reference || null,
    summary: `${p.libelle}${p.reference ? ` ${p.reference}` : ""} généré(e) pour ${p.salarie} (version ${p.version}${remplacees ? ", remplace la précédente" : ""})`
      + `${p.precision ? ` — ${p.precision}` : ""} — signataire : ${p.signataire.nom}, ${p.signataireFonction}`,
  });
  return { ok: true, remplacees };
}

/** La phrase de réussite commune. */
export function messageGeneration(p: { libelle: string; reference: string; salarie: string; version: number; signataire: SignataireRhOption; acteurId: string }): string {
  const qui = `${p.salarie}${p.version > 1 ? ` (version ${p.version} — la précédente reste au dossier RH, retirée du salarié)` : ""}`;
  return `${p.libelle}${p.reference ? ` ${p.reference}` : ""} généré(e) pour ${qui} — à signer et cacheter par ${p.signataire.nom}`
    + `${p.signataire.userId === p.acteurId ? " (vous)" : ", prévenu(e)"}. Le salarié le reçoit une fois signé ; le Word reste aux RH.`;
}

