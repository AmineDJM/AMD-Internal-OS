import { createHash } from "node:crypto";
import type { HrDocumentCategory } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getBlob, putBlob, releaseBlob } from "@/lib/drive-storage";
import { notifyUser } from "@/lib/notify";
import { recordAudit } from "@/lib/audit";
import { HR_REQUEST_TYPE } from "@/lib/labels";
import { sansBloquer } from "@/lib/journal";
import { incruster } from "@/lib/signature-en-ligne/incruster";
import { lireVisuel } from "@/lib/signature-en-ligne/visuels";
import { synchroniserOrdreEmis } from "@/lib/missions-equipe/serveur";
import { inscrireDocumentRh } from "@/modules/bibliotheque/api-inscription";
import { marquerDemandeRhTraitee } from "../hr-demande-traitee";
import { archiverRemiseSignee } from "../archive-demande-rh";
import { signatureEnAttente } from "./remise";
import {
  CHAMP_SIGNATURE_RH, enSuppleanceRh, mentionSceauRh, nomDuDocumentSigne, refusSignataireRh, titreSignataireRh, type SignatureRhPosee,
} from "../../domaine/signature-rh";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * SIGNER ET CACHETER UN DOCUMENT RH EN LIGNE (Direction, 20/12/2026) — serveur ; l'action (`actions-signature-rh.ts`) a déjà
 * refusé « Agir comme », exigé la relecture et vérifié le mot de passe.
 *
 *   1. la pièce attend sa signature (`signatureEnAttente`) et la personne est la désignée — ou le Super Admin, en
 *      suppléance (`refusSignataireRh`) ;
 *   2. SA signature et SON cachet (Mon espace › Ma signature) sont incrustés dans le PDF relu, avec un sceau SANS QR ni
 *      adresse publique : « Signé électroniquement par <nom>, <titre> — <date> — empreinte <8 car.> » (l'empreinte du PDF
 *      relu). Pas de Luna pour choisir la place : la page d'un document RH porte les données d'un salarié, elle ne part
 *      chez aucun fournisseur d'IA — la règle des places libres décide ;
 *   3. UNE transaction, conditionnée à la demande ouverte : la demande passe « prête », le PDF non signé QUITTE la demande
 *      (gardé au dossier RH, caché), le PDF signé devient la pièce remise, visible du salarié. Deux clics : un seul gagne ;
 *   4. ensuite ce que la remise déclenchait hier à la génération : le KPI « traitée », la bibliothèque, le salarié prévenu,
 *      la mission d'équipe « ordre émis » (ordre de mission), l'archive de la demande traitée, le journal.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const MIME_PDF = "application/pdf";
const dateAlger = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Africa/Algiers", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export type ResultatSignatureRh =
  | { ok: true; message: string; employeeId: string; documentSigneId: string; suppleance: boolean }
  | { ok: false; error: string };

export async function signerDocumentDemandeRh(p: {
  requestId: string;
  user: { id: string; name: string | null; estSuperAdmin: boolean; aLeDroit: boolean };
  ip: string | null;
  maintenant?: Date;
}): Promise<ResultatSignatureRh> {
  const attente = await signatureEnAttente(p.requestId);
  if (!attente) return { ok: false, error: "Ce document n'attend aucune signature : il vient d'être signé, a été remplacé, ou la demande a changé. Rechargez la page." };
  const refus = refusSignataireRh({ userId: p.user.id, estSuperAdmin: p.user.estSuperAdmin, aLeDroit: p.user.aLeDroit, designe: { id: attente.signataireId, nom: attente.signataireNom } });
  if (refus) return { ok: false, error: refus };
  if (attente.document.mime !== MIME_PDF) return { ok: false, error: "La pièce à signer n'est pas un PDF : régénérez le document." };

  const [signature, cachet] = await Promise.all([lireVisuel(p.user.id, "SIGNATURE"), lireVisuel(p.user.id, "CACHET")]);
  if (!signature || !cachet) return { ok: false, error: "Déposez d'abord votre signature ET votre cachet (Mon espace › Ma signature) : ce sont eux qui s'incrustent dans le document." };
  const base = await getBlob(attente.document.blobId).catch(sansBloquer("signature-rh.signer.getBlob", null));
  if (!base) return { ok: false, error: "Le PDF à signer est introuvable : régénérez le document avant de le signer." };

  const maintenant = p.maintenant ?? new Date();
  const nom = (p.user.name ?? "").trim() || "Signataire";
  const suppleance = enSuppleanceRh({ userId: p.user.id, estSuperAdmin: p.user.estSuperAdmin, designeId: attente.signataireId });
  const titre = titreSignataireRh(attente.signataireFonction, suppleance ? attente.signataireNom : null);
  const empreinteRelu = createHash("sha256").update(base).digest("hex");
  let signe: Buffer;
  try {
    signe = await incruster(base, {
      qualite: "RH", signature, cachet, urlVerification: null,
      mention: mentionSceauRh({ nom, titre, quand: dateAlger(maintenant), empreinte: empreinteRelu }),
    });
  } catch (e) {
    return { ok: false, error: `La signature n'a pas pu être apposée (${e instanceof Error ? e.message : "erreur"}) : rien n'est signé, réessayez.` };
  }
  const empreinteSigne = createHash("sha256").update(signe).digest("hex");
  const ecrit = await putBlob(signe);
  const nomSigne = nomDuDocumentSigne(attente.document.name);

  let documentSigneId = "";
  try {
    documentSigneId = await prisma.$transaction(async (tx) => {
      // LA DEMANDE OUVERTE, ET ELLE SEULE (§118.151) : deux signatures simultanées n'en posent qu'une.
      const pris = await tx.hrDocumentRequest.updateMany({
        where: { id: p.requestId, status: attente.status },
        data: { status: "READY", handledById: p.user.id },
      });
      if (pris.count !== 1) throw new Error("demande changée");
      // Le PDF relu quitte la demande, reste au dossier RH, caché au salarié.
      const detache = await tx.employeeDocument.updateMany({
        where: { id: attente.document.id, requestId: p.requestId },
        data: { requestId: null, visibleToEmployee: false },
      });
      if (detache.count !== 1) throw new Error("pièce remplacée");
      const cree = await tx.employeeDocument.create({
        data: {
          employeeId: attente.employeeId, category: attente.document.category as HrDocumentCategory, name: nomSigne,
          blobId: ecrit.blobId, mime: MIME_PDF, size: ecrit.size, visibleToEmployee: true, uploadedById: p.user.id, requestId: p.requestId,
        },
        select: { id: true },
      });
      return cree.id;
    });
  } catch {
    await releaseBlob(ecrit.blobId).catch(sansBloquer("signature-rh.signer.releaseBlob"));
    return { ok: false, error: "Ce document vient d'être signé ou remplacé par quelqu'un d'autre : rechargez la page." };
  }

  // CE QUE LA REMISE DÉCLENCHE — une fois la transaction acquise, jamais bloquant.
  await marquerDemandeRhTraitee(p.requestId); // brique KPI « demandes traitées »
  await inscrireDocumentRh({ id: documentSigneId, blobId: ecrit.blobId, sha256: ecrit.sha256, nom: nomSigne, mime: MIME_PDF, taille: ecrit.size, deposeParId: p.user.id });
  const libelle = HR_REQUEST_TYPE[attente.type] ?? attente.type;
  if (attente.employeeUserId) {
    await notifyUser({
      userId: attente.employeeUserId, type: "GENERIC",
      title: `Votre document est prêt — ${libelle}`,
      body: `${nomSigne} — signé et cacheté par ${nom}.`,
      link: `/mon-dossier#demande-rh-${p.requestId}`,
    }).catch(sansBloquer("signature-rh.signer.notifyUser"));
  }
  // L'ordre de mission signé : la mission Ad & Pro reliée passe « ordre émis » (hier, à la génération).
  if (attente.type === "MISSION_ORDER") await synchroniserOrdreEmis(p.requestId, p.user.id);
  // L'archive de la demande traitée — ou, déjà faite (l'entrevue, archivée à sa confirmation), la pièce signée qui la rejoint.
  await archiverRemiseSignee(p.requestId, p.user.id).catch(sansBloquer("signature-rh.signer.archiverRemiseSignee"));

  const posee: SignatureRhPosee = {
    signataireId: p.user.id, signataireNom: nom, titre, documentNonSigneId: attente.document.id, documentSigneId,
    empreinteRelu, empreinteSigne, signedAt: maintenant.toISOString(), ip: p.ip,
  };
  await recordAudit({
    actorId: p.user.id, action: "VALIDATE", module: "RH", entityType: "HR_REQUEST", entityId: p.requestId,
    field: CHAMP_SIGNATURE_RH, newValue: JSON.stringify(posee), ipAddress: p.ip,
    summary: `${libelle} de ${attente.employeeName} signé(e) et cacheté(e) en ligne par ${nom} (${titre}) — mot de passe redemandé, empreinte du PDF relu ${empreinteRelu.slice(0, 8)} ; remis au salarié.`,
  });
  return {
    ok: true, employeeId: attente.employeeId, documentSigneId, suppleance,
    message: `${libelle} signé(e) et cacheté(e)${suppleance ? ` en suppléance de ${attente.signataireNom}` : ""} — remis(e) à ${attente.employeeName}, qui le retrouve dans « Mon dossier RH ». La version non signée reste au dossier RH.`,
  };
}
