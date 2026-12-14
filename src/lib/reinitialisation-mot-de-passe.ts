import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { sansBloquer } from "@/lib/journal";
import { clearAttempts, recordFailure } from "@/lib/login-throttle";
import { peutSeConnecter } from "@/lib/missions/agent/account";
import { sendSmartEmail, smartMailConfigured } from "@/lib/mail-smart";
import { notifyRoles } from "@/lib/notify";

/**
 * « MOT DE PASSE OUBLIÉ » — la personne retrouve l'accès SEULE, sans qu'aucun mot de passe transite.
 *
 * Deux voies, choisies par la configuration et jamais par la personne (décision du 14/12/2026) :
 *   1. le courrier « smart » est configuré (`MAIL_PROVIDER` + `MAIL_API_KEY` + `MAIL_FROM`) et `APP_URL` est posé :
 *      un e-mail porte un LIEN À USAGE UNIQUE valable 30 min ; la personne choisit elle-même son nouveau mot de passe ;
 *   2. sinon (ou si l'envoi échoue) : la DEMANDE arrive chez les Super Admins (notification), qui réinitialisent
 *      depuis la fiche du compte (`adminResetPassword`, changement imposé à la connexion suivante).
 *
 * Règles tenues ici :
 *   - le message affiché est TOUJOURS le même (`MESSAGE_DEMANDE_RECUE`), que le compte existe ou non — l'action
 *     publique renvoie avant même d'appeler `demanderReinitialisation` (voir `after()` dans l'action) ;
 *   - le jeton n'est JAMAIS stocké en clair : seule son empreinte SHA-256 est en base (32 octets aléatoires —
 *     une empreinte rapide suffit, rien à « deviner » par dictionnaire) ;
 *   - limite de fréquence par adresse ET par IP, sur le compteur `LoginAttempt` (clés préfixées : ne gêne jamais
 *     la connexion elle-même) ;
 *   - le lien n'est jamais construit depuis l'en-tête `Host` de la requête (empoisonnement du lien) : `APP_URL` seul.
 *
 * Accès à la table `PasswordResetToken` par SQL brut : le client Prisma d'un worktree est celui du dépôt principal,
 * régénéré ailleurs ; le SQL brut marche avec ou sans le modèle généré, et la table est décrite dans `schema.prisma`.
 */

export const MESSAGE_DEMANDE_RECUE =
  "Si un compte actif correspond à cette adresse, la demande a bien été prise en compte : vous recevrez un e-mail avec un lien, ou votre administrateur vous contactera.";

export const DUREE_JETON_MIN = 30;
export const LIMITE_PAR_ADRESSE = 3;
export const LIMITE_PAR_IP = 10;
export const LONGUEUR_MIN_MOT_DE_PASSE = 8;

export const cleReinitAdresse = (email: string) => `reinit:${email.trim().toLowerCase()}`;
export const cleReinitIp = (ip: string) => `reinit-ip:${ip}`;

export const empreinteJeton = (jeton: string): string => createHash("sha256").update(jeton, "utf8").digest("hex");

/** Une date en texte UTC, castée `::timestamp` côté SQL : indépendant du fuseau de la session Postgres. */
const utc = (d: Date): string => d.toISOString();

const urlDeLApp = (): string => (process.env.APP_URL || process.env.NEXTAUTH_URL || process.env.AUTH_URL || "").trim().replace(/\/+$/, "");

/** La voie e-mail est-elle utilisable ? (courrier configuré ET adresse publique de l'app connue). */
export function voieEmailDisponible(): boolean {
  return smartMailConfigured() && /^https?:\/\//.test(urlDeLApp());
}

export type IssueDemande =
  | "limite"        // trop de demandes pour cette adresse ou cette IP : rien n'est fait
  | "ignoree"       // aucun compte connectable pour cette adresse : rien n'est fait
  | "email"         // lien envoyé par e-mail
  | "super-admin";  // demande transmise aux Super Admins

export interface DemandeReinitialisation {
  email: string;
  ip: string | null;
  /** Injection pour les tests : la date courante. */
  maintenant?: Date;
}

/**
 * Traite une demande « mot de passe oublié ». Ne lève pas (sauf panne de base au moment du jeton) ; le résultat ne
 * doit JAMAIS remonter à l'écran — il sert au journal et aux tests.
 */
export async function demanderReinitialisation(d: DemandeReinitialisation): Promise<{ issue: IssueDemande; jeton?: string }> {
  const email = d.email.trim().toLowerCase();
  const maintenant = d.maintenant ?? new Date();

  // LA LIMITE D'ABORD, avant toute lecture de compte : une adresse inconnue compte comme une connue (anti-énumération).
  const parAdresse = await recordFailure(cleReinitAdresse(email), d.ip);
  const parIp = d.ip ? await recordFailure(cleReinitIp(d.ip), d.ip) : { failures: 0 };
  if (parAdresse.failures > LIMITE_PAR_ADRESSE || parIp.failures > LIMITE_PAR_IP) {
    console.warn("[mot-de-passe-oublie] limite atteinte", { adresse: parAdresse.failures, ip: parIp.failures });
    return { issue: "limite" };
  }

  // Même résolution que la connexion (`auth.ts`) : insensible à la casse, le plus ancien compte d'abord.
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, email: true, isActive: true, isSystem: true },
  });
  // Compte inexistant, désactivé ou système (Adam) : rien, en silence.
  if (!user || !peutSeConnecter(user)) return { issue: "ignoree" };

  if (voieEmailDisponible()) {
    const jeton = await emettreJeton(user.id, d.ip, maintenant);
    const lien = `${urlDeLApp()}/reinitialiser/${jeton}`;
    const envoi = await sendSmartEmail({
      to: [user.email],
      subject: "Réinitialisation de votre mot de passe — AMD Internal OS",
      text: [
        `Bonjour ${user.name},`,
        "",
        "Une demande de réinitialisation du mot de passe de votre compte AMD Internal OS a été faite.",
        `Pour choisir un nouveau mot de passe, ouvrez ce lien (valable ${DUREE_JETON_MIN} minutes, utilisable une seule fois) :`,
        lien,
        "",
        "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe actuel reste valable.",
      ].join("\n"),
    });
    if (envoi.ok) {
      await recordAudit({
        actorId: user.id, action: "UPDATE", module: "Authentification", ipAddress: d.ip,
        summary: "Mot de passe oublié : lien de réinitialisation envoyé par e-mail",
      }).catch(sansBloquer("reinitialisation-mot-de-passe.audit-envoi"));
      return { issue: "email", jeton };
    }
    // L'envoi a échoué : le lien ne servira pas — on l'efface et la demande part chez le Super Admin.
    console.error("[mot-de-passe-oublie] envoi impossible, repli Super Admin :", envoi.error);
    await prisma.$executeRaw`DELETE FROM "PasswordResetToken" WHERE "userId" = ${user.id} AND "usedAt" IS NULL`
      .catch(sansBloquer("reinitialisation-mot-de-passe.effacer-jeton"));
  }

  await notifyRoles(["SUPER_ADMIN"], {
    type: "GENERIC",
    title: `Mot de passe oublié : ${user.name}`,
    body: `${user.email} demande la réinitialisation de son mot de passe depuis la page de connexion. Vérifiez la demande auprès de la personne, puis réinitialisez depuis sa fiche (changement imposé à la connexion suivante).`,
    link: `/admin/users/${user.id}`,
  });
  await recordAudit({
    actorId: user.id, action: "UPDATE", module: "Authentification", ipAddress: d.ip,
    summary: "Mot de passe oublié : demande transmise aux Super Admins",
  }).catch(sansBloquer("reinitialisation-mot-de-passe.audit-repli"));
  return { issue: "super-admin" };
}

/** Émet un jeton neuf : les liens non utilisés du compte sont effacés (seul le dernier e-mail compte). */
export async function emettreJeton(userId: string, ip: string | null, maintenant = new Date()): Promise<string> {
  const jeton = randomBytes(32).toString("base64url");
  const expire = new Date(maintenant.getTime() + DUREE_JETON_MIN * 60_000);
  const id = `c${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  await prisma.$transaction([
    prisma.$executeRaw`DELETE FROM "PasswordResetToken" WHERE "userId" = ${userId} AND "usedAt" IS NULL`,
    prisma.$executeRaw`INSERT INTO "PasswordResetToken" ("id", "userId", "tokenHash", "expiresAt", "ipAddress", "createdAt")
      VALUES (${id}, ${userId}, ${empreinteJeton(jeton)}, ${utc(expire)}::timestamp, ${ip}, ${utc(maintenant)}::timestamp)`,
  ]);
  return jeton;
}

export type EtatJeton = { valide: true; email: string } | { valide: false; motif: "inconnu" | "utilise" | "expire" };

/** Lecture seule, pour la page : le lien est-il encore bon ? */
export async function etatDuJeton(jeton: string, maintenant = new Date()): Promise<EtatJeton> {
  if (typeof jeton !== "string" || jeton.length < 20) return { valide: false, motif: "inconnu" };
  const lignes = await prisma.$queryRaw<{ expiresAt: Date; usedAt: Date | null; email: string; isActive: boolean; isSystem: boolean }[]>`
    SELECT t."expiresAt", t."usedAt", u."email", u."isActive", u."isSystem"
    FROM "PasswordResetToken" t JOIN "User" u ON u."id" = t."userId"
    WHERE t."tokenHash" = ${empreinteJeton(jeton)} LIMIT 1`;
  const l = lignes[0];
  if (!l || !peutSeConnecter(l)) return { valide: false, motif: "inconnu" };
  if (l.usedAt) return { valide: false, motif: "utilise" };
  if (l.expiresAt <= maintenant) return { valide: false, motif: "expire" };
  return { valide: true, email: l.email };
}

export const MESSAGES_JETON: Record<"inconnu" | "utilise" | "expire", string> = {
  inconnu: "Ce lien de réinitialisation n'est pas valable. Refaites une demande depuis la page de connexion.",
  utilise: "Ce lien a déjà servi. Connectez-vous avec votre nouveau mot de passe, ou refaites une demande.",
  expire: "Ce lien a expiré. Refaites une demande depuis la page de connexion.",
};

/**
 * Pose le nouveau mot de passe. Le jeton est CONSOMMÉ atomiquement (un seul `UPDATE … WHERE usedAt IS NULL AND
 * expiresAt > maintenant`) : deux envois simultanés du même lien ne passent pas tous les deux. Ensuite : mot de
 * passe posé sur toutes les variantes de casse de l'adresse (comme `adminResetPassword`), verrou de connexion levé,
 * TOUTES les sessions fermées, autres liens effacés, trace au journal d'audit.
 */
export async function reinitialiserAvecJeton(
  jeton: string, motDePasse: string, confirmation: string, ip: string | null, maintenant = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (typeof motDePasse !== "string" || motDePasse.length < LONGUEUR_MIN_MOT_DE_PASSE) {
    return { ok: false, error: `Mot de passe trop court (min. ${LONGUEUR_MIN_MOT_DE_PASSE} caractères).` };
  }
  if (motDePasse !== confirmation) return { ok: false, error: "Les deux mots de passe ne correspondent pas." };

  const etat = await etatDuJeton(jeton, maintenant);
  if (!etat.valide) return { ok: false, error: MESSAGES_JETON[etat.motif] };

  const reclames = await prisma.$queryRaw<{ userId: string }[]>`
    UPDATE "PasswordResetToken" SET "usedAt" = ${utc(maintenant)}::timestamp
    WHERE "tokenHash" = ${empreinteJeton(jeton)} AND "usedAt" IS NULL AND "expiresAt" > ${utc(maintenant)}::timestamp
    RETURNING "userId"`;
  const userId = reclames[0]?.userId;
  if (!userId) return { ok: false, error: MESSAGES_JETON.utilise };

  const cible = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (!cible) return { ok: false, error: MESSAGES_JETON.inconnu };
  const ids = (await prisma.user.findMany({
    where: { email: { equals: cible.email, mode: "insensitive" } }, select: { id: true },
  })).map((u) => u.id);

  const passwordHash = await bcrypt.hash(motDePasse, 10);
  await prisma.$transaction([
    prisma.user.updateMany({ where: { id: { in: ids } }, data: { passwordHash, mustChangePassword: false } }),
    prisma.userSession.updateMany({ where: { userId: { in: ids }, revokedAt: null }, data: { revokedAt: maintenant } }),
    prisma.$executeRaw`DELETE FROM "PasswordResetToken" WHERE "userId" = ${userId} AND "usedAt" IS NULL`,
  ]);
  await clearAttempts(cible.email.toLowerCase());
  await recordAudit({
    actorId: userId, action: "UPDATE", module: "Authentification", ipAddress: ip,
    summary: "Mot de passe réinitialisé par lien « mot de passe oublié » — toutes les sessions fermées",
  }).catch(sansBloquer("reinitialisation-mot-de-passe.audit-reinit"));
  return { ok: true };
}
