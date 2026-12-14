import { prisma } from "@/lib/prisma";
import { sansBloquer } from "@/lib/journal";
import type { EtatCompteur } from "../domaine/verrouillage";

/**
 * Les compteurs d'échecs du webmail, rangés dans `LoginAttempt` sous des clés préfixées (`webmail:…`,
 * `webmail-ip:…`) — la table de la connexion de la plateforme, sans jamais toucher ses clés à elle.
 *
 * Comme `login-throttle.ts`, une panne de la base est journalisée et la connexion continue (fail-open) : le
 * fournisseur garde de son côté sa propre limite d'essais.
 */
export interface MagasinVerrous {
  lire(cle: string): Promise<EtatCompteur | null>;
  ecrire(cle: string, etat: EtatCompteur, ip: string | null): Promise<void>;
  effacer(cle: string): Promise<void>;
}

export const magasinVerrousPrisma: MagasinVerrous = {
  async lire(cle) {
    const row = await prisma.loginAttempt.findUnique({ where: { email: cle } }).catch(sansBloquer("webmail.verrous.lire", null));
    return row ? { failures: row.failures, lockedUntil: row.lockedUntil, lastAttempt: row.lastAttempt } : null;
  },
  async ecrire(cle, etat, ip) {
    await prisma.loginAttempt
      .upsert({
        where: { email: cle },
        create: { email: cle, ipAddress: ip, failures: etat.failures, lockedUntil: etat.lockedUntil, lastAttempt: etat.lastAttempt },
        update: { ipAddress: ip, failures: etat.failures, lockedUntil: etat.lockedUntil, lastAttempt: etat.lastAttempt },
      })
      .catch(sansBloquer("webmail.verrous.ecrire"));
  },
  async effacer(cle) {
    await prisma.loginAttempt.deleteMany({ where: { email: cle } }).catch(sansBloquer("webmail.verrous.effacer"));
  },
};
