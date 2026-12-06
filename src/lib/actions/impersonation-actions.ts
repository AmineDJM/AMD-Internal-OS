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
