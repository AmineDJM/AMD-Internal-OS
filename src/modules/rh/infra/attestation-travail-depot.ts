import { readFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/prisma";
import { getBlob, putBlob } from "@/lib/drive-storage";
import { recordAudit } from "@/lib/audit";
import { docxToPdf } from "@/lib/payslip/to-pdf";
import { saisieEffective, type ReferenceProchaine } from "@/lib/references/registre";
import { anneeDuRegistre, attribuerAuRegistre, etatDuRegistre, registreDe } from "@/lib/references/registre-serveur";
import { societeDeLOrdreDeMission } from "./ordre-mission-depot";
import { lireContratPourAttestation, type LectureContrat } from "./attestation-travail-luna";
import {
  champPersonnalise, champsAChercherDansLeContrat, civiliteDe, fusionnerPrefill, isoAlger, MOTIF_CIVILITE, MOTIF_LIEU_NAISSANCE,
  nomAttestation, refusAttestation, remplirAttestationDeTravail, societeImprimee,
  type ChampsAttestation, type ProvenanceChamp,
} from "./attestation-travail/modele";
import { CHAMPS_DU_CONTRAT } from "../domaine/attestation-travail/regles";
import { sansBloquer } from "@/lib/journal";
import { noterDecision, noterProposition } from "@/modules/pilotage/api-ecriture";
import { inscrireDocumentRh } from "@/modules/bibliotheque/api-inscription";
import { signataireRhChoisi, signatairesRhPossibles, type SignataireRhOption } from "./signature-rh/signataires";
import { signataireRhPropose } from "../domaine/signature-rh";
import { designerSignataireRh, prevenirSignataireRh } from "./signature-rh/remise";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * L'ATTESTATION DE TRAVAIL GÉNÉRÉE ET REMISE AU SALARIÉ (Direction, 10/2026) — le pendant de `ordre-mission-depot.ts`,
 * HORS DU DOMAINE RH pour la même raison : il touche au stockage (drive-storage) et au fournisseur d'IA (par
 * `attestation-travail-luna.ts`) ; le domaine garde le modèle et ses règles (`hr/attestation-travail/`).
 *
 *   • PRÉPARER : le formulaire s'ouvre PRÉREMPLI — la fiche RH d'abord, puis ce que Luna (ou la lecture déterministe)
 *     a lu dans le CONTRAT DE TRAVAIL versé au dossier, puis l'identité légale de la société ; la liste des signataires
 *     possibles (salariés actifs, leur fonction ; comptes sans fiche) ; l'état du registre NNN/DG/AAAA. Rien n'est écrit.
 *   • GÉNÉRER : la référence est attribuée au registre commun (comme l'ordre de mission), le modèle est rempli, le PDF
 *     produit ; le PDF est la pièce qui RÉPOND à la demande (visible du salarié dans « Mon dossier RH »), le Word reste
 *     aux RH. RÉGÉNÉRER crée une NOUVELLE VERSION : la précédente quitte la demande et n'est plus montrée au salarié,
 *     mais reste au dossier RH — jamais écrasée. La référence d'une version précédente se garde si les RH ne la changent
 *     pas (c'est le même document, corrigé) ; chaque génération est auditée sur la demande.
 *   • REMIS APRÈS SIGNATURE (Direction, 20/12/2026) : le signataire se choisit parmi ceux qui tiennent le droit « Signer
 *     les documents RH » (`signatairesRhPossibles`) — c'est son nom qui est imprimé ; le PDF est rattaché à la demande
 *     CACHÉ au salarié, la demande reste « en cours », le signataire est désigné et prévenu. Le salarié ne reçoit rien
 *     avant la signature (`signature-rh/signer.ts`), qui pose alors la demande « prête » et le prévient. Sans PDF (conversion
 *     impossible), rien n'est rattaché : la signature en ligne s'incruste dans un PDF.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
const CHEMIN_MODELE = join(process.cwd(), "src", "modules", "rh", "infra", "attestation-travail", "modele-attestation-de-travail.docx");
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MIME_PDF = "application/pdf";
/** Le champ d'audit qui marque chaque génération — il compte les versions. */
export const CHAMP_AUDIT_ATTESTATION = "attestation_travail";
const DOC_TYPE = "ATTESTATION_TRAVAIL" as const;
const STATUTS_FERMES = ["CANCELLED", "REJECTED"];

export interface PreparationAttestation {
  ok: true;
  champs: ChampsAttestation;
  provenance: Record<keyof ChampsAttestation, ProvenanceChamp>;
  /** Les signataires possibles : qui tient le droit « Signer les documents RH » (20/12/2026), puis le Super Admin. */
  signataires: SignataireRhOption[];
  /** Le signataire proposé (le compte), `null` s'il n'y en a aucun. */
  signataireId: string | null;
  /** Le registre de la société qui émet (le champ « Référence » le lit). */
  registre: ReferenceProchaine;
  /** La référence de la version précédente, gardée par défaut. */
  referenceExistante: string | null;
  /** Le numéro de la version que la génération produira. */
  version: number;
  contrat: { nom: string } | null;
  /** Ce que l'écran dit de la lecture du contrat. */
  note: string;
}

type Echec = { ok: false; error: string };

/** Les versions déjà générées pour cette demande (l'audit en garde une ligne par génération). */
async function versionsGenerees(requestId: string): Promise<number> {
  return prisma.auditLog.count({ where: { entityType: "HR_REQUEST", entityId: requestId, field: CHAMP_AUDIT_ATTESTATION } });
}

/** La référence que la demande porte déjà au registre (version précédente), s'il y en a une. */
async function referenceDejaAttribuee(requestId: string): Promise<string | null> {
  const r = await prisma.documentReference.findFirst({
    where: { entityType: "HR_REQUEST", entityId: requestId, docType: DOC_TYPE }, orderBy: { createdAt: "desc" }, select: { reference: true },
  });
  return r?.reference ?? null;
}

async function chargerDemande(requestId: string) {
  return prisma.hrDocumentRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, type: true, status: true, employeeId: true,
      employee: {
        select: {
          fullName: true, position: true, birthDate: true, hireDate: true, contractStart: true, custom: true, userId: true, companyId: true,
          departmentRef: { select: { companyId: true } },
        },
      },
    },
  });
}

/**
 * PRÉPARER le formulaire — lecture seule (hors le cache de lecture du contrat et le journal d'usage de l'IA).
 * `lireContrat` s'injecte : un banc ne lit pas de vrai contrat par un vrai modèle.
 */
export async function preparerAttestationTravail(
  acteurId: string, requestId: string,
  opts: { maintenant?: Date; lireContrat?: typeof lireContratPourAttestation } = {},
): Promise<PreparationAttestation | Echec> {
  const d = await chargerDemande(requestId);
  if (!d) return { ok: false, error: "Demande introuvable." };
  if (d.type !== "WORK_CERTIFICATE") return { ok: false, error: "Cette demande n'est pas une attestation de travail." };
  if (STATUTS_FERMES.includes(d.status)) return { ok: false, error: "Cette demande est close (annulée ou refusée)." };
  const e = d.employee;

  const companyId = e.companyId ?? e.departmentRef?.companyId ?? null;
  const societe = companyId
    ? await prisma.company.findUnique({ where: { id: companyId }, select: { name: true, legalIdentity: { select: { legalName: true, legalForm: true, managerName: true, managerTitle: true } }, documentProfile: { select: { signatoryName: true, signatoryTitle: true } } } })
    : null;
  const imprimee = societeImprimee({ legalName: societe?.legalIdentity?.legalName, legalForm: societe?.legalIdentity?.legalForm, name: societe?.name });

  const fiche: Partial<ChampsAttestation> = {
    civilite: civiliteDe(champPersonnalise(e.custom, MOTIF_CIVILITE)) ?? "",
    salarie: e.fullName,
    dateNaissance: isoAlger(e.birthDate),
    lieuNaissance: champPersonnalise(e.custom, MOTIF_LIEU_NAISSANCE) ?? "",
    poste: e.position ?? "",
    dateEmbauche: isoAlger(e.hireDate ?? e.contractStart),
  };

  // LE CONTRAT DE TRAVAIL VERSÉ AU DOSSIER — le plus récent. Il n'est lu que pour ce que la fiche n'a pas.
  const contratDoc = await prisma.employeeDocument.findFirst({
    where: { employeeId: d.employeeId, category: "CONTRACT" }, orderBy: { createdAt: "desc" }, select: { name: true, blobId: true },
  });
  const manquants = champsAChercherDansLeContrat(fiche);
  let lecture: LectureContrat = { lu: {}, parLuna: [], note: "" };
  if (!contratDoc) {
    lecture.note = manquants.length
      ? "Aucun contrat de travail n'est versé au dossier : complétez les champs vides."
      : "Préremplie depuis la fiche RH.";
  } else if (manquants.length === 0) {
    lecture.note = "Préremplie depuis la fiche RH — le contrat n'a pas eu besoin d'être lu.";
  } else {
    const octets = await getBlob(contratDoc.blobId).catch(sansBloquer("attestation-travail-depot.preparerAttestationTravail.getBlob", null));
    lecture = octets
      ? await (opts.lireContrat ?? lireContratPourAttestation)({ octets, nomFichier: contratDoc.name, manquants, userId: acteurId })
          .catch(sansBloquer("attestation-travail-depot.preparerAttestationTravail", { lu: {}, parLuna: [], note: "Le contrat n'a pas pu être lu : complétez les champs vides." }))
      : { lu: {}, parLuna: [], note: "Le fichier du contrat est introuvable : complétez les champs vides." };
  }
  // CE QUI A ÉTÉ LU DANS LE CONTRAT EST GARDÉ (journal du pilotage) : la génération dira ce que les RH en ont retenu.
  if (Object.keys(lecture.lu).length) {
    await noterProposition({
      source: "attestation_travail", nature: "champs_contrat", auteurId: acteurId, cible: { type: "HrRequest", id: requestId },
      propose: lecture.lu, producteur: lecture.parLuna.length ? "ia" : "repli", companyId, contexte: { parLuna: lecture.parLuna },
    });
  }

  const [referenceExistante, registre, signataires, versions] = await Promise.all([
    referenceDejaAttribuee(requestId),
    etatDuRegistre(companyId).catch(sansBloquer("attestation-travail-depot.preparerAttestationTravail.etatDuRegistre", { ok: false as const, error: "Le registre n'a pas pu être lu." })),
    signatairesRhPossibles(companyId),
    versionsGenerees(requestId),
  ]);

  // LE SIGNATAIRE PROPOSÉ : celui des documents de la société (profil documentaire), sinon son représentant légal — un
  // COUPLE nom + fonction, jamais le nom de l'un avec la fonction de l'autre. Les RH le changent en fin de formulaire.
  const profil = societe?.documentProfile;
  const signataireSociete = profil?.signatoryName?.trim()
    ? { signataire: profil.signatoryName, signataireFonction: profil.signatoryTitle ?? "" }
    : { signataire: societe?.legalIdentity?.managerName ?? "", signataireFonction: societe?.legalIdentity?.managerTitle ?? "" };
  const { champs, provenance } = fusionnerPrefill({
    fiche,
    contrat: lecture.lu,
    parLuna: lecture.parLuna,
    societe: { societe: imprimee.societe, societeSignature: imprimee.societeSignature, ...signataireSociete },
    defauts: { reference: referenceExistante ?? "", lieuSignature: "Alger", dateSignature: isoAlger(opts.maintenant ?? new Date()) },
  });
  // LE SIGNATAIRE EST UNE PERSONNE QUI SIGNERA EN LIGNE (20/12/2026) : celui de la société s'il tient le droit, sinon le
  // seul désigné de la société, ou le seul désigné tout court (`signataireRhPropose`) ; à défaut, aucun — les RH le
  // choisissent. Son nom est celui qu'on imprime.
  const connu = signataires.find((s) => s.nom.trim().toLowerCase() === champs.signataire.trim().toLowerCase())
    ?? signataireRhPropose(signataires) ?? undefined;
  if (connu) {
    const memeNom = connu.nom.trim().toLowerCase() === champs.signataire.trim().toLowerCase();
    champs.signataire = connu.nom;
    if (!memeNom) { champs.signataireFonction = connu.fonction; provenance.signataire = "fiche"; provenance.signataireFonction = "fiche"; }
    if (connu.civilite && !champs.signataireCivilite) champs.signataireCivilite = connu.civilite;
    if (connu.fonction && !champs.signataireFonction) { champs.signataireFonction = connu.fonction; provenance.signataireFonction = "fiche"; }
  }

  return {
    ok: true, champs, provenance, signataires, signataireId: connu?.userId ?? null, registre, referenceExistante, version: versions + 1,
    contrat: contratDoc ? { nom: contratDoc.name } : null, note: lecture.note,
  };
}

/**
 * GÉNÉRER ET RATTACHER POUR SIGNATURE — la référence au registre, le Word, le PDF, la pièce rattachée à la demande (nouvelle
 * version si une précédente existe) CACHÉE au salarié, la demande « en cours », le signataire désigné et prévenu, l'audit.
 * La remise au salarié vient avec la signature (20/12/2026).
 */
export async function genererEtRemettreAttestation(
  acteurId: string, requestId: string, saisis: ChampsAttestation,
  /** Le numéro que le formulaire avait prérempli : laissé tel quel, le registre attribue le prochain libre. `signataireId` :
   * le compte qui signera (parmi `signatairesRhPossibles`). */
  opts: { referenceSuggeree?: string | null; signataireId?: string | null } = {},
): Promise<{ ok: true; message: string; employeeId: string; version: number; reference: string } | Echec> {
  const d = await chargerDemande(requestId);
  if (!d) return { ok: false, error: "Demande introuvable." };
  if (d.type !== "WORK_CERTIFICATE") return { ok: false, error: "Cette demande n'est pas une attestation de travail." };
  if (STATUTS_FERMES.includes(d.status)) return { ok: false, error: "Cette demande est close (annulée ou refusée)." };
  const refus = refusAttestation(saisis);
  if (refus) return { ok: false, error: refus };
  // LE SIGNATAIRE IMPRIMÉ EST CELUI QUI SIGNERA (20/12/2026) : choisi parmi qui tient le droit, son nom remplace la saisie.
  const choix = await signataireRhChoisi(d.employee.companyId ?? d.employee.departmentRef?.companyId ?? null, opts.signataireId);
  if (!choix.ok) return choix;
  const signataire = choix.signataire;

  // LE REGISTRE COMMUN NNN/DG/AAAA de la société qui émet (celle que l'attestation imprime, sinon l'employeur). La
  // référence d'une version précédente se garde telle quelle ; une autre saisie est vérifiée et attribuée.
  const societeId = await societeDeLOrdreDeMission(requestId, saisis.societeSignature || saisis.societe);
  const annee = anneeDuRegistre();
  const registre = await registreDe(societeId, annee);
  const auRegistre = registre.actif && societeId !== null;
  let champs: ChampsAttestation = {
    ...saisis, reference: saisis.reference.trim(), signataire: signataire.nom,
    signataireFonction: saisis.signataireFonction.trim() || signataire.fonction,
  };
  if (auRegistre) {
    const existante = await referenceDejaAttribuee(requestId);
    if (!(existante && champs.reference === existante)) {
      const r = await attribuerAuRegistre({
        companyId: societeId, annee, docType: DOC_TYPE, entityType: "HR_REQUEST", entityId: requestId, createdById: acteurId,
        saisie: saisieEffective(saisis.reference, opts.referenceSuggeree),
      });
      if (!r.ok) return { ok: false, error: r.motif };
      champs = { ...champs, reference: r.reference };
    }
  }

  const docx = await remplirAttestationDeTravail(await readFile(CHEMIN_MODELE), champs);
  const version = (await versionsGenerees(requestId)) + 1;
  const nom = nomAttestation(champs.reference, champs.salarie, version);
  // LE PDF EST LA PIÈCE SIGNÉE PUIS REMISE : sans lui, la signature en ligne n'a rien où s'incruster — rien n'est rattaché.
  const pdf = await docxToPdf(docx).catch(sansBloquer("attestation-travail-depot.genererEtRemettreAttestation.docxToPdf", { ok: false as const, error: "conversion impossible" }));
  if (!pdf.ok) return { ok: false, error: `Le PDF de l'attestation n'a pas pu être produit (${pdf.error}) : rien n'est rattaché à la demande, réessayez.` };
  const w = await putBlob(docx);
  const p = await putBlob(pdf.pdf);

  let remplacees = 0;
  let wordId = "";
  const salarie = d.employee.fullName;
  try {
    await prisma.$transaction(async (tx) => {
      // UNE NOUVELLE VERSION, JAMAIS UN ÉCRASEMENT : la pièce précédente quitte la demande et n'est plus montrée au
      // salarié — elle reste au dossier RH, avec son nom (et son numéro de version).
      remplacees = (await tx.employeeDocument.updateMany({ where: { requestId }, data: { requestId: null, visibleToEmployee: false } })).count;
      wordId = (await tx.employeeDocument.create({
        data: { employeeId: d.employeeId, category: "WORK_CERTIFICATE", name: `${nom}.docx`, blobId: w.blobId, mime: MIME_DOCX, size: w.size, visibleToEmployee: false, uploadedById: acteurId },
        select: { id: true },
      })).id;
      const aSigner = await tx.employeeDocument.create({
        data: { employeeId: d.employeeId, category: "WORK_CERTIFICATE", name: `${nom}.pdf`, blobId: p.blobId, mime: MIME_PDF, size: p.size, visibleToEmployee: false, uploadedById: acteurId, requestId },
        select: { id: true },
      });
      // LA DEMANDE RESTE « EN COURS » jusqu'à la signature — même après une version signée (elle se resigne).
      const pris = await tx.hrDocumentRequest.updateMany({ where: { id: requestId, status: { notIn: ["CANCELLED", "REJECTED"] } }, data: { status: "IN_PROGRESS", handledById: acteurId } });
      if (pris.count !== 1) throw new Error("demande close");
      await designerSignataireRh(tx, {
        acteurId, requestId,
        designation: { signataireId: signataire.userId, signataireNom: signataire.nom, signataireFonction: champs.signataireFonction, documentId: aSigner.id },
        resume: `Attestation de travail${champs.reference ? ` ${champs.reference}` : ""} de ${salarie} (version ${version}) à signer par ${signataire.nom}`,
      });
    });
  } catch {
    return { ok: false, error: "L'attestation n'a pas pu être rattachée à la demande (une autre génération était peut-être en cours, ou la demande vient d'être close) : réessayez." };
  }
  // LES CHAMPS LUS DANS LE CONTRAT, GARDÉS OU CORRIGÉS (journal du pilotage, jamais bloquant) — un fait de la génération.
  await noterDecision({
    source: "attestation_travail", nature: "champs_contrat", auteurId: acteurId, decideurId: acteurId, cible: { type: "HrRequest", id: requestId },
    retenu: Object.fromEntries(CHAMPS_DU_CONTRAT.map((k) => [k, saisis[k]])),
  });
  // Le Word des RH entre à la bibliothèque, CONFIDENTIEL (J1) ; le PDF y entrera SIGNÉ, avec la remise.
  await inscrireDocumentRh({ id: wordId, blobId: w.blobId, sha256: w.sha256, nom: `${nom}.docx`, mime: MIME_DOCX, taille: w.size, deposeParId: acteurId });
  await prevenirSignataireRh({ requestId, signataireId: signataire.userId, acteurId, libelle: "Attestation de travail", salarie });
  await recordAudit({
    actorId: acteurId, action: "CREATE", module: "RH", entityType: "HR_REQUEST", entityId: requestId,
    field: CHAMP_AUDIT_ATTESTATION, newValue: champs.reference || null,
    summary: `Attestation de travail${champs.reference ? ` ${champs.reference}` : ""} générée pour ${salarie} (version ${version}`
      + `${remplacees ? `, remplace la précédente` : ""}) — signataire : ${champs.signataire}, ${champs.signataireFonction}`,
  });

  const qui = `${salarie}${version > 1 ? ` (version ${version} — la précédente reste au dossier RH, retirée du salarié)` : ""}`;
  return {
    ok: true, employeeId: d.employeeId, version, reference: champs.reference,
    message: `Attestation de travail${champs.reference ? ` ${champs.reference}` : ""} générée pour ${qui} — à signer et cacheter par ${signataire.nom}`
      + `${signataire.userId === acteurId ? " (vous)" : ", prévenu(e)"}. Le salarié la reçoit une fois signée ; le Word reste aux RH.`,
  };
}
