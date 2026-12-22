"use server";

import { Prisma } from "@prisma/client";
import { requireUser, type CurrentUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { actionReversible } from "@/lib/effets/reversible";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { lireSaisieDuComposeur, refusDeLaSaisie } from "@/lib/bons-de-commande/saisie-composeur";
import { saisieEffective } from "@/lib/references/registre";
import { papeterieDeLaSociete } from "@/lib/queries/letterheads";
import { valeursDeLaSpec, type ValeursComposables } from "@/lib/legal/piece-emise";
import { apercuPourEcran, type ApercuPiece } from "@/platform/ia/artifact/factory";
import { montantLisible } from "./domaine/prise-en-charge/fiches";
import { refusCorrectionsDeMontant, surchargesDeLaSaisie } from "./domaine/prise-en-charge/bc-brouillon";
import { revalidate, audit, loadRequest } from "./infra/prise-en-charge/actions-commun";
import { lireEntite, scopeDe } from "./infra/prise-en-charge/tableau";
import {
  brouillonsDeLaPec, chargerBrouillonPec, composerApercuBrouillonPec, confirmerBrouillonPec, correctionsEnJson, dansLaFileDeLaPec, pecClose, relirePostesDuBrouillon, totalDe,
  REFUS_PEC_CLOSE,
  type BrouillonPec, type ContenuDuBrouillon,
} from "./infra/prise-en-charge/bc-pec-brouillon";
import { pilotePriseEnCharge } from "./infra/requetes/achats-pec";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BROUILLON DU BC D'UNE PRISE EN CHARGE, À L'ÉCRAN (recette du 20/12/2026, PN12) — « Préparer le BC » (le tableau) et
 * « Lancer les achats » (le circuit d'avant) le créent ; ici, la Direction Marketing le relit (PDF à blanc, « N° À attribuer à
 * la confirmation »), le corrige dans le composeur des pièces (tout sauf les montants, ceux des cases validées), le supprime
 * (rien n'est consommé) ou le CONFIRME — le numéro NNN/DG/AAAA, le Word et le PDF, puis le circuit d'avant (BC retenu,
 * signature de la Direction Marketing, centre Ad & Pro, Finances). Le modèle : l'aperçu du BC d'un poste
 * (`actions-postes-lignes.ts`). Morceau de la clé `care-actions` (`src/lib/actions/parc.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const REFUS_DIRECTION = "Seule la Direction Marketing relit, corrige, supprime et confirme le brouillon du BC d'une prise en charge.";
const REFUS_INTROUVABLE = "Ce brouillon de BC n'existe plus (confirmé ou supprimé entre-temps) : rechargez la page.";

/** Le brouillon du formulaire (`brouillonId`), et la Direction Marketing qui le tient. */
async function brouillonDuFormulaire(formData: FormData): Promise<{ ok: true; user: CurrentUser; b: BrouillonPec } | { ok: false; error: string }> {
  const user = await requireUser();
  const b = await chargerBrouillonPec(fdStr(formData, "brouillonId"));
  if (!b) return { ok: false, error: REFUS_INTROUVABLE };
  if (!(await pilotePriseEnCharge(user, b.scope, b.requestId))) return { ok: false, error: REFUS_DIRECTION };
  return { ok: true, user, b };
}

/**
 * LA SAISIE DU COMPOSEUR → le contenu du brouillon, en mémoire (rien n'est écrit) — ou le refus. Les montants ne bougent pas
 * (lignes : désignation et détails seuls ; ni TVA par défaut, ni remise, ni taxes) ; le numéro choisi au registre se garde.
 */
async function contenuDeLaSaisie(b: BrouillonPec, formData: FormData): Promise<{ ok: true; contenu: ContenuDuBrouillon } | { ok: false; error: string }> {
  const saisie = lireSaisieDuComposeur(formData);
  const refus = refusDeLaSaisie(saisie) ?? refusCorrectionsDeMontant(saisie);
  if (refus) return { ok: false, error: refus };
  const { lignes, ...corrections } = saisie;
  delete corrections.tvaDefaut; delete corrections.remiseGlobale; delete corrections.taxes; delete corrections.numero;
  let surcharges = b.surcharges;
  if (lignes) {
    const s = surchargesDeLaSaisie(lignes, await relirePostesDuBrouillon(b));
    if (!s.ok) return s;
    surcharges = s.surcharges;
  }
  const numeroChoisi = formData.has("numeroChoisi") ? saisieEffective(fdStr(formData, "numeroChoisi"), fdStr(formData, "numeroSuggere")) : b.numeroChoisi;
  return { ok: true, contenu: { corrections: { ...(b.corrections ?? {}), ...corrections }, surcharges, numeroChoisi } };
}

export type ApercuBrouillonBcPec =
  | {
    ok: true;
    brouillonId: string;
    fournisseur: string;
    /** Le bloc fournisseur vient de la fiche d'annuaire de la pièce (adresse, RC, NIF, RIB…). */
    annuaire: boolean;
    cases: number;
    totalDzd: number;
    pdfBase64: string | null;
    pages: number;
    societeId: string;
    societeNom: string;
    papeterie: { id: string; name: string; companyId: string | null; companyLabel: string | null }[];
    valeurs: ValeursComposables;
    ecran: ApercuPiece;
    numeroChoisi: string | null;
    bloquants: string[];
  }
  | { ok: false; error: string };

/** L'APERÇU DU BROUILLON À L'OUVERTURE — le PDF à blanc et le composeur pré-rempli de ce que le BC portera. Rien n'est écrit. */
export async function apercuBrouillonBcPec(formData: FormData): Promise<ApercuBrouillonBcPec> {
  const c = await brouillonDuFormulaire(formData);
  if (!c.ok) return c;
  const a = await composerApercuBrouillonPec(c.user, c.b, null, { avecPdf: true });
  if (!a.ok) return a;
  const { r } = a;
  return {
    ok: true, brouillonId: c.b.id, fournisseur: c.b.fournisseur, annuaire: a.annuaire, cases: a.postes.length, totalDzd: totalDe(a.postes),
    pdfBase64: r.pdf ? r.pdf.octets.toString("base64") : null, pages: r.pdf?.pages ?? 0,
    societeId: r.societe.id, societeNom: r.societe.nom, papeterie: await papeterieDeLaSociete(r.societe.id),
    valeurs: valeursDeLaSpec(r.spec, a.demande.letterheadId ?? r.papierEnTete?.id ?? null), ecran: apercuPourEcran(r, false), numeroChoisi: c.b.numeroChoisi,
    bloquants: r.bloquants.length > 0 ? r.bloquants : (r.pdf ? [] : r.pdfErreur ? [r.pdfErreur] : []),
  };
}

/** LES TOTAUX DE L'APERÇU, à mesure que la Direction Marketing corrige — la composition de l'émission, à blanc. */
export async function previsualiserBrouillonBcPec(formData: FormData): Promise<ApercuPiece | { ok: false; error: string }> {
  const c = await brouillonDuFormulaire(formData);
  if (!c.ok) return c;
  const s = await contenuDeLaSaisie(c.b, formData);
  if (!s.ok) return s;
  const a = await composerApercuBrouillonPec(c.user, c.b, s.contenu);
  return a.ok ? apercuPourEcran(a.r, false) : a;
}

/** L'APERÇU AVANT IMPRESSION de la saisie en cours — le PDF, « N° À attribuer à la confirmation », sans rien écrire. */
export async function imprimerBrouillonBcPec(formData: FormData): Promise<{ ok: true; pdfBase64: string; pages: number; numeroProchain: string } | { ok: false; error: string }> {
  const c = await brouillonDuFormulaire(formData);
  if (!c.ok) return c;
  const s = await contenuDeLaSaisie(c.b, formData);
  if (!s.ok) return s;
  const a = await composerApercuBrouillonPec(c.user, c.b, s.contenu, { avecPdf: true });
  if (!a.ok) return a;
  if (a.r.bloquants.length > 0) return { ok: false, error: `L'aperçu n'est pas possible : ${a.r.bloquants.slice(0, 3).join(" ; ")}` };
  if (!a.r.pdf) return { ok: false, error: a.r.pdfErreur ?? "Le rendu de l'aperçu n'a pas pu être produit." };
  return { ok: true, pdfBase64: a.r.pdf.octets.toString("base64"), pages: a.r.pdf.pages, numeroProchain: "à attribuer à la confirmation" };
}

/** Écrit la saisie sur le brouillon — l'écriture conditionnelle sur sa date : un autre enregistrement entre-temps fait refuser. */
async function ecrireLeBrouillon(user: CurrentUser, b: BrouillonPec, formData: FormData): Promise<ActionResult> {
  const s = await contenuDeLaSaisie(b, formData);
  if (!s.ok) return s;
  const { contenu } = s;
  // porte d'écriture : `brouillonDuFormulaire` — la Direction Marketing qui pilote la prise en charge (`pilotePriseEnCharge`).
  const r = await prisma.carePecBcBrouillon.updateMany({
    where: { id: b.id, updatedAt: b.updatedAt },
    data: {
      corrections: correctionsEnJson(contenu.corrections, contenu.numeroChoisi),
      lignes: Object.keys(contenu.surcharges).length ? (contenu.surcharges as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
      modifieParId: user.id,
    },
  });
  if (r.count === 0) return { ok: false, error: "Ce brouillon vient d'être modifié, confirmé ou supprimé ailleurs : rechargez-le." };
  await audit(user, b.scope, b.requestId, "UPDATE", `Brouillon de BC (${b.fournisseur}) corrigé dans l'aperçu — aucun numéro attribué.`);
  revalidate(b.scope, b.requestId);
  return { ok: true, id: b.id, message: "Brouillon enregistré : relisez l'aperçu, puis « Confirmer le BC » quand il est juste. Aucun numéro n'est encore attribué." };
}

/**
 * CORRIGER LE BROUILLON — le composeur envoie tout ce qu'il montre : fournisseur, date, objet, devis et sa date, paiement,
 * livraison, contact, notes, papier, coordonnées de l'émetteur, signataire, mentions, et la désignation et les détails de chaque
 * ligne. Les montants sont refusés s'ils bougent. Rien n'est numéroté : on relit autant qu'il le faut.
 */
export async function modifierBrouillonBcPec(formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:modifierBrouillonBcPec", "Brouillon de BC de prise en charge corrigé", async () => {
    const c = await brouillonDuFormulaire(formData);
    if (!c.ok) return c;
    // DANS LA FILE DE LA DEMANDE (recette du 20/12/2026) : une confirmation déjà lancée émet d'abord, puis cette écriture
    // trouve le brouillon effacé et le dit — jamais « Brouillon enregistré » pour une correction que le BC n'a pas prise.
    return dansLaFileDeLaPec(c.b.requestId, async () => {
      const req = await loadRequest(c.b.scope, c.b.requestId);
      if (req && pecClose(req)) return { ok: false, error: REFUS_PEC_CLOSE };
      return ecrireLeBrouillon(c.user, c.b, formData);
    });
  });
}

/** SUPPRIMER LE BROUILLON — ses cases redeviennent « à mettre en BC » ; aucun numéro n'avait été attribué, rien n'est consommé. */
export async function supprimerBrouillonBcPec(formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:supprimerBrouillonBcPec", "Brouillon de BC de prise en charge supprimé", async () => {
    const c = await brouillonDuFormulaire(formData);
    if (!c.ok) return c;
    const { user, b } = c;
    // DANS LA FILE DE LA DEMANDE (recette du 20/12/2026) : une confirmation en cours (numéro, Word, PDF déjà émis) va au bout ;
    // la suppression vient après et trouve le brouillon confirmé — aucun numéro consommé puis annulé.
    // porte d'écriture : `brouillonDuFormulaire` — la Direction Marketing qui pilote la prise en charge (`pilotePriseEnCharge`).
    const r = await dansLaFileDeLaPec(b.requestId, () => prisma.carePecBcBrouillon.deleteMany({ where: { id: b.id } }));
    if (r.count === 0) return { ok: false, error: REFUS_INTROUVABLE };
    await audit(user, b.scope, b.requestId, "DELETE", `Brouillon de BC (${b.fournisseur}, ${b.cellIds.length} case(s)) supprimé — aucun numéro n'avait été attribué.`);
    revalidate(b.scope, b.requestId);
    return { ok: true, id: b.id, message: `Brouillon supprimé : aucun numéro de BC n'a été consommé, ${b.cellIds.length > 1 ? "ses cases redeviennent" : "sa case redevient"} « à mettre en BC ».` };
  });
}

/**
 * CONFIRMER LE BC — envoyé depuis le composeur, ce qu'il montre est d'abord écrit sur le brouillon (mêmes gardes que
 * « Enregistrer le brouillon ») ; puis les portes de l'émission, l'empreinte (« brouillon périmé ») et l'émission : le numéro
 * NNN/DG/AAAA, le Word, le PDF — le BC retenu jusqu'à la signature de la Direction Marketing. Le brouillon disparaît.
 */
export async function confirmerBrouillonBcPec(formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:confirmerBrouillonBcPec", "Bon de commande de prise en charge confirmé (BC numéroté)", async () => {
    const c = await brouillonDuFormulaire(formData);
    if (!c.ok) return c;
    const saisie = formData.has("ligneDesignation") || formData.has("tiersNom");
    const { scope, requestId, fournisseur } = c.b;
    // La saisie s'écrit DANS la file de la demande, juste avant l'émission (recette du 20/12/2026).
    const r = await confirmerBrouillonPec(c.user, c.b.id, saisie ? {
      avantEmission: async (lu) => {
        const ecrit = await ecrireLeBrouillon(c.user, lu, formData);
        return ecrit.ok ? null : { ok: false as const, error: ecrit.error ?? "Le brouillon n'a pas pu être enregistré : rechargez-le." };
      },
    } : {});
    revalidate(scope, requestId);
    if (!r.ok) return r;
    return {
      ok: true, id: r.bcId,
      message: `BC n°${r.numero} (${r.reference}) — ${fournisseur}, ${r.lignes} ligne${r.lignes > 1 ? "s" : ""}, ${montantLisible(r.total)}. Signez-le pour l'envoyer au centre Ad & Pro.`,
    };
  });
}

export interface BrouillonBcPecVue { id: string; fournisseur: string; cases: number; totalDzd: number; creeLe: string; origine: "TABLEAU" | "LANCEMENT" }

/** LES BROUILLONS DE BC D'UNE PRISE EN CHARGE — pour la Direction Marketing seulement (les autres n'en voient aucun). */
export async function brouillonsBcPec(formData: FormData): Promise<{ ok: true; brouillons: BrouillonBcPecVue[] } | { ok: false; error: string }> {
  const user = await requireUser();
  const entite = lireEntite(fdStr(formData, "entityType"));
  const requestId = fdStr(formData, "entityId");
  if (!entite || !requestId) return { ok: false, error: "Prise en charge non précisée." };
  const scope = scopeDe(entite);
  if (!(await pilotePriseEnCharge(user, scope, requestId))) return { ok: true, brouillons: [] };
  const bs = await brouillonsDeLaPec(scope, requestId);
  return {
    ok: true,
    brouillons: bs.map((b) => ({
      id: b.id, fournisseur: b.fournisseur, cases: b.cellIds.length, totalDzd: totalDe([...b.montants.values()].map((montant) => ({ montant }))),
      creeLe: b.createdAt.toISOString(), origine: b.origine,
    })),
  };
}
