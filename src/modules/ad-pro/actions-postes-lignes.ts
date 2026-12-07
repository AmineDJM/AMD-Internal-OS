"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import type { SessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/utils";
import { getCompanies, moneyEntityOf } from "@/lib/company";
import { notifyRoles, notifyModule } from "@/lib/notify";
import { type AdProParent, sansBonDeCommande, noteApresCorrection, refusChangementDeValidation, refusEditionDesLignes, refusGenerationBC, refusTauxDuDevis, type LigneDevisPoste } from "@/modules/ad-pro/partage";
import { enSerie } from "@/lib/refs";
import { fdStr, fdCase, type ActionResult } from "@/lib/actions/types";
import { refusPorteDgDuPoste, lireLaMarcheDuBC, notificationDuCentreBC, REFUS_MARCHE_PRISE, demandesBCDesPostes, devisDesPostes, genererLesBCsDuPoste, phraseBilanGeneration, refusPlafondDuPoste, tiersDuDevis, apercuDuBC, composerApercuDuBC, lignesDuBCDuDevis, type ApercuDuBC, type PosteAGenerer } from "@/modules/ad-pro/api";
import { phraseBrouillonBcEnregistre, suiteDeLaMarcheDuBC } from "./domaine/phrases-bc-poste";
import { CHEMIN_BC_A_SIGNER } from "@/lib/bons-de-commande/aiguillage";
import { refusArgentSurPosteStock } from "@/lib/promo/reservations";
import { Prisma } from "@prisma/client";
import { readFileByKey } from "@/lib/storage";
import { resolveParties } from "@/lib/queries/company-contacts";
import { ingererDevisDuPoste, phraseDeLecture } from "@/lib/pieces-lues/devis-poste-lecture";
import { ETIQUETTE_BROUILLON, brouillonCorrige, brouillonNeuf, correctionsDuBrouillon, type BrouillonBc, REFUS_MODIFICATION_BC_POSTE, changementsDuBrouillon, changementsLus, notificationBcAVerifier, peutModifierLeBcDuPoste, type ChangementBrouillon, type GesteBrouillon } from "@/lib/bons-de-commande/brouillon";
import { refusDeLaSaisie } from "@/lib/bons-de-commande/saisie-composeur";
import { papeterieDeLaSociete } from "@/lib/queries/letterheads";
import { saisieEffective } from "@/lib/references/registre";
import { apercuPourEcran, type ApercuPiece } from "@/platform/ia/artifact/factory";
import { sansBloquer } from "@/lib/journal";
import { PARENTS, revalidate, canEditItems, canAllocate, audit, refusDemandeFermee, refusPostesClos, loadItem, REFUS_HISTORIQUE, lireModificationsDuBc, filePoste, devisDuPoste, peutTrancherSur, estAssistanteDuPoste, ouvrirDeclarationSiPostesValides, posteCompteDansLaDeclaration, reporterLesPostesDeclares, signalerPostesALaDeclaration, type DemandeDesPostes } from "./infra/postes/commun";
import { direLaCorrection, parcoursDeLaCorrection, refusSousLeBc, suivreLeMontantDuPoste, type MontantSuivi } from "./infra/postes/correction-agence";
import { brouillonSurLesLignesCorrigees, inscrireVersionBrouillon } from "./infra/bc-devis";
import { ceQuiAChange, contenuChange, phraseMontantSuivi, REFUS_ATTESTATION_RETENUES, REFUS_CHOIX_DES_LIGNES, REFUS_TOUTES_RETIREES, refusLigneDAilleurs, refusLigneRetenueIncomplete } from "./domaine/correction-lignes";
import type { AdProItemKind } from "@prisma/client";
import { notifyUser } from "@/lib/notify";
import { lienPosteAdPro, lienPosteAssistante } from "@/lib/chemins/ad-pro";

/**
 * POSTES AD & PRO — LES LIGNES DES DEVIS ET LE BC GÉNÉRÉ (§118.206) : lire, corriger et valider les lignes
 * d'un devis, générer le bon de commande d'après elles, et son APERÇU relu, corrigé, imprimé ou annulé
 * par le demandeur avant d'être validé.
 * Morceau de la clé `ad-pro-item-actions` (voir `actions-postes.ts`).
 */

const fileDevis = (pieceId: string) => `ad-pro-devis:${pieceId}`;

/** Passe le poste, puis le devis, une personne à la fois — toujours dans cet ordre (jamais d'interblocage). */
const chez = <T,>(itemId: string, pieceId: string, fn: () => Promise<T>): Promise<T> =>
  enSerie(filePoste(itemId), () => enSerie(fileDevis(pieceId), fn));

class RefusLignes extends Error {}

const peutTraiterLesDevis = (user: SessionUser, demande: DemandeDesPostes): boolean => canEditItems(user, demande) || canAllocate(user, demande);

/** Ce que tout geste sur les lignes d'un devis vérifie d'abord — le poste, la porte, l'argent, la demande. */
async function cadreDesLignes(user: SessionUser, formData: FormData) {
  const id = fdStr(formData, "id");
  const pieceId = fdStr(formData, "pieceId");
  if (!id || !pieceId) return { error: "Poste ou devis non précisé." } as const;
  const found = await loadItem(id, user);
  if (!found) return { error: "Poste introuvable." } as const;
  if (found.historique) return { error: REFUS_HISTORIQUE } as const;
  const { item, owner } = found;
  if (!peutTraiterLesDevis(user, owner) && !(await estAssistanteDuPoste(user.id, id))) return { error: "Non autorisé." } as const;
  const refusStock = refusArgentSurPosteStock(item.kind, "des lignes de devis");
  if (refusStock) return { error: refusStock } as const;
  if (item.status === "REJECTED") return { error: `Le poste « ${item.label} » est refusé : ses devis ne se traitent plus.` } as const;
  if (sansBonDeCommande(item)) {
    return { error: "Un sponsoring direct n'a pas de bon de commande : la facture suffit — ses devis ne se valident pas ligne à ligne." } as const;
  }
  const info = await PARENTS[owner.parent].load(owner.id);
  if (!info) return { error: "Opération introuvable." } as const;
  const fermee = refusDemandeFermee(info);
  if (fermee) return { error: fermee } as const;
  return { id, pieceId, item, owner, info } as const;
}

/**
 * VALIDER LES LIGNES D'UN DEVIS POUR CE POSTE — l'ensemble REMPLACE le précédent : les lignes envoyées sont validées,
 * les autres ne le sont plus (décocher une ligne la retire). Une ligne se valide COMPLÈTE (quantité, prix lisibles) et
 * pour UN seul poste ; une ligne lue par la machine demande l'attestation « j'ai comparé au devis ».
 */
export async function validerLignesDuDevis(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const cadre = await cadreDesLignes(user, formData);
  if ("error" in cadre) return { ok: false, error: cadre.error };
  const { id, pieceId, item, owner, info } = cadre;
  const demandees = new Set(formData.getAll("ligneId").map((x) => String(x).trim()).filter(Boolean));
  const compare = fdCase(formData, "compare") === true;
  // LE PARCOURS AGENCE (07/12/2026) : les devis transmis, l'assistante du poste ou la Direction Marketing y touchent ; l'agence
  // choisie, cocher ou décocher une ligne de la commande est le choix de la Direction Marketing — qui ne la vide pas d'ici.
  const lu = await parcoursDeLaCorrection(user, item, owner);
  if (!lu.ok) return { ok: false, error: lu.error };
  const parcours = lu.parcours;
  const commande = Boolean(parcours?.retenue && parcours.agenceDevisId === pieceId);
  if (parcours?.retenue && !parcours.marketing) return { ok: false, error: REFUS_CHOIX_DES_LIGNES };
  if (commande && demandees.size === 0) return { ok: false, error: REFUS_TOUTES_RETIREES };
  // DÉCLARÉ AVANT LE GESTE ? (recette 24/11/2026) — un poste qui ne l'était pas et le devient rejoint la déclaration ouverte.
  const declareAvant = await posteCompteDansLaDeclaration(id).catch(sansBloquer("ad-pro.validerLignesDuDevis.declareAvant", true));
  const commandees: { ajoutees: string[]; retirees: string[]; brouillonRefait: boolean; devis: string } = { ajoutees: [], retirees: [], brouillonRefait: false, devis: "" };
  const r = await chez(id, pieceId, async (): Promise<ActionResult> => {
    const devis = await devisDuPoste(id, pieceId);
    if (!devis) return { ok: false, error: "Ce devis n'est plus rattaché à ce poste : rechargez la fiche." };
    if (!devis.structure) return { ok: false, error: "Ce devis n'a pas encore de lignes : faites-le lire, ou saisissez ses lignes, avant d'en valider." };
    // L'ÉTAT D'ABORD (§118.18) : un BC signé ou facturé fige les lignes validées de ce devis — et, sur un poste « agence », un
    // BC émis (validé et signé par la Direction Marketing) les tient : le refus nomme le remède (07/12/2026).
    const gel = refusChangementDeValidation(devis.bc) ?? (parcours && devis.bc ? await refusSousLeBc(devis.bc) : null);
    if (gel) return { ok: false, error: gel };
    const parId = new Map(devis.lignes.map((l) => [l.id, l]));
    if ([...demandees].some((l) => !parId.has(l))) return { ok: false, error: "Une des lignes n'appartient pas à ce devis : rechargez la fiche." };
    const aValider = [...demandees].filter((l) => !parId.get(l)!.validee);
    const aRetirer = devis.lignes.filter((l) => l.validee && !demandees.has(l.id)).map((l) => l.id);
    for (const lid of aValider) {
      const l = parId.get(lid)!;
      if (l.valideeAilleurs) return { ok: false, error: `« ${l.reference.slice(0, 60)} » est déjà validée pour le poste « ${l.valideeAilleurs} » : une ligne ne se commande qu'une fois — décochez-la là-bas d'abord.` };
      if (l.refusValidation) return { ok: false, error: l.refusValidation };
    }
    if (aValider.some((l) => parId.get(l)!.lue !== null) && compare !== true) {
      return { ok: false, error: "Cochez « J'ai comparé ces lignes au devis » : elles viennent de la lecture du fichier, et seule une personne qui les a vérifiées sur le papier peut les valider pour un bon de commande." };
    }
    if (aValider.length === 0 && aRetirer.length === 0) return { ok: true, id, message: "Rien n'a changé : les lignes validées sont celles que vous aviez déjà." };
    try {
      await prisma.$transaction(async (tx) => {
        if (aValider.length > 0) {
          const r = await tx.adProDevisLigne.updateMany({
            where: { id: { in: aValider }, devis: { legalDocumentId: pieceId }, OR: [{ validatedItemId: null }, { validatedItemId: id }] },
            data: { validatedItemId: id, validatedAt: new Date(), validatedById: user.id },
          });
          if (r.count !== aValider.length) throw new RefusLignes("Une ligne vient d'être validée pour un autre poste, ou retirée du devis : rechargez la fiche.");
        }
        if (aRetirer.length > 0) {
          await tx.adProDevisLigne.updateMany({
            where: { id: { in: aRetirer }, validatedItemId: id },
            data: { validatedItemId: null, validatedAt: null, validatedById: null },
          });
        }
      });
    } catch (e) {
      if (e instanceof RefusLignes) return { ok: false, error: e.message };
      throw e;
    }
    if (commande) {
      commandees.ajoutees = aValider.map((l) => parId.get(l)!.reference);
      commandees.retirees = aRetirer.map((l) => parId.get(l)!.reference);
      commandees.devis = devis.reference ?? devis.titre;
      // Un aperçu du BC aux lignes corrigées dans le composeur reposait sur l'ancienne commande : il reprend la nouvelle.
      commandees.brouillonRefait = await brouillonSurLesLignesCorrigees(user, id, pieceId);
    }
    const apres = await devisDuPoste(id, pieceId);
    await audit(user, owner.parent, owner.id, "UPDATE",
      `Devis « ${devis.reference ?? devis.titre} » du poste « ${item.label} » : ${aValider.length} ligne${aValider.length > 1 ? "s" : ""} validée${aValider.length > 1 ? "s" : ""}, ${aRetirer.length} retirée${aRetirer.length > 1 ? "s" : ""}.`);
    revalidate(owner.parent, owner.id);
    const suite = apres?.etat === "A_REGENERER" ? " Le bon de commande de ce devis n'est plus à jour : régénérez-le." : "";
    return {
      ok: true, id,
      message: `${apres?.nbValidees ?? 0} ligne${(apres?.nbValidees ?? 0) > 1 ? "s" : ""} validée${(apres?.nbValidees ?? 0) > 1 ? "s" : ""} pour ce poste (${(apres?.entete.tvaRate === null ? (apres?.totalValideHt ?? 0) : (apres?.totalValideTtc ?? 0)).toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DZD ${apres?.entete.tvaRate === null ? "HT, TVA non indiquée" : "TTC"}).${suite}`,
    };
  });
  if (!r.ok) return r;
  // L'AGENCE CHOISIE, LE MONTANT SUIT LA COMMANDE (07/12/2026) : une ligne cochée de plus (ou décochée) change ce que le poste
  // engage — le BC se refusait pour un « dépassement » de l'accordé, que personne ne pouvait relever d'ici.
  let montant: MontantSuivi | null = null;
  if (commande && parcours) {
    montant = await suivreLeMontantDuPoste(user, item, owner, pieceId).catch(sansBloquer("ad-pro.validerLignesDuDevis.montant", null));
    const faits = [...commandees.ajoutees.map((x) => `« ${x.slice(0, 60)} » ajoutée à la commande`), ...commandees.retirees.map((x) => `« ${x.slice(0, 60)} » retirée de la commande`)];
    await direLaCorrection({ user, item, owner, ref: info.ref, parcours, devis: commandees.devis, geste: "COMMANDE", details: faits, resume: faits, montant, brouillonRefait: commandees.brouillonRefait });
    if (montant) r.message = `${r.message ?? ""} ${phraseMontantSuivi(montant.avant, montant.apres, montant.ttc)}`.trim();
  }
  // LE DEVIS VALIDÉ PAR LA DIRECTION MARKETING OUVRE LA DÉCLARATION (recette 24/11/2026) : l'information médicale attend
  // que chaque poste soit accordé ET son devis validé — c'est d'ordinaire ce geste-ci, sur le dernier poste, qui l'ouvre.
  // Déjà ouverte, un poste tardif qui devient prêt la rejoint : son montant, et le pharmacien prévenu. Rien de bloquant.
  const ouverte = await ouvrirDeclarationSiPostesValides(owner.parent, owner.id)
    .catch(sansBloquer("ad-pro.validerLignesDuDevis.ouvrirDeclaration", null));
  if (!ouverte && !declareAvant) {
    await signalerPostesALaDeclaration(owner.parent, owner.id, { moment: "DEVIS", ref: info.ref, postes: [{ id, label: item.label }] })
      .catch(sansBloquer("ad-pro.validerLignesDuDevis.signalerDeclaration"));
  } else if (!ouverte) {
    // Déjà déclaré : décocher toutes ses lignes le sort de ce qui est déclaré — le montant suit les postes prêts.
    await reporterLesPostesDeclares(owner.parent, owner.id).catch(sansBloquer("ad-pro.validerLignesDuDevis.reporterDeclaration"));
  }
  // LE BROUILLON EXCEL NAÎT DE LA VALIDATION (Direction, 11/2026) — ou se refait, ou disparaît avec la dernière ligne décochée.
  const brouillon = await preparerLesBrouillons(user, { item, owner }, info).catch((e) => {
    console.error("[ad-pro] BC à vérifier du devis", e);
    return "Le brouillon du bon de commande n'a pas pu être préparé : « Préparer le brouillon » le relance.";
  });
  if (brouillon) revalidate(owner.parent, owner.id);
  return brouillon ? { ...r, message: `${r.message ?? ""} ${brouillon}`.trim() } : r;
}

/** Un nombre saisi : « 4 800 », « 4 800,5 » ; vide → `null` ; illisible → `NaN`. */
function nombreSaisi(brut: string): number | null {
  const t = brut.replace(/\s/g, "").replace(",", ".");
  return t === "" ? null : Number(t);
}

/**
 * SAISIR OU CORRIGER LES LIGNES D'UN DEVIS — la retranscription à la main, ou la correction de ce que la lecture
 * a proposé. Une ligne qui garde son identifiant est modifiée en place ; une ligne dont le CONTENU change perd sa
 * validation (l'attestation portait sur l'ancien prix) ; une ligne absente est retirée. Refusé tant qu'un BC actif
 * porte une ligne de ce devis (§118.206 : régénérer, ou annuler le BC d'abord).
 *
 * APRÈS LA TRANSMISSION DES DEVIS D'AGENCE (Super Admin, 07/12/2026 — `domaine/correction-lignes.ts`) : l'assistante du poste
 * ou la Direction Marketing corrige, depuis le choix des lignes ou l'étape du BC, sans recréer le poste. L'agence choisie, une
 * ligne retenue corrigée RESTE retenue (complète, sur l'attestation quand elle vient de la lecture) ; le montant du poste, le
 * brouillon du BC, la discussion du poste et les personnes concernées suivent.
 */
export async function enregistrerLignesDuDevis(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const cadre = await cadreDesLignes(user, formData);
  if ("error" in cadre) return { ok: false, error: cadre.error };
  const { id, pieceId, item, owner } = cadre;
  const lu = await parcoursDeLaCorrection(user, item, owner);
  if (!lu.ok) return { ok: false, error: lu.error };
  const parcours = lu.parcours;
  // L'agence choisie, ses lignes retenues corrigées restent commandées — et le montant du poste suit : une demande clôturée l'a arrêté.
  const garderRetenues = Boolean(parcours?.retenue);
  const clos = garderRetenues ? refusPostesClos(cadre.info) : null;
  if (clos) return { ok: false, error: clos };
  const compare = fdCase(formData, "compare") === true;

  const ids = formData.getAll("ligneId").map((x) => String(x ?? "").trim());
  const refs = formData.getAll("ligneReference").map((x) => String(x ?? "").trim());
  const unites = formData.getAll("ligneUnite").map((x) => String(x ?? "").trim());
  const quantites = formData.getAll("ligneQuantite").map((x) => String(x ?? "").trim());
  const prix = formData.getAll("lignePrix").map((x) => String(x ?? "").trim());
  const n = Math.max(refs.length, quantites.length, prix.length);
  const lignes: { ligneId: string | null; reference: string; unit: string | null; quantity: number | null; unitPrice: number | null }[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = refs[i] ?? "";
    const q = quantites[i] ?? "";
    const p = prix[i] ?? "";
    if (!r && !q && !p) continue; // une rangée de saisie inutilisée
    if (!r) return { ok: false, error: `Ligne ${i + 1} : la référence (ou désignation) est obligatoire.` };
    const quantity = nombreSaisi(q);
    const unitPrice = nombreSaisi(p);
    if (quantity !== null && !(quantity > 0)) return { ok: false, error: `Ligne ${i + 1} (« ${r} ») : la quantité doit être un nombre supérieur à zéro (vide si elle est illisible).` };
    if (unitPrice !== null && !(unitPrice >= 0)) return { ok: false, error: `Ligne ${i + 1} (« ${r} ») : le prix unitaire doit être un nombre positif (vide s'il est illisible).` };
    lignes.push({ ligneId: ids[i] || null, reference: r, unit: (unites[i] ?? "") || null, quantity, unitPrice });
  }
  const tvaSaisie = nombreSaisi(fdStr(formData, "tvaRate") ?? "");
  if (tvaSaisie !== null && !(tvaSaisie >= 0 && tvaSaisie <= 100)) return { ok: false, error: "Le taux de TVA s'exprime en pour cent, entre 0 et 100." };
  if (tvaSaisie !== null) {
    const tauxRefuse = refusTauxDuDevis(tvaSaisie);
    if (tauxRefuse) return { ok: false, error: tauxRefuse };
  }
  const taxeSaisie = nombreSaisi(fdStr(formData, "extraTaxRate") ?? "");
  if (taxeSaisie !== null && !(taxeSaisie > 0 && taxeSaisie < 100)) return { ok: false, error: "La taxe additionnelle s'exprime en pour cent, au-dessus de 0 et sous 100 (laissez vide s'il n'y en a pas)." };
  const totalSaisi = nombreSaisi(fdStr(formData, "announcedTotal") ?? "");
  if (totalSaisi !== null && !(totalSaisi >= 0)) return { ok: false, error: "Le total annoncé sur le devis doit être un montant positif." };
  const supplierId = fdStr(formData, "supplierId");
  let fournisseur: string | null = null;
  if (supplierId) {
    const parties = await resolveParties(user.id, [supplierId]);
    if (!parties.ok) return { ok: false, error: parties.error };
    fournisseur = parties.text;
  }

  // Ce que la correction a changé — dit, après la file, au journal, dans la discussion du poste et aux personnes concernées.
  const dit = { details: [] as string[], resume: [] as string[], devis: "", brouillonRefait: false };
  const r = await chez(id, pieceId, async (): Promise<ActionResult> => {
    const devis = await devisDuPoste(id, pieceId);
    if (!devis) return { ok: false, error: "Ce devis n'est plus rattaché à ce poste : rechargez la fiche." };
    // Sur un poste « agence », le BC ÉMIS (validé et signé par la Direction Marketing) tient les lignes : son état, et le remède.
    if (parcours && devis.bc) return { ok: false, error: await refusSousLeBc(devis.bc) };
    // Les BC ACTIFS qui portent une ligne : lus en base, jamais sur la parole de la vue (le `bcId` d'un BC annulé ne gèle rien).
    const portees = await prisma.adProDevisLigne.findMany({
      where: { devis: { legalDocumentId: pieceId }, bcId: { not: null }, bc: { status: { not: "CANCELLED" }, cancelledAt: null } },
      select: { id: true, bcId: true, bc: { select: { id: true, reference: true } } },
    });
    const gel = refusEditionDesLignes(
      portees.map((l): LigneDevisPoste => ({ id: l.id, position: 0, reference: "-", unit: null, quantity: 1, unitPrice: 0, lue: null, aVerifier: null, validatedItemId: null, bcId: l.bcId })),
      [...new Map(portees.filter((l) => l.bc).map((l) => [l.bc!.id, { id: l.bc!.id, reference: l.bc!.reference }])).values()],
    );
    if (gel) return { ok: false, error: gel };
    const existantes = await prisma.adProDevisLigne.findMany({
      where: { devis: { legalDocumentId: pieceId } },
      select: { id: true, reference: true, unit: true, quantity: true, unitPrice: true, validatedItemId: true, lue: true },
    });
    const parId = new Map(existantes.map((l) => [l.id, l]));
    const inconnues = lignes.filter((l) => l.ligneId && !parId.has(l.ligneId));
    if (inconnues.length > 0) return { ok: false, error: "Une ligne n'appartient plus à ce devis : rechargez la fiche avant de l'enregistrer." };
    const gardees = new Set(lignes.map((l) => l.ligneId).filter((x): x is string => Boolean(x)));
    // CE QUE LA CORRECTION APRÈS TRANSMISSION NE FAIT PAS (07/12/2026) : toucher une ligne retenue pour un AUTRE poste (le choix
    // scindé — elle se corrige depuis lui), laisser une ligne retenue incomplète, corriger sans attestation une ligne retenue
    // venue de la lecture, ou vider la commande du poste.
    const saisie = new Map(lignes.filter((l) => l.ligneId).map((l) => [l.ligneId!, l]));
    for (const a of parcours ? existantes : []) {
      const l = saisie.get(a.id);
      if (a.validatedItemId && a.validatedItemId !== id && (!l || contenuChange(a, l))) {
        return { ok: false, error: refusLigneDAilleurs(a.reference, devis.lignes.find((x) => x.id === a.id)?.valideeAilleurs ?? "un autre poste") };
      }
      if (!garderRetenues || a.validatedItemId !== id || !l || !contenuChange(a, l)) continue;
      const incomplete = refusLigneRetenueIncomplete(l);
      if (incomplete) return { ok: false, error: incomplete };
      // `!== true` et non `!compare` : la dérivation des contrats lirait le champ comme OBLIGATOIRE pour toute l'action.
      if (a.lue !== null && compare !== true) return { ok: false, error: REFUS_ATTESTATION_RETENUES };
    }
    const retenues = garderRetenues ? existantes.filter((a) => a.validatedItemId === id) : [];
    if (retenues.length > 0 && !retenues.some((a) => saisie.has(a.id))) return { ok: false, error: REFUS_TOUTES_RETIREES };
    const doc = await prisma.legalDocument.findUnique({ where: { id: pieceId }, select: { reference: true } });
    const donnees = {
      // Un champ TVA VIDE efface la TVA (« le devis n'en porte pas ») : on ne remet jamais un 19 de repli.
      ...(formData.has("tvaRate") ? { tvaRate: tvaSaisie !== null ? new Prisma.Decimal(tvaSaisie) : null } : {}),
      ...(formData.has("extraTaxRate") ? { extraTaxRate: taxeSaisie !== null ? new Prisma.Decimal(taxeSaisie) : null, extraTaxLabel: taxeSaisie !== null ? (fdStr(formData, "extraTaxLabel") ?? "Taxe additionnelle") : null } : {}),
      ...(formData.has("announcedTotal") ? { announcedTotal: totalSaisi !== null ? new Prisma.Decimal(totalSaisi) : null } : {}),
      ...(supplierId ? { supplierId } : {}),
      // Les doutes de la lecture sont tranchés par cette correction, faite devant le papier : ils ne restent pas affichés.
      ...(devis.entete.lectureNote && noteApresCorrection(devis.entete.lectureNote) !== devis.entete.lectureNote
        ? { lectureNote: noteApresCorrection(devis.entete.lectureNote) }
        : {}),
    };
    const quand = fdStr(formData, "quoteDate");
    const date = quand && !Number.isNaN(Date.parse(quand)) ? new Date(`${quand.slice(0, 10)}T00:00:00.000Z`) : null;
    let perdues = 0;
    let restees = 0;
    await prisma.$transaction(async (tx) => {
      const entete = await tx.adProDevis.upsert({
        where: { legalDocumentId: pieceId },
        create: { legalDocumentId: pieceId, createdById: user.id, ...donnees, ...(date ? { quoteDate: date } : {}) },
        update: { ...donnees, ...(date ? { quoteDate: date } : {}) },
        select: { id: true },
      });
      const aRetirer = existantes.filter((l) => !gardees.has(l.id));
      if (aRetirer.length > 0) await tx.adProDevisLigne.deleteMany({ where: { id: { in: aRetirer.map((l) => l.id) } } });
      for (const [i, l] of lignes.entries()) {
        const avant = l.ligneId ? parId.get(l.ligneId) : undefined;
        const valeurs = {
          position: i, reference: l.reference, unit: l.unit,
          quantity: l.quantity !== null ? new Prisma.Decimal(l.quantity) : null,
          unitPrice: l.unitPrice !== null ? new Prisma.Decimal(l.unitPrice) : null,
        };
        if (!avant) {
          await tx.adProDevisLigne.create({ data: { ...valeurs, devisId: entete.id } });
          continue;
        }
        const change = contenuChange(avant, l);
        // L'ATTESTATION PORTAIT SUR L'ANCIEN CONTENU : une ligne corrigée n'est plus celle qu'on avait validée — sauf la ligne RETENUE
        // d'un poste « agence » (07/12/2026) : corrigée devant le papier, elle reste commandée, sur l'attestation de qui la corrige.
        const garder = change && garderRetenues && avant.validatedItemId === id;
        if (change && avant.validatedItemId && !garder) perdues += 1;
        if (garder) restees += 1;
        await tx.adProDevisLigne.update({
          where: { id: avant.id },
          data: {
            ...valeurs,
            ...(garder ? { validatedAt: new Date(), validatedById: user.id, aVerifier: null }
              : change ? { validatedItemId: null, validatedAt: null, validatedById: null, aVerifier: null } : {}),
          },
        });
      }
      const nouvelleRef = fdStr(formData, "reference");
      if (nouvelleRef !== null || fournisseur) {
        await tx.legalDocument.update({
          where: { id: pieceId },
          data: { ...(nouvelleRef !== null && nouvelleRef !== doc?.reference ? { reference: nouvelleRef } : {}), ...(fournisseur ? { counterparty: fournisseur } : {}), updatedById: user.id },
        });
      }
    });
    // CHAQUE CORRECTION SE DIT (07/12/2026) : quelle ligne, avant → après — au journal ; sans les valeurs dans la discussion.
    if (existantes.length > 0) {
      Object.assign(dit, ceQuiAChange(
        existantes.map((a) => ({ id: a.id, reference: a.reference, unit: a.unit, quantity: a.quantity != null ? Number(a.quantity) : null, unitPrice: a.unitPrice != null ? Number(a.unitPrice) : null })),
        lignes.map((l) => ({ id: l.ligneId, reference: l.reference, unit: l.unit, quantity: l.quantity, unitPrice: l.unitPrice })),
        devis.entete,
        { ...(formData.has("tvaRate") ? { tvaRate: tvaSaisie } : {}), ...(formData.has("extraTaxRate") ? { extraTaxRate: taxeSaisie } : {}), ...(formData.has("announcedTotal") ? { announcedTotal: totalSaisi } : {}) },
      ));
    }
    dit.devis = devis.reference ?? devis.titre;
    // UN APERÇU DU BC AUX LIGNES CORRIGÉES DANS LE COMPOSEUR reposait sur les anciennes : il reprend les lignes corrigées.
    if (garderRetenues && parcours?.agenceDevisId === pieceId) dit.brouillonRefait = await brouillonSurLesLignesCorrigees(user, id, pieceId);
    await audit(user, owner.parent, owner.id, "UPDATE", `Devis « ${devis.reference ?? devis.titre} » du poste « ${item.label} » : ${lignes.length} ligne${lignes.length > 1 ? "s" : ""} enregistrée${lignes.length > 1 ? "s" : ""}.${dit.details.length > 0 ? ` Corrections : ${dit.details.join(" ; ")}.` : ""}`.slice(0, 4000));
    revalidate(owner.parent, owner.id);
    return {
      ok: true, id,
      message: `${lignes.length} ligne${lignes.length > 1 ? "s" : ""} enregistrée${lignes.length > 1 ? "s" : ""}.`
        + (perdues > 0 ? ` ${perdues} ligne${perdues > 1 ? "s" : ""} corrigée${perdues > 1 ? "s" : ""} n'est plus validée : revalidez-la devant le papier.` : "")
        + (restees > 0 ? ` ${restees > 1 ? `${restees} lignes retenues corrigées restent commandées` : "La ligne retenue corrigée reste commandée"}.` : ""),
    };
  });
  if (!r.ok) return r;
  // LA SUITE D'UNE CORRECTION APRÈS TRANSMISSION (07/12/2026) : le montant du poste suit ses lignes retenues, et elle se dit.
  if (parcours && dit.details.length > 0) {
    const montant = garderRetenues && parcours.agenceDevisId === pieceId
      ? await suivreLeMontantDuPoste(user, item, owner, pieceId).catch(sansBloquer("ad-pro.enregistrerLignesDuDevis.montant", null))
      : null;
    await direLaCorrection({ user, item, owner, ref: cadre.info.ref, parcours, devis: dit.devis, geste: "CORRECTION", details: dit.details, resume: dit.resume, montant, brouillonRefait: dit.brouillonRefait });
    const suite = [montant ? phraseMontantSuivi(montant.avant, montant.apres, montant.ttc) : "", dit.brouillonRefait ? "Le BC à finaliser reprend les lignes corrigées (le reste de l'aperçu est gardé)." : ""].filter(Boolean).join(" ");
    if (suite) r.message = `${r.message ?? ""} ${suite}`.trim();
  }
  // UNE CORRECTION (lignes, TVA, taxe) REFAIT LE BROUILLON EXCEL sous le même numéro — ou le retire s'il n'a plus de ligne validée.
  const brouillon = await preparerLesBrouillons(user, { item, owner }, cadre.info).catch(sansBloquer("ad-pro.lignes.preparerLesBrouillons", null));
  if (brouillon) revalidate(owner.parent, owner.id);
  return brouillon ? { ...r, message: `${r.message ?? ""} ${brouillon}`.trim() } : r;
}

/**
 * RELIRE UN DEVIS DÉJÀ DÉPOSÉ — pour un devis d'avant la lecture, ou dont la première lecture a échoué. Le fichier est
 * relu en base, jamais renvoyé par le formulaire. Les lignes proposées REMPLACENT les précédentes : refusé dès qu'une
 * ligne est validée ou qu'un BC en porte une (on ne remplace pas ce qu'une personne a attesté sans le lui dire).
 */
export async function lireLesLignesDuDevis(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const cadre = await cadreDesLignes(user, formData);
  if ("error" in cadre) return { ok: false, error: cadre.error };
  const { id, pieceId, item, owner } = cadre;
  // Relire REMPLACE les lignes : après la transmission des devis d'agence, comme les corriger (07/12/2026).
  const lu = await parcoursDeLaCorrection(user, item, owner);
  if (!lu.ok) return { ok: false, error: lu.error };
  return chez(id, pieceId, async () => {
    const devis = await devisDuPoste(id, pieceId);
    if (!devis) return { ok: false, error: "Ce devis n'est plus rattaché à ce poste : rechargez la fiche." };
    if (devis.bc) return { ok: false, error: `Ce devis porte déjà un bon de commande (${devis.bc.reference}) : il ne se relit plus d'ici — annulez le bon de commande d'abord.` };
    if (devis.lignes.some((l) => l.validee || l.valideeAilleurs)) {
      return { ok: false, error: "Des lignes de ce devis sont déjà validées : une relecture les remplacerait. Décochez-les d'abord (ou corrigez les lignes à la main)." };
    }
    const fichier = await prisma.document.findFirst({
      where: { entityType: "LEGAL_DOCUMENT", entityId: pieceId }, orderBy: { createdAt: "asc" },
      select: { name: true, fileKey: true, confidentiality: true },
    });
    if (!fichier?.fileKey) return { ok: false, error: "Ce devis n'a pas de fichier à lire : joignez-le d'abord." };
    const octets = await readFileByKey(fichier.fileKey).catch(sansBloquer("ad-pro-item-actions.lireLesLignesDuDevis.readFileByKey", null));
    if (!octets) return { ok: false, error: "Le fichier de ce devis est introuvable dans le stockage." };
    const ing = await ingererDevisDuPoste({
      userId: user.id, legalDocumentId: pieceId, octets, nomFichier: fichier.name, remplacer: true,
      sortieCloudPermise: fichier.confidentiality === "INTERNAL",
    });
    if (!ing.ok) return { ok: false, error: ing.raison };
    await audit(user, owner.parent, owner.id, "UPDATE", `Devis « ${devis.reference ?? devis.titre} » du poste « ${item.label} » relu : ${ing.nbLignes} ligne${ing.nbLignes > 1 ? "s" : ""} proposée${ing.nbLignes > 1 ? "s" : ""}.`);
    // PLUS DE VALIDATION D'OFFICE (Direction, 11/2026) : les lignes bien lues arrivent cochées ; une personne valide.
    revalidate(owner.parent, owner.id);
    return { ok: true, id, message: phraseDeLecture(ing) };
  });
}

/**
 * GÉNÉRER LE OU LES BONS DE COMMANDE D'UN POSTE d'après les lignes VALIDÉES de ses devis — UN BC PAR DEVIS, avec
 * uniquement ses lignes validées. `pieceId` : un seul devis ; absent : tous ceux qui ont quelque chose à générer.
 *
 * L'APERÇU EST OBLIGATOIRE (Direction, 14/10/2026 — « Je veux l'aperçu obligatoire ») : ce geste ne fait JAMAIS de BC. Il dépose
 * l'aperçu (un brouillon, sans numéro) de chaque devis à générer ; l'écran l'ouvre aussitôt dans le composeur, pré-rempli et prêt
 * à relire ; le demandeur corrige ce qu'il veut, puis « Valider et envoyer » (`validerEtEnvoyerBcPoste`) — le SEUL chemin qui
 * numérote, produit le Word et le PDF et aiguille le BC. Il n'y a plus de geste « en un clic » qui émettrait sans aperçu.
 *
 * Mêmes portes que « demander le BC » : le poste est accordé, son budget choisi, la demande n'est pas close, et
 * aucune demande de BC n'est ouverte chez l'assistante (deux chemins pour le même BC feraient deux commandes).
 * Le poste prend la marche du BC à la validation comme pour une demande — au-dessus du seuil le centre Ad & Pro le vise, une
 * fois, en deçà il passe à la signature des Finances. Les BC émis lisent CETTE porte (`portesDesBC`, source « POSTE »).
 */
export async function genererBonDeCommandePoste(formData: FormData): Promise<ActionResult> {
  if (!fdStr(formData, "id")) return { ok: false, error: "Poste non précisé." };
  fdStr(formData, "pieceId"); // facultatif : un seul devis ; absent, tous ceux qui ont quelque chose à générer
  return traiterLeBCDuPoste(formData, "APERCU");
}

/**
 * VALIDER L'APERÇU ET L'ENVOYER AUX FINANCES (Direction, 10/2026) — « il faut d'abord pré-valider le preview du BC par le
 * demandeur, avec modification possible ». C'est ICI, et seulement ici, que le numéro NNN/DG/AAAA est attribué (donc sans trou :
 * un brouillon abandonné ne consomme rien), que le Word et le PDF définitifs sont produits et que la marche du BC démarre
 * (centre Ad & Pro au-dessus du seuil, puis signature des Finances). Le DEMANDEUR de la demande — ou le Super Admin — valide ;
 * l'assistante ou le collègue qui a préparé l'aperçu ne le valide pas à sa place.
 *
 * Envoyé DEPUIS LE COMPOSEUR (il porte ses champs), ce que le composeur montre est d'abord écrit sur le brouillon — sous les
 * mêmes gardes que « Enregistrer le brouillon » (saisie, péremption, plafond TTC) —, puis émis : ce qu'on a vu est ce qui part.
 */
export async function validerEtEnvoyerBcPoste(formData: FormData): Promise<ActionResult> {
  if (!fdStr(formData, "id")) return { ok: false, error: "Poste non précisé." };
  fdStr(formData, "pieceId"); // facultatif : un seul devis ; absent, tous ceux dont l'aperçu existe
  if (formData.has("ligneDesignation") || formData.has("tiersNom")) {
    const ecrit = await ecrireApercuBcPoste(formData);
    if (!ecrit.ok) return ecrit;
  }
  return traiterLeBCDuPoste(formData, "VALIDER");
}

async function traiterLeBCDuPoste(formData: FormData, mode: "APERCU" | "VALIDER"): Promise<ActionResult> {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  const pieceVoulue = fdStr(formData, "pieceId");
  if (!id) return { ok: false, error: "Poste non précisé." };
  const found = await loadItem(id, user);
  if (!found) return { ok: false, error: "Poste introuvable." };
  if (found.historique) return { ok: false, error: REFUS_HISTORIQUE };
  const { item, owner } = found;
  // LA PORTE DU DG SUR LE TOTAL (27/10/2026) : au-dessus du seuil et sans sa validation, rien ne s'engage.
  const porteDg = await refusPorteDgDuPoste(item, owner.parent, owner.id);
  if (porteDg) return { ok: false, error: porteDg };
  // VALIDER le BC revient au déposant du devis (vérifié plus bas) : qui traite les devis du poste y entre ; GÉNÉRER l'aperçu reste aux éditeurs.
  if (!(mode === "VALIDER" ? peutTraiterLesDevis(user, owner) : canEditItems(user, owner))) return { ok: false, error: "Non autorisé." };
  const refusStock = refusArgentSurPosteStock(item.kind, "un bon de commande");
  if (refusStock) return { ok: false, error: refusStock };
  if (sansBonDeCommande(item)) {
    return { ok: false, error: "Un sponsoring direct n'a pas de bon de commande : déposez la facture (et, si vous l'avez, la pro forma) puis demandez le paiement." };
  }
  const info = await PARENTS[owner.parent].load(owner.id);
  if (!info) return { ok: false, error: "Opération introuvable." };
  const fermee = refusDemandeFermee(info);
  if (fermee) return { ok: false, error: fermee };

  return enSerie(filePoste(id), async () => {
    // L'ÉTAT D'ABORD (§118.18) : tout ce qui interdit de générer se lit AVANT de demander quoi que ce soit.
    const poste = await prisma.adProItem.findUnique({
      where: { id },
      select: { status: true, orderStage: true, expenseOrderId: true, amountGranted: true, budgetCategoryId: true, supplier: true },
    });
    if (!poste) return { ok: false, error: "Poste introuvable." };
    const montantAccorde = poste.amountGranted != null ? toNumber(poste.amountGranted) : null;
    const ouverte = (await demandesBCDesPostes([id])).get(id);
    const refus = refusGenerationBC({
      status: poste.status, amountGranted: montantAccorde, budgetCategoryId: poste.budgetCategoryId, orderStage: poste.orderStage,
      expenseOrderId: poste.expenseOrderId, demandeChez: ouverte?.assistante, demandeOuverte: Boolean(ouverte),
    });
    if (refus) return { ok: false, error: refus };

    const tous = ((await devisDesPostes([id])).get(id) ?? []).filter((d) => !d.annule);
    const visees = pieceVoulue ? tous.filter((d) => d.pieceId === pieceVoulue) : tous;
    if (pieceVoulue && visees.length === 0) return { ok: false, error: "Ce devis n'est pas rattaché à ce poste." };
    const aFaireTous = visees.filter((d) => d.etat === "A_GENERER" || d.etat === "A_REGENERER");
    if (aFaireTous.length === 0) {
      const bloque = visees.find((d) => d.etat === "FIGE" || d.etat === "A_ANNULER");
      if (bloque?.refus) return { ok: false, error: bloque.refus };
      if (visees.some((d) => d.etat === "A_JOUR")) return { ok: true, id, message: "Chaque devis validé a déjà son bon de commande, à jour : rien de nouveau à générer." };
      const aPart = visees.find((d) => d.etat === "MIS_A_PART" && d.miseAPart);
      if (aPart?.miseAPart) return { ok: false, error: `${aPart.reference ?? aPart.titre} : ${aPart.miseAPart.phrase}` };
      return { ok: false, error: "Aucune ligne n'est validée : cochez, dans un devis, les lignes à commander, puis générez le bon de commande." };
    }
    // L'APERÇU d'abord : un devis qui a déjà son brouillon le garde (ses corrections ne sont jamais écrasées par un clic) ;
    // la VALIDATION, elle, ne porte que sur les devis dont l'aperçu existe — jamais sur un devis que personne n'a relu.
    const sansBrouillon = aFaireTous.filter((d) => !d.brouillon);
    if (mode === "APERCU" && sansBrouillon.length === 0) {
      return { ok: true, id, message: `${ETIQUETTE_BROUILLON} : l'aperçu existe déjà — relisez-le, corrigez au besoin, puis « Valider et envoyer aux Finances ».` };
    }
    let aFaire = mode === "APERCU" ? sansBrouillon : aFaireTous.filter((d) => d.brouillon);
    // VALIDER LE BC : la personne qui a AJOUTÉ le devis (ou le Super Admin) — Direction, 11/2026. Les autres devis restent à elle.
    if (mode === "VALIDER" && item.voie === "AGENCE") {
      // LE PARCOURS AGENCE (15/11/2026) : l'assistante finalise le BC et le SOUMET ; c'est la Direction Marketing qui le
      // valide — puis le signe et le cachette (`validerSignerBcMarketing`). Seul le devis de l'agence retenue part.
      const exec = await prisma.adProExecutionPoste.findUnique({ where: { itemId: id }, select: { bcSoumisAt: true, agenceDevisId: true } });
      if (!(await peutTrancherSur(user, owner)).marketing) return { ok: false, error: "Ce bon de commande se valide par la Direction Marketing, qui le signe et le cachette." };
      if (!exec?.bcSoumisAt) return { ok: false, error: "L'assistante de direction n'a pas encore soumis ce bon de commande : il se valide une fois finalisé." };
      aFaire = aFaire.filter((d) => d.pieceId === exec.agenceDevisId);
    } else if (mode === "VALIDER") {
      const siens: typeof aFaire = [];
      for (const d of aFaire) {
        const deposant = await deposantDuDevis(id, d.pieceId);
        if (peutModifierLeBcDuPoste({ userId: user.id, role: user.role, secondaryRole: user.secondaryRole, deposeParId: deposant?.id })) siens.push(d);
      }
      if (aFaire.length > 0 && siens.length === 0) return { ok: false, error: REFUS_MODIFICATION_BC_POSTE };
      aFaire = siens;
    }
    if (aFaire.length === 0) {
      return { ok: false, error: "Aucun aperçu de bon de commande à valider : générez d'abord l'aperçu (« Générer le bon de commande »), relisez-le, puis validez-le." };
    }
    const perime = aFaire.find((d) => d.brouillon?.perime);
    if (mode === "VALIDER" && perime) {
      return { ok: false, error: `${perime.reference ?? perime.titre} : les lignes validées du devis ont changé depuis l'aperçu — retirez-le et générez-le de nouveau avant de valider.` };
    }
    // LE PLAFOND DE L'ACCORDÉ — UNE règle, en TTC, à la génération comme à la validation (audit M-03) : un devis dont l'aperçu
    // est corrigé pèse ce que son BC corrigé pèsera (`refusPlafondDuPoste`), les autres leurs lignes validées.
    const posteGen = { item: { id, label: item.label, kind: item.kind, supplier: item.supplier, amountGranted: montantAccorde }, ref: info.ref, societe: "" };
    const depasse = refusPlafondDuPoste(posteGen, tous, montantAccorde);
    if (depasse) return { ok: false, error: depasse };
    for (const d of aFaire) {
      if (d.etat !== "A_GENERER") continue;
      const corrections = d.brouillon ? correctionsDuBrouillon(d.brouillon) : {};
      // Un taux de TVA que le BC ne peut pas porter se dit AVANT la marche : la fabrique le refuserait après. Une TVA par défaut
      // CHOISIE dans l'aperçu remplace celle du papier.
      const tauxRefuse = corrections.tvaDefaut === undefined ? refusTauxDuDevis(d.entete.tvaRate) : null;
      if (tauxRefuse) return { ok: false, error: `${d.reference ?? d.titre} : ${tauxRefuse}` };
      const t = await tiersDuDevis(d, poste.supplier);
      if (!t.ok && !corrections.tiers?.nom) return { ok: false, error: `${d.reference ?? d.titre} : ${t.error}` };
    }
    // ── L'APERÇU : un BROUILLON sur chaque devis, et RIEN d'autre — ni numéro, ni pièce, ni marche, ni Finances. ──
    // Il ne compose rien : une société qui commande inconnue se CHOISIT dans l'aperçu (`choisirSocieteDuBcPoste`), elle ne
    // l'empêche pas de naître (recette 24/11/2026). C'est l'ÉMISSION, plus bas, qui l'exige.
    if (mode === "APERCU") {
      const maintenant = new Date();
      for (const d of aFaire) {
        const b = brouillonNeuf({ itemId: id, par: user.id, parNom: user.name ?? null, maintenant });
        await prisma.adProDevis.updateMany({ where: { legalDocumentId: d.pieceId }, data: { bcBrouillon: b as unknown as Prisma.InputJsonValue } });
      }
      await audit(user, owner.parent, owner.id, "UPDATE", `Aperçu du bon de commande du poste « ${item.label} » préparé (${aFaire.length} devis) — à vérifier par le demandeur ; aucun numéro attribué.`);
      revalidate(owner.parent, owner.id);
      const qui = info.requesterId && info.requesterId !== user.id ? " Le demandeur de la demande le valide." : "";
      return {
        ok: true, id,
        message: `${ETIQUETTE_BROUILLON} — ${aFaire.length} aperçu${aFaire.length > 1 ? "s" : ""} prêt${aFaire.length > 1 ? "s" : ""} : relisez, corrigez au besoin, puis « Valider et envoyer aux Finances ». Le numéro n'est attribué qu'à la validation.${qui}`,
      };
    }

    const societe = await societeDeLaDemande(info, user);
    if (!societe) return { ok: false, error: SOCIETE_A_CHOISIR.replace("ci-dessous", "dans l'aperçu du BC (« Vérifier, modifier et valider »)") };

    // LA MARCHE DU POSTE, comme une demande de BC — puis la composition. Prise avant : les BC lisent cette porte en naissant.
    let marche: { sousLeSeuil: boolean; seuilBC: number } | null = null;
    const etapeAvant = poste.orderStage;
    if (poste.orderStage === "NONE" || poste.orderStage === "REFUSED") {
      const prise = await lireLaMarcheDuBC({
        itemId: id, montantAccorde: montantAccorde as number, userId: user.id, assistantId: null,
        note: "Bon de commande généré d'après les lignes validées des devis du poste, aperçu validé par le demandeur.",
      });
      const posee = await prisma.adProItem.updateMany({ where: prise.where, data: prise.data });
      if (posee.count === 0) return { ok: false, error: REFUS_MARCHE_PRISE };
      if (!prise.sousLeSeuil) {
        await notifyModule("AD_PRO_CENTRE", notificationDuCentreBC({ id: item.id, ref: info.ref, label: item.label, montantAccorde: montantAccorde as number })).catch(sansBloquer("ad-pro-item-actions.traiterLeBCDuPoste.notifyRoles"));
      }
      marche = { sousLeSeuil: prise.sousLeSeuil, seuilBC: prise.seuilBC };
    }
    // LA RÉFÉRENCE CHOISIE À LA VALIDATION (registre NNN/DG/AAAA, Direction 10/2026) : le champ est prérempli avec le prochain
    // numéro ; laissé tel quel, il ne fige rien (le prochain libre est attribué) ; modifié, c'est ce numéro-là, vérifié par la fabrique.
    const numeroDuFormulaire = pieceVoulue && formData.has("numeroChoisi")
      ? saisieEffective(fdStr(formData, "numeroChoisi"), fdStr(formData, "numeroSuggere"))
      : undefined;
    const bilan = await genererLesBCsDuPoste(
      user, { item: { id, label: item.label, kind: item.kind, supplier: item.supplier, amountGranted: montantAccorde }, ref: info.ref, societe },
      aFaire.map((d) => d.pieceId),
      new Map(aFaire.filter((d) => d.brouillon).map((d) => [
        d.pieceId,
        (d.pieceId === pieceVoulue && numeroDuFormulaire !== undefined ? { ...(d.brouillon as BrouillonBc), numeroChoisi: numeroDuFormulaire } : d.brouillon) as BrouillonBc,
      ])),
    );
    // Les brouillons VALIDÉS sont consommés : le BC existe, l'aperçu a fait son œuvre (un échec garde le sien).
    if (bilan.bcs.length > 0) {
      await prisma.adProDevis.updateMany({ where: { legalDocumentId: { in: bilan.bcs.map((b) => b.devisPieceId) } }, data: { bcBrouillon: Prisma.DbNull } });
      // L'HISTORIQUE suit le BC : la validation s'inscrit, et chaque version du brouillon désigne désormais le BC qu'elle a fait.
      for (const b of bilan.bcs) {
        await prisma.bcBrouillonVersion.updateMany({ where: { itemId: id, devisLegalDocumentId: b.devisPieceId, bcLegalDocumentId: null }, data: { bcLegalDocumentId: b.pieceId } })
          .catch(sansBloquer("ad-pro.traiterLeBCDuPoste.historique"));
        await inscrireVersionBrouillon({ itemId: id, pieceId: b.devisPieceId, geste: "VALIDE", auteur: user, changements: [{ champ: "Numéro", avant: "À attribuer à la validation", apres: b.reference }], bcId: b.pieceId });
      }
    }
    // RIEN N'A PU ÊTRE COMPOSÉ : la marche prise pour rien est rendue — le poste ne reste pas « demandé » sans BC.
    if (bilan.bcs.length === 0 && marche) {
      await prisma.adProItem.updateMany({
        where: { id, orderStage: marche.sousLeSeuil ? "DIRECTION_OK" : "REQUESTED", orderRequestedById: user.id },
        data: { orderStage: etapeAvant, orderRequestedAt: null, orderRequestedById: null, orderNote: null, orderDecisionNote: null },
      });
    }
    if (bilan.bcs.length === 0) return { ok: false, error: `Aucun bon de commande n'a pu être généré — ${bilan.echecs.join(" ; ")}.` };
    await audit(user, owner.parent, owner.id, "UPDATE", `Bons de commande générés pour le poste « ${item.label} » d'après les lignes validées, aperçu validé par le demandeur : ${bilan.bcs.map((b) => `${b.reference}${b.regenere ? ` (révisé v${b.version})` : ""}`).join(", ")}.`);
    revalidate(owner.parent, owner.id);
    revalidatePath(CHEMIN_BC_A_SIGNER);
    if (marche && !marche.sousLeSeuil) revalidatePath("/centre-ad-pro");
    // « Sous le seuil… » UNE fois (recette 01/12/2026) : la réserve du BC émis le dit déjà, la marche ne le répète pas.
    const suite = suiteDeLaMarcheDuBC(marche, bilan.bcs.map((b) => b.reserve));
    return { ok: true, id, message: `${phraseBilanGeneration(bilan)}${suite}` };
  });
}

// ═══════════════ LE BC DU DEVIS VALIDÉ : GÉNÉRÉ, MODIFIÉ DANS L'APPLICATION, VALIDÉ PAR LE DÉPOSANT (Direction, 11/2026) ═══════════════
//
// « Quand un devis est validé, son BC est généré et montré à la personne qui l'a ajouté ; elle le modifie UNIQUEMENT dans
// la plateforme — chaque modification enregistrée, le Super Admin voit ce qui a changé — puis le valide : il part à la page
// Bons de commande, où son responsable le télécharge en PDF, le signe et dépose la version signée, qui entre alors dans
// Legal. » Le BC à vérifier est l'APERÇU du composeur (aucun numéro avant la validation) ; la validation est « Valider et
// envoyer » (`traiterLeBCDuPoste`), réservée au déposant du devis (`peutModifierLeBcDuPoste`) ; l'historique est
// `BcBrouillonVersion`.

/** Un poste prêt pour son brouillon : ce que `traiterLeBCDuPoste` lit, sans la garde « éditer » (valider le devis suffit). */
type PosteDuBrouillon = { item: { id: string; label: string; kind: AdProItemKind; supplier: string | null; voie?: "AGENCE" | "DIRECT" | null }; owner: { parent: AdProParent; id: string } };

/** La personne qui a AJOUTÉ ce devis au poste — celle qui vérifie, modifie et valide son BC. */
async function deposantDuDevis(itemId: string, pieceId: string): Promise<{ id: string; name: string } | null> {
  const lien = await prisma.adProItemPiece.findUnique({ where: { itemId_legalDocumentId: { itemId, legalDocumentId: pieceId } }, select: { createdById: true } });
  if (!lien?.createdById) return null;
  return prisma.user.findUnique({ where: { id: lien.createdById }, select: { id: true, name: true } });
}

/**
 * GÉNÉRER LES BC À VÉRIFIER DU POSTE — appelé après la validation des lignes (et par « Préparer le BC »). Chaque devis qui a des
 * lignes validées et pas de BC reçoit son brouillon (l'aperçu du composeur, sans numéro), et son déposant est prévenu ; un devis
 * qui n'a plus de ligne validée perd le sien. Rend la phrase à dire, ou `null` quand il n'y avait rien à faire. Ne lève jamais.
 */
async function preparerLesBrouillons(user: Awaited<ReturnType<typeof requireUser>>, p: PosteDuBrouillon, info: { ref: string }): Promise<string | null> {
  const id = p.item.id;
  // LA PORTE DU DG SUR LE TOTAL (27/10/2026) : au-dessus du seuil et sans sa validation, rien ne s'engage — pas même un BC à vérifier.
  const porteDg = await refusPorteDgDuPoste(p.item, p.owner.parent, p.owner.id);
  if (porteDg) return `Bon de commande non généré : ${porteDg}`;
  return enSerie(filePoste(id), async (): Promise<string | null> => {
    const poste = await prisma.adProItem.findUnique({
      where: { id },
      select: { status: true, orderStage: true, expenseOrderId: true, amountGranted: true, budgetCategoryId: true },
    });
    if (!poste) return null;
    const tous = ((await devisDesPostes([id])).get(id) ?? []).filter((d) => !d.annule);
    // UN DEVIS SANS LIGNE VALIDÉE NE GARDE PAS SON BROUILLON : il disparaît, et l'historique le dit.
    for (const d of tous.filter((x) => x.brouillon && x.etat === "AUCUNE_LIGNE")) {
      await prisma.adProDevis.updateMany({ where: { legalDocumentId: d.pieceId }, data: { bcBrouillon: Prisma.DbNull } });
      await inscrireVersionBrouillon({ itemId: id, pieceId: d.pieceId, geste: "RETIRE", auteur: user, changements: [] });
    }
    const aFaire = tous.filter((d) => d.etat === "A_GENERER" && !d.brouillon);
    if (aFaire.length === 0) return null;
    const montantAccorde = poste.amountGranted != null ? toNumber(poste.amountGranted) : null;
    const ouverte = (await demandesBCDesPostes([id])).get(id);
    const refus = refusGenerationBC({
      status: poste.status, amountGranted: montantAccorde, budgetCategoryId: poste.budgetCategoryId, orderStage: poste.orderStage,
      expenseOrderId: poste.expenseOrderId, demandeChez: ouverte?.assistante, demandeOuverte: Boolean(ouverte),
    });
    if (refus) return `Bon de commande non généré : ${refus}`;
    const posteGen: PosteAGenerer = { item: { id, label: p.item.label, kind: p.item.kind, supplier: p.item.supplier, amountGranted: montantAccorde }, ref: info.ref, societe: "" };
    const depasse = refusPlafondDuPoste(posteGen, tous, montantAccorde);
    if (depasse) return `Bon de commande non généré : ${depasse}`;

    const prets: string[] = [];
    for (const d of aFaire) {
      const nom = d.reference ?? d.titre;
      const b = brouillonNeuf({ itemId: id, par: user.id, parNom: user.name ?? null });
      const r = await prisma.adProDevis.updateMany({ where: { legalDocumentId: d.pieceId, bcBrouillon: { equals: Prisma.DbNull } }, data: { bcBrouillon: b as unknown as Prisma.InputJsonValue } });
      if (r.count === 0) continue;
      await inscrireVersionBrouillon({ itemId: id, pieceId: d.pieceId, geste: "CREE", auteur: user, changements: [] });
      prets.push(nom);
      // UN POSTE « AGENCE » (23/11/2026) : c'est l'assistante qui le prospecte qui finalise son BC — prévenue UNE fois, sur SA
      // page (« Prospection d'agences »), jamais vers la fiche de la demande qu'elle n'ouvre pas. « À vérifier » au déposant
      // doublait « À finaliser ».
      const assistante = p.item.voie === "AGENCE"
        ? (await prisma.adProExecutionPoste.findUnique({ where: { itemId: id }, select: { assistanteId: true } }))?.assistanteId ?? null
        : null;
      if (assistante) {
        if (assistante !== user.id) {
          await notifyUser({
            userId: assistante, type: "ASSIGNMENT", title: "Bon de commande à finaliser", link: lienPosteAssistante(id),
            body: `${info.ref} — « ${p.item.label} » : agence retenue ${d.fournisseur ?? nom}. Finalisez le BC puis soumettez-le à la Direction Marketing.`,
          }).catch(sansBloquer("ad-pro.preparerLesBrouillons.notifyUser.assistante"));
        }
        continue;
      }
      // LE DÉPOSANT est prévenu : c'est lui qui vérifie, modifie et valide.
      const deposant = await deposantDuDevis(id, d.pieceId);
      if (deposant && deposant.id !== user.id) {
        const n = notificationBcAVerifier({ devis: nom, fournisseur: d.fournisseur, poste: p.item.label, ref: info.ref });
        await notifyUser({ userId: deposant.id, type: "GENERIC", ...n, link: lienPosteAdPro(p.owner.parent, p.owner.id, id) }).catch(sansBloquer("ad-pro.preparerLesBrouillons.notifyUser"));
      }
    }
    if (prets.length === 0) return null;
    await audit(user, p.owner.parent, p.owner.id, "UPDATE", `Bon de commande généré pour le poste « ${p.item.label} » (devis ${prets.join(", ")}) — à vérifier et valider par le déposant du devis ; aucun numéro attribué.`);
    return `Bon de commande généré pour ${prets.length > 1 ? `les devis ${prets.join(", ")}` : `le devis ${prets[0]}`} : la personne qui l'a ajouté le vérifie, le modifie au besoin dans la plateforme, puis le valide.`;
  });
}

/** « PRÉPARER LE BC » — le même geste que la validation déclenche, rejoué à la main (un refus levé depuis, une panne). */
export async function preparerBrouillonPoste(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const id = fdStr(formData, "id");
  if (!id) return { ok: false, error: "Poste non précisé." };
  const found = await loadItem(id, user);
  if (!found) return { ok: false, error: "Poste introuvable." };
  if (found.historique) return { ok: false, error: REFUS_HISTORIQUE };
  const { item, owner } = found;
  if (!peutTraiterLesDevis(user, owner)) return { ok: false, error: "Non autorisé." };
  const info = await PARENTS[owner.parent].load(owner.id);
  if (!info) return { ok: false, error: "Opération introuvable." };
  const fermee = refusDemandeFermee(info);
  if (fermee) return { ok: false, error: fermee };
  const phrase = await preparerLesBrouillons(user, { item, owner }, info);
  revalidate(owner.parent, owner.id);
  if (!phrase) return { ok: true, id, message: "Chaque devis validé a déjà son bon de commande à vérifier." };
  return phrase.startsWith("Bon de commande non généré") ? { ok: false, error: phrase } : { ok: true, id, message: phrase };
}

/** Une version de l'historique du BC, telle que le Super Admin la lit. */
export interface VersionBrouillonBc {
  numero: number;
  geste: GesteBrouillon;
  auteur: string | null;
  le: string;
  changements: ChangementBrouillon[];
}

/**
 * L'HISTORIQUE DES MODIFICATIONS DU BC D'UN DEVIS DE POSTE — « le Super Admin voit ce qui a changé ». Lecture réservée au
 * Super Admin : qui a créé, modifié, retiré, validé, et chaque champ avant → après.
 */
export async function historiqueBrouillonBcPoste(formData: FormData): Promise<{ ok: true; versions: VersionBrouillonBc[] } | { ok: false; error: string }> {
  const user = await requireUser();
  if (user.role !== "SUPER_ADMIN" && user.secondaryRole !== "SUPER_ADMIN") return { ok: false, error: "L'historique des modifications du bon de commande est lu par le Super Admin." };
  const id = fdStr(formData, "id");
  const pieceId = fdStr(formData, "pieceId");
  if (!id || !pieceId) return { ok: false, error: "Poste ou devis non précisé." };
  const lignes = await prisma.bcBrouillonVersion.findMany({ where: { itemId: id, devisLegalDocumentId: pieceId }, orderBy: { numero: "asc" } });
  return {
    ok: true,
    versions: lignes.map((v) => ({
      numero: v.numero, geste: v.geste as GesteBrouillon, auteur: v.auteurNom, le: v.createdAt.toISOString(), changements: changementsLus(v.changements),
    })),
  };
}

// ═══════════════ L'APERÇU DU BC — relu, corrigé, régénéré par le demandeur avant d'être validé ═══════════════

/**
 * LA SOCIÉTÉ QUI COMMANDE N'EST PAS CONNUE — la demande n'en nomme aucune, et son demandeur n'a pas de fiche salarié qui la dise
 * (un compte hors de l'annuaire RH : le Super Admin, un prestataire). Ce n'est plus une impasse (recette 24/11/2026) : la personne
 * qui prépare le BC la choisit dans l'aperçu (`choisirSocieteDuBcPoste`).
 */
const SOCIETE_A_CHOISIR = "La société qui commande n'est pas connue : la demande n'en nomme aucune, et son demandeur n'a pas de fiche salarié dans l'annuaire RH. Choisissez-la ci-dessous — elle sera inscrite sur la demande et portée par tous ses bons de commande.";

/** La société qui commande pour cette demande — `null` : à choisir (`SOCIETE_A_CHOISIR`). */
const societeDeLaDemande = async (info: { companyId?: string | null; requesterId?: string | null }, user: SessionUser) =>
  info.companyId ?? (await moneyEntityOf(info.requesterId ?? user.id));

/**
 * Le devis, son brouillon et le poste, lus sous la file du devis — ce que l'aperçu, sa correction et son retrait partagent.
 * `exigerSociete` à `false` : le RETRAIT de l'aperçu ne compose rien, il ne bute pas sur une société inconnue.
 */
async function brouillonDuDevis(user: SessionUser, formData: FormData, ecriture: boolean, exigerSociete = true) {
  const cadre = await cadreDesLignes(user, formData);
  if ("error" in cadre) return { error: cadre.error } as const;
  const { id, pieceId, item, owner, info } = cadre;
  if (ecriture) {
    const deposant = await deposantDuDevis(id, pieceId);
    if (!peutModifierLeBcDuPoste({ userId: user.id, role: user.role, secondaryRole: user.secondaryRole, deposeParId: deposant?.id })) return { error: REFUS_MODIFICATION_BC_POSTE } as const;
  }
  const devis = await devisDuPoste(id, pieceId);
  if (!devis) return { error: "Ce devis n'est plus rattaché à ce poste : rechargez la fiche." } as const;
  if (!devis.brouillon) return { error: "Il n'y a pas d'aperçu de bon de commande pour ce devis : générez-le d'abord (« Générer le bon de commande »)." } as const;
  const societe = await societeDeLaDemande(info, user);
  if (!societe && exigerSociete) return { error: SOCIETE_A_CHOISIR, societeAChoisir: true } as const;
  const poste = { item: { id, label: item.label, kind: item.kind, supplier: item.supplier, amountGranted: item.amountGranted != null ? toNumber(item.amountGranted) : null }, ref: info.ref, societe: societe ?? "" };
  return { id, pieceId, item, owner, info, devis, brouillon: devis.brouillon as BrouillonBc, poste } as const;
}

export type ApercuBcPoste =
  | (ApercuDuBC & {
    /** La papeterie de la société qui commande (et celle commune au groupe) : le papier en-tête se choisit dans l'aperçu. */
    papeterie: { id: string; name: string; companyId: string | null; companyLabel: string | null }[];
    /** Le nom de la société qui commande, telle que le composeur l'affiche. */
    societeNom: string;
  })
  /** `societes` : la société qui commande est à choisir — les sociétés actives du groupe, à proposer. */
  | { ok: false; error: string; societes?: { id: string; label: string }[] };

/**
 * CHOISIR LA SOCIÉTÉ QUI COMMANDE (recette 24/11/2026) — quand ni la demande ni la fiche salarié de son demandeur ne la disent.
 * Elle s'inscrit UNE fois sur la DEMANDE (tous ses bons de commande la portent, et ses vues cloisonnées la rangent), et seulement
 * si la demande n'en a pas : une société déjà posée ne se change pas d'ici. Même porte que la correction de l'aperçu : la
 * personne qui a ajouté le devis (ou le Super Admin).
 */
export async function choisirSocieteDuBcPoste(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const cadre = await cadreDesLignes(user, formData);
  if ("error" in cadre) return { ok: false, error: cadre.error ?? "Le devis du poste n'a pas pu être lu : rien n'a été modifié." };
  const { id, pieceId, item, owner, info } = cadre;
  const deposant = await deposantDuDevis(id, pieceId);
  if (!peutModifierLeBcDuPoste({ userId: user.id, role: user.role, secondaryRole: user.secondaryRole, deposeParId: deposant?.id })) return { ok: false, error: REFUS_MODIFICATION_BC_POSTE };
  const companyId = fdStr(formData, "companyId");
  if (!companyId) return { ok: false, error: "Choisissez la société qui commande." };
  const societe = (await getCompanies()).find((c) => c.id === companyId);
  if (!societe) return { ok: false, error: "Cette société n'existe pas ou n'est plus active : choisissez-en une autre." };
  if (info.companyId) {
    return info.companyId === companyId
      ? { ok: true, id, message: "Cette société est déjà celle de la demande." }
      : { ok: false, error: "La demande nomme déjà sa société : elle ne se change pas depuis le bon de commande. Rechargez la fiche." };
  }
  const where = { id: owner.id, companyId: null };
  const data = { companyId };
  const posee = owner.parent === "SPONSORING" ? await prisma.sponsoringRequest.updateMany({ where, data })
    : owner.parent === "CONGRESS_NATIONAL" ? await prisma.congressNational.updateMany({ where, data })
    : owner.parent === "CONGRESS_INTERNATIONAL" ? await prisma.congressInternational.updateMany({ where, data })
    : owner.parent === "EVENT" ? await prisma.event.updateMany({ where, data })
    : await prisma.adProOtherRequest.updateMany({ where, data });
  if (posee.count === 0) return { ok: false, error: "La demande a reçu une société entre-temps : rechargez la fiche." };
  const nom = societe.shortName ?? societe.name;
  await audit(user, owner.parent, owner.id, "UPDATE", `Société qui commande choisie depuis le bon de commande du poste « ${item.label} » : ${nom} (la demande n'en nommait aucune, et son demandeur n'a pas de fiche salarié).`);
  revalidate(owner.parent, owner.id);
  return { ok: true, id, message: `${nom} est la société qui commande : elle est inscrite sur la demande et portée par ses bons de commande.` };
}

/**
 * L'APERÇU DU BC — le PDF tel qu'il sera imprimé, rendu à blanc, avec le numéro « À attribuer à la validation » : aucun numéro
 * consommé ; et le COMPOSEUR PRÉ-REMPLI de ce que le BC portera (devis + corrections). Lisible par qui voit les devis du poste
 * (le demandeur, qui arbitre).
 */
export async function apercuBcPoste(formData: FormData): Promise<ApercuBcPoste> {
  if (!fdStr(formData, "id") || !fdStr(formData, "pieceId")) return { ok: false, error: "Poste ou devis non précisé." };
  const user = await requireUser();
  const lu = await brouillonDuDevis(user, formData, false);
  if ("error" in lu) {
    if ("societeAChoisir" in lu) {
      return { ok: false, error: lu.error ?? SOCIETE_A_CHOISIR, societes: (await getCompanies()).map((c) => ({ id: c.id, label: c.shortName ?? c.name })) };
    }
    return { ok: false, error: lu.error ?? "Le devis du poste n'a pas pu être lu : rien n'a été modifié." };
  }
  const r = await apercuDuBC(user, lu.poste, lu.devis, lu.brouillon);
  if (!r.ok) return r;
  return { ...r, papeterie: await papeterieDeLaSociete(r.societeId), societeNom: r.ecran.societe.nom };
}

/** La saisie du composeur, posée sur le brouillon EN MÉMOIRE — rien n'est écrit (aperçu des totaux, aperçu avant impression). */
async function brouillonDeLaSaisie(formData: FormData) {
  const user = await requireUser();
  const lu = await brouillonDuDevis(user, formData, false);
  if ("error" in lu) return { ok: false as const, error: lu.error ?? "Le devis du poste n'a pas pu être lu : rien n'a été modifié." };
  const saisie = lireModificationsDuBc(formData);
  const refus = refusDeLaSaisie(saisie);
  if (refus) return { ok: false as const, error: refus };
  const brouillon = brouillonCorrige(lu.brouillon, saisie, { lignesDuDevis: lignesDuBCDuDevis(lu.devis, lu.id), par: user.id });
  return { ok: true as const, user, lu, brouillon };
}

/** LES TOTAUX DE L'APERÇU, à mesure que le demandeur corrige — la même composition que l'émission, à blanc (rien n'est écrit). */
export async function previsualiserApercuBcPoste(formData: FormData): Promise<ApercuPiece | { ok: false; error: string }> {
  if (!fdStr(formData, "id") || !fdStr(formData, "pieceId")) return { ok: false, error: "Poste ou devis non précisé." };
  const s = await brouillonDeLaSaisie(formData);
  if (!s.ok) return s;
  const c = await composerApercuDuBC(s.user, s.lu.poste, s.lu.devis, s.brouillon);
  if (!c.ok) return c;
  return apercuPourEcran(c.r, Boolean(s.lu.devis.bc));
}

/** L'APERÇU AVANT IMPRESSION du brouillon corrigé — le PDF, numéro « À attribuer à la validation », sans rien écrire. */
export async function imprimerApercuBcPoste(formData: FormData): Promise<{ ok: true; pdfBase64: string; pages: number; numeroProchain: string } | { ok: false; error: string }> {
  if (!fdStr(formData, "id") || !fdStr(formData, "pieceId")) return { ok: false, error: "Poste ou devis non précisé." };
  const s = await brouillonDeLaSaisie(formData);
  if (!s.ok) return s;
  const c = await composerApercuDuBC(s.user, s.lu.poste, s.lu.devis, s.brouillon, { avecPdf: true });
  if (!c.ok) return c;
  if (c.r.bloquants.length > 0) return { ok: false, error: `L'aperçu n'est pas possible : ${c.r.bloquants.slice(0, 3).join(" ; ")}` };
  if (!c.r.pdf) return { ok: false, error: c.r.pdfErreur ?? "Le rendu de l'aperçu n'a pas pu être produit." };
  return { ok: true, pdfBase64: c.r.pdf.octets.toString("base64"), pages: c.r.pdf.pages, numeroProchain: s.lu.devis.bc ? c.r.numeroProchain : "à attribuer à la validation" };
}

/**
 * CORRIGER L'APERÇU — « chaque détail peut être modifié dans le BC » (Direction, 14/10/2026) : le composeur envoie TOUT ce que la
 * révision d'un BC émis porte — fournisseur complet, lignes (désignation, unité, détails, section, quantité, PU, remise, TVA),
 * date, objet, devis amont et sa date, mode et conditions de paiement, TVA par défaut, remise globale, taxes, livraison (lieu,
 * date, délai), contact, notes, papier en-tête, coordonnées imprimées de l'émetteur, signataire, mentions — et TOUT est gardé sur
 * le brouillon. Rien n'est numéroté : on relit l'aperçu autant de fois qu'il le faut.
 *
 * Gardes : la saisie se lit (lignes nommées), le brouillon n'est pas périmé (les lignes validées du devis n'ont pas bougé depuis),
 * et le PLAFOND DE L'ACCORDÉ est celui de la génération, en TTC (audit M-03).
 */
export async function modifierApercuBcPoste(formData: FormData): Promise<ActionResult> {
  if (!fdStr(formData, "id") || !fdStr(formData, "pieceId")) return { ok: false, error: "Poste ou devis non précisé." };
  return ecrireApercuBcPoste(formData);
}

async function ecrireApercuBcPoste(formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const lu = await brouillonDuDevis(user, formData, true);
  if ("error" in lu) return { ok: false, error: lu.error ?? "Le devis du poste n'a pas pu être lu : rien n'a été modifié." };
  const { id, pieceId, item, owner, devis, brouillon, poste } = lu;
  if (devis.brouillon?.perime) return { ok: false, error: "Les lignes validées du devis ont changé depuis vos corrections : retirez cet aperçu et générez-le de nouveau." };
  const saisie = lireModificationsDuBc(formData);
  const refus = refusDeLaSaisie(saisie);
  if (refus) return { ok: false, error: refus };
  // Le numéro PROPOSÉ ne se fige pas dans le brouillon : seul un numéro modifié y est gardé.
  const numero = formData.has("numeroChoisi") ? saisieEffective(fdStr(formData, "numeroChoisi"), fdStr(formData, "numeroSuggere")) : undefined;
  const apres: BrouillonBc = {
    ...brouillonCorrige(brouillon, saisie, { lignesDuDevis: lignesDuBCDuDevis(devis, id), par: user.id }),
    ...(numero !== undefined ? { numeroChoisi: numero } : {}),
  };
  return chez(id, pieceId, async () => {
    const tous = ((await devisDesPostes([id])).get(id) ?? []).filter((d) => !d.annule);
    const depasse = refusPlafondDuPoste(poste, tous, poste.item.amountGranted, { brouillon: { pieceId, brouillon: apres } });
    if (depasse) return { ok: false, error: depasse };
    const r = await prisma.adProDevis.updateMany({ where: { legalDocumentId: pieceId }, data: { bcBrouillon: apres as unknown as Prisma.InputJsonValue } });
    if (r.count === 0) return { ok: false, error: "Ce devis n'a plus d'aperçu : rechargez la fiche." };
    // TOUTE MODIFICATION EST ENREGISTRÉE (Direction, 11/2026) : ce qui a changé, champ par champ — le Super Admin le lit.
    const changements = changementsDuBrouillon(brouillon, apres, lignesDuBCDuDevis(devis, id));
    if (changements.length > 0) await inscrireVersionBrouillon({ itemId: id, pieceId, geste: "MODIFIE", auteur: user, changements });
    await audit(user, owner.parent, owner.id, "UPDATE", `Aperçu du bon de commande du poste « ${item.label} » corrigé (devis « ${devis.reference ?? devis.titre} ») — aucun numéro attribué.`);
    revalidate(owner.parent, owner.id);
    // LE GESTE SUIVANT DÉPEND DU CIRCUIT (recette 01/12/2026) : sur un poste « agence », c'est « Soumettre à la Direction
    // Marketing », sur la carte — l'aperçu n'y a pas de bouton de validation.
    const soumis = item.voie === "AGENCE"
      ? Boolean((await prisma.adProExecutionPoste.findUnique({ where: { itemId: id }, select: { bcSoumisAt: true } }))?.bcSoumisAt)
      : false;
    return { ok: true, id, message: phraseBrouillonBcEnregistre({ voie: item.voie, soumis }) };
  });
}

/** RETIRER L'APERÇU — le brouillon disparaît ; aucun numéro n'avait été attribué, la série reste continue. */
export async function annulerApercuBcPoste(formData: FormData): Promise<ActionResult> {
  if (!fdStr(formData, "id") || !fdStr(formData, "pieceId")) return { ok: false, error: "Poste ou devis non précisé." };
  const user = await requireUser();
  const lu = await brouillonDuDevis(user, formData, true, false);
  if ("error" in lu) return { ok: false, error: lu.error ?? "Le devis du poste n'a pas pu être lu : rien n'a été modifié." };
  const { id, pieceId, item, owner, devis } = lu;
  return chez(id, pieceId, async () => {
    await prisma.adProDevis.updateMany({ where: { legalDocumentId: pieceId }, data: { bcBrouillon: Prisma.DbNull } });
    await inscrireVersionBrouillon({ itemId: id, pieceId, geste: "RETIRE", auteur: user, changements: [] });
    await audit(user, owner.parent, owner.id, "UPDATE", `Aperçu du bon de commande du poste « ${item.label} » retiré (devis « ${devis.reference ?? devis.titre} ») — aucun numéro n'avait été attribué.`);
    revalidate(owner.parent, owner.id);
    return { ok: true, id, message: "Aperçu retiré : aucun numéro de bon de commande n'a été consommé." };
  });
}
