"use server";

import { revalidatePath } from "next/cache";
import { Prisma, type CareServiceKind } from "@prisma/client";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { toNumber } from "@/lib/utils";
import { notifyUser } from "@/lib/notify";
import { prevenirLeSecretariat } from "@/lib/secretariat/annulation";
import { sansBloquer } from "@/lib/journal";
import { enSerie } from "@/lib/refs";
import { actionReversible } from "@/lib/effets/reversible";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { persistUploadedDocument } from "@/lib/documents";
import { validateAttachments } from "@/lib/attach-files";
import { resolveParties } from "@/lib/queries/company-contacts";
import { deleteFileByKey } from "@/lib/storage";
import { createExpenseOrder } from "@/modules/finances/api";
import { lireTrajet, lireTransport } from "./domaine/voyageurs";
import { montantLisible } from "./domaine/prise-en-charge/fiches";
import { quoteConflicts } from "./domaine/prise-en-charge/regles";
import {
  champsManquants, COLONNES_PEC, kindDeLaColonne, LIBELLE_ETAT_CASE, LIBELLE_TYPE_PIECE, phrasePieceJointe, PIECES_PROFESSIONNEL, regrouperSelection, voieDeLaColonne,
  colonneDuKind,
  type CaseVue, type ColonnePec, type TableauPec, type TypePiece,
} from "./domaine/prise-en-charge/tableau";
import {
  caseEngagee, CLES_CHAMPS_JSON, fondreChampsJson, heureLue, LIBELLE_PAR_DEFAUT, lireChampJson, lireChampsJson, lireRepasCompris, lireRepasDeLaCase,
  type CleChampJson,
} from "./domaine/prise-en-charge/tableau-etats";
import { deposerFichiersSurLaPiece, pieceDuProfessionnel, retirerFichierDeLaPiece } from "./infra/prise-en-charge/pieces-db";
import { type Scope, SPEC, revalidate, audit, loadRequest, scopeOfBeneficiary, nameOf, ecrireAAssistante } from "./infra/prise-en-charge/actions-commun";
import { prevenirLaDirectionMarketing } from "./infra/prise-en-charge/achats";
import { postesDuTableauPourBc } from "./infra/prise-en-charge/bc-pec";
import { creerBrouillonPec, portesDuBcPec } from "./infra/prise-en-charge/bc-pec-brouillon";
import { demandePrevalidee, prendreLesCasesDuDevis, refusEngagementPriseEnCharge, rendreLaReserveDuDevis, REFUS_NON_PREVALIDEE } from "./infra/prise-en-charge/engagement";
import {
  budgetDeLaPec, budgetDuBcOuDuPaiement, JETON_GROUPE, libelleDeLaCategorie, ligneDuGroupe, lireEntite, peutDeposerSurLaPec, prevenirLaDirectionAValider,
  regardSurLaPec, scopeDe, travailleSurLaPec, type EntiteTableau,
} from "./infra/prise-en-charge/tableau";
import { refusCategoriePourLaDemande } from "./infra/categorie-budgetaire-serveur";
import { refusSiPorteDgFermee, signalerPorteDgSiBesoin } from "./infra/porte-dg";
import { chargerTableauPec } from "./infra/requetes/tableau-pec";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * LES GESTES DU TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026) — le contrat (champs, effets) est dans
 * `domaine/prise-en-charge/tableau.ts`, les règles pures dans `tableau-etats.ts`, la lecture dans
 * `infra/requetes/tableau-pec.ts`. Morceau de la clé `care-actions` (`src/lib/actions/parc.ts`).
 *
 *   cocher / modifier une case — quiconque travaille sur la demande (`travailleSurLaPec`, 08/12/2026 : « tout le monde crée, la
 *   Direction Marketing pré-valide ») ; cochée par la Direction Marketing (ou le Super Admin), la case naît validée ; par un
 *   autre, elle attend « Valider les cases cochées » et la Direction est prévenue (un avis tant qu'il n'est pas lu) ;
 *   retirer une case — la Direction Marketing (tant qu'elle n'est pas engagée), chacun la sienne tant qu'elle est à valider ;
 *   valider les cases cochées d'un clic — la Direction Marketing, qui prévient l'assistante ;
 *   joindre une pièce (devis, pro forma, reçu, facture) qui couvre des cases — acceptée d'office si la Direction la joint ;
 *   accepter ou refuser une pièce ; demander les devis ; préparer un BC par agence (billets, hôtel) ; demander le paiement
 *   direct d'une pièce acceptée (tout le reste) ; choisir le budget de la prise en charge — la Direction Marketing (08/12/2026) :
 *   sans lui, ni BC ni paiement.
 *
 * Le REGARD de l'écran est la porte des gestes (`regardSurLaPec`) ; ce que la case permet se lit sur le tableau lui-même
 * (`chargerTableauPec`) — l'écran et l'action disent la même chose.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */

const CLOSES = ["REJECTED", "CANCELLED", "COMPLETED"];
const REFUS_CLOSE = "Cette prise en charge est close (réalisée, refusée ou annulée) : son tableau ne change plus.";
const REFUS_INTROUVABLE = "Prise en charge introuvable.";
const TYPES_PIECE = Object.keys(LIBELLE_TYPE_PIECE) as TypePiece[];
const CATEGORIE_DU_TYPE: Record<TypePiece, "QUOTE" | "INVOICE" | "SUPPORTING_DOC"> = { DEVIS: "QUOTE", PRO_FORMA: "QUOTE", FACTURE: "INVOICE", RECU: "SUPPORTING_DOC" };
const lien = (scope: Scope, requestId: string) => `${SPEC[scope].path}/${requestId}`;
const pluriel = (n: number, s: string) => `${n} ${s}${n > 1 ? "s" : ""}`;
const minuscule = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** La prise en charge d'une saisie (`entityType`, `entityId`) et sa demande. */
async function pecDuFormulaire(formData: FormData) {
  const entite = lireEntite(fdStr(formData, "entityType"));
  const requestId = fdStr(formData, "entityId");
  if (!entite || !requestId) return null;
  const scope = scopeDe(entite);
  const req = await loadRequest(scope, requestId);
  return req ? { entite, scope, requestId, req } : null;
}

/** Une case du tableau, sa ligne et sa prise en charge. */
async function caseEtSaPec(id: string | null) {
  if (!id) return null;
  const cell = await prisma.careCell.findUnique({ where: { id }, select: { id: true, kind: true, serviceKind: true, label: true, beneficiaryId: true, amountDzd: true, amount: true } });
  if (!cell || cell.kind !== "SERVICE") return null;
  const found = await scopeOfBeneficiary(cell.beneficiaryId);
  if (!found) return null;
  const req = await loadRequest(found.scope, found.requestId);
  return req ? { cell, ...found, req, entite: SPEC[found.scope].module as EntiteTableau } : null;
}

/** La case telle que l'écran la voit (son état, ce qu'elle permet) — la même lecture que le tableau. */
async function vueDeLaCase(user: Awaited<ReturnType<typeof requireUser>>, entite: EntiteTableau, requestId: string, cellId: string): Promise<{ t: TableauPec; c: CaseVue } | null> {
  const t = await chargerTableauPec(user, entite, requestId);
  const c = t?.cases.find((x) => x.id === cellId);
  return t && c ? { t, c } : null;
}

/** Une liste d'identifiants (JSON `string[]`) — `null` si illisible. */
function lireIds(brut: string | null): string[] | null {
  if (!brut) return null;
  try {
    const v: unknown = JSON.parse(brut);
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x)) return null;
    return [...new Set(v as string[])];
  } catch { return null; }
}

/** Les cases d'une pièce avec leur montant (JSON `{ id, montantDzd }[]`) ; un montant absent vaut « compris ailleurs » (0). */
function lireCasesChiffrees(brut: string | null): { ok: true; cases: { id: string; montant: number }[] } | { ok: false; error: string } {
  let v: unknown;
  try { v = brut ? JSON.parse(brut) : null; } catch { v = null; }
  if (!Array.isArray(v) || v.length === 0) return { ok: false, error: "Précisez les cases que la pièce couvre, avec le montant de chacune." };
  const vus = new Set<string>();
  const cases: { id: string; montant: number }[] = [];
  for (const x of v as { id?: unknown; montantDzd?: unknown }[]) {
    if (!x || typeof x.id !== "string" || !x.id || vus.has(x.id)) return { ok: false, error: "La liste des cases de la pièce est illisible : rechargez la page." };
    vus.add(x.id);
    const m = x.montantDzd == null || x.montantDzd === "" ? 0 : typeof x.montantDzd === "number" ? x.montantDzd : Number(String(x.montantDzd).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(m) || m < 0) return { ok: false, error: "Un montant de la pièce est illisible (ex. 46000 ou 1250,50)." };
    cases.push({ id: x.id, montant: Math.round(m * 100) / 100 });
  }
  return { ok: true, cases };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dateLue = (v: string | null): Date | null | "illisible" => {
  if (!v) return null;
  if (!DATE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00.000Z`))) return "illisible";
  return new Date(`${v}T00:00:00.000Z`);
};

type DetailLu = { ok: true; data: Prisma.CareCellUncheckedUpdateInput; json: Partial<Record<CleChampJson, string | number | null>> } | { ok: false; error: string };

/**
 * LE DÉTAIL D'UNE CASE, lu de la saisie — tous les champs (`toutes`, une case nouvelle) ou seulement ceux que la saisie porte
 * (une modification : un champ absent ne change pas, un champ vide s'efface). Les repas ne se lisent que dans leur colonne.
 * Les champs exigés de la colonne (`CHAMPS_REQUIS`) se refusent vides ; ce qui n'a pas de colonne à soi part dans `json`
 * (`CareCell.champs`), que l'appelant fond dans les valeurs d'avant.
 */
function lireDetailCase(formData: FormData, colonne: ColonnePec, toutes: boolean): DetailLu {
  // Les champs que `CHAMPS_REQUIS` peut exiger, lus sous leur nom (le contrat des actions les voit ainsi).
  const exigibles: Record<string, { porte: boolean; valeur: string | null }> = {
    libelle: { porte: formData.has("libelle"), valeur: fdStr(formData, "libelle") },
    villeDepart: { porte: formData.has("villeDepart"), valeur: fdStr(formData, "villeDepart") },
    villeArrivee: { porte: formData.has("villeArrivee"), valeur: fdStr(formData, "villeArrivee") },
    dateDebut: { porte: formData.has("dateDebut"), valeur: fdStr(formData, "dateDebut") },
    dateFin: { porte: formData.has("dateFin"), valeur: fdStr(formData, "dateFin") },
    typeVisa: { porte: formData.has("typeVisa"), valeur: fdStr(formData, "typeVisa") },
  };
  const manque = champsManquants(colonne, (nom) => exigibles[nom]?.valeur ?? null, toutes, (nom) => exigibles[nom]?.porte ?? false);
  if (manque) return { ok: false, error: manque };
  const data: Prisma.CareCellUncheckedUpdateInput = {};
  if (toutes || formData.has("libelle")) data.label = fdStr(formData, "libelle")?.slice(0, 200) ?? LIBELLE_PAR_DEFAUT[colonne];
  if (toutes || formData.has("dateDebut")) {
    const d = dateLue(fdStr(formData, "dateDebut"));
    if (d === "illisible") return { ok: false, error: "La date de début est illisible (AAAA-MM-JJ)." };
    data.dateStart = d;
  }
  if (toutes || formData.has("dateFin")) {
    const d = dateLue(fdStr(formData, "dateFin"));
    if (d === "illisible") return { ok: false, error: "La date de fin est illisible (AAAA-MM-JJ)." };
    data.dateEnd = d;
  }
  if (data.dateStart instanceof Date && data.dateEnd instanceof Date && data.dateEnd < data.dateStart) return { ok: false, error: "La date de fin précède la date de début : corrigez l'une des deux." };
  if (colonne === "HOTELLERIE" && data.dateStart instanceof Date && data.dateEnd instanceof Date && data.dateEnd <= data.dateStart) return { ok: false, error: "Le départ doit suivre l'arrivée d'au moins une nuit." };
  if (toutes || formData.has("heureDebut")) {
    const h = heureLue(fdStr(formData, "heureDebut"));
    if (h === "illisible") return { ok: false, error: "L'heure est illisible (HH:MM)." };
    data.timeStart = h;
  }
  if (toutes || formData.has("adresse")) data.address = fdStr(formData, "adresse")?.slice(0, 300) ?? null;
  // Ce qui n'a pas de colonne à soi (`CLES_CHAMPS_JSON`) — chaque champ lu sous son nom.
  const brutsJson: Record<CleChampJson, { porte: boolean; valeur: string | null }> = {
    heureFin: { porte: formData.has("heureFin"), valeur: fdStr(formData, "heureFin") },
    classe: { porte: formData.has("classe"), valeur: fdStr(formData, "classe") },
    preferences: { porte: formData.has("preferences"), valeur: fdStr(formData, "preferences") },
    typeInscription: { porte: formData.has("typeInscription"), valeur: fdStr(formData, "typeInscription") },
    statutParticipant: { porte: formData.has("statutParticipant"), valeur: fdStr(formData, "statutParticipant") },
    nombreJours: { porte: formData.has("nombreJours"), valeur: fdStr(formData, "nombreJours") },
    typeVisa: { porte: formData.has("typeVisa"), valeur: fdStr(formData, "typeVisa") },
    typeDeplacement: { porte: formData.has("typeDeplacement"), valeur: fdStr(formData, "typeDeplacement") },
    detail: { porte: formData.has("detail"), valeur: fdStr(formData, "detail") },
  };
  const json: Partial<Record<CleChampJson, string | number | null>> = {};
  for (const cle of CLES_CHAMPS_JSON) {
    if (!toutes && !brutsJson[cle].porte) continue;
    const r = lireChampJson(cle, brutsJson[cle].valeur);
    if (!r.ok) return r;
    json[cle] = r.valeur;
  }
  if (toutes || formData.has("villeDepart")) data.fromCity = fdStr(formData, "villeDepart")?.slice(0, 120) ?? null;
  if (toutes || formData.has("villeArrivee")) data.toCity = fdStr(formData, "villeArrivee")?.slice(0, 120) ?? null;
  if (toutes || formData.has("transport")) {
    const brut = fdStr(formData, "transport");
    const t = lireTransport(brut);
    if (brut && !t) return { ok: false, error: "Mode de transport inconnu : avion, train, bus ou taxi." };
    data.transport = t;
  }
  if (toutes || formData.has("trajet")) {
    const brut = fdStr(formData, "trajet");
    const t = lireTrajet(brut);
    if (brut && !t) return { ok: false, error: "Trajet inconnu : aller simple, aller-retour ou plusieurs destinations." };
    data.trajet = t;
  }
  if (toutes || formData.has("hotel")) data.hotelName = fdStr(formData, "hotel")?.slice(0, 160) ?? null;
  if (toutes || formData.has("ville")) data.city = fdStr(formData, "ville")?.slice(0, 120) ?? null;
  if (toutes || formData.has("chambre")) data.roomType = fdStr(formData, "chambre")?.slice(0, 80) ?? null;
  if (toutes || formData.has("notes")) data.notes = fdStr(formData, "notes")?.slice(0, 2000) ?? null;
  if (colonne === "HOTELLERIE" && (toutes || formData.has("repasCompris"))) data.repasCompris = lireRepasCompris(fdStr(formData, "repasCompris"));
  if (colonne === "REPAS" && (toutes || formData.has("repas"))) {
    const brut = fdStr(formData, "repas");
    const r = lireRepasDeLaCase(brut);
    if (brut && !r) return { ok: false, error: "Le détail des repas est illisible : rechargez la page." };
    data.repas = r ? (r as unknown as Prisma.InputJsonValue) : Prisma.DbNull;
  }
  return { ok: true, data, json };
}

/** `CareCell.champs` d'une saisie fondue dans celui d'avant — `DbNull` quand plus rien n'y reste. */
const champsAEcrire = (avant: unknown, json: Partial<Record<CleChampJson, string | number | null>>) => {
  const f = fondreChampsJson(lireChampsJson(avant), json);
  return f ? (f as Prisma.InputJsonValue) : Prisma.DbNull;
};

// ───────────────────────────── Les cases ─────────────────────────────

/** Le refus d'un geste du tableau à qui ne travaille pas sur la demande (un simple lecteur). */
const REFUS_LECTURE = "Vous suivez cette prise en charge en lecture : seuls ceux qui travaillent sur la demande (le délégué demandeur, l'assistante de direction, la Direction Marketing…) cochent et complètent ses cases.";

/**
 * COCHER UNE CASE — quiconque travaille sur la demande (08/12/2026) : une case par professionnel et par colonne (plusieurs
 * pour « Activités » et « Autres postes »), sur une ligne proposée ou accordée ; `beneficiaireId` = « GROUPE » ouvre la ligne
 * « Pour le groupe » au premier usage. « Frais de visa » n'existe qu'à l'international. Cochée par la Direction Marketing (ou
 * le Super Admin), la case naît VALIDÉE (« À chiffrer ») ; par un autre, elle attend « Valider les cases cochées » et la
 * Direction Marketing est prévenue — un avis tant qu'il n'est pas lu, pas un par case.
 */
export async function cocherCasePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:cocherCasePec", "Case cochée dans le tableau de la prise en charge", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    const regard = await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId);
    if (!(await travailleSurLaPec(user, d.scope, d.requestId, regard))) return { ok: false, error: REFUS_LECTURE };
    const direction = regard === "DIRECTION";
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const def = COLONNES_PEC.find((c) => c.cle === fdStr(formData, "colonne"));
    if (!def) return { ok: false, error: "Colonne inconnue." };
    if (def.internationaleSeulement && d.scope === "NATIONAL") return { ok: false, error: `La colonne « ${def.libelle} » n'existe qu'à l'international.` };
    const lu = lireDetailCase(formData, def.cle, true);
    if (!lu.ok) return lu;

    const choisi = fdStr(formData, "beneficiaireId");
    if (!choisi) return { ok: false, error: "Choisissez le professionnel (ou « Pour le groupe »)." };
    const beneficiaryId = choisi === JETON_GROUPE ? await ligneDuGroupe(d.scope, d.requestId, user.id) : choisi;
    const ligne = await prisma.careBeneficiary.findFirst({
      where: { id: beneficiaryId, ...(d.scope === "NATIONAL" ? { congressNationalId: d.requestId } : { congressInternationalId: d.requestId }) },
      select: { id: true, status: true, estGroupe: true, doctorId: true, firstName: true, lastName: true },
    });
    if (!ligne) return { ok: false, error: "Ce professionnel n'est pas sur cette prise en charge." };
    if (!ligne.estGroupe && (ligne.status === "REJECTED" || ligne.status === "WITHDRAWN")) return { ok: false, error: "Ce professionnel est refusé ou retiré : on ne lui coche plus de case." };

    const kind = kindDeLaColonne(def.cle);
    const cree = await prisma.$transaction(async (tx) => {
      // UNE CASE PAR COLONNE, MÊME À DEUX CLICS : la ligne se lit sous son verrou.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('pec-case'), hashtext(${beneficiaryId}))`;
      if (!def.plusieursParPersonne) {
        const deja = await tx.careCell.count({ where: { beneficiaryId, kind: "SERVICE", serviceKind: { in: [...def.kinds] }, status: { not: "WAIVED" } } });
        if (deja > 0) return null;
      }
      const dernier = await tx.careCell.findFirst({ where: { beneficiaryId }, orderBy: { position: "desc" }, select: { position: true } });
      return tx.careCell.create({
        data: {
          ...(lu.data as Prisma.CareCellUncheckedCreateInput), champs: champsAEcrire(null, lu.json),
          beneficiaryId, kind: "SERVICE", serviceKind: kind, label: String(lu.data.label ?? LIBELLE_PAR_DEFAUT[def.cle]),
          currency: "DZD", requestedById: user.id, position: (dernier?.position ?? 0) + 1,
          // LA DIRECTION MARKETING PRÉ-VALIDE CE QU'ELLE COCHE : la case naît validée, elle n'attend pas son propre clic.
          ...(direction ? { caseValideeLe: new Date(), caseValideeParId: user.id } : {}),
        },
        select: { id: true, label: true },
      });
    });
    if (!cree) return { ok: false, error: `La case « ${def.libelle} » est déjà cochée pour cette ligne : ouvrez-la pour la compléter.` };
    const nom = ligne.estGroupe ? "Pour le groupe" : await nameOf(ligne);
    await audit(user, d.scope, d.requestId, "CREATE",
      `Tableau — ${nom} : case « ${cree.label} » cochée (${def.libelle})${direction ? ", validée d'office par la Direction Marketing" : ", à valider par la Direction Marketing"}.`);
    if (!direction) {
      await prevenirLaDirectionAValider(d.scope, d.requestId, {
        title: "Cases à valider — prise en charge",
        body: `${d.req.name} : ${user.name} a coché « ${cree.label} » (${nom}). « Valider les cases cochées » dans le tableau.`,
      }, user.id, true);
    } else if (ligne.estGroupe || ligne.status === "APPROVED") {
      // LA DIRECTION COCHE (validée d'office) une case qui part tout de suite au chiffrage : l'assistante déjà sollicitée pour
      // cette prise en charge en est prévenue — c'est elle, la prochaine étape (13/12/2026). Sans sujet, rien.
      await prevenirLAssistanteDUneCase(d.scope, d.requestId, {
        title: "Cases à chiffrer — prise en charge",
        body: `${d.req.name} : la Direction Marketing a coché « ${cree.label} » (${nom}). Joignez le devis dans le tableau de la prise en charge.`,
      }, user.id).catch(sansBloquer("pec-tableau.cocherCasePec.prevenirLAssistanteDUneCase"));
    }
    revalidate(d.scope, d.requestId);
    // Une ligne encore « À décider » : la case validée attend l'acceptation du professionnel (rien ne s'engage avant).
    const enAttente = !ligne.estGroupe && ligne.status === "PROPOSED" ? " Elle attend l'acceptation du professionnel." : "";
    return {
      ok: true, id: cree.id,
      message: direction
        ? `Case « ${def.libelle} » cochée et validée — ${nom}.${enAttente}`
        : `Case « ${def.libelle} » demandée — ${nom} : la Direction Marketing la valide.`,
    };
  });
}

/** COMPLÉTER UNE CASE — son détail (dates, villes, transport, hôtel, repas…) : quiconque travaille sur la demande (le délégué
 *  demandeur, la Direction Marketing, l'assistante de direction, un lecteur qui peut modifier la demande). Une case payée,
 *  refusée ou retirée ne change plus. */
export async function modifierCasePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:modifierCasePec", "Case du tableau de la prise en charge complétée", async () => {
    const user = await requireUser();
    const x = await caseEtSaPec(fdStr(formData, "id"));
    if (!x) return { ok: false, error: "Case introuvable." };
    const regard = await regardSurLaPec(user, x.scope, x.requestId, x.req.requesterId);
    if (!(await travailleSurLaPec(user, x.scope, x.requestId, regard))) return { ok: false, error: REFUS_LECTURE };
    if (CLOSES.includes(x.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const v = await vueDeLaCase(user, x.entite, x.requestId, x.cell.id);
    if (!v) return { ok: false, error: "Case introuvable." };
    if (!v.c.peut.modifier) return { ok: false, error: `Cette case est ${minuscule(LIBELLE_ETAT_CASE[v.c.etat])} : son détail ne change plus.` };
    const lu = lireDetailCase(formData, v.c.colonne, false);
    if (!lu.ok) return lu;
    if (Object.keys(lu.data).length === 0 && Object.keys(lu.json).length === 0) return { ok: false, error: "Rien à enregistrer." };
    const data = { ...lu.data };
    if (Object.keys(lu.json).length > 0) {
      const avant = await prisma.careCell.findUnique({ where: { id: x.cell.id }, select: { champs: true } });
      data.champs = champsAEcrire(avant?.champs ?? null, lu.json);
    }
    await prisma.careCell.update({ where: { id: x.cell.id }, data });
    await audit(user, x.scope, x.requestId, "UPDATE", `Tableau — case « ${x.cell.label} » complétée (${[...Object.keys(lu.data), ...Object.keys(lu.json)].join(", ")}).`);
    revalidate(x.scope, x.requestId);
    return { ok: true, id: x.cell.id, message: "Case enregistrée." };
  });
}

/**
 * JOINDRE LA PIÈCE D'UN PROFESSIONNEL DEPUIS LA FENÊTRE D'UNE CASE (07/12/2026) — le passeport (Billetterie, Frais de visa), la
 * lettre d'invitation (Frais de visa). La pièce est celle du PROFESSIONNEL : la case PIÈCE (`DOCUMENT`) de sa ligne, la même que
 * lisent les pièces de la demande et la fiche voyageur — reprise si elle existe (« Copie du passeport » vaut le passeport), créée
 * sinon ; le fichier la rejoint par le dépôt de toujours (`deposerFichiersSurLaPiece`, même porte « UPLOAD » que
 * `deposerPiecePriseEnCharge`). « Remplacer » (`remplacer` = "1") retire ensuite les fichiers d'avant. Ceux qui complètent une
 * case la joignent : quiconque travaille sur la demande (`travailleSurLaPec`), qui peut aussi déposer sur elle.
 */
export async function joindrePieceProfessionnelPec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:joindrePieceProfessionnelPec", "Pièce d'un professionnel jointe depuis le tableau", async () => {
    const user = await requireUser();
    const beneficiaryId = fdStr(formData, "beneficiaireId");
    const piece = PIECES_PROFESSIONNEL.find((p) => p.cle === fdStr(formData, "piece"));
    if (!beneficiaryId || !piece) return { ok: false, error: "Précisez le professionnel et la pièce (passeport, lettre d'invitation)." };
    const found = await scopeOfBeneficiary(beneficiaryId);
    if (!found) return { ok: false, error: "Ce professionnel n'est pas sur la prise en charge." };
    const req = await loadRequest(found.scope, found.requestId);
    if (!req) return { ok: false, error: REFUS_INTROUVABLE };
    const regard = await regardSurLaPec(user, found.scope, found.requestId, req.requesterId);
    if (!(await travailleSurLaPec(user, found.scope, found.requestId, regard))) {
      return { ok: false, error: "Vous suivez cette prise en charge en lecture : seuls ceux qui travaillent sur la demande joignent les pièces d'un professionnel." };
    }
    if (CLOSES.includes(req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const module = SPEC[found.scope].module;
    if (!(await peutDeposerSurLaPec(user, found.scope, found.requestId))) return { ok: false, error: "Vous n'êtes pas autorisé à déposer une pièce sur cette demande." };
    const ligne = await prisma.careBeneficiary.findUnique({ where: { id: beneficiaryId }, select: { estGroupe: true, status: true } });
    if (!ligne || ligne.estGroupe) return { ok: false, error: "La ligne du groupe n'a pas de pièces : joignez-les sur la ligne du professionnel." };
    if (ligne.status === "REJECTED" || ligne.status === "WITHDRAWN") return { ok: false, error: "Ce professionnel est refusé ou retiré : on ne lui joint plus de pièce." };
    const fichiers = formData.getAll("fichier").filter((f): f is File => f instanceof File && f.size > 0);
    if (fichiers.length === 0) return { ok: false, error: "Aucun fichier sélectionné." };
    // Le lot se contrôle AVANT de créer la case PIÈCE : un fichier refusé ne laisse pas de pièce vide derrière lui.
    const refus = await validateAttachments(fichiers);
    if (refus) return { ok: false, error: refus };

    const cell = await pieceDuProfessionnel(beneficiaryId, piece, user.id);
    if (cell.status === "SETTLED") return { ok: false, error: `« ${cell.label} » est déjà validée : rouvrez son état avant d'en déposer une autre.` };
    if (cell.status === "WAIVED") return { ok: false, error: `« ${cell.label} » est déclarée sans objet : rouvrez son état avant de la déposer.` };
    const cible = { entityType: module, entityId: found.requestId };
    const remplacer = fdStr(formData, "remplacer") === "1";
    const avant = remplacer
      ? (await prisma.document.findMany({ where: { ...cible, OR: [{ stepKey: cell.id }, ...(cell.documentId ? [{ id: cell.documentId }] : [])] }, select: { id: true } })).map((d) => d.id)
      : [];
    const r = await deposerFichiersSurLaPiece(user.id, cell, cible, fichiers);
    if (!r.ok) return { ok: false, error: r.error };
    let retires = 0;
    for (const id of avant) {
      const maintenant = await prisma.careCell.findUnique({ where: { id: cell.id }, select: { id: true, label: true, status: true, documentId: true } });
      if (!maintenant) break;
      const x = await retirerFichierDeLaPiece(maintenant, id, cible);
      if (x.ok) retires += 1;
    }
    await audit(user, found.scope, found.requestId, "UPDATE",
      `${await nameOf(found.beneficiary)} — « ${cell.label} » : ${r.ids.length} fichier(s) joint(s) depuis le tableau${retires ? `, ${retires} fichier(s) d'avant retiré(s)` : ""}.`);
    revalidate(found.scope, found.requestId);
    const manques = r.echecs.length > 0 ? ` Non joint : ${r.echecs.join(" ")}` : "";
    return { ok: true, id: cell.id, message: `${phrasePieceJointe(piece.cle, remplacer && retires > 0)}${manques}` };
  });
}

/**
 * RETIRER UNE CASE — la Direction Marketing (tant qu'elle n'est ni dans un BC, ni émise, ni payée) ; quiconque travaille sur
 * la demande, la sienne, tant qu'elle attend la validation (08/12/2026). Une case qu'une pièce couvre ne s'efface pas : elle
 * passe « retirée » (la trace reste, son montant ne compte plus) ; les autres s'effacent.
 */
export async function retirerCasePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:retirerCasePec", "Case retirée du tableau de la prise en charge", async () => {
    const user = await requireUser();
    const x = await caseEtSaPec(fdStr(formData, "id"));
    if (!x) return { ok: false, error: "Case introuvable." };
    const regard = await regardSurLaPec(user, x.scope, x.requestId, x.req.requesterId);
    if (!(await travailleSurLaPec(user, x.scope, x.requestId, regard))) return { ok: false, error: REFUS_LECTURE };
    if (CLOSES.includes(x.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const v = await vueDeLaCase(user, x.entite, x.requestId, x.cell.id);
    if (!v) return { ok: false, error: "Case introuvable." };
    if (!v.c.peut.retirer) {
      if (v.c.etat === "REFUSEE") return { ok: false, error: "Cette case est déjà refusée ou retirée." };
      if (caseEngagee(v.c.etat)) return { ok: false, error: "Cette case est dans un BC, émise ou payée : elle ne se retire plus — retirez le professionnel (sa ligne de BC est barrée)." };
      if (regard !== "DIRECTION" && v.c.etat !== "A_VALIDER") return { ok: false, error: "Cette case est validée par la Direction Marketing (ou cochée par elle) : demandez-lui de la retirer." };
      if (regard !== "DIRECTION") return { ok: false, error: "Cette case a été demandée par quelqu'un d'autre : seuls son auteur et la Direction Marketing la retirent." };
      return { ok: false, error: "Cette case ne se retire pas." };
    }
    const couverte = (await prisma.careQuoteCell.count({ where: { cellId: x.cell.id, quote: { status: { not: "REJECTED" } } } })) > 0;
    if (couverte) {
      await prisma.$transaction([
        prisma.careCell.update({ where: { id: x.cell.id }, data: { status: "WAIVED", amountDzd: null, amount: null, montantValideDzd: null } }),
        prisma.carePrixHistorique.create({ data: { cellId: x.cell.id, ancienDzd: x.cell.amountDzd, nouveauDzd: null, ancienMontant: x.cell.amount, nouveauMontant: null, devise: "DZD", motif: "Case retirée du tableau", auteurId: user.id } }),
      ]);
    } else {
      await prisma.careCell.delete({ where: { id: x.cell.id } });
    }
    await audit(user, x.scope, x.requestId, couverte ? "UPDATE" : "DELETE", `Tableau — case « ${x.cell.label} » retirée${couverte ? " (une pièce la couvrait : elle reste, barrée)" : ""}.`);
    revalidate(x.scope, x.requestId);
    return { ok: true, message: "Case retirée." };
  });
}

/** Écrire à l'assistante (son sujet pour cette prise en charge) et la prévenir. */
async function solliciterAssistante(
  user: Awaited<ReturnType<typeof requireUser>>, d: NonNullable<Awaited<ReturnType<typeof pecDuFormulaire>>>, titre: string, corps: string, avis: string,
) {
  const sujet = await ecrireAAssistante(d.scope, d.req, user, titre, corps);
  if (!sujet.ok) return sujet;
  // NOMMÉMENT (la responsable du sujet, sinon chaque assistante active) : un avis par rôle vers la fiche serait retiré à
  // l'assistante, qui n'a pas le module — un avis nominatif vers la fiche lui parvient (porte du lien).
  const responsable = await prisma.dossier.findUnique({ where: { id: sujet.id }, select: { assignedToId: true } });
  await prevenirLeSecretariat(responsable?.assignedToId ?? null, {
    type: "VALIDATION_REQUIRED", title: `${titre.replace(/\.$/, "")} — prise en charge`, body: `${d.req.name} : ${avis}`, link: lien(d.scope, d.requestId),
  }, user.id).catch(sansBloquer("pec-tableau.solliciterAssistante.prevenirLeSecretariat", 0));
  return sujet;
}

/**
 * PRÉVENIR L'ASSISTANTE DÉJÀ SOLLICITÉE D'UNE CASE DE PLUS À CHIFFRER (13/12/2026) — la Direction Marketing coche une case
 * (validée d'office) sur une prise en charge dont le sujet d'assistante existe : la prochaine étape de la case est l'assistante
 * (`prochaine-etape.ts`), elle doit le savoir. La responsable du sujet, sinon chaque assistante active (`prevenirLeSecretariat`).
 * Pas de second avis tant que le premier (même titre, même fiche) n'est pas lu — mêmes index que `prevenirLaDirectionAValider`
 * (`[userId, isRead, createdAt]`, sinon `[createdAt]`). Sans sujet, rien : la Direction demande alors les devis.
 */
async function prevenirLAssistanteDUneCase(scope: Scope, requestId: string, avis: { title: string; body: string }, auteurId: string): Promise<void> {
  const link = lien(scope, requestId);
  const demande = scope === "NATIONAL"
    ? await prisma.congressNational.findUnique({ where: { id: requestId }, select: { careReservationDossierId: true } })
    : await prisma.congressInternational.findUnique({ where: { id: requestId }, select: { careReservationDossierId: true } });
  if (!demande?.careReservationDossierId) return;
  const sujet = await prisma.dossier.findUnique({ where: { id: demande.careReservationDossierId }, select: { assignedToId: true } });
  if (!sujet) return;
  const deja = await prisma.notification.count({
    where: { ...(sujet.assignedToId ? { userId: sujet.assignedToId } : { createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) } }), isRead: false, title: avis.title, link },
  });
  if (deja > 0) return;
  await prevenirLeSecretariat(sujet.assignedToId, { type: "VALIDATION_REQUIRED", ...avis, link }, auteurId);
}

/**
 * VALIDER LES CASES COCHÉES (décision 1) — la Direction Marketing, d'un clic : toutes les cases cochées pas encore validées
 * des lignes accordées et de celle du groupe. L'assistante de direction est prévenue (son sujet, et un avis) du nombre de
 * cases à chiffrer.
 */
export async function validerCasesPec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:validerCasesPec", "Cases cochées validées par la Direction Marketing", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    if ((await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId)) !== "DIRECTION") return { ok: false, error: "Seule la Direction Marketing valide les cases cochées." };
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    if (!(await demandePrevalidee(d.scope, d.requestId))) return { ok: false, error: REFUS_NON_PREVALIDEE };
    const parent = d.scope === "NATIONAL" ? { congressNationalId: d.requestId } : { congressInternationalId: d.requestId };
    const maintenant = new Date();
    const n = await prisma.careCell.updateMany({
      where: {
        kind: "SERVICE", status: { not: "WAIVED" }, caseValideeLe: null, valideLe: null,
        beneficiary: { ...parent, OR: [{ status: "APPROVED" }, { estGroupe: true }] },
      },
      data: { caseValideeLe: maintenant, caseValideeParId: user.id },
    });
    if (n.count === 0) return { ok: false, error: "Aucune case cochée n'attend votre validation (les cases d'un professionnel se valident après son acceptation)." };
    await audit(user, d.scope, d.requestId, "UPDATE", `Tableau — ${pluriel(n.count, "case")} cochée${n.count > 1 ? "s" : ""} validée${n.count > 1 ? "s" : ""} par la Direction Marketing.`);
    const sujet = await solliciterAssistante(user, d, "Cases à chiffrer.",
      `${pluriel(n.count, "case")} validée${n.count > 1 ? "s" : ""} par la Direction Marketing — joignez les devis, pro forma ou reçus dans le tableau de la prise en charge : ${lien(d.scope, d.requestId)}`,
      `${pluriel(n.count, "case")} à chiffrer.`);
    revalidate(d.scope, d.requestId);
    revalidatePath("/dossiers");
    return {
      ok: true,
      message: `${pluriel(n.count, "case")} validée${n.count > 1 ? "s" : ""}.${sujet.ok ? ` L'assistante de direction est prévenue (sujet ${sujet.reference}).` : ` ${sujet.error}`}`,
    };
  });
}

// ───────────────────────────── Les pièces ─────────────────────────────

/**
 * JOINDRE UNE PIÈCE (devis, pro forma, reçu, facture) qui couvre des cases, avec le montant de chacune (décision 7). La
 * Direction Marketing (ou le Super Admin) : acceptée d'office — ses cases prennent leur montant (et se valident si elles ne
 * l'étaient pas). L'assistante sollicitée : à accepter, la Direction Marketing est prévenue. Une case déjà couverte par une
 * pièce vivante (à accepter ou acceptée) ne prend pas de seconde pièce : on refuse d'abord la première.
 */
export async function joindrePiecePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:joindrePiecePec", "Pièce jointe au tableau de la prise en charge", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    const regard = await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId);
    if (regard !== "DIRECTION" && regard !== "ASSISTANTE") return { ok: false, error: "Seules la Direction Marketing et l'assistante de direction sollicitée joignent une pièce." };
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const type = fdStr(formData, "type") as TypePiece | null;
    if (!type || !TYPES_PIECE.includes(type)) return { ok: false, error: "Type de pièce inconnu : devis, pro forma, reçu ou facture." };
    // LA FICHE D'ANNUAIRE (recette du 20/12/2026, PN9) : choisie dans le champ, elle est revérifiée — un champ caché n'est pas
    // une autorisation (`resolveParties` : existe encore, dans le périmètre de la personne) ; son nom fait foi.
    const fournisseurId = fdStr(formData, "fournisseurId");
    const fiche = fournisseurId ? await resolveParties(user.id, [fournisseurId]) : null;
    if (fiche && !fiche.ok) return { ok: false, error: "Le fournisseur choisi n'est plus dans l'annuaire, ou pas dans votre périmètre : rechoisissez-le." };
    const fournisseur = (fiche?.ok ? fiche.text : fdStr(formData, "fournisseur"))?.slice(0, 160);
    if (!fournisseur) return { ok: false, error: "Le fournisseur est obligatoire." };
    const lues = lireCasesChiffrees(fdStr(formData, "cases"));
    if (!lues.ok) return lues;
    const fichier = formData.get("fichier");
    if (!(fichier instanceof File) || fichier.size === 0) return { ok: false, error: "Joignez le fichier de la pièce (PDF ou image)." };
    const refusFichier = await validateAttachments([fichier]);
    if (refusFichier) return { ok: false, error: refusFichier };

    // LES CASES, telles que le tableau les voit : de cette demande, chiffrables, sans pièce vivante.
    const t = await chargerTableauPec(user, d.entite, d.requestId);
    if (!t) return { ok: false, error: REFUS_INTROUVABLE };
    const ids = lues.cases.map((c) => c.id);
    const vues = ids.map((id) => t.cases.find((c) => c.id === id));
    if (vues.some((c) => !c)) return { ok: false, error: "Certaines cases n'appartiennent pas à cette prise en charge." };
    const direction = regard === "DIRECTION";
    for (const c of vues as CaseVue[]) {
      if (c.etat === "REFUSEE") return { ok: false, error: `« ${c.libelle} » est refusée ou retirée : elle ne se chiffre plus.` };
      if (c.etat === "A_VALIDER" && !direction) return { ok: false, error: `« ${c.libelle} » n'est pas encore validée par la Direction Marketing : elle se chiffre après sa validation.` };
      if (caseEngagee(c.etat)) return { ok: false, error: `« ${c.libelle} » est déjà dans un BC ou payée : une nouvelle pièce ne la couvre plus.` };
      if (c.etat === "PIECE_A_ACCEPTER" || c.etat === "ACCEPTEE") {
        return { ok: false, error: `« ${c.libelle} » est déjà couverte par une pièce ${c.etat === "ACCEPTEE" ? "acceptée" : "à accepter"}${c.fournisseur ? ` (${c.fournisseur})` : ""} : refusez-la d'abord pour en joindre une autre.` };
      }
    }
    const refusEngagement = await refusEngagementPriseEnCharge(d.scope, d.requestId, ids);
    if (refusEngagement) return { ok: false, error: refusEngagement };
    const total = Math.round(lues.cases.reduce((s, c) => s + c.montant * 100, 0)) / 100;
    if (total <= 0) return { ok: false, error: "Le montant de la pièce est nul : saisissez le montant des cases qu'elle couvre." };

    const depot = await persistUploadedDocument(user.id, { entityType: SPEC[d.scope].module, entityId: d.requestId, category: CATEGORIE_DU_TYPE[type], confidentiality: "INTERNAL", stepKey: null, file: fichier })
      .catch((e) => ({ ok: false as const, error: e instanceof Error ? e.message : "dépôt impossible", documentId: undefined }));
    if (!depot.ok || !depot.documentId) return { ok: false, error: `Le fichier de la pièce n'a pas pu être enregistré (${depot.error ?? "erreur"}) : rien n'est joint, réessayez.` };
    const documentId = depot.documentId;
    const kinds = new Set((vues as CaseVue[]).map((c) => c.kind));
    const serviceKind: CareServiceKind | null = kinds.size === 1 ? [...kinds][0]! : null;
    const maintenant = new Date();
    const libelleType = LIBELLE_TYPE_PIECE[type];

    const piece = await prisma.$transaction(async (tx) => {
      // DEUX PIÈCES SUR LA MÊME CASE, MÊME À LA MÊME SECONDE : les cases se prennent sous verrou, dans un ordre fixe.
      await tx.$queryRaw`SELECT id FROM "CareCell" WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
      if ((await tx.careQuoteCell.count({ where: { cellId: { in: ids }, quote: { status: { not: "REJECTED" } } } })) > 0) return null;
      const q = await tx.careQuote.create({
        data: {
          ...(d.scope === "NATIONAL" ? { congressNationalId: d.requestId } : { congressInternationalId: d.requestId }),
          supplier: fournisseur, fournisseurId: fiche?.ok ? fiche.ids[0] ?? null : null, reference: fdStr(formData, "reference")?.slice(0, 80) ?? null, amountDzd: total, amount: total, currency: "DZD",
          serviceKind, documentId, typePiece: type, accepteeDOffice: direction, createdById: user.id,
          status: direction ? "ACCEPTED" : "PENDING", ...(direction ? { decidedById: user.id, decidedAt: maintenant } : {}),
          cells: { create: ids.map((cellId) => ({ cellId })) },
        },
        select: { id: true },
      });
      const avant = await tx.careCell.findMany({ where: { id: { in: ids } }, select: { id: true, amount: true, amountDzd: true, caseValideeLe: true } });
      for (const c of lues.cases) {
        const a = avant.find((x) => x.id === c.id);
        await tx.careCell.update({
          where: { id: c.id },
          data: {
            amount: c.montant, currency: "DZD", amountDzd: c.montant, chiffragePieceId: documentId, status: direction ? "SETTLED" : "PROVIDED",
            ...(direction ? {
              quoteId: q.id, montantValideDzd: c.montant, valideLe: maintenant, valideParId: user.id, chiffreLe: maintenant, chiffreParId: user.id,
              ...(a?.caseValideeLe ? {} : { caseValideeLe: maintenant, caseValideeParId: user.id }),
            } : {}),
          },
        });
        await tx.carePrixHistorique.create({
          data: { cellId: c.id, ancienDzd: a?.amountDzd ?? null, nouveauDzd: c.montant, ancienMontant: a?.amount ?? null, nouveauMontant: c.montant, devise: "DZD", motif: `Pièce ${direction ? "acceptée d'office" : "à accepter"} — ${libelleType.toLowerCase()} ${fournisseur}`, auteurId: user.id },
        });
      }
      return q;
    }).catch((e) => { console.error("[pec-tableau] pièce non enregistrée", e); return null; });
    if (!piece) {
      const doc = await prisma.document.delete({ where: { id: documentId } }).catch(sansBloquer("pec-tableau.joindrePiecePec.document", null));
      if (doc?.fileKey) await deleteFileByKey(doc.fileKey).catch(sansBloquer("pec-tableau.joindrePiecePec.deleteFileByKey"));
      return { ok: false, error: "Une autre pièce vient d'être jointe sur ces cases (ou l'enregistrement a échoué) : rien n'est joint — rechargez la page." };
    }
    await audit(user, d.scope, d.requestId, "CREATE", `Tableau — pièce jointe : ${libelleType.toLowerCase()} « ${fournisseur} » (${montantLisible(total)}, ${pluriel(ids.length, "case")})${direction ? ", acceptée d'office par la Direction Marketing" : ", à accepter"}.`);
    if (direction) {
      // DES MONTANTS ACCEPTÉS AU-DESSUS DU SEUIL PRÉVIENNENT LE DG tout de suite (comme « Valider » du circuit d'achat).
      await signalerPorteDgSiBesoin(SPEC[d.scope].module, d.requestId);
    } else {
      const pm = d.scope === "NATIONAL"
        ? await prisma.congressNational.findUnique({ where: { id: d.requestId }, select: { productManagerId: true } })
        : await prisma.congressInternational.findUnique({ where: { id: d.requestId }, select: { productManagerId: true } });
      await prevenirLaDirectionMarketing(pm ?? {}, {
        title: "Pièce à accepter — prise en charge", body: `${d.req.name} : ${libelleType.toLowerCase()} ${fournisseur}, ${montantLisible(total)} (${pluriel(ids.length, "case")}).`, link: lien(d.scope, d.requestId),
      }, user.id);
    }
    revalidate(d.scope, d.requestId);
    return {
      ok: true, id: piece.id,
      message: direction
        ? `Pièce acceptée d'office — ${libelleType.toLowerCase()} « ${fournisseur} », ${montantLisible(total)}, ${pluriel(ids.length, "case")}.`
        : `Pièce jointe — ${libelleType.toLowerCase()} « ${fournisseur} », ${montantLisible(total)}, ${pluriel(ids.length, "case")}. La Direction Marketing est prévenue : elle l'accepte ou la refuse.`,
    };
  });
}

/**
 * ACCEPTER OU REFUSER UNE PIÈCE — la Direction Marketing, d'un bloc (comme un devis : `decideCareQuote`). Accepter : ses
 * cases prennent le montant que la pièce leur donne (validé) ; une case déjà couverte par une autre pièce acceptée refuse.
 * Refuser (motif obligatoire) : ses cases redeviennent « à chiffrer » ; une pièce dont une case est dans un BC ou payée ne
 * se refuse plus.
 */
export async function deciderPiecePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:deciderPiecePec", "Pièce du tableau de la prise en charge tranchée", async () => {
    const user = await requireUser();
    const id = fdStr(formData, "id");
    const decision = fdStr(formData, "decision");
    if (!id) return { ok: false, error: "Pièce non précisée." };
    if (decision !== "ACCEPTER" && decision !== "REFUSER") return { ok: false, error: "Décision non précisée : accepter ou refuser." };
    const q = await prisma.careQuote.findUnique({
      where: { id },
      select: {
        id: true, supplier: true, amountDzd: true, status: true, expenseOrderId: true, decidedById: true, decidedAt: true, typePiece: true, createdById: true,
        congressNationalId: true, congressInternationalId: true, cells: { select: { cellId: true } },
      },
    });
    if (!q) return { ok: false, error: "Pièce introuvable." };
    const scope: Scope = q.congressNationalId ? "NATIONAL" : "INTERNATIONAL";
    const requestId = q.congressNationalId ?? q.congressInternationalId;
    const req = requestId ? await loadRequest(scope, requestId) : null;
    if (!requestId || !req) return { ok: false, error: "Pièce orpheline." };
    if ((await regardSurLaPec(user, scope, requestId, req.requesterId)) !== "DIRECTION") return { ok: false, error: "Seule la Direction Marketing accepte ou refuse une pièce." };
    if (CLOSES.includes(req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const libelleType = LIBELLE_TYPE_PIECE[(TYPES_PIECE.includes(q.typePiece as TypePiece) ? q.typePiece : "DEVIS") as TypePiece];
    const cellIds = q.cells.map((c) => c.cellId);
    const maintenant = new Date();

    if (decision === "REFUSER") {
      const motif = fdStr(formData, "motif");
      if (!motif) return { ok: false, error: "Dites pourquoi vous refusez la pièce : le motif est obligatoire (l'assistante le lira)." };
      if (q.status === "REJECTED") return { ok: false, error: "Cette pièce est déjà refusée." };
      if (q.expenseOrderId) return { ok: false, error: "Le paiement de cette pièce est déjà demandé : elle ne se refuse plus." };
      const engagees = await prisma.careCell.count({ where: { id: { in: cellIds }, OR: [{ expenseOrderId: { not: null } }, { lignesBc: { some: { statut: { in: ["ACTIVE", "ACHETEE"] } } } }] } });
      if (engagees > 0) return { ok: false, error: "Des cases de cette pièce sont déjà dans un BC ou payées : elle ne se refuse plus — retirez le professionnel (sa ligne de BC est barrée)." };
      const avant = await prisma.careCell.findMany({ where: { id: { in: cellIds }, status: { not: "WAIVED" } }, select: { id: true, amount: true, amountDzd: true } });
      const fait = await prisma.$transaction(async (tx) => {
        const r = await tx.careQuote.updateMany({ where: { id, status: q.status, expenseOrderId: null }, data: { status: "REJECTED", decidedById: user.id, decidedAt: maintenant, note: motif } });
        if (r.count === 0) return false;
        // Ses cases redeviennent à chiffrer : le montant qu'elle leur donnait s'efface (historisé).
        await tx.careCell.updateMany({
          where: { id: { in: avant.map((c) => c.id) }, OR: [{ quoteId: id }, { quoteId: null }] },
          data: { amount: null, amountDzd: null, chiffreLe: null, chiffreParId: null, chiffragePieceId: null, montantValideDzd: null, valideLe: null, valideParId: null, quoteId: null, status: "REQUESTED" },
        });
        for (const c of avant) {
          await tx.carePrixHistorique.create({ data: { cellId: c.id, ancienDzd: c.amountDzd, nouveauDzd: null, ancienMontant: c.amount, nouveauMontant: null, devise: "DZD", motif: `Pièce refusée — ${libelleType.toLowerCase()} ${q.supplier} : ${motif}`, auteurId: user.id } });
        }
        return true;
      });
      if (!fait) return { ok: false, error: "Cette pièce vient d'être tranchée par quelqu'un d'autre : rechargez la page." };
      if (q.createdById && q.createdById !== user.id) {
        await notifyUser({ userId: q.createdById, type: "GENERIC", title: "Pièce refusée — prise en charge", body: `${req.name} : ${libelleType.toLowerCase()} ${q.supplier} — ${motif}`, link: lien(scope, requestId) })
          .catch(sansBloquer("pec-tableau.deciderPiecePec.notifyUser"));
      }
      await audit(user, scope, requestId, "UPDATE", `Tableau — pièce REFUSÉE : ${libelleType.toLowerCase()} « ${q.supplier} » — ${motif}. Ses cases sont de nouveau à chiffrer.`);
      revalidate(scope, requestId);
      return { ok: true, id, message: `Pièce refusée — ${libelleType.toLowerCase()} « ${q.supplier} » : ses cases sont de nouveau à chiffrer.` };
    }

    if (q.status === "ACCEPTED") return { ok: false, error: "Cette pièce est déjà acceptée." };
    if (q.status === "REJECTED") return { ok: false, error: "Cette pièce est refusée : joignez-en une nouvelle." };
    const refusEngagement = await refusEngagementPriseEnCharge(scope, requestId, cellIds);
    if (refusEngagement) return { ok: false, error: refusEngagement };
    // UNE CASE, UNE PIÈCE ACCEPTÉE — c'est ce qui empêche de payer deux fois le même billet.
    const autres = await prisma.careQuote.findMany({
      where: { ...(scope === "NATIONAL" ? { congressNationalId: requestId } : { congressInternationalId: requestId }), id: { not: id }, status: "ACCEPTED" },
      select: { id: true, status: true, amountDzd: true, cells: { select: { cellId: true } } },
    });
    const conflits = quoteConflicts(
      { id, status: "PENDING", amountDzd: toNumber(q.amountDzd), cellIds },
      autres.map((o) => ({ id: o.id, status: o.status, amountDzd: toNumber(o.amountDzd), cellIds: o.cells.map((c) => c.cellId) })),
    );
    if (conflits.length > 0) {
      const labels = await prisma.careCell.findMany({ where: { id: { in: conflits.map((c) => c.cellId) } }, select: { label: true } });
      return { ok: false, error: `Déjà couvert par une pièce acceptée : ${labels.map((l) => l.label).join(", ")}. Refusez d'abord l'autre pièce.` };
    }
    // LA RÉSERVE D'ABORD (§118.151), puis les cases sous verrou : deux acceptations simultanées n'en font qu'une.
    const reserve = await prisma.careQuote.updateMany({ where: { id, status: "PENDING", decidedAt: q.decidedAt }, data: { status: "ACCEPTED", decidedById: user.id, decidedAt: maintenant } });
    if (reserve.count === 0) return { ok: false, error: "Cette pièce vient d'être tranchée par quelqu'un d'autre : rechargez la page." };
    if (!(await prendreLesCasesDuDevis(id, cellIds))) {
      await rendreLaReserveDuDevis(id, cellIds, q);
      return { ok: false, error: "Une autre pièce couvrant les mêmes cases vient d'être acceptée : rechargez la page." };
    }
    // Les cases prennent le montant que la pièce leur donne. Une case retirée entre-temps reste sans montant, mais se lit
    // « chiffrée » par cette pièce : la porte du DG compte alors la pièce par ses cases (`totauxDesDemandes`), une seule fois.
    const cases = await prisma.careCell.findMany({ where: { id: { in: cellIds } }, select: { id: true, status: true, amountDzd: true, caseValideeLe: true } });
    await prisma.$transaction(cases.map((c) => prisma.careCell.update({
      where: { id: c.id },
      data: c.status === "WAIVED" ? { chiffreLe: maintenant, chiffreParId: q.createdById ?? user.id } : {
        amountDzd: c.amountDzd ?? 0, montantValideDzd: c.amountDzd ?? 0, valideLe: maintenant, valideParId: user.id, chiffreLe: maintenant, chiffreParId: q.createdById ?? user.id,
        status: "SETTLED", ...(c.caseValideeLe ? {} : { caseValideeLe: maintenant, caseValideeParId: user.id }),
      },
    })));
    await signalerPorteDgSiBesoin(SPEC[scope].module, requestId);
    if (q.createdById && q.createdById !== user.id) {
      await notifyUser({ userId: q.createdById, type: "GENERIC", title: "Pièce acceptée — prise en charge", body: `${req.name} : ${libelleType.toLowerCase()} ${q.supplier} — pièce acceptée par la Direction Marketing.`, link: lien(scope, requestId) })
        .catch(sansBloquer("pec-tableau.deciderPiecePec.notifyUser"));
    }
    await audit(user, scope, requestId, "UPDATE", `Tableau — pièce ACCEPTÉE : ${libelleType.toLowerCase()} « ${q.supplier} » (${montantLisible(toNumber(q.amountDzd))}, ${pluriel(cellIds.length, "case")}).`);
    revalidate(scope, requestId);
    return { ok: true, id, message: `Pièce acceptée — ${libelleType.toLowerCase()} « ${q.supplier} », ${montantLisible(toNumber(q.amountDzd))}, ${pluriel(cellIds.length, "case")}.` };
  });
}

/**
 * DEMANDER LES DEVIS — la Direction Marketing, pour les cases choisies : UNE demande à l'assistante (son sujet pour cette
 * prise en charge, et un avis), la liste des cases et la note. Une case cochée pas encore validée l'est dans le même geste ;
 * une case déjà couverte, engagée ou refusée ne part pas.
 */
export async function demanderDevisPec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:demanderDevisPec", "Devis demandés à l'assistante de direction", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    if ((await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId)) !== "DIRECTION") return { ok: false, error: "Seule la Direction Marketing demande les devis à l'assistante de direction." };
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    if (!(await demandePrevalidee(d.scope, d.requestId))) return { ok: false, error: REFUS_NON_PREVALIDEE };
    const ids = lireIds(fdStr(formData, "cases"));
    if (!ids || ids.length === 0) return { ok: false, error: "Choisissez les cases dont il faut les devis." };
    const t = await chargerTableauPec(user, d.entite, d.requestId);
    if (!t) return { ok: false, error: REFUS_INTROUVABLE };
    const lignes = new Map(t.lignes.map((l) => [l.beneficiaireId, l]));
    const partent: CaseVue[] = [];
    const ecartees: string[] = [];
    for (const id of ids) {
      const c = t.cases.find((x) => x.id === id);
      if (!c) return { ok: false, error: "Certaines cases n'appartiennent pas à cette prise en charge." };
      const l = lignes.get(c.beneficiaireId);
      const validable = c.etat === "A_VALIDER" && l && (l.estGroupe || l.statut === "APPROVED");
      if (c.etat === "A_CHIFFRER" || validable) partent.push(c);
      else ecartees.push(`${c.libelle} (${c.etat === "A_VALIDER" ? "professionnel pas encore accepté" : minuscule(LIBELLE_ETAT_CASE[c.etat])})`);
    }
    if (partent.length === 0) return { ok: false, error: `Aucune des cases choisies n'attend de devis : ${ecartees.join(", ")}.` };
    const nomDe = new Map(t.lignes.map((l) => [l.beneficiaireId, l.nom]));
    const liste = partent.map((c) => `• ${c.libelle} — ${nomDe.get(c.beneficiaireId) ?? ""}`).join("\n");
    const note = fdStr(formData, "note")?.slice(0, 2000);
    const sujet = await solliciterAssistante(user, d, "Demande de devis.",
      `${pluriel(partent.length, "case")} à chiffrer :\n${liste}${note ? `\nNote : ${note}` : ""}\nJoignez chaque devis, pro forma ou reçu dans le tableau de la prise en charge : ${lien(d.scope, d.requestId)}`,
      `${pluriel(partent.length, "case")} à chiffrer.`);
    if (!sujet.ok) return { ok: false, error: sujet.error };
    const aValider = partent.filter((c) => c.etat === "A_VALIDER").map((c) => c.id);
    if (aValider.length) await prisma.careCell.updateMany({ where: { id: { in: aValider }, caseValideeLe: null }, data: { caseValideeLe: new Date(), caseValideeParId: user.id } });
    await audit(user, d.scope, d.requestId, "UPDATE", `Tableau — devis demandés à l'assistante de direction pour ${pluriel(partent.length, "case")} (sujet ${sujet.reference})${aValider.length ? `, dont ${aValider.length} validée(s) dans le même geste` : ""}.`);
    revalidate(d.scope, d.requestId);
    revalidatePath("/dossiers");
    return { ok: true, message: `Devis demandés à l'assistante de direction — ${pluriel(partent.length, "case")} (sujet ${sujet.reference}).${ecartees.length ? ` Non demandées : ${ecartees.join(", ")}.` : ""}` };
  });
}

// ───────────────────────────── Le BC et les paiements ─────────────────────────────

/**
 * CHOISIR LE BUDGET DE LA PRISE EN CHARGE (décision 12, 08/12/2026) — la Direction Marketing (ou le Super Admin), une fois, en
 * tête du tableau : chaque BC et chaque paiement direct y est imputé, sauf choix contraire pour ce BC ou ce paiement. Seule une
 * catégorie que la règle accepte pour la demande (nature, exercice, Business Unit) est prise. Le changer ne touche pas les BC
 * et paiements déjà créés : ils gardent le leur.
 */
export async function choisirBudgetPec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:choisirBudgetPec", "Budget de la prise en charge choisi", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    if ((await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId)) !== "DIRECTION") return { ok: false, error: "Seule la Direction Marketing choisit le budget de la prise en charge." };
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const id = fdStr(formData, "budgetCategoryId");
    if (!id) return { ok: false, error: "Choisissez la catégorie budgétaire de la prise en charge." };
    const refus = await refusCategoriePourLaDemande(id, d.entite, d.requestId);
    if (refus) return { ok: false, error: refus };
    const avant = await budgetDeLaPec(d.scope, d.requestId);
    const [libelle, libelleAvant] = await Promise.all([libelleDeLaCategorie(id), avant ? libelleDeLaCategorie(avant) : Promise.resolve(null)]);
    if (avant === id) return { ok: true, message: `« ${libelle} » est déjà le budget de la prise en charge.` };
    if (d.scope === "NATIONAL") await prisma.congressNational.update({ where: { id: d.requestId }, data: { budgetCategoryId: id } });
    else await prisma.congressInternational.update({ where: { id: d.requestId }, data: { budgetCategoryId: id } });
    await audit(user, d.scope, d.requestId, "UPDATE", `Tableau — budget de la prise en charge : « ${libelle} »${avant ? ` (au lieu de « ${libelleAvant ?? "catégorie retirée"} »)` : ""}.`);
    revalidate(d.scope, d.requestId);
    return {
      ok: true,
      message: avant
        ? `Budget changé : « ${libelle} ». Les prochains BC et paiements y seront imputés ; ceux déjà créés gardent le leur.`
        : `Budget choisi : « ${libelle} ». Chaque BC et chaque paiement de la prise en charge y sera imputé.`,
    };
  });
}

/**
 * PRÉPARER LE BC (décisions 2 et 3) — la Direction Marketing : parmi les cases choisies, les billets et l'hôtel ACCEPTÉS,
 * pas encore dans un BC ni dans un brouillon, partent dans UN BROUILLON DE BC PAR FOURNISSEUR (la fiche d'annuaire de la pièce
 * acceptée, sinon son nom), une ligne par case — la règle de l'écran (`regrouperSelection`). RIEN N'EST NUMÉROTÉ (recette du
 * 20/12/2026, PN12) : la Direction Marketing relit l'aperçu, le corrige, puis « Confirmer le BC » (`actions-prise-en-charge-bc.ts`)
 * attribue le numéro, émet le Word et le PDF et démarre le circuit. Les portes de l'émission (engagement, porte du DG,
 * société, budget) se lisent dès ici : on ne prépare pas un brouillon que la confirmation refuserait.
 */
export async function preparerBcPec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:preparerBcPec", "Brouillons de BC préparés depuis le tableau de la prise en charge", async () => {
    const user = await requireUser();
    const d = await pecDuFormulaire(formData);
    if (!d) return { ok: false, error: REFUS_INTROUVABLE };
    if ((await regardSurLaPec(user, d.scope, d.requestId, d.req.requesterId)) !== "DIRECTION") return { ok: false, error: "Seule la Direction Marketing prépare les bons de commande d'une prise en charge." };
    if (CLOSES.includes(d.req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    const ids = lireIds(fdStr(formData, "cases"));
    if (!ids || ids.length === 0) return { ok: false, error: "Choisissez les cases à mettre dans un BC." };
    const t = await chargerTableauPec(user, d.entite, d.requestId);
    if (!t) return { ok: false, error: REFUS_INTROUVABLE };
    if (ids.some((id) => !t.cases.some((c) => c.id === id))) return { ok: false, error: "Certaines cases n'appartiennent pas à cette prise en charge." };
    const sel = regrouperSelection(t, ids);
    // Une case à 0 (comprise dans une autre) n'a pas de ligne de BC à elle.
    const aMontant = (id: string) => (t.cases.find((c) => c.id === id)?.montantDzd ?? 0) > 0;
    const groupes = sel.bc.map((g) => ({ ...g, casesIds: g.casesIds.filter(aMontant) })).filter((g) => g.casesIds.length > 0 && g.totalDzd > 0);
    if (groupes.length === 0) {
      const directes = sel.direct.reduce((n, g) => n + g.casesIds.length, 0);
      return {
        ok: false,
        error: ["Aucune case choisie ne part en BC : seuls les billets et l'hôtel acceptés, pas encore dans un BC, y partent.",
          directes ? `${pluriel(directes, "case")} se ${directes > 1 ? "paient" : "paie"} directement : « Demander le paiement » sur leur pièce.` : "",
        ].filter(Boolean).join(" "),
      };
    }
    // LE BUDGET (décision 12) : celui choisi pour ce BC, sinon celui de la prise en charge — sans lui, pas de BC.
    const budget = await budgetDuBcOuDuPaiement(fdStr(formData, "budgetCategoryId"), d.scope, d.requestId, "DIRECTION");
    if (!budget.ok) return { ok: false, error: budget.error };
    const budgetCategoryId = budget.id;
    const portes = await portesDuBcPec(d.scope, d.requestId, d.req, groupes.flatMap((g) => g.casesIds), null);
    if (!portes.ok) return portes;

    const faits: { id: string; fournisseur: string; cases: number; total: number }[] = [];
    const echec = await enSerie(`pec-achats:${d.requestId}`, async () => {
      for (const g of groupes) {
        const postes = await postesDuTableauPourBc(d.scope, d.requestId, g.casesIds);
        if (postes.length !== g.casesIds.length) return "Les cases à mettre en BC viennent de changer (ou sont déjà dans un brouillon de BC) : rechargez la page.";
        // LE BLOC FOURNISSEUR VIENDRA DE LA FICHE de la pièce (adresse, RC, NIF, RIB…), sinon du nom (20/12/2026, PN9).
        const r = await creerBrouillonPec(user, d.scope, d.requestId, {
          origine: "TABLEAU", fournisseur: g.fournisseur, fournisseurId: g.fournisseurId, budgetCategoryId, postes,
          relire: () => postesDuTableauPourBc(d.scope, d.requestId, g.casesIds),
        });
        if (!r.ok) return r.error;
        faits.push({ id: r.id, fournisseur: g.fournisseur, cases: postes.length, total: Math.round(postes.reduce((s, p) => s + p.montant * 100, 0)) / 100 });
      }
      return null;
    });
    if (faits.length) await audit(user, d.scope, d.requestId, "CREATE", `Tableau — brouillon(s) de BC préparé(s), sans numéro : ${faits.map((f) => `${f.fournisseur} (${pluriel(f.cases, "case")}, ${montantLisible(f.total)})`).join(" ; ")}.`);
    revalidate(d.scope, d.requestId);
    const phrases = faits.map((f) => `Brouillon de BC ${f.fournisseur} — ${pluriel(f.cases, "case")}, ${montantLisible(f.total)}`);
    if (echec) return faits.length ? { ok: true, id: faits[0]!.id, message: `${phrases.join(" ; ")}. Le suivant n'est pas préparé : ${echec}` } : { ok: false, error: echec };
    const ecartees = sel.ecartees.length + sel.direct.reduce((n, g) => n + g.casesIds.length, 0);
    return {
      ok: true, id: faits[0]!.id,
      message: `${phrases.join(" ; ")}. Relisez l'aperçu, corrigez-le au besoin, puis « Confirmer le BC » : c'est la confirmation qui attribue le numéro.${ecartees ? ` ${pluriel(ecartees, "case")} hors BC (paiement direct, pas encore acceptée ou déjà dans un brouillon).` : ""} Budget : « ${budget.libelle} ».`,
    };
  });
}

/**
 * DEMANDER LE PAIEMENT D'UNE PIÈCE (décision 3) — une pro forma, un reçu, une facture ACCEPTÉE qui ne couvre QUE des cases
 * payées directement (inscription, visa, déplacement, activités, repas à part, autres) : UN ordre de dépense
 * (`createExpenseOrder`, seul créateur d'ordre) au montant de ses cases, la pièce pour justificatif — centre de paiement,
 * puis Finances. La Direction Marketing ou l'assistante sollicitée ; deux clics n'émettent qu'un ordre.
 */
export async function demanderPaiementPiecePec(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("care-actions:demanderPaiementPiecePec", "Paiement direct d'une pièce de prise en charge demandé", async () => {
    const user = await requireUser();
    const id = fdStr(formData, "id");
    if (!id) return { ok: false, error: "Pièce non précisée." };
    const q = await prisma.careQuote.findUnique({
      where: { id },
      select: { id: true, supplier: true, status: true, expenseOrderId: true, typePiece: true, documentId: true, congressNationalId: true, congressInternationalId: true, cells: { select: { cellId: true } } },
    });
    if (!q) return { ok: false, error: "Pièce introuvable." };
    const scope: Scope = q.congressNationalId ? "NATIONAL" : "INTERNATIONAL";
    const requestId = q.congressNationalId ?? q.congressInternationalId;
    const req = requestId ? await loadRequest(scope, requestId) : null;
    if (!requestId || !req) return { ok: false, error: "Pièce orpheline." };
    const regard = await regardSurLaPec(user, scope, requestId, req.requesterId);
    if (regard !== "DIRECTION" && regard !== "ASSISTANTE") return { ok: false, error: "Le paiement d'une pièce se demande par la Direction Marketing ou l'assistante de direction sollicitée." };
    if (CLOSES.includes(req.requestStatus)) return { ok: false, error: REFUS_CLOSE };
    if (q.status === "PENDING") return { ok: false, error: "Cette pièce n'est pas encore acceptée : la Direction Marketing l'accepte d'abord." };
    if (q.status === "REJECTED") return { ok: false, error: "Cette pièce est refusée : il n'y a rien à payer." };
    if (q.expenseOrderId) return { ok: false, error: "Le paiement de cette pièce est déjà demandé : un seul ordre de dépense par pièce." };
    const cellIds = q.cells.map((c) => c.cellId);
    const cases = await prisma.careCell.findMany({ where: { id: { in: cellIds } }, select: { id: true, serviceKind: true, status: true, montantValideDzd: true, expenseOrderId: true } });
    if (cases.some((c) => voieDeLaColonne(colonneDuKind(c.serviceKind ?? "OTHER")) === "BC")) {
      return { ok: false, error: "Cette pièce couvre des billets ou de l'hôtel : ils se paient par leur bon de commande (« Préparer le BC »), pas directement." };
    }
    const aPayer = cases.filter((c) => c.status !== "WAIVED" && c.expenseOrderId == null);
    const montant = Math.round(aPayer.reduce((s, c) => s + Math.round(toNumber(c.montantValideDzd ?? 0) * 100), 0)) / 100;
    if (montant <= 0) return { ok: false, error: "Rien à payer sur cette pièce : ses cases sont retirées, déjà payées ou à 0." };
    // LE BUDGET (décision 12) : celui choisi pour ce paiement (la Direction), sinon celui de la prise en charge — sans lui, rien.
    const budget = await budgetDuBcOuDuPaiement(fdStr(formData, "budgetCategoryId"), scope, requestId, regard);
    if (!budget.ok) return { ok: false, error: budget.error };
    const budgetCategoryId = budget.id;
    const refusEngagement = await refusEngagementPriseEnCharge(scope, requestId, aPayer.map((c) => c.id));
    if (refusEngagement) return { ok: false, error: refusEngagement };
    const refusDg = await refusSiPorteDgFermee(SPEC[scope].module, requestId);
    if (refusDg) {
      await signalerPorteDgSiBesoin(SPEC[scope].module, requestId);
      return { ok: false, error: refusDg };
    }
    const libelleType = LIBELLE_TYPE_PIECE[(TYPES_PIECE.includes(q.typePiece as TypePiece) ? q.typePiece : "DEVIS") as TypePiece];

    // UN SEUL ORDRE PAR PIÈCE : la file de la pièce, puis la pièce relue — le second clic trouve l'ordre du premier.
    const r = await enSerie(`pec-piece:${id}`, async (): Promise<ActionResult> => {
      const relue = await prisma.careQuote.findUnique({ where: { id }, select: { status: true, expenseOrderId: true } });
      if (relue?.expenseOrderId || relue?.status !== "ACCEPTED") return { ok: false, error: "Le paiement de cette pièce vient d'être demandé (ou la pièce a changé) : rechargez la page." };
      let ordre: { id: string; reference: string };
      try {
        ordre = await createExpenseOrder({
          label: `${req.name} — ${libelleType.toLowerCase()} ${q.supplier}`,
          amount: montant, category: "EVENEMENT", beneficiary: q.supplier,
          sourceType: SPEC[scope].module, sourceId: requestId, requestedById: user.id, budgetCategoryId,
          // La pièce acceptée justifie le paiement : le centre et les Finances l'ouvrent.
          justificatif: { documentId: q.documentId },
          notes: `Paiement direct (sans BC) de la ${libelleType.toLowerCase()} ${q.supplier} — ${pluriel(aPayer.length, "case")} du tableau de la prise en charge.`,
        });
      } catch (err) {
        console.error("[pec-tableau] ordre de dépense impossible", err);
        return { ok: false, error: "L'ordre de dépense n'a pas pu être créé : rien n'est demandé, réessayez." };
      }
      // La pièce et ses cases portent l'ordre qui les paie (le rapport budgétaire et l'état des cases le lisent).
      await prisma.careQuote.update({ where: { id }, data: { expenseOrderId: ordre.id } });
      await prisma.careCell.updateMany({ where: { id: { in: aPayer.map((c) => c.id) }, expenseOrderId: null }, data: { expenseOrderId: ordre.id } });
      await audit(user, scope, requestId, "UPDATE", `Tableau — paiement direct demandé : ${libelleType} « ${q.supplier} », ordre de dépense ${ordre.reference} (${montantLisible(montant)}) au centre de paiement, imputé à « ${budget.libelle} ».`);
      return { ok: true, id: ordre.id, message: `Paiement demandé : ordre de dépense ${ordre.reference} — ${montantLisible(montant)}, la pièce pour justificatif. Il passe au centre de paiement, puis aux Finances. Budget : « ${budget.libelle} ».` };
    });
    revalidate(scope, requestId);
    revalidatePath("/finances/paiements-a-faire");
    return r;
  });
}
