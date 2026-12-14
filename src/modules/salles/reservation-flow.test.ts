import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA RÉSERVATION DE LA SALLE DE RÉUNION (14/12/2026), contre la base locale — chaque refus est prouvé CÔTÉ SERVEUR, par
 * les actions réelles : chevauchement (y compris deux clics simultanés), bout à bout permis, fin avant début, durée
 * nulle, passé, heures et durée maximale (réglables), modification qui chevaucherait, annulation qui libère et laisse sa
 * trace, droits (l'auteur ou les moyens généraux), notification de l'auteur. Et la contrainte d'exclusion de la base,
 * seule, sans le verrou des actions.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { annulerReservationMoyenGeneral, modifierReservationSalle, reserverMoyenGeneral } from "./actions";
import { annulationsDeLaSalle } from "./api";
import { decalerJour, instantAlger, jourAlger, joursDeLaSemaine } from "./partage";
import { estUnChevauchementRefuseParLaBase, estUnInterblocage } from "./infra/reservations";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zsalle${Date.now().toString(36)}`;
let SALLE_ID = "";
let IMENE: CurrentUser; // l'assistante de direction : « moyens généraux »
let KARIM: CurrentUser; // un délégué : réserve, ne gère que les siennes
let NADIA: CurrentUser; // une autre déléguée
// Le dimanche et le lundi de la semaine dans trois semaines (jours ouverts par défaut, à venir, dans l'horizon).
const DIMANCHE = joursDeLaSemaine(decalerJour(jourAlger(new Date()), 21))[0]!;
const LUNDI = decalerJour(DIMANCHE, 1);
const VENDREDI = decalerJour(DIMANCHE, 5);

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const reserver = (jour: string, debut: string, fin: string, objet = "Point", extra: Record<string, string> = {}) =>
  reserverMoyenGeneral(undefined, fd({ moyenId: SALLE_ID, debut: `${jour}T${debut}`, fin, objet, ...extra }));

async function compte(role: "DIRECTION_ASSISTANT" | "MEDICAL_DELEGATE", nom: string): Promise<CurrentUser> {
  const u = await prisma.user.create({ data: { name: `${TAG} ${nom}`, email: `${TAG}-${nom.toLowerCase()}@t.dz`, passwordHash: "x", role } });
  return { id: u.id, name: u.name, email: u.email, role: u.role, access: await getAccess(u.id, u.role), mustChangePassword: false } as CurrentUser;
}

suite("salle de réunion — réserver, modifier, annuler (serveur)", () => {
  beforeAll(async () => {
    IMENE = await compte("DIRECTION_ASSISTANT", "Imene");
    KARIM = await compte("MEDICAL_DELEGATE", "Karim");
    NADIA = await compte("MEDICAL_DELEGATE", "Nadia");
    const s = await prisma.moyenGeneral.create({ data: { reference: `MG-${TAG}`, type: "SALLE", libelle: `Salle ${TAG}`, capacite: 8 } });
    SALLE_ID = s.id;
  });

  beforeEach(async () => {
    ACTOR = KARIM;
    for (const k of Object.keys(process.env)) if (k.startsWith("SALLES_")) delete process.env[k];
    await prisma.moyenGeneralReservation.deleteMany({ where: { moyenId: SALLE_ID } });
  });

  afterAll(async () => {
    ACTOR = null;
    const ids = [IMENE?.id, KARIM?.id, NADIA?.id].filter(Boolean) as string[];
    await prisma.assistantGesteJournal.deleteMany({ where: { principalId: { in: ids } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => undefined);
    await prisma.moyenGeneral.deleteMany({ where: { id: SALLE_ID } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => undefined);
  });

  it("réserve un créneau libre et prévient l'auteur", async () => {
    const r = await reserver(DIMANCHE, "10:00", "11:00", "Comité", { participants: "6" });
    expect(r.ok, r.error).toBe(true);
    const ligne = await prisma.moyenGeneralReservation.findUniqueOrThrow({ where: { id: r.id! } });
    expect(ligne.debut.toISOString()).toBe(instantAlger(DIMANCHE, 10 * 60)!.toISOString());
    expect([ligne.statut, ligne.reserveParId, ligne.participants]).toEqual(["CONFIRMEE", KARIM.id, 6]);
    const n = await prisma.notification.findFirst({ where: { userId: KARIM.id, title: { startsWith: "Réservation confirmée" } }, orderBy: { createdAt: "desc" } });
    expect(n?.body).toMatch(/10:00–11:00 : Comité/);
    expect(n?.link).toContain(`/salles?jour=${DIMANCHE}`);
  });

  it("refuse un chevauchement en disant quel créneau est pris et par qui ; accepte le bout à bout", async () => {
    expect((await reserver(DIMANCHE, "10:00", "11:00", "Comité")).ok).toBe(true);
    ACTOR = NADIA;
    const refus = await reserver(DIMANCHE, "10:30", "11:30", "Formation");
    expect(refus.ok).toBe(false);
    expect(refus.error).toContain("10:00–11:00, réservée par");
    expect(refus.error).toContain(`${TAG} Karim (« Comité »)`);
    // Englobant, identique, inclus : refusés aussi.
    for (const [d, f] of [["09:00", "12:00"], ["10:00", "11:00"], ["10:15", "10:45"]] as const) expect((await reserver(DIMANCHE, d, f)).ok).toBe(false);
    // 11:00–12:00 puis 09:00–10:00 : bout à bout, permis.
    expect((await reserver(DIMANCHE, "11:00", "12:00")).ok).toBe(true);
    expect((await reserver(DIMANCHE, "09:00", "10:00")).ok).toBe(true);
    expect(await prisma.moyenGeneralReservation.count({ where: { moyenId: SALLE_ID, statut: "CONFIRMEE" } })).toBe(3);
  });

  it("refuse fin avant début, durée nulle, passé, hors heures, jour fermé, trop long, capacité dépassée", async () => {
    const hier = decalerJour(jourAlger(new Date()), -1);
    const cas: [string, string, string, RegExp, Record<string, string>?][] = [
      [DIMANCHE, "11:00", "10:00", /précède l'heure de début/],
      [DIMANCHE, "10:00", "10:00", /durée est nulle/],
      [hier, "10:00", "11:00", /dans le passé/],
      [DIMANCHE, "07:00", "08:30", /de 08:00 à 18:00/],
      [VENDREDI, "10:00", "11:00", /pas le vendredi/],
      [DIMANCHE, "08:00", "13:00", /au plus 4 h/],
      [DIMANCHE, "10:00", "11:00", /8 places : 9 participants/, { participants: "9" }],
    ];
    for (const [jour, d, f, attendu, extra] of cas) {
      const r = await reserver(jour, d, f, "Essai", extra);
      expect(r.ok, `${jour} ${d}-${f}`).toBe(false);
      expect(r.error).toMatch(attendu);
    }
    expect((await reserverMoyenGeneral(undefined, fd({ moyenId: SALLE_ID, debut: `${DIMANCHE}T10:00`, fin: "11:00", objet: "" }))).error).toMatch(/objet/);
    expect(await prisma.moyenGeneralReservation.count({ where: { moyenId: SALLE_ID } })).toBe(0);
  });

  it("les heures d'ouverture et la durée maximale se règlent (variables d'environnement), côté serveur", async () => {
    process.env.SALLES_HEURE_OUVERTURE = "07:00";
    process.env.SALLES_DUREE_MAX_MINUTES = "60";
    expect((await reserver(DIMANCHE, "07:00", "08:00")).ok).toBe(true);
    expect((await reserver(DIMANCHE, "09:00", "10:30")).error).toMatch(/au plus 1 h/);
  });

  it("modifier : vers un créneau libre oui ; vers un créneau pris non ; par un autre délégué non ; par les moyens généraux oui", async () => {
    const a = await reserver(LUNDI, "10:00", "11:00", "Point A");
    ACTOR = NADIA;
    const b = await reserver(LUNDI, "14:00", "15:00", "Point B");
    expect([a.ok, b.ok]).toEqual([true, true]);
    // Nadia ne touche pas à la réservation de Karim.
    expect((await modifierReservationSalle(undefined, fd({ id: a.id!, debut: `${LUNDI}T12:00`, fin: "13:00", objet: "Point A" }))).error).toMatch(/Seule la personne qui a réservé/);
    expect((await annulerReservationMoyenGeneral(fd({ id: a.id! }))).ok).toBe(false);
    ACTOR = KARIM;
    const chevauche = await modifierReservationSalle(undefined, fd({ id: a.id!, debut: `${LUNDI}T13:30`, fin: "14:30", objet: "Point A" }));
    expect(chevauche.ok).toBe(false);
    expect(chevauche.error).toContain(`14:00–15:00, réservée par ${TAG} Nadia`);
    // Se décaler sur son propre créneau (chevauchement avec soi-même) : permis.
    const glisse = await modifierReservationSalle(undefined, fd({ id: a.id!, debut: `${LUNDI}T10:30`, fin: "11:30", objet: "Point A déplacé" }));
    expect(glisse.ok, glisse.error).toBe(true);
    const lu = await prisma.moyenGeneralReservation.findUniqueOrThrow({ where: { id: a.id! } });
    expect([lu.debut.toISOString(), lu.objet]).toEqual([instantAlger(LUNDI, 10 * 60 + 30)!.toISOString(), "Point A déplacé"]);
    // Une modification qui sort des règles est refusée comme une réservation.
    expect((await modifierReservationSalle(undefined, fd({ id: a.id!, debut: `${LUNDI}T17:00`, fin: "19:00", objet: "Tard" }))).ok).toBe(false);
    // L'équipe des moyens généraux déplace la réservation de Nadia : Nadia est prévenue.
    ACTOR = IMENE;
    const parMG = await modifierReservationSalle(undefined, fd({ id: b.id!, debut: `${LUNDI}T15:00`, fin: "16:00", objet: "Point B" }));
    expect(parMG.ok, parMG.error).toBe(true);
    const n = await prisma.notification.findFirst({ where: { userId: NADIA.id, title: { startsWith: "Réservation modifiée" } } });
    expect(n?.body).toMatch(new RegExp(`Modifiée par ${TAG} Imene`));
  });

  it("annuler libère le créneau, laisse une trace (qui, quand, motif) et prévient l'auteur", async () => {
    const a = await reserver(LUNDI, "10:00", "11:00", "Revue");
    expect(a.ok).toBe(true);
    ACTOR = IMENE;
    const x = await annulerReservationMoyenGeneral(fd({ id: a.id!, motif: "Visite de l'inspection" }));
    expect(x.ok, x.error).toBe(true);
    expect((await prisma.moyenGeneralReservation.findUniqueOrThrow({ where: { id: a.id! } })).statut).toBe("ANNULEE");
    const traces = await annulationsDeLaSalle(SALLE_ID, instantAlger(LUNDI)!, instantAlger(decalerJour(LUNDI, 1))!);
    expect(traces).toHaveLength(1);
    expect(traces[0]).toMatchObject({ id: a.id, annuleParNom: `${TAG} Imene`, motif: "Visite de l'inspection", parNom: `${TAG} Karim` });
    const n = await prisma.notification.findFirst({ where: { userId: KARIM.id, title: { startsWith: "Réservation annulée" } } });
    expect(n?.body).toMatch(/annulée par .*Imene — Visite de l'inspection/);
    // Le créneau est libre : quelqu'un d'autre le prend.
    ACTOR = NADIA;
    expect((await reserver(LUNDI, "10:00", "11:00", "Autre")).ok).toBe(true);
    // Une réservation annulée ne se modifie plus.
    ACTOR = KARIM;
    expect((await modifierReservationSalle(undefined, fd({ id: a.id!, debut: `${LUNDI}T12:00`, fin: "13:00", objet: "Revue" }))).error).toMatch(/annulée/);
  });

  it("deux réservations simultanées du même créneau : une seule passe (verrou + contrainte)", async () => {
    // Six demandes lancées ensemble, sur 14:00–15:00 et 14:30–15:30 (qui se chevauchent).
    const issues = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      reserver(DIMANCHE, i % 2 ? "14:30" : "14:00", i % 2 ? "15:30" : "15:00", `Course ${i}`)));
    expect(issues.filter((r) => r.ok)).toHaveLength(1);
    for (const r of issues.filter((x) => !x.ok)) expect(r.error).toMatch(/déjà prise sur ce créneau/);
    expect(await prisma.moyenGeneralReservation.count({ where: { moyenId: SALLE_ID, statut: "CONFIRMEE" } })).toBe(1);
  });

  it("la base refuse seule deux réservations confirmées qui se chevauchent (contrainte d'exclusion, sans le verrou)", async () => {
    const creer = (debut: number, fin: number, statut: "CONFIRMEE" | "ANNULEE" = "CONFIRMEE") => prisma.moyenGeneralReservation.create({
      data: { moyenId: SALLE_ID, debut: instantAlger(LUNDI, debut)!, fin: instantAlger(LUNDI, fin)!, objet: "Direct", reserveParId: KARIM.id, statut },
    });
    // L'une après l'autre : la seconde est refusée pour chevauchement (23P01).
    await creer(600, 660);
    const refus = await creer(630, 690).catch((e: unknown) => e);
    expect(estUnChevauchementRefuseParLaBase(refus), String(refus)).toBe(true);
    // Simultanées : une seule passe (Postgres refuse l'autre, par chevauchement ou par interblocage).
    const [p, q] = await Promise.allSettled([creer(400, 460), creer(430, 490)]);
    expect([p.status, q.status].sort()).toEqual(["fulfilled", "rejected"]);
    const echec = [p, q].find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(estUnChevauchementRefuseParLaBase(echec.reason) || estUnInterblocage(echec.reason), String(echec.reason)).toBe(true);
    // Bout à bout et annulée : acceptées par la base.
    await expect(creer(660, 720)).resolves.toBeTruthy();
    await expect(creer(600, 720, "ANNULEE")).resolves.toBeTruthy();
    // Fin avant début : refusée par la base aussi.
    await expect(creer(800, 790)).rejects.toThrow();
  });
});
