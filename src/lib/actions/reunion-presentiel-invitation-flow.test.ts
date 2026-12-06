import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { getCalendarEvents, type CalendarEventDTO } from "@/lib/calendar";
import { createMeeting, updateMeeting, setMeetingLink, respondToMeetingInvite } from "./meeting-actions";
import { respondToInvite } from "./calendar-actions";
import { repondreDepuisLAgenda } from "@/app/(app)/calendar/repondre-invitation";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * RECETTE 06/12 — « une réunion créée sans lien est en PRÉSENTIEL, pas en audiovisuel ; et le
 * bouton Accepter ne marche pas dessus ». Par les vraies actions, sur la vraie base.
 *
 * 1. LE FORMAT. Le formulaire partait sur « En ligne (lien) » ; créée sans lien, la réunion
 *    s'enregistrait en visio (`inPerson = false`, `meetLink = null`) — et l'agenda lui donnait sa
 *    fiche pour « lien visio ». Le lien décide désormais, côté serveur (`meetings/presentiel.ts`).
 * 2. L'ACCEPTATION. La réunion est projetée dans l'agenda de l'invité (`meeting:<id>`), mais la
 *    projection perdait l'invitation (aucune réponse, aucun invité) et la réponse d'agenda
 *    (`respondToInvite`), qui cherche un `CalendarInvite`, rendait « Invitation introuvable. ».
 *    Le bouton de l'agenda passe maintenant par la réponse de la RÉUNION (`repondre-invitation.ts`)
 *    — le banc joue CE chemin-là, pas une copie.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__reu0612__";
// La fenêtre de l'agenda lue par le banc (mois d'Alger, bien après aujourd'hui : rien d'autre n'y tombe par hasard).
const DU = new Date("2031-03-01T00:00:00Z");
const AU = new Date("2031-04-01T00:00:00Z");

async function actorFor(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}

const balayer = async () => {
  await prisma.meeting.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
  await prisma.calendarInvite.deleteMany({ where: { event: { title: { startsWith: TAG } } } }).catch(() => {});
  await prisma.calendarEvent.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
  await prisma.notification.deleteMany({ where: { user: { email: { startsWith: TAG } } } }).catch(() => {});
  await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
};

suite("Réunions — sans lien, en présentiel ; l'invitation s'accepte aussi depuis l'agenda (recette 06/12)", () => {
  let orgId = "", invId = "";
  let sansLienId = "", enLigneId = "";

  /** La réunion telle que l'agenda de `acteur` la projette. */
  const dansLAgenda = async (acteur: CurrentUser, meetingId: string): Promise<CalendarEventDTO | undefined> =>
    (await getCalendarEvents(acteur, DU, AU)).find((e) => e.id === `meeting:${meetingId}`);
  const reponsesALOrganisateur = (meetingId: string) =>
    prisma.notification.findMany({ where: { userId: orgId, title: "Réponse à une invitation", link: `/meetings/${meetingId}` }, orderBy: { createdAt: "asc" } });
  const creer = async (champs: Record<string, string>) => {
    const fd = new FormData();
    fd.set("scheduledAt", "2031-03-12T10:00");
    for (const [k, v] of Object.entries(champs)) fd.set(k, v);
    fd.append("participantIds", invId);
    const r = await createMeeting(undefined, fd);
    expect(r.ok, r.error).toBe(true);
    return r.id!;
  };

  beforeAll(async () => {
    await balayer();
    const mk = (s: string, role: SessionUser["role"]) =>
      prisma.user.create({ data: { name: `${TAG}${s}`, email: `${TAG}${s}@t.dz`, role, passwordHash: "x" } });
    orgId = (await mk("organisatrice", "DIRECTION")).id;
    // L'invité n'a PAS la vue globale : son agenda est cloisonné (organisateur OU participant).
    invId = (await mk("invite", "MEDICAL_DELEGATE")).id;
  });
  afterAll(balayer, 60_000);

  it("créée SANS lien — le formulaire d'avant (« En ligne », vidéo) — la réunion est EN PRÉSENTIEL ; un lien illisible n'y change rien", async () => {
    ACTOR = await actorFor(orgId, "DIRECTION");
    sansLienId = await creer({ title: `${TAG} Point équipe`, withVideo: "true", inPerson: "false" });
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: sansLienId } })).toMatchObject({ inPerson: true, meetLink: null });

    // Un champ forgé : « en ligne » avec un lien qui n'en est pas un.
    const forge = await creer({ title: `${TAG} Lien forgé`, inPerson: "false", meetLink: "pas un lien !" });
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: forge } })).toMatchObject({ inPerson: true, meetLink: null });
  });

  it("avec un lien, elle est en ligne ; « Présentiel » déclaré écarte un lien envoyé quand même", async () => {
    ACTOR = await actorFor(orgId, "DIRECTION");
    enLigneId = await creer({ title: `${TAG} Visio labo`, inPerson: "false", meetLink: "meet.google.com/abc-defg-hij" });
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: enLigneId } }))
      .toMatchObject({ inPerson: false, meetLink: "https://meet.google.com/abc-defg-hij" });

    const salle = await creer({ title: `${TAG} Comité en salle`, inPerson: "true", location: "Salle 2 — siège", meetLink: "https://zoom.us/j/1" });
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: salle } }))
      .toMatchObject({ inPerson: true, meetLink: null, location: "Salle 2 — siège" });
  });

  it("modifier : vider le lien la remet en présentiel ; en poser un la remet en ligne, l'effacer la rend au présentiel", async () => {
    ACTOR = await actorFor(orgId, "DIRECTION");
    const fd = new FormData();
    fd.set("id", enLigneId); fd.set("title", `${TAG} Visio labo`); fd.set("inPerson", "false"); fd.set("meetLink", "");
    expect((await updateMeeting(fd)).ok).toBe(true);
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: enLigneId } })).toMatchObject({ inPerson: true, meetLink: null });

    const lien = new FormData(); lien.set("id", enLigneId); lien.set("meetLink", "https://teams.microsoft.com/l/x");
    expect((await setMeetingLink(lien)).ok).toBe(true);
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: enLigneId } }))
      .toMatchObject({ inPerson: false, meetLink: "https://teams.microsoft.com/l/x" });

    const sans = new FormData(); sans.set("id", enLigneId); sans.set("meetLink", "");
    expect((await setMeetingLink(sans)).ok).toBe(true);
    expect(await prisma.meeting.findUniqueOrThrow({ where: { id: enLigneId } })).toMatchObject({ inPerson: true, meetLink: null });
  });

  it("dans l'agenda, une réunion sans lien n'est plus une visio — son lieu, aucun lien ; une ligne d'AVANT le correctif se lit de même", async () => {
    ACTOR = await actorFor(invId, "MEDICAL_DELEGATE");
    const ev = await dansLAgenda(ACTOR, sansLienId);
    expect(ev).toBeDefined();
    // Avant : `meetLink: "/meetings/<id>"` → « Rejoindre la visio » sur une réunion en salle.
    expect(ev).toMatchObject({ meetLink: null, location: "Présentiel — lieu à préciser", reunion: { id: sansLienId, href: `/meetings/${sansLienId}` } });

    // Une ligne écrite AVANT le correctif — « en ligne » sans lien — n'est pas migrée : elle se LIT en présentiel.
    const ancienne = await prisma.meeting.create({
      data: {
        title: `${TAG} Ancienne réunion`, slug: `${TAG}-ancienne`, publicToken: `${TAG}-ancienne-tok`,
        kind: "MEETING", status: "SCHEDULED", withVideo: true, inPerson: false, meetLink: null,
        scheduledAt: new Date("2031-03-20T09:00:00Z"), organizerId: orgId, participants: { create: [{ userId: invId }] },
      },
    });
    expect(await dansLAgenda(ACTOR, ancienne.id)).toMatchObject({ meetLink: null, location: "Présentiel — lieu à préciser" });
  });

  it("l'invité ACCEPTE depuis l'agenda, par le chemin du bouton — et l'organisatrice est notifiée UNE fois", async () => {
    ACTOR = await actorFor(invId, "MEDICAL_DELEGATE");
    const ev = await dansLAgenda(ACTOR, sansLienId);
    // L'invitation voyage avec la réunion : sa réponse et les participants (avant : `myStatus: null`, aucun invité,
    // donc aucun bouton « Accepter » dans l'agenda).
    expect(ev?.myStatus).toBe("INVITED");
    expect(ev?.invitees).toEqual([{ userId: invId, name: `${TAG}invite`, status: "INVITED" }]);

    // LA CAUSE : la réponse d'agenda ne connaît que les invitations d'agenda — une réunion n'y est pas.
    const viaAgenda = new FormData(); viaAgenda.set("eventId", ev!.id); viaAgenda.set("status", "ACCEPTED");
    expect(await respondToInvite(viaAgenda)).toEqual({ ok: false, error: "Invitation introuvable." });

    // LE BOUTON « Accepter » de l'agenda (`calendar-view.tsx` → `repondreDepuisLAgenda`).
    expect(await repondreDepuisLAgenda(ev!, "ACCEPTED")).toEqual({ ok: true });
    expect(await prisma.meetingParticipant.findUniqueOrThrow({ where: { meetingId_userId: { meetingId: sansLienId, userId: invId } } }))
      .toMatchObject({ response: "ACCEPTED" });
    expect((await dansLAgenda(ACTOR, sansLienId))?.myStatus).toBe("ACCEPTED");
    let notes = await reponsesALOrganisateur(sansLienId);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain("a accepté");

    // La même réponse redonnée sur la fiche (« Oui ») : rien ne change, l'organisatrice n'est pas re-notifiée.
    const fiche = new FormData(); fiche.set("id", sansLienId); fiche.set("response", "ACCEPTED");
    expect(await respondToMeetingInvite(fiche)).toEqual({ ok: true });
    expect(await reponsesALOrganisateur(sansLienId)).toHaveLength(1);

    // Un changement d'avis, lui, se dit.
    expect(await repondreDepuisLAgenda(ev!, "DECLINED")).toEqual({ ok: true });
    notes = await reponsesALOrganisateur(sansLienId);
    expect(notes).toHaveLength(2);
    expect(notes[1]!.body).toContain("a décliné");
  });

  it("l'organisatrice voit sa réunion sans bouton de réponse — elle se gère sur sa fiche", async () => {
    ACTOR = await actorFor(orgId, "DIRECTION");
    expect(await dansLAgenda(ACTOR, sansLienId)).toMatchObject({ isOrganizer: true, myStatus: null, reunion: { id: sansLienId } });
  });

  it("un rendez-vous d'agenda garde SA réponse (le même bouton, l'autre porte)", async () => {
    const rdv = await prisma.calendarEvent.create({
      data: {
        title: `${TAG} Rendez-vous pharmacien`, startAt: new Date("2031-03-14T09:00:00Z"),
        organizer: { connect: { id: orgId } }, invitees: { create: [{ userId: invId }] },
      },
    });
    ACTOR = await actorFor(invId, "MEDICAL_DELEGATE");
    const ev = (await getCalendarEvents(ACTOR, DU, AU)).find((e) => e.id === rdv.id);
    expect(ev?.reunion).toBeUndefined();
    expect(await repondreDepuisLAgenda(ev!, "TENTATIVE")).toEqual({ ok: true });
    expect(await prisma.calendarInvite.findUniqueOrThrow({ where: { eventId_userId: { eventId: rdv.id, userId: invId } } }))
      .toMatchObject({ status: "TENTATIVE" });
  });
});
