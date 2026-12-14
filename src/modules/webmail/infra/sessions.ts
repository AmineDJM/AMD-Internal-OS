import crypto from "crypto";
import { prisma } from "@/lib/prisma";

/**
 * LES SESSIONS DU WEBMAIL — table `WebmailSession`, propre au webmail (aucun lien avec `UserSession`).
 *
 * Le navigateur ne garde qu'un JETON aléatoire (cookie httpOnly) ; la base n'en garde que l'empreinte SHA-256 :
 * une fuite de la table ne donne aucun cookie valable. La ligne porte aussi le mot de passe de la boîte, CHIFFRÉ
 * (AES-256-GCM, `encryptSecret` de `lib/mail.ts`) — il n'est jamais renvoyé au navigateur, et il disparaît avec la
 * ligne : à la déconnexion, à l'expiration, ou quand Infomaniak le refuse.
 *
 * Requêtes SQL écrites à la main : le client Prisma n'est pas régénéré depuis une branche de travail, et la table
 * est petite et simple (migration `20270250500000_webmail_sessions`).
 */

export interface LigneSession {
  id: string;
  email: string;
  displayName: string | null;
  passwordEnc: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface NouvelleSession {
  id: string;
  tokenHash: string;
  email: string;
  displayName: string | null;
  passwordEnc: string;
  maintenant: Date;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

/** Ce dont la connexion et la lecture de session ont besoin — injectable dans les tests. */
export interface MagasinSessions {
  creer(s: NouvelleSession): Promise<void>;
  parEmpreinte(tokenHash: string): Promise<LigneSession | null>;
  toucher(id: string, quand: Date): Promise<void>;
  supprimer(id: string): Promise<void>;
  purgerExpirees(maintenant: Date, inactiviteMaxMs: number): Promise<void>;
}

/** Un jeton de session neuf (256 bits) et son empreinte. */
export function nouveauJeton(): string {
  return crypto.randomBytes(32).toString("base64url");
}
export function empreinteJeton(jeton: string): string {
  return crypto.createHash("sha256").update(jeton, "utf8").digest("hex");
}
export function nouvelId(): string {
  return crypto.randomUUID();
}

export const magasinSessionsPrisma: MagasinSessions = {
  async creer(s) {
    await prisma.$executeRaw`
      INSERT INTO "WebmailSession" ("id", "tokenHash", "email", "displayName", "passwordEnc", "createdAt", "lastSeenAt", "expiresAt", "ipAddress", "userAgent")
      VALUES (${s.id}, ${s.tokenHash}, ${s.email}, ${s.displayName}, ${s.passwordEnc}, ${s.maintenant}, ${s.maintenant}, ${s.expiresAt}, ${s.ipAddress}, ${s.userAgent})`;
  },
  async parEmpreinte(tokenHash) {
    const rows = await prisma.$queryRaw<LigneSession[]>`
      SELECT "id", "email", "displayName", "passwordEnc", "createdAt", "lastSeenAt", "expiresAt", "revokedAt"
      FROM "WebmailSession" WHERE "tokenHash" = ${tokenHash} LIMIT 1`;
    return rows[0] ?? null;
  },
  async toucher(id, quand) {
    await prisma.$executeRaw`UPDATE "WebmailSession" SET "lastSeenAt" = ${quand} WHERE "id" = ${id}`;
  },
  async supprimer(id) {
    await prisma.$executeRaw`DELETE FROM "WebmailSession" WHERE "id" = ${id}`;
  },
  async purgerExpirees(maintenant, inactiviteMaxMs) {
    const seuil = new Date(maintenant.getTime() - inactiviteMaxMs);
    await prisma.$executeRaw`
      DELETE FROM "WebmailSession"
      WHERE "expiresAt" <= ${maintenant} OR "lastSeenAt" < ${seuil} OR "revokedAt" IS NOT NULL`;
  },
};
