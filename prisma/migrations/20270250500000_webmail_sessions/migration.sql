-- WEBMAIL AUTONOME (12/2026) — les sessions du webmail /webmail, indépendantes de celles de la plateforme.
-- Le cookie ne porte qu'un jeton aléatoire ; la table n'en garde que l'empreinte SHA-256, et le mot de passe de la
-- boîte Infomaniak CHIFFRÉ (AES-256-GCM). Une ligne disparaît à la déconnexion, à l'expiration ou à l'inactivité.
-- Idempotente : rejouable sans erreur. Aucune donnée existante n'est touchée.
CREATE TABLE IF NOT EXISTS "WebmailSession" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "displayName" TEXT,
    "passwordEnc" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "ipAddress" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "WebmailSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "WebmailSession_tokenHash_key" ON "WebmailSession"("tokenHash");
CREATE INDEX IF NOT EXISTS "WebmailSession_email_idx" ON "WebmailSession"("email");
CREATE INDEX IF NOT EXISTS "WebmailSession_expiresAt_idx" ON "WebmailSession"("expiresAt");
