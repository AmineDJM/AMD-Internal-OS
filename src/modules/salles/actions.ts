"use server";

import { revalidatePath } from "next/cache";
import type { MoyenGeneralType } from "@prisma/client";
import { requireUser } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { createWithRetry, referenceDeSerie } from "@/lib/refs";
import { actionReversible } from "@/lib/effets/reversible";
import { fdNum, fdStr, type ActionResult } from "@/lib/actions/types";
import { notifyUser } from "@/lib/notify";
import { ecrireReservation } from "./infra/reservations";
import { REFUS_SALLES_HORS_SERVICE, reservationSallesEnService } from "./domaine/mise-en-service";
import { LIBELLE_TYPE_MOYEN, lireTypeMoyen, TYPES_ENREGISTRABLES, TYPES_RESERVABLES } from "./domaine/registre";
import { jourAlger, libelleCreneau, lireCreneauSaisi, lireReglesSalle, messageConflit, refusDuCreneau, type Creneau } from "./domaine/planning";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES SALLES ET LEURS RÉSERVATIONS (lot T3, décision 0051) — créer, modifier, archiver une salle ; la réserver, annuler.
 *
 * DROITS : déclarer ou modifier une salle — le module « Moyens généraux » (`GENERAL_MEANS`, créer / modifier) ; RÉSERVER —
 * TOUT EMPLOYÉ connecté (Direction, 02/11/2026 ; utilisateur, 14/12/2026) ; MODIFIER ou ANNULER une réservation — la personne
 * qui l'a faite, ou qui peut modifier le module (Direction, administrateurs, assistante de direction). Seules les SALLES se créent et se réservent : le premier registre (véhicules, assurances, contrats) ne
 * correspond pas à Adventum, ses natures restent en base, inertes.
 * RÉVERSIBLE : chaque action est un geste du journal des effets (`actionReversible`, déclarations `metiers.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const PATH = "/salles";
const revalider = () => { revalidatePath(PATH); };

const dateOuNull = (s: string | null): Date | null | "illisible" => {
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return "illisible";
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? "illisible" : d;
};

async function prochaineReference(): Promise<string> {
  const annee = new Date().getFullYear();
  return referenceDeSerie({
    modele: "MoyenGeneral", prefixe: "MG", annee,
    existantes: async () => (await prisma.moyenGeneral.findMany({ where: { reference: { startsWith: `MG-${annee}-` } }, select: { reference: true } })).map((r) => r.reference),
  });
}

/** Les champs communs d'une fiche, lus du formulaire — `erreur` dit le premier champ illisible. */
function lireChamps(formData: FormData, creation: boolean) {
  const type = fdStr(formData, "type");
  const t = type ? lireTypeMoyen(type) : null;
  if (creation && !t) return { erreur: "La nature est obligatoire : une salle." } as const;
  if (type && !t) return { erreur: `Nature « ${type} » inconnue.` } as const;
  if (t && !TYPES_ENREGISTRABLES.includes(t)) return { erreur: "Seules les salles de réunion s'enregistrent ici (les « moyens généraux » d'Adventum sont la caisse d'avance)." } as const;
  const libelle = fdStr(formData, "libelle");
  if (creation && !libelle) return { erreur: "Le libellé est obligatoire." } as const;
  const montant = fdNum(formData, "montant");
  if (montant !== null && montant < 0) return { erreur: "Un montant ne peut pas être négatif." } as const;
  const echeance = dateOuNull(fdStr(formData, "echeance"));
  const dateDebut = dateOuNull(fdStr(formData, "dateDebut"));
  if (echeance === "illisible" || dateDebut === "illisible") return { erreur: "Une date est illisible (attendu : AAAA-MM-JJ)." } as const;
  if (echeance && dateDebut && echeance < dateDebut) return { erreur: "L'échéance précède la date de début." } as const;
  const rappel = fdNum(formData, "rappelJours");
  const capacite = fdNum(formData, "capacite");
  const data: Record<string, unknown> = {};
  const poser = (cle: string, v: unknown) => { if (formData.has(cle)) data[cle] = v; };
  if (t) data.type = t as MoyenGeneralType;
  if (libelle) data.libelle = libelle;
  poser("description", fdStr(formData, "description"));
  poser("prestataire", fdStr(formData, "prestataire"));
  poser("identifiant", fdStr(formData, "identifiant"));
  poser("periodicite", fdStr(formData, "periodicite"));
  poser("notes", fdStr(formData, "notes"));
  poser("responsableId", fdStr(formData, "responsableId"));
  poser("parentId", fdStr(formData, "parentId"));
  if (formData.has("montant")) data.montant = montant;
  if (formData.has("echeance")) data.echeance = echeance;
  if (formData.has("dateDebut")) data.dateDebut = dateDebut;
  if (rappel !== null) data.rappelJours = Math.max(0, Math.min(365, Math.round(rappel)));
  if (capacite !== null) data.capacite = Math.max(0, Math.round(capacite));
  return { data } as const;
}

export async function creerMoyenGeneral(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:creerMoyenGeneral", "Salle enregistrée", async () => {
    // En service par défaut depuis le 14/12/2026 ; `SALLES_EN_SERVICE=0` les remet de côté.
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    if (!userCan(user, "GENERAL_MEANS", "CREATE")) return { ok: false, error: "Non autorisé : déclarer une salle demande le droit de créer dans « Moyens généraux »." };
    const lu = lireChamps(formData, true);
    if ("erreur" in lu) return { ok: false, error: lu.erreur };
    const parentId = lu.data.parentId as string | null | undefined;
    if (parentId && !(await prisma.moyenGeneral.findUnique({ where: { id: parentId }, select: { id: true } }))) return { ok: false, error: "Le moyen de rattachement est introuvable." };
    const libelle = lu.data.libelle as string;
    const doublon = await prisma.moyenGeneral.findFirst({
      where: { type: lu.data.type as MoyenGeneralType, libelle: { equals: libelle, mode: "insensitive" }, statut: "ACTIF", ...(lu.data.identifiant ? { identifiant: lu.data.identifiant as string } : {}) },
      select: { reference: true },
    });
    if (doublon) return { ok: false, error: `Cette salle existe déjà (${doublon.reference}) : modifiez-la plutôt.` };
    const cree = await createWithRetry(async () => prisma.moyenGeneral.create({
      data: { ...(lu.data as object), type: lu.data.type as MoyenGeneralType, libelle, reference: await prochaineReference(), createdById: user.id },
      select: { id: true, reference: true },
    }));
    await recordAudit({ actorId: user.id, action: "CREATE", module: "Moyens généraux", entityId: cree.id, summary: `${LIBELLE_TYPE_MOYEN[lu.data.type as keyof typeof LIBELLE_TYPE_MOYEN]} « ${libelle} » enregistré (${cree.reference})` });
    revalider();
    return { ok: true, id: cree.id, message: `Salle ${libelle} enregistrée (${cree.reference}).` };
  });
}

export async function modifierMoyenGeneral(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:modifierMoyenGeneral", "Salle modifiée", async () => {
    // En service par défaut depuis le 14/12/2026 ; `SALLES_EN_SERVICE=0` les remet de côté.
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    if (!userCan(user, "GENERAL_MEANS", "UPDATE")) return { ok: false, error: "Non autorisé : modifier une salle demande le droit de modifier « Moyens généraux »." };
    const id = fdStr(formData, "id");
    const avant = id ? await prisma.moyenGeneral.findUnique({ where: { id }, select: { id: true, reference: true } }) : null;
    if (!avant) return { ok: false, error: "Moyen introuvable." };
    const lu = lireChamps(formData, false);
    if ("erreur" in lu) return { ok: false, error: lu.erreur };
    if (!Object.keys(lu.data).length) return { ok: false, error: "Aucun champ à modifier." };
    await prisma.moyenGeneral.update({ where: { id: avant.id }, data: lu.data as object });
    await recordAudit({ actorId: user.id, action: "UPDATE", module: "Moyens généraux", entityId: avant.id, summary: `${avant.reference} modifié (${Object.keys(lu.data).join(", ")})` });
    revalider();
    return { ok: true, id: avant.id, message: `${avant.reference} mis à jour.` };
  });
}

export async function archiverMoyenGeneral(formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:archiverMoyenGeneral", "Salle archivée", async () => {
    // En service par défaut depuis le 14/12/2026 ; `SALLES_EN_SERVICE=0` les remet de côté.
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    if (!userCan(user, "GENERAL_MEANS", "UPDATE")) return { ok: false, error: "Non autorisé." };
    const id = fdStr(formData, "id");
    const m = id ? await prisma.moyenGeneral.findUnique({ where: { id }, select: { id: true, reference: true, statut: true } }) : null;
    if (!m) return { ok: false, error: "Moyen introuvable." };
    if (m.statut === "ARCHIVE") return { ok: true, message: `${m.reference} est déjà archivé.` };
    await prisma.moyenGeneral.update({ where: { id: m.id }, data: { statut: "ARCHIVE" } });
    await recordAudit({ actorId: user.id, action: "UPDATE", module: "Moyens généraux", entityId: m.id, summary: `${m.reference} archivé` });
    revalider();
    return { ok: true, message: `${m.reference} archivé.` };
  });
}


// ═══════════════════════════════════════════════════════════════════════════════════════════
// LES RÉSERVATIONS (14/12/2026) — réserver, modifier, annuler. Tout est vérifié ICI, jamais seulement à l'écran :
// règles du créneau (`refusDuCreneau` : ordre, durée nulle, passé, jours et heures d'ouverture, durées, horizon),
// chevauchement sous verrou et contrainte d'exclusion (`ecrireReservation`), droits. L'auteur est notifié à la
// confirmation, à la modification et à l'annulation.
// ═══════════════════════════════════════════════════════════════════════════════════════════

const OBJET_MAX = 200;
const lienDuJour = (c: Creneau, salleId: string) => `${PATH}?jour=${jourAlger(c.debut)}&salle=${encodeURIComponent(salleId)}`;

/** Les participants (facultatifs) : un entier positif, dans la capacité de la salle. `erreur` : le refus à dire. */
function lireParticipants(formData: FormData, salle: { libelle: string; capacite: number | null }): { valeur: number | null } | { erreur: string } {
  if (!fdStr(formData, "participants")) return { valeur: null };
  const n = fdNum(formData, "participants");
  if (n === null || !Number.isInteger(n) || n < 1) return { erreur: "Le nombre de participants est un entier d'au moins 1." };
  if (salle.capacite && n > salle.capacite) return { erreur: `${salle.libelle} compte ${salle.capacite} places : ${n} participants n'y tiennent pas.` };
  return { valeur: n };
}

/** L'objet (obligatoire, 200 caractères au plus). */
function lireObjet(formData: FormData): { valeur: string } | { erreur: string } {
  const objet = fdStr(formData, "objet");
  if (!objet) return { erreur: "L'objet de la réservation est obligatoire." };
  if (objet.length > OBJET_MAX) return { erreur: `L'objet tient en ${OBJET_MAX} caractères au plus.` };
  return { valeur: objet };
}

/** Le créneau saisi, lu puis jugé par les règles en vigueur. */
function lireEtJugerCreneau(formData: FormData): { creneau: Creneau } | { erreur: string } {
  const creneau = lireCreneauSaisi(fdStr(formData, "debut"), fdStr(formData, "fin"));
  if (!creneau) return { erreur: "Le créneau est illisible (attendu : une date, une heure de début et une heure de fin)." };
  const refus = refusDuCreneau(creneau, lireReglesSalle(process.env), new Date());
  return refus ? { erreur: refus } : { creneau };
}

/** Prévenir l'auteur d'une réservation (au mieux : une notification qui échoue n'annule pas le geste). */
async function prevenirAuteur(auteurId: string, title: string, body: string, link: string) {
  await notifyUser({ userId: auteurId, type: "GENERIC", title, body, link }).catch((e) => console.error("[salles] notification", e));
}

export async function reserverMoyenGeneral(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:reserverMoyenGeneral", "Réservation enregistrée", async () => {
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    // Tout employé réserve une salle (Direction, 02/11/2026 ; utilisateur, 14/12/2026) : la session suffit.
    const moyenId = fdStr(formData, "moyenId");
    const m = moyenId ? await prisma.moyenGeneral.findUnique({ where: { id: moyenId }, select: { id: true, reference: true, libelle: true, type: true, statut: true, capacite: true } }) : null;
    if (!m || m.statut !== "ACTIF") return { ok: false, error: "Salle introuvable ou archivée." };
    if (!TYPES_RESERVABLES.includes(m.type)) return { ok: false, error: `Un(e) ${LIBELLE_TYPE_MOYEN[m.type].toLowerCase()} ne se réserve pas.` };
    const objet = lireObjet(formData);
    if ("erreur" in objet) return { ok: false, error: objet.erreur };
    const lu = lireEtJugerCreneau(formData);
    if ("erreur" in lu) return { ok: false, error: lu.erreur };
    const participants = lireParticipants(formData, m);
    if ("erreur" in participants) return { ok: false, error: participants.erreur };
    const ecrit = await ecrireReservation(m.id, lu.creneau, { creer: { objet: objet.valeur, participants: participants.valeur, reserveParId: user.id } });
    if (!ecrit.ok) return { ok: false, error: messageConflit(m.libelle, ecrit.conflits) };
    const quand = libelleCreneau(lu.creneau);
    await recordAudit({ actorId: user.id, action: "CREATE", module: "Moyens généraux", entityId: ecrit.id, summary: `${m.reference} (${m.libelle}) réservée ${quand} — ${objet.valeur}` });
    await prevenirAuteur(user.id, `Réservation confirmée — ${m.libelle}`, `${quand} : ${objet.valeur}.`, lienDuJour(lu.creneau, m.id));
    revalider();
    return { ok: true, id: ecrit.id, message: `${m.libelle} réservée ${quand}.` };
  });
}

/** La réservation et ce que la personne peut en faire — `erreur` : le refus. */
async function reservationGerable(id: string | null, user: Awaited<ReturnType<typeof requireUser>>) {
  const r = id ? await prisma.moyenGeneralReservation.findUnique({
    where: { id },
    select: { id: true, debut: true, fin: true, objet: true, participants: true, statut: true, reserveParId: true, moyen: { select: { id: true, reference: true, libelle: true, capacite: true, statut: true } } },
  }) : null;
  if (!r) return { erreur: "Réservation introuvable." } as const;
  // Seule la personne qui a réservé, ou qui tient les moyens généraux (Direction, administrateurs, assistante de direction).
  if (r.reserveParId !== user.id && !userCan(user, "GENERAL_MEANS", "UPDATE")) return { erreur: "Seule la personne qui a réservé, ou l'équipe des moyens généraux, peut modifier ou annuler cette réservation." } as const;
  return { r } as const;
}

export async function modifierReservationSalle(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:modifierReservationSalle", "Réservation modifiée", async () => {
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    const g = await reservationGerable(fdStr(formData, "id"), user);
    if ("erreur" in g) return { ok: false, error: g.erreur };
    const { r } = g;
    if (r.statut !== "CONFIRMEE") return { ok: false, error: "Cette réservation est annulée : réservez un nouveau créneau." };
    if (r.moyen.statut !== "ACTIF") return { ok: false, error: `${r.moyen.libelle} est archivée : la réservation ne se modifie plus.` };
    const maintenant = new Date();
    if (r.debut.getTime() <= maintenant.getTime()) return { ok: false, error: "Cette réservation a déjà commencé : elle ne se modifie plus (annulez-la pour libérer la salle)." };
    const objet = lireObjet(formData);
    if ("erreur" in objet) return { ok: false, error: objet.erreur };
    const lu = lireEtJugerCreneau(formData);
    if ("erreur" in lu) return { ok: false, error: lu.erreur };
    const participants = lireParticipants(formData, r.moyen);
    if ("erreur" in participants) return { ok: false, error: participants.erreur };
    const inchange = lu.creneau.debut.getTime() === r.debut.getTime() && lu.creneau.fin.getTime() === r.fin.getTime() && objet.valeur === r.objet && participants.valeur === r.participants;
    if (inchange) return { ok: true, id: r.id, message: "Aucun changement." };
    const ecrit = await ecrireReservation(r.moyen.id, lu.creneau, { modifier: { id: r.id, data: { objet: objet.valeur, participants: participants.valeur } } });
    if (!ecrit.ok) return { ok: false, error: messageConflit(r.moyen.libelle, ecrit.conflits) };
    const avant = libelleCreneau(r);
    const apres = libelleCreneau(lu.creneau);
    await recordAudit({ actorId: user.id, action: "UPDATE", module: "Moyens généraux", entityId: r.id, field: "creneau", oldValue: `${avant} — ${r.objet}`, newValue: `${apres} — ${objet.valeur}`, summary: `Réservation de ${r.moyen.reference} modifiée : ${avant} → ${apres}` });
    const parAutrui = r.reserveParId !== user.id;
    await prevenirAuteur(r.reserveParId, `Réservation modifiée — ${r.moyen.libelle}`,
      `${parAutrui ? `Modifiée par ${user.name ?? "l'équipe des moyens généraux"}. ` : ""}Nouveau créneau confirmé : ${apres} (« ${objet.valeur} »). Avant : ${avant}.`, lienDuJour(lu.creneau, r.moyen.id));
    revalider();
    return { ok: true, id: r.id, message: `Réservation déplacée : ${apres}.` };
  });
}

export async function annulerReservationMoyenGeneral(formData: FormData): Promise<ActionResult> {
  return actionReversible("moyens-generaux-registre-actions:annulerReservationMoyenGeneral", "Réservation annulée", async () => {
    if (!reservationSallesEnService()) return { ok: false, error: REFUS_SALLES_HORS_SERVICE };
    const user = await requireUser();
    const g = await reservationGerable(fdStr(formData, "id"), user);
    if ("erreur" in g) return { ok: false, error: g.erreur };
    const { r } = g;
    if (r.statut === "ANNULEE") return { ok: true, message: "Réservation déjà annulée." };
    if (r.fin.getTime() <= Date.now()) return { ok: false, error: "Cette réservation est terminée : elle reste à l'historique et ne s'annule plus." };
    const motif = (fdStr(formData, "motif") ?? "").slice(0, 300) || null;
    await prisma.moyenGeneralReservation.update({ where: { id: r.id }, data: { statut: "ANNULEE" } });
    const quand = libelleCreneau(r);
    // LA TRACE : la ligne reste (statut « annulée ») et le journal d'audit dit qui, quand et pourquoi (lu par l'écran).
    await recordAudit({
      actorId: user.id, action: "UPDATE", module: "Moyens généraux", entityId: r.id, field: "annulation", oldValue: "CONFIRMEE", newValue: motif,
      summary: `Réservation de ${r.moyen.reference} annulée (${quand} — ${r.objet})${motif ? ` : ${motif}` : ""}`,
    });
    const parAutrui = r.reserveParId !== user.id;
    await prevenirAuteur(r.reserveParId, `Réservation annulée — ${r.moyen.libelle}`,
      `${quand} (« ${r.objet} ») : annulée${parAutrui ? ` par ${user.name ?? "l'équipe des moyens généraux"}` : ""}${motif ? ` — ${motif}` : ""}. Le créneau est libre.`, lienDuJour(r, r.moyen.id));
    revalider();
    return { ok: true, message: `Réservation annulée : ${quand} est libre.` };
  });
}
