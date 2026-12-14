import { prisma } from "@/lib/prisma";
import { recordAudit } from "@/lib/audit";
import { sansBloquer } from "@/lib/journal";
import { encryptSecret, mailDiagnostic, closeMailConnection, type MailboxAccess } from "@/lib/mail";
import {
  controlerSaisie, normaliserAdresse, sessionValable, doitRafraichirActivite,
  DUREE_SESSION_MS, INACTIVITE_MAX_MS, SERVEUR_INFOMANIAK, type ResultatConnexion,
} from "../domaine/acces";
import { apresEchec, cleVerrouAdresse, cleVerrouIp, estVerrouille, SEUIL_ADRESSE, SEUIL_IP } from "../domaine/verrouillage";
import { magasinSessionsPrisma, empreinteJeton, nouveauJeton, nouvelId, type LigneSession, type MagasinSessions } from "./sessions";
import { magasinVerrousPrisma, type MagasinVerrous } from "./verrous";

/**
 * LA CONNEXION AU WEBMAIL — une vraie connexion IMAP chez Infomaniak, rien d'autre.
 *
 * Aucun mot de passe n'est créé : c'est celui de la boîte. L'ordre compte :
 *   1. la saisie (domaine de l'entreprise) — refusée SANS contacter Infomaniak ni la base ;
 *   2. les verrous (adresse, IP) — un compte verrouillé n'est pas essayé chez le fournisseur ;
 *   3. la connexion IMAP réelle (une seule tentative, sans réessai) ;
 *   4. succès : compteur de l'adresse remis à zéro, session créée (mot de passe chiffré), jeton rendu.
 *
 * Un échec d'identifiants compte sur les deux verrous ; un serveur qui ne répond pas ne compte pas (ce n'est pas la
 * faute de la personne). Les dépendances sont injectables : le service se teste sans réseau ni base.
 */

export type VerdictImap = "ok" | "refuse" | "injoignable";

export interface DepsConnexion {
  sessions: MagasinSessions;
  verrous: MagasinVerrous;
  verifierImap(email: string, passwordEnc: string): Promise<VerdictImap>;
  chiffrer(motDePasse: string): string;
  nomAffiche(email: string): Promise<string | null>;
  maintenant(): Date;
  jeton(): string;
  journaliser(evt: { action: "LOGIN" | "LOGOUT"; email: string; ip: string | null; resume: string }): Promise<void>;
}

/** Le verdict IMAP à partir du diagnostic : un refus d'identifiants, ou une commande refusée sans cause sûre, compte comme un échec. */
async function verifierImapInfomaniak(email: string, passwordEnc: string): Promise<VerdictImap> {
  const d = await mailDiagnostic({ email, passwordEnc, imapHost: SERVEUR_INFOMANIAK.imapHost, imapPort: SERVEUR_INFOMANIAK.imapPort });
  if (d.ok) return "ok";
  // Une saturation, une IP bloquée ou un délai dépassé ne disent rien du mot de passe : on ne compte pas.
  if (d.category === "TOO_MANY_CONNECTIONS" || d.category === "IP_BLOCKED" || d.category === "TIMEOUT") return "injoignable";
  return "refuse";
}

export const depsConnexionReelles: DepsConnexion = {
  sessions: magasinSessionsPrisma,
  verrous: magasinVerrousPrisma,
  verifierImap: verifierImapInfomaniak,
  chiffrer: encryptSecret,
  async nomAffiche(email) {
    // Le nom de la personne si elle a un compte sur la plateforme — sinon l'adresse seule.
    const u = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { name: true } })
      .catch(sansBloquer("webmail.nomAffiche", null));
    return u?.name ?? null;
  },
  maintenant: () => new Date(),
  jeton: nouveauJeton,
  async journaliser(evt) {
    await recordAudit({ actorId: null, action: evt.action, module: "Webmail", summary: evt.resume, ipAddress: evt.ip });
  },
};

export interface SaisieConnexion { email: string; password: string; ip: string | null; userAgent: string | null }

export interface IssueConnexion {
  resultat: ResultatConnexion;
  jeton?: string;
  expiresAt?: Date;
}

export async function seConnecter(saisie: SaisieConnexion, deps: DepsConnexion = depsConnexionReelles): Promise<IssueConnexion> {
  const refus = controlerSaisie(saisie.email, saisie.password);
  if (refus) return { resultat: refus };

  const email = normaliserAdresse(saisie.email);
  const maintenant = deps.maintenant();
  const cleAdresse = cleVerrouAdresse(email);
  const cleIp = saisie.ip ? cleVerrouIp(saisie.ip) : null;

  const [etatAdresse, etatIp] = await Promise.all([deps.verrous.lire(cleAdresse), cleIp ? deps.verrous.lire(cleIp) : null]);
  if (estVerrouille(etatAdresse, maintenant) || estVerrouille(etatIp, maintenant)) return { resultat: "verrouille" };

  const passwordEnc = deps.chiffrer(saisie.password);
  const verdict = await deps.verifierImap(email, passwordEnc);

  if (verdict === "injoignable") return { resultat: "serveur-injoignable" };

  if (verdict === "refuse") {
    const nAdresse = apresEchec(etatAdresse, SEUIL_ADRESSE, maintenant);
    await deps.verrous.ecrire(cleAdresse, nAdresse, saisie.ip);
    if (cleIp) await deps.verrous.ecrire(cleIp, apresEchec(etatIp, SEUIL_IP, maintenant), saisie.ip);
    if (nAdresse.verrouilleMaintenant) {
      await deps.journaliser({ action: "LOGIN", email, ip: saisie.ip, resume: `Webmail : boîte ${email} verrouillée après ${nAdresse.failures} échecs` });
    }
    return { resultat: "identifiants-refuses" };
  }

  await deps.verrous.effacer(cleAdresse);
  await deps.sessions.purgerExpirees(maintenant, INACTIVITE_MAX_MS).catch(sansBloquer("webmail.purgerExpirees"));
  const jeton = deps.jeton();
  const expiresAt = new Date(maintenant.getTime() + DUREE_SESSION_MS);
  await deps.sessions.creer({
    id: nouvelId(),
    tokenHash: empreinteJeton(jeton),
    email,
    displayName: await deps.nomAffiche(email),
    passwordEnc,
    maintenant,
    expiresAt,
    ipAddress: saisie.ip,
    userAgent: saisie.userAgent?.slice(0, 400) ?? null,
  });
  await deps.journaliser({ action: "LOGIN", email, ip: saisie.ip, resume: `Webmail : connexion de ${email}` });
  return { resultat: "ok", jeton, expiresAt };
}

/** La session du webmail, telle que les routes et les pages la voient — jamais le mot de passe en clair. */
export interface SessionWebmail {
  id: string;
  email: string;
  displayName: string | null;
  expiresAt: Date;
  /** Ce qu'il faut à `lib/mail.ts` pour ouvrir la boîte (secret chiffré, serveurs fixes). */
  boite: MailboxAccess;
}

function versSession(l: LigneSession): SessionWebmail {
  return {
    id: l.id,
    email: l.email,
    displayName: l.displayName,
    expiresAt: l.expiresAt,
    boite: {
      id: `webmail:${l.id}`,
      email: l.email,
      displayName: l.displayName,
      passwordEnc: l.passwordEnc,
      ...SERVEUR_INFOMANIAK,
    },
  };
}

/**
 * Lit la session d'un jeton : expirée, inactive ou révoquée ⇒ supprimée (le mot de passe chiffré part avec elle)
 * et `null`. L'activité est rafraîchie au plus une fois par minute.
 */
export async function lireSession(
  jeton: string | null | undefined,
  deps: Pick<DepsConnexion, "sessions" | "maintenant"> = depsConnexionReelles,
): Promise<SessionWebmail | null> {
  if (!jeton || jeton.length > 200) return null;
  const ligne = await deps.sessions.parEmpreinte(empreinteJeton(jeton));
  if (!ligne) return null;
  const maintenant = deps.maintenant();
  if (!sessionValable(ligne, maintenant)) {
    await deps.sessions.supprimer(ligne.id).catch(sansBloquer("webmail.lireSession.supprimer"));
    return null;
  }
  if (doitRafraichirActivite(ligne.lastSeenAt, maintenant)) {
    await deps.sessions.toucher(ligne.id, maintenant).catch(sansBloquer("webmail.lireSession.toucher"));
  }
  return versSession(ligne);
}

/** Déconnexion du webmail : la ligne (et le mot de passe chiffré) disparaît. La session de la plateforme n'est pas touchée. */
export async function seDeconnecter(
  jeton: string | null | undefined,
  ip: string | null,
  deps: Pick<DepsConnexion, "sessions" | "maintenant" | "journaliser"> = depsConnexionReelles,
): Promise<void> {
  if (!jeton) return;
  const ligne = await deps.sessions.parEmpreinte(empreinteJeton(jeton));
  if (!ligne) return;
  await deps.sessions.supprimer(ligne.id);
  await deps.journaliser({ action: "LOGOUT", email: ligne.email, ip, resume: `Webmail : déconnexion de ${ligne.email}` });
}

/** Infomaniak a refusé le mot de passe en cours de session (changé entre-temps) : la session tombe. */
export async function fermerSessionRefusee(session: SessionWebmail, deps: Pick<DepsConnexion, "sessions"> = depsConnexionReelles): Promise<void> {
  await deps.sessions.supprimer(session.id).catch(sansBloquer("webmail.fermerSessionRefusee"));
  closeMailConnection(session.email);
}
