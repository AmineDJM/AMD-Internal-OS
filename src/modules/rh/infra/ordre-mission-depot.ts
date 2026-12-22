import { readFile } from "fs/promises";
import { join } from "path";
import { prisma } from "@/lib/prisma";
import { putBlob } from "@/lib/drive-storage";
import { recordAudit } from "@/lib/audit";
import { docxToPdf } from "@/lib/payslip/to-pdf";
import { nomOrdreMission, refusOrdreMission, remplirOrdreDeMission, type ChampsOrdreMission } from "./ordre-mission/modele";
import { refusTraitementRh } from "@/lib/missions-equipe/etat";
import { saisieEffective } from "@/lib/references/registre";
import { anneeDuRegistre, attribuerAuRegistre, registreDe } from "@/lib/references/registre-serveur";
import { sansBloquer } from "@/lib/journal";
import { inscrireDocumentRh } from "@/modules/bibliotheque/api-inscription";
import { signataireRhChoisi } from "./signature-rh/signataires";
import { designerSignataireRh, prevenirSignataireRh } from "./signature-rh/remise";

/**
 * HORS DU DOMAINE RH, À DESSEIN (comme hr-drive-mirror.ts) : c'est l'orchestration qui touche au stockage (drive-storage)
 * — le domaine garde le modèle et ses règles (hr/ordre-mission/modele.ts), sans fournisseur.
 *
 * L'ORDRE DE MISSION GÉNÉRÉ ET REMIS AU SALARIÉ (Direction, 06/10) — côté serveur : lire le modèle, le remplir, et le déposer comme la pièce qui RÉPOND à la demande (même chemin que « Joindre le document & marquer prêt ») :
 * le PDF, visible du salarié (le Word reste aux RH) ; la demande passe « prête », le salarié est
 * prévenu. DEPUIS LE 20/12/2026 : remis une fois SIGNÉ — le PDF est rattaché caché, la demande reste « en cours », le
 * signataire (choisi parmi qui tient le droit « Signer les documents RH ») est désigné et prévenu ; `signature-rh/signer.ts` remet.
 */
const CHEMIN_MODELE = join(process.cwd(), "src", "modules", "rh", "infra", "ordre-mission", "modele-ordre-de-mission.docx");
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const plier = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * LA SOCIÉTÉ QUI ÉMET L'ORDRE DE MISSION — celle que le document IMPRIME (le champ « Entreprise », « ADVENTUM PHARMA ») : la
 * référence NNN/DG/AAAA est celle de son registre. À défaut (un nom qui ne désigne aucune société), l'employeur du salarié.
 */
export async function societeDeLOrdreDeMission(requestId: string, entreprise: string | null | undefined): Promise<string | null> {
  const voulu = plier(entreprise ?? "");
  if (voulu) {
    const societes = await prisma.company.findMany({ where: { isActive: true }, select: { id: true, name: true, shortName: true } });
    const exacte = societes.filter((c) => plier(c.name) === voulu || (c.shortName && plier(c.shortName) === voulu));
    const proche = exacte.length ? exacte : societes.filter((c) => voulu.includes(plier(c.name)) || plier(c.name).includes(voulu));
    if (proche.length === 1) return proche[0].id;
  }
  const d = await prisma.hrDocumentRequest.findUnique({
    where: { id: requestId },
    select: { employee: { select: { companyId: true, departmentRef: { select: { companyId: true } } } } },
  });
  return d?.employee.companyId ?? d?.employee.departmentRef?.companyId ?? null;
}

/**
 * La référence proposée HORS REGISTRE (une société qui ne tient pas le registre NNN/DG/AAAA) : le numéro suivant de l'année,
 * au format historique du document de la Direction (« 007/DPG/2026 »). Au registre, le formulaire lit le prochain NNN/DG/AAAA.
 */
export async function referenceOrdreMissionSuggeree(maintenant = new Date()): Promise<string> {
  const annee = maintenant.getFullYear();
  const deja = await prisma.employeeDocument.count({
    // Un ordre = un Word (le PDF l'accompagne) : on compte les Word, pour ne pas compter chaque ordre deux fois.
    where: { name: { startsWith: "Ordre de mission " }, mime: MIME_DOCX, createdAt: { gte: new Date(Date.UTC(annee, 0, 1)) } },
  });
  return `${String(deja + 1).padStart(3, "0")}/DPG/${annee}`;
}

export async function genererEtRemettreOrdreDeMission(
  acteurId: string, requestId: string, saisis: ChampsOrdreMission,
  /** Le numéro que le formulaire avait prérempli : laissé tel quel, le registre attribue le prochain libre. `signataireId` :
   * le compte qui signera (parmi `signatairesRhPossibles`, 20/12/2026). */
  opts: { referenceSuggeree?: string | null; signataireId?: string | null } = {},
): Promise<{ ok: true; message: string; employeeId: string } | { ok: false; error: string }> {
  const demande = await prisma.hrDocumentRequest.findUnique({
    where: { id: requestId },
    select: {
      id: true, type: true, status: true, employeeId: true, managerGate: true,
      employee: { select: { fullName: true, userId: true, companyId: true, departmentRef: { select: { companyId: true } } } },
    },
  });
  if (!demande) return { ok: false, error: "Demande introuvable." };
  if (demande.type !== "MISSION_ORDER") return { ok: false, error: "Cette demande n'est pas un ordre de mission." };
  if (demande.status === "CANCELLED" || demande.status === "REJECTED") return { ok: false, error: "Cette demande est close (annulée ou refusée)." };
  // LA MARCHE DU N+1 PASSE AVANT LES RH (Direction, 10/2026) : un ordre encore chez le N+1, ou refusé par lui, ne se produit pas.
  const avantRh = refusTraitementRh(demande.managerGate ?? null);
  if (avantRh) return { ok: false, error: avantRh };
  // LE SIGNATAIRE IMPRIMÉ EST CELUI QUI SIGNERA EN LIGNE (20/12/2026) : choisi parmi qui tient le droit.
  const choix = await signataireRhChoisi(demande.employee.companyId ?? demande.employee.departmentRef?.companyId ?? null, opts.signataireId);
  if (!choix.ok) return choix;
  const signataire = choix.signataire;
  const fonction = saisis.signataireFonction.trim() || signataire.fonction;
  // LE REGISTRE COMMUN NNN/DG/AAAA (Direction, 10/2026) de la société qui émet : la référence est attribuée ICI, au moment de
  // produire l'ordre — la saisie si elle a été modifiée (vérifiée : libre pour la société et l'année, tous documents
  // confondus), sinon le prochain numéro libre. Hors registre, la référence saisie est imprimée telle quelle (« 007/DPG/2026 »).
  const societeId = await societeDeLOrdreDeMission(requestId, saisis.entreprise);
  const annee = anneeDuRegistre();
  const registre = await registreDe(societeId, annee);
  const auRegistre = registre.actif && societeId !== null;
  const avecSignataire: ChampsOrdreMission = { ...saisis, signataire: signataire.nom, signataireFonction: fonction };
  const refus = refusOrdreMission(auRegistre && !saisis.reference.trim() ? { ...avecSignataire, reference: "—" } : avecSignataire);
  if (refus) return { ok: false, error: refus };
  let champs = avecSignataire;
  if (auRegistre) {
    const r = await attribuerAuRegistre({
      companyId: societeId, annee, docType: "ORDRE_MISSION", entityType: "HR_REQUEST", entityId: requestId, createdById: acteurId,
      saisie: saisieEffective(saisis.reference, opts.referenceSuggeree),
    });
    if (!r.ok) return { ok: false, error: r.motif };
    champs = { ...avecSignataire, reference: r.reference };
  }

  const docx = await remplirOrdreDeMission(await readFile(CHEMIN_MODELE), champs);
  const nom = nomOrdreMission(champs.reference, champs.collaborateur);
  // LE PDF EST LA PIÈCE SIGNÉE PUIS REMISE (Direction, 06/10 : « améliore le convertisseur en top qualité » ; 20/12/2026 : remis
  // une fois signé) : sans PDF, la signature en ligne n'a rien où s'incruster — rien n'est rattaché, et la phrase le dit.
  const pdf = await docxToPdf(docx).catch(sansBloquer("ordre-mission-depot.genererEtRemettreOrdreDeMission.docxToPdf", { ok: false as const, error: "conversion impossible" }));
  if (!pdf.ok) return { ok: false, error: `Le PDF de l'ordre de mission n'a pas pu être produit (${pdf.error}) : rien n'est rattaché à la demande, réessayez.` };
  const w = await putBlob(docx);
  const p = await putBlob(pdf.pdf);
  let wordId = "";
  try {
    await prisma.$transaction(async (tx) => {
      // RÉGÉNÉRER NE PLANTE PLUS (20/12/2026) : la pièce précédente quitte la demande (une seule pièce par demande) et n'est
      // plus montrée au salarié — elle reste au dossier RH, jamais écrasée.
      await tx.employeeDocument.updateMany({ where: { requestId }, data: { requestId: null, visibleToEmployee: false } });
      wordId = (await tx.employeeDocument.create({
        data: { employeeId: demande.employeeId, category: "OTHER", name: `${nom}.docx`, blobId: w.blobId, mime: MIME_DOCX, size: w.size, visibleToEmployee: false, uploadedById: acteurId },
        select: { id: true },
      })).id;
      const aSigner = await tx.employeeDocument.create({
        data: { employeeId: demande.employeeId, category: "OTHER", name: `${nom}.pdf`, blobId: p.blobId, mime: "application/pdf", size: p.size, visibleToEmployee: false, uploadedById: acteurId, requestId },
        select: { id: true },
      });
      const pris = await tx.hrDocumentRequest.updateMany({ where: { id: requestId, status: { notIn: ["CANCELLED", "REJECTED"] } }, data: { status: "IN_PROGRESS", handledById: acteurId } });
      if (pris.count !== 1) throw new Error("demande close");
      await designerSignataireRh(tx, {
        acteurId, requestId,
        designation: { signataireId: signataire.userId, signataireNom: signataire.nom, signataireFonction: fonction, documentId: aSigner.id },
        resume: `Ordre de mission N° ${champs.reference} de ${demande.employee.fullName} à signer par ${signataire.nom}`,
      });
    });
  } catch {
    return { ok: false, error: "L'ordre de mission n'a pas pu être rattaché à la demande (une autre génération était peut-être en cours, ou la demande vient d'être close) : réessayez." };
  }
  // Le Word des RH entre à la bibliothèque, CONFIDENTIEL (J1) ; le PDF y entrera SIGNÉ, avec la remise. Ne lève jamais.
  await inscrireDocumentRh({ id: wordId, blobId: w.blobId, sha256: w.sha256, nom: `${nom}.docx`, mime: MIME_DOCX, taille: w.size, deposeParId: acteurId });
  // La remise (salarié prévenu, mission « ordre émis », KPI « traitée ») vient avec la signature (`signature-rh/signer.ts`).
  await prevenirSignataireRh({ requestId, signataireId: signataire.userId, acteurId, libelle: "Ordre de mission", salarie: demande.employee.fullName });
  await recordAudit({
    actorId: acteurId, action: "CREATE", module: "RH", entityType: "EMPLOYEE", entityId: demande.employeeId,
    summary: `Ordre de mission N° ${champs.reference} généré pour ${demande.employee.fullName} — ${champs.destination.replace(/\s+/g, " ")} — à signer par ${signataire.nom}`,
  });
  return {
    ok: true, employeeId: demande.employeeId,
    message: `Ordre de mission N° ${champs.reference} généré pour ${demande.employee.fullName} — à signer et cacheter par ${signataire.nom}`
      + `${signataire.userId === acteurId ? " (vous)" : ", prévenu(e)"}. Le salarié le reçoit une fois signé ; le Word reste aux RH.`,
  };
}
