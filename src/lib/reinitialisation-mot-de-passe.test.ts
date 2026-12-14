import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";

/**
 * « MOT DE PASSE OUBLIÉ » — goldens : adresse inconnue silencieuse, jeton haché, lien expiré, lien réutilisé, nouveau
 * lien qui invalide l'ancien, limite par adresse et par IP, repli Super Admin quand l'e-mail n'est pas configuré
 * ou échoue, sessions fermées après le changement.
 */

const envoi = vi.hoisted(() => ({ configure: false, ok: true, appels: [] as { to: string[]; text: string }[] }));
vi.mock("@/lib/mail-smart", () => ({
  smartMailConfigured: () => envoi.configure,
  sendSmartEmail: vi.fn(async (input: { to: string[]; text: string }) => {
    envoi.appels.push(input);
    return envoi.ok ? { ok: true, providerId: "banc" } : { ok: false, error: "refus du banc" };
  }),
}));
const notifs = vi.hoisted(() => ({ appels: [] as { roles: string[]; link?: string }[] }));
vi.mock("@/lib/notify", () => ({
  notifyRoles: vi.fn(async (roles: string[], input: { link?: string }) => { notifs.appels.push({ roles, link: input.link }); return []; }),
}));

const {
  demanderReinitialisation, emettreJeton, etatDuJeton, reinitialiserAvecJeton, empreinteJeton,
  cleReinitAdresse, cleReinitIp, LIMITE_PAR_ADRESSE, LIMITE_PAR_IP, DUREE_JETON_MIN, MESSAGES_JETON,
} = await import("./reinitialisation-mot-de-passe");

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1 FROM "PasswordResetToken" LIMIT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__mdpo__${Date.now()}`;
let n = 0;
/** Une IP propre à chaque demande : la limite par IP ne déborde pas d'un cas sur l'autre. */
const ipNeuve = () => `${TAG}-ip-${++n}`;
const APP_URL_AVANT = process.env.APP_URL;

let actifId = "";
const ACTIF = `${TAG}actif@t.dz`;
const INACTIF = `${TAG}inactif@t.dz`;

const jetonsDe = (userId: string) =>
  prisma.$queryRaw<{ tokenHash: string; usedAt: Date | null }[]>`SELECT "tokenHash", "usedAt" FROM "PasswordResetToken" WHERE "userId" = ${userId}`;

suite("mot de passe oublié — lien à usage unique, sans fuite d'existence de compte", () => {
  beforeAll(async () => {
    process.env.APP_URL = "https://erp.banc.test";
    const u = await prisma.user.create({ data: { name: `${TAG} Actif`, email: ACTIF, passwordHash: await bcrypt.hash("ancien-mdp-123", 4), role: "REGULATORY_ASSISTANT", mustChangePassword: true } });
    actifId = u.id;
    await prisma.user.create({ data: { name: `${TAG} Inactif`, email: INACTIF, passwordHash: "x", role: "REGULATORY_ASSISTANT", isActive: false } });
  });
  beforeEach(async () => {
    envoi.configure = false; envoi.ok = true; envoi.appels.length = 0; notifs.appels.length = 0;
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: TAG } } });
    await prisma.$executeRaw`DELETE FROM "PasswordResetToken" WHERE "userId" = ${actifId}`;
  });
  afterAll(async () => {
    if (APP_URL_AVANT === undefined) delete process.env.APP_URL; else process.env.APP_URL = APP_URL_AVANT;
    await prisma.loginAttempt.deleteMany({ where: { email: { contains: TAG } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actor: { email: { startsWith: TAG } } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  });

  it("adresse inconnue : rien n'est fait — ni jeton, ni e-mail, ni notification", async () => {
    envoi.configure = true;
    const r = await demanderReinitialisation({ email: `${TAG}personne@t.dz`, ip: ipNeuve() });
    expect(r.issue).toBe("ignoree");
    expect(envoi.appels).toHaveLength(0);
    expect(notifs.appels).toHaveLength(0);
  });

  it("compte désactivé : traité comme une adresse inconnue", async () => {
    envoi.configure = true;
    expect((await demanderReinitialisation({ email: INACTIF, ip: ipNeuve() })).issue).toBe("ignoree");
    expect(envoi.appels).toHaveLength(0);
  });

  it("e-mail configuré : le lien part, le jeton n'est stocké que haché, valable 30 min", async () => {
    envoi.configure = true;
    const avant = Date.now();
    const r = await demanderReinitialisation({ email: ACTIF.toUpperCase(), ip: ipNeuve() });
    expect(r.issue).toBe("email");
    expect(envoi.appels).toHaveLength(1);
    expect(envoi.appels[0].to).toEqual([ACTIF]);
    expect(envoi.appels[0].text).toContain(`https://erp.banc.test/reinitialiser/${r.jeton}`);
    const lignes = await jetonsDe(actifId);
    expect(lignes).toHaveLength(1);
    expect(lignes[0].tokenHash).toBe(empreinteJeton(r.jeton!));
    expect(lignes[0].tokenHash).not.toContain(r.jeton!);
    const [{ expiresAt }] = await prisma.$queryRaw<{ expiresAt: Date }[]>`SELECT "expiresAt" FROM "PasswordResetToken" WHERE "userId" = ${actifId}`;
    const minutes = (expiresAt.getTime() - avant) / 60_000;
    expect(minutes).toBeGreaterThan(DUREE_JETON_MIN - 1);
    expect(minutes).toBeLessThanOrEqual(DUREE_JETON_MIN + 1);
    expect(notifs.appels).toHaveLength(0);
  });

  it("e-mail non configuré : la demande part chez les Super Admins, sans jeton", async () => {
    const r = await demanderReinitialisation({ email: ACTIF, ip: ipNeuve() });
    expect(r.issue).toBe("super-admin");
    expect(notifs.appels).toEqual([{ roles: ["SUPER_ADMIN"], link: `/admin/users/${actifId}` }]);
    expect(await jetonsDe(actifId)).toHaveLength(0);
  });

  it("envoi refusé par le fournisseur : repli Super Admin, et le lien inutile est effacé", async () => {
    envoi.configure = true; envoi.ok = false;
    const r = await demanderReinitialisation({ email: ACTIF, ip: ipNeuve() });
    expect(r.issue).toBe("super-admin");
    expect(notifs.appels).toHaveLength(1);
    expect(await jetonsDe(actifId)).toHaveLength(0);
  });

  it("jeton expiré : refusé, le mot de passe ne change pas", async () => {
    const il_y_a_une_heure = new Date(Date.now() - 60 * 60_000);
    const jeton = await emettreJeton(actifId, null, il_y_a_une_heure);
    expect(await etatDuJeton(jeton)).toEqual({ valide: false, motif: "expire" });
    const r = await reinitialiserAvecJeton(jeton, "nouveau-mdp-1", "nouveau-mdp-1", null);
    expect(r).toEqual({ ok: false, error: MESSAGES_JETON.expire });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: actifId } });
    expect(await bcrypt.compare("nouveau-mdp-1", u.passwordHash)).toBe(false);
  });

  it("jeton inconnu : refusé", async () => {
    expect(await reinitialiserAvecJeton("x".repeat(43), "nouveau-mdp-1", "nouveau-mdp-1", null))
      .toEqual({ ok: false, error: MESSAGES_JETON.inconnu });
  });

  it("robustesse et confirmation vérifiées côté serveur, sans consommer le lien", async () => {
    const jeton = await emettreJeton(actifId, null);
    expect((await reinitialiserAvecJeton(jeton, "court", "court", null)).ok).toBe(false);
    expect((await reinitialiserAvecJeton(jeton, "nouveau-mdp-1", "autre-chose-1", null)).ok).toBe(false);
    expect((await etatDuJeton(jeton)).valide).toBe(true);
  });

  it("jeton valide : mot de passe posé, sessions fermées, changement forcé levé, audit ; puis réutilisation refusée", async () => {
    const session = await prisma.userSession.create({ data: { userId: actifId, expiresAt: new Date(Date.now() + 86_400_000) } });
    const jeton = await emettreJeton(actifId, null);

    const r = await reinitialiserAvecJeton(jeton, "nouveau-mdp-1", "nouveau-mdp-1", "10.0.0.1");
    expect(r).toEqual({ ok: true });
    const u = await prisma.user.findUniqueOrThrow({ where: { id: actifId } });
    expect(await bcrypt.compare("nouveau-mdp-1", u.passwordHash)).toBe(true);
    expect(u.mustChangePassword).toBe(false);
    expect((await prisma.userSession.findUniqueOrThrow({ where: { id: session.id } })).revokedAt).not.toBeNull();
    const audit = await prisma.auditLog.findFirst({ where: { actorId: actifId, summary: { contains: "réinitialisé par lien" } } });
    expect(audit?.ipAddress).toBe("10.0.0.1");

    // Réutilisation : refusée, et le mot de passe posé reste.
    expect(await etatDuJeton(jeton)).toEqual({ valide: false, motif: "utilise" });
    expect(await reinitialiserAvecJeton(jeton, "encore-un-autre-1", "encore-un-autre-1", null))
      .toEqual({ ok: false, error: MESSAGES_JETON.utilise });
    const apres = await prisma.user.findUniqueOrThrow({ where: { id: actifId } });
    expect(await bcrypt.compare("nouveau-mdp-1", apres.passwordHash)).toBe(true);
  });

  it("deux envois simultanés du même lien : un seul passe", async () => {
    const jeton = await emettreJeton(actifId, null);
    const [a, b] = await Promise.all([
      reinitialiserAvecJeton(jeton, "simultane-mdp-A", "simultane-mdp-A", null),
      reinitialiserAvecJeton(jeton, "simultane-mdp-B", "simultane-mdp-B", null),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
  });

  it("un nouveau lien invalide l'ancien", async () => {
    const ancien = await emettreJeton(actifId, null);
    const nouveau = await emettreJeton(actifId, null);
    expect((await etatDuJeton(ancien)).valide).toBe(false);
    expect((await etatDuJeton(nouveau)).valide).toBe(true);
  });

  it(`limite par adresse : au-delà de ${LIMITE_PAR_ADRESSE} demandes, plus rien n'est fait`, async () => {
    for (let i = 0; i < LIMITE_PAR_ADRESSE; i++) {
      expect((await demanderReinitialisation({ email: ACTIF, ip: ipNeuve() })).issue).toBe("super-admin");
    }
    expect((await demanderReinitialisation({ email: ACTIF, ip: ipNeuve() })).issue).toBe("limite");
    expect(notifs.appels).toHaveLength(LIMITE_PAR_ADRESSE);
    // Une adresse inconnue est comptée de la même façon (pas d'énumération par la limite).
    const inconnue = `${TAG}fantome@t.dz`;
    for (let i = 0; i < LIMITE_PAR_ADRESSE; i++) await demanderReinitialisation({ email: inconnue, ip: ipNeuve() });
    expect((await demanderReinitialisation({ email: inconnue, ip: ipNeuve() })).issue).toBe("limite");
    // La clé est préfixée : la connexion de la personne n'est pas verrouillée.
    expect(await prisma.loginAttempt.findUnique({ where: { email: ACTIF } })).toBeNull();
    expect(await prisma.loginAttempt.findUnique({ where: { email: cleReinitAdresse(ACTIF) } })).not.toBeNull();
  });

  it(`limite par IP : au-delà de ${LIMITE_PAR_IP} demandes depuis la même adresse IP, plus rien n'est fait`, async () => {
    const ip = ipNeuve();
    for (let i = 0; i < LIMITE_PAR_IP; i++) {
      expect((await demanderReinitialisation({ email: `${TAG}ip${i}@t.dz`, ip })).issue).toBe("ignoree");
    }
    expect((await demanderReinitialisation({ email: ACTIF, ip })).issue).toBe("limite");
    expect(notifs.appels).toHaveLength(0);
    expect(await prisma.loginAttempt.findUnique({ where: { email: cleReinitIp(ip) } })).not.toBeNull();
  });
});
