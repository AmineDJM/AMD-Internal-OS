"use server";

import { auth } from "@/auth";
import { prisma, prismaBrut } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { cookies } from "next/headers";
import { poserVueExacte, effacerVueExacte, AGIR_COMME_COOKIE } from "@/lib/vue-exacte";
import { fdStr, type ActionResult } from "@/lib/actions/types";
import { getUtilisateurReel } from "@/lib/session";
import { revalidatePath } from "next/cache";
import { annulerGeste } from "@/lib/effets/annulation";
import { gestesDeRecette } from "@/lib/effets/agir-comme-liste";
import { aTenterApres, auteursDeLaDemande, curseurDe, derivesAPurger, type GesteLu } from "@/lib/effets/recette-a-defaire";
import {
  cloreUneTranche, debutDeLaRecette, purgerUneTranche, retablirUneTranche, type BilanDeCloture, type BilanDePurge, type BilanDeRetablissement,
} from "@/lib/effets/purge-de-recette";
import {
  bilanDuNettoyage, ceQuiPartAvec, lireLesOrphelinsDeLIndex, retirerLesOrphelinsDeLIndex, type BilanDuNettoyage,
} from "@/lib/knowledge/orphelins";

/** Une tranche d'action longue : l'écran la rappelle avec `suite` (la requête ne dépasse jamais ce temps de beaucoup). */
const TRANCHE_MS = 40_000;

/**
 * Démarre la « Vue exacte » : le Super Admin visualise l'OS comme l'utilisateur
 * cible. On lit la session RÉELLE via auth() (le JWT), jamais la session
 * éventuellement déjà impersonifiée.
 */
export async function startImpersonation(formData: FormData): Promise<ActionResult> {
  return ouvrirLaVue(formData, "voir");
}

/**
 * « AGIR COMME CET UTILISATEUR » (Direction, 16/11/2026) — la même vue, mais le Super Admin AGIT au nom de la personne :
 * ses droits, son circuit, ses postes. Chaque geste est marqué (audit, lu par le Super Admin seul) et s'annule depuis la page
 * « Agir comme — vos gestes » (`/admin/agir-comme`). La signature en ligne reste refusée : on ne signe que de son compte.
 */
export async function startActingAs(formData: FormData): Promise<ActionResult> {
  return ouvrirLaVue(formData, "agir");
}

async function ouvrirLaVue(formData: FormData, mode: "voir" | "agir"): Promise<ActionResult> {
  // L'identité RÉELLE (jamais la vue), relue en base : session non révoquée, compte actif, rôle EN DIRECT.
  // `auth()` lisait le rôle figé dans le JWT — un Super Admin rétrogradé ouvrait encore la vue (audit 27/10).
  const moi = await getUtilisateurReel();
  if (moi?.role !== "SUPER_ADMIN") return { ok: false, error: "Réservé au Super Admin." };
  const targetId = fdStr(formData, "userId");
  if (!targetId) return { ok: false, error: "Utilisateur manquant." };
  if (targetId === moi.id) return { ok: false, error: "Vous êtes déjà connecté avec ce compte." };

  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { name: true, isActive: true, isSystem: true } });
  if (!target || !target.isActive) return { ok: false, error: "Utilisateur introuvable ou inactif." };
  // Le compte système (Adam) n'a pas d'écran à regarder, et une demande créée « au nom de la vue » serait la sienne.
  if (target.isSystem) return { ok: false, error: "Un compte système ne se visualise pas." };

  // Cookie de la vue + témoin lu par l'écran, posés ensemble (`vue-exacte.ts`) : un autre onglet ouvert
  // se recharge en entier au lieu de mêler deux personnes (`GardeIdentite`).
  if (mode === "agir") await poserVueExacte(targetId, "agir");
  else await poserVueExacte(targetId);
  await recordAudit({
    actorId: moi.id, action: "LOGIN", module: "Administration",
    summary: mode === "agir" ? `Agir comme démarré — ${target.name}` : `Vue exacte démarrée — ${target.name}`,
  });
  // PAS DE `redirect()` ICI (Direction, 06/10 : « je prends la peau de Leila, et c'est toujours Amine Djouamai qui
  // s'affiche en haut ; je dois tout rafraîchir ») : une redirection d'action est une navigation DOUCE — Next ne
  // recharge que la page, et garde la coque (barre du haut, menu, bandeau) rendue pour l'administrateur. Le bouton
  // recharge donc la page ENTIÈRE (`window.location`), coque comprise, rendue pour la personne visualisée.
  return { ok: true, message: "/mon-espace" };
}

/** Quitte la « Vue exacte ». Même raison : le bouton recharge toute la page (la coque redevient celle de l'administrateur). */
export async function stopImpersonation(): Promise<ActionResult> {
  const session = await auth();
  // En sortant d'« Agir comme », le Super Admin arrive sur SES gestes : il les relit, et annule ce qu'il veut.
  const agir = Boolean((await cookies()).get(AGIR_COMME_COOKIE)?.value);
  await effacerVueExacte();
  if (session?.user?.id) {
    await recordAudit({ actorId: session.user.id, action: "LOGOUT", module: "Administration", summary: "Vue exacte terminée" });
  }
  return { ok: true, message: agir ? "/admin/agir-comme" : "/admin" };
}

/**
 * ANNULER CE QUE LE SUPER ADMIN A FAIT EN « AGIR COMME » (Direction, 16/11/2026) — un geste, ou tous ceux faits dans la peau
 * d'une personne (du plus récent au plus ancien : chaque annulation retrouve l'état que la suivante a laissé). Le Super Admin
 * RÉEL seulement, hors de toute vue ; chaque annulation est elle-même journalisée (elle se rétablit).
 */
async function superAdminReel() {
  const u = await getUtilisateurReel();
  if (!u || u.role !== "SUPER_ADMIN") return { error: "Réservé au Super Admin." } as const;
  if (u.visualise) return { error: "Quittez d'abord la vue (bouton « Quitter » en haut à droite), puis annulez depuis cette page." } as const;
  return { u } as const;
}

export async function annulerGesteAgirComme(gesteId: string): Promise<ActionResult> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const g = await prismaBrut.assistantGesteJournal.findUnique({ where: { id: gesteId }, select: { parVueExacteId: true } });
  if (!g?.parVueExacteId) return { ok: false, error: "Ce geste n'a pas été fait en « Agir comme »." };
  const res = await annulerGeste(gesteId, r.u);
  revalidatePath("/admin/agir-comme");
  if ("refus" in res) return { ok: false, error: res.refus };
  return { ok: true, message: res.resume };
}

export async function annulerToutAgirComme(personneId: string): Promise<ActionResult> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const gestes = await prismaBrut.assistantGesteJournal.findMany({
    where: { principalId: personneId, parVueExacteId: { not: null }, annuleLe: null, origine: { not: "annulation" } },
    orderBy: { creeLe: "desc" }, select: { id: true, libelle: true },
  });
  let faits = 0;
  const refus: string[] = [];
  for (const g of gestes) {
    const res = await annulerGeste(g.id, r.u);
    if ("refus" in res) refus.push(`« ${g.libelle} » : ${res.refus}`);
    else faits++;
  }
  revalidatePath("/admin/agir-comme");
  if (refus.length) return { ok: false, error: `${faits} geste(s) annulé(s), ${refus.length} non annulé(s) — ${refus.join(" ; ")}`.slice(0, 1500) };
  return { ok: true, message: faits ? `${faits} geste(s) annulé(s).` : "Rien à annuler." };
}

/**
 * DÉFAIRE LA RECETTE (Direction, 06/12/2026 : « supprime tout ce qu'on a fait en Agir comme, ne garde rien ») — les gestes
 * faits en « Agir comme » par UN Super Admin, hors travail de fond capté avant le correctif n° 31, et ceux de son compte qui
 * ont touché une fiche née de la recette (`gestesADefaire`). Par défaut les VÔTRES ; ceux d'un AUTRE Super Admin seulement
 * sur choix explicite (`auteurId`, relu en base : un compte qui n'est pas Super Admin est refusé) — la recette a été jouée à
 * deux comptes. Plusieurs `auteurId` : leurs gestes ENSEMBLE, du plus récent au plus ancien, sans quoi le geste ancien de l'un
 * est refusé parce qu'un geste plus récent de l'autre a touché la même fiche. Du plus récent au plus ancien, toutes personnes
 * confondues. Par tranches de 45 s : l'écran rappelle l'action avec `suite` tant que le passage avance, et chaque tranche
 * reprend APRÈS le dernier geste tenté (un refusé n'est pas retenté dans le même passage). Un geste refusé (une fiche a changé
 * depuis, hors recette) reste, et la réponse le dit. Chaque annulation est journalisée (elle se rétablit), et chaque tranche
 * laisse à l'audit qui a cliqué et de qui étaient les gestes.
 */
export async function annulerGestesDeRecette(formData: FormData = new FormData()): Promise<ActionResult & { faits?: number; restants?: number; refus?: string[]; suite?: string | null }> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const demandes = formData.getAll("auteurId").map(String);
  const comptes = demandes.length
    ? await prismaBrut.user.findMany({ where: { id: { in: demandes } }, select: { id: true, name: true, role: true } })
    : [];
  const choix = auteursDeLaDemande({ id: r.u.id, name: r.u.name, role: r.u.role }, demandes, comptes);
  if ("error" in choix) return { ok: false, error: choix.error };
  const noms = new Map(choix.auteurs.map((a) => [a.id, a.name]));
  const liste = await gestesDeRecette(choix.auteurs.map((a) => a.id));
  const aTenter = aTenterApres(liste, fdStr(formData, "suite"));
  const fin = Date.now() + 45_000;
  let faits = 0;
  let dernier: GesteLu | null = null;
  const refus: string[] = [];
  for (const g of aTenter) {
    if (Date.now() > fin) break;
    dernier = g;
    // Les index DÉRIVÉS des documents nés de ce geste (texte du Drive, bibliothèque) d'abord : posés après coup par
    // l'indexation, ils empêcheraient le moteur de retirer les documents. Ils se recalculent ; une ligne déjà retirée est
    // pour le moteur « sans objet ».
    const { noeuds, pieces } = derivesAPurger(g);
    if (noeuds.length) await prismaBrut.driveTextIndex.deleteMany({ where: { nodeId: { in: noeuds } } }).catch(() => undefined);
    if (pieces.length) {
      await prismaBrut.bibliothequePassage.deleteMany({ where: { pieceId: { in: pieces } } }).catch(() => undefined);
      await prismaBrut.bibliothequeFiche.deleteMany({ where: { pieceId: { in: pieces } } }).catch(() => undefined);
    }
    const res = await annulerGeste(g.id, r.u);
    const qui = choix.auteurs.length > 1 ? `${noms.get(g.auteurId ?? "") ?? "?"} — ` : "";
    if ("refus" in res) refus.push(`${qui}« ${g.libelle} » (${g.creeLe.toISOString().slice(0, 16).replace("T", " ")} UTC) : ${res.refus}`);
    else faits++;
  }
  // Le passage continue APRÈS le dernier geste tenté, s'il en reste à tenter ; sinon il est allé au bout.
  const suite = dernier && dernier !== aTenter[aTenter.length - 1] ? curseurDe(dernier) : null;
  if (dernier) {
    const auteurs = choix.auteurs.map((a) => (a.id === r.u.id ? `${a.name} (lui-même)` : a.name)).join(" et ");
    await recordAudit({
      actorId: r.u.id, action: "UPDATE", module: "Administration",
      summary: `Défaire la recette — gestes de ${auteurs}, défaits par ${r.u.name} : ${faits} défait(s), ${refus.length} refusé(s), ${liste.length - faits} restant(s).`.slice(0, 500),
    });
  }
  revalidatePath("/admin/agir-comme");
  return { ok: true, faits, restants: liste.length - faits, refus: refus.slice(0, 40), suite, message: `${faits} geste(s) défait(s), ${liste.length - faits} restant(s).` };
}

/**
 * PURGER TOUTE LA RECETTE (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde rien : on repart à
 * zéro ») — chaque fiche née en « Agir comme » encore là, avec ses branches, même changée depuis, et ce que les annulations
 * passées ont laissé (`purge-de-recette.ts`). `mode=apercu` : RIEN n'est écrit, l'écran dit ce qui partirait et ce qui
 * resterait (et pourquoi) ; `mode=purger` : chaque ligne retirée est recopiée au journal — « Rétablir la purge » la recrée.
 * Le Super Admin RÉEL seulement, hors de toute vue. Par tranches : l'écran rappelle avec `suite` jusqu'au bout de la vague.
 */
export async function purgerLaRecette(formData: FormData = new FormData()): Promise<ActionResult & { bilan?: BilanDePurge }> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const appliquer = fdStr(formData, "mode") === "purger";
  const bilan = await purgerUneTranche(r.u, { appliquer, suite: fdStr(formData, "suite"), fin: Date.now() + TRANCHE_MS });
  if (appliquer && (bilan.purgees || bilan.echecs.length)) {
    await recordAudit({
      actorId: r.u.id, action: "DELETE", module: "Administration",
      summary: `Purge de la recette « Agir comme » par ${r.u.name} : ${bilan.purgees} fiche(s), ${bilan.lignes} ligne(s) retirée(s) — recopiées au journal, rétablissables ; ${bilan.gardees.length} gardée(s), ${bilan.echecs.length} échec(s).`.slice(0, 500),
    });
    revalidatePath("/admin/agir-comme");
  }
  return {
    ok: true,
    bilan: { ...bilan, attente: bilan.attente.slice(0, 80), gardees: bilan.gardees.slice(0, 80), echecs: bilan.echecs.slice(0, 40) },
    message: `${bilan.purgees} fiche(s) ${appliquer ? "purgée(s)" : "purgeable(s)"}, ${bilan.lignes} ligne(s).`,
  };
}

/**
 * CLORE LA RECETTE APRÈS LA PURGE (09/12/2026) — chaque geste « Agir comme » encore ouvert (et ceux du compte d'un Super Admin
 * sur les fiches de la recette) est annulé en LAISSANT ce que la purge a réglé ou que le système tient : seules les fiches
 * RÉELLES que le test avait touchées sont remises, jamais écrasées si quelqu'un les a changées depuis (le geste reste alors
 * ouvert, et la réponse dit pourquoi). `forcer=1` : le Super Admin a lu ces refus et referme quand même — ces fiches réelles
 * restent telles quelles. Le journal et l'audit restent.
 */
export async function cloreLaRecette(formData: FormData = new FormData()): Promise<ActionResult & { bilan?: BilanDeCloture }> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const forcer = fdStr(formData, "forcer") === "1";
  const bilan = await cloreUneTranche(r.u, { forcer, suite: fdStr(formData, "suite"), fin: Date.now() + TRANCHE_MS });
  if (bilan.clos || bilan.refus.length) {
    await recordAudit({
      actorId: r.u.id, action: "UPDATE", module: "Administration",
      summary: `Clôture de la recette « Agir comme » par ${r.u.name}${forcer ? " (fiches réelles changées depuis laissées telles quelles)" : ""} : ${bilan.clos} geste(s) clos, ${bilan.refus.length} refusé(s), ${bilan.restants} restant(s).`.slice(0, 500),
    });
  }
  revalidatePath("/admin/agir-comme");
  return { ok: true, bilan: { ...bilan, refus: bilan.refus.slice(0, 40) }, message: `${bilan.clos} geste(s) clos, ${bilan.restants} restant(s).` };
}

/** RÉTABLIR LA PURGE — chaque tranche de purge, de la plus récente à la plus ancienne, recrée ses lignes par le journal. */
export async function retablirLaPurge(): Promise<ActionResult & { bilan?: BilanDeRetablissement }> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const bilan = await retablirUneTranche(r.u, { fin: Date.now() + TRANCHE_MS });
  if (bilan.retablies || bilan.refus.length) {
    await recordAudit({
      actorId: r.u.id, action: "UPDATE", module: "Administration",
      summary: `Rétablissement de la purge de recette par ${r.u.name} : ${bilan.retablies} tranche(s) rétablie(s), ${bilan.refus.length} refusée(s), ${bilan.restantes} restante(s).`.slice(0, 500),
    });
  }
  revalidatePath("/admin/agir-comme");
  return { ok: true, bilan: { ...bilan, refus: bilan.refus.slice(0, 20) }, message: `${bilan.retablies} tranche(s) rétablie(s).` };
}

/**
 * NETTOYER L'INDEX D'ADAM APRÈS LA PURGE (Direction, 10/12/2026 : « nettoie-les ») — retire de la couche de connaissance
 * les entrées posées depuis le début de la recette « Agir comme » dont la source n'existe plus : documents des fichiers
 * purgés, travaux d'analyse, noms des contacts de test (`knowledge/orphelins.ts`). `mode=apercu` : RIEN n'est écrit ;
 * `mode=nettoyer` : la liste est relue ici, puis retirée — index dérivés, hors journal, recalculés si la source revient.
 * Le Super Admin RÉEL seulement, hors de toute vue.
 */
export async function nettoyerLIndexDeLaRecette(formData: FormData = new FormData()): Promise<ActionResult & { bilan?: BilanDuNettoyage }> {
  const r = await superAdminReel();
  if ("error" in r) return { ok: false, error: r.error };
  const depuis = await debutDeLaRecette();
  if (!depuis) return { ok: false, error: "Aucun geste « Agir comme » au journal : il n'y a pas de recette à nettoyer." };
  const appliquer = fdStr(formData, "mode") === "nettoyer";
  const orphelins = await lireLesOrphelinsDeLIndex({ depuis });
  const avec = await ceQuiPartAvec(orphelins);
  const retrait = appliquer ? await retirerLesOrphelinsDeLIndex(orphelins) : null;
  if (retrait && (retrait.documents || retrait.travaux || retrait.noms)) {
    await recordAudit({
      actorId: r.u.id, action: "DELETE", module: "Administration",
      summary: `Nettoyage de l'index d'Adam après la recette « Agir comme », par ${r.u.name} : ${retrait.documents} document(s) (${avec.passages} passage(s)), ${retrait.travaux + avec.travauxDesDocuments} travail(aux) d'analyse, ${retrait.noms} nom(s) dont la source n'existe plus — index dérivés, recalculés si la source revient.`.slice(0, 500),
    });
    revalidatePath("/admin/agir-comme");
  }
  const bilan = bilanDuNettoyage(depuis, orphelins, avec, retrait);
  const t = bilan.totaux;
  return { ok: true, bilan, message: `${t.documents} document(s) et ${t.noms} nom(s) ${appliquer ? "retirés" : "à retirer"} de l'index.` };
}
