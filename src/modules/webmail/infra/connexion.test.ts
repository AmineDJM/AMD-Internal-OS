import { describe, expect, it, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { seConnecter, lireSession, seDeconnecter, type DepsConnexion, type VerdictImap } from "./connexion";
import { empreinteJeton, type LigneSession, type MagasinSessions, type NouvelleSession } from "./sessions";
import type { MagasinVerrous } from "./verrous";
import type { EtatCompteur } from "../domaine/verrouillage";
import { INACTIVITE_MAX_MS, DUREE_SESSION_MS } from "../domaine/acces";

/**
 * LA CONNEXION AU WEBMAIL — le service, sans réseau ni base : le serveur IMAP, les sessions et les verrous sont des
 * doublures. Ce qui est tenu : domaine refusé (sans appel IMAP), mauvais mot de passe (compté), verrouillage (adresse,
 * IP : plus d'appel IMAP), serveur injoignable (pas compté), succès (session, mot de passe chiffré), et la SÉPARATION
 * des sessions du webmail et de la plateforme.
 */

const BON = "bon-mot-de-passe";
const IP = "203.0.113.7";

function doublures(opts: { verdict?: (email: string, pass: string) => VerdictImap } = {}) {
  let horloge = new Date("2026-12-14T08:00:00Z");
  const appelsImap: string[] = [];
  const sessions = new Map<string, NouvelleSession & { revokedAt: Date | null; lastSeenAt: Date }>();
  const verrous = new Map<string, EtatCompteur>();
  const journal: string[] = [];

  const magasinSessions: MagasinSessions = {
    async creer(s) { sessions.set(s.id, { ...s, revokedAt: null, lastSeenAt: s.maintenant }); },
    async parEmpreinte(h) {
      const s = [...sessions.values()].find((x) => x.tokenHash === h);
      return s ? ({ id: s.id, email: s.email, displayName: s.displayName, passwordEnc: s.passwordEnc, createdAt: s.maintenant, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt, revokedAt: s.revokedAt } satisfies LigneSession) : null;
    },
    async toucher(id, quand) { const s = sessions.get(id); if (s) s.lastSeenAt = quand; },
    async supprimer(id) { sessions.delete(id); },
    async purgerExpirees() { /* sans objet ici */ },
  };
  const magasinVerrous: MagasinVerrous = {
    async lire(cle) { return verrous.get(cle) ?? null; },
    async ecrire(cle, etat) { verrous.set(cle, { failures: etat.failures, lockedUntil: etat.lockedUntil, lastAttempt: etat.lastAttempt }); },
    async effacer(cle) { verrous.delete(cle); },
  };
  let n = 0;
  const deps: DepsConnexion = {
    sessions: magasinSessions,
    verrous: magasinVerrous,
    async verifierImap(email, passwordEnc) {
      appelsImap.push(email);
      const clair = passwordEnc.replace(/^chiffre:/, "");
      return opts.verdict ? opts.verdict(email, clair) : clair === BON ? "ok" : "refuse";
    },
    chiffrer: (p) => `chiffre:${p}`,
    async nomAffiche() { return "Prénom Nom"; },
    maintenant: () => horloge,
    jeton: () => `jeton-${++n}-${"x".repeat(30)}`,
    async journaliser(e) { journal.push(`${e.action} ${e.email}`); },
  };
  return {
    deps, appelsImap, sessions, verrous, journal,
    avancer(ms: number) { horloge = new Date(horloge.getTime() + ms); },
  };
}

const essai = (d: ReturnType<typeof doublures>, email: string, password: string, ip: string | null = IP) =>
  seConnecter({ email, password, ip, userAgent: "vitest" }, d.deps);

describe("webmail — connexion", () => {
  let d: ReturnType<typeof doublures>;
  beforeEach(() => { d = doublures(); });

  it("DOMAINE REFUSÉ : une adresse hors de l'entreprise n'est jamais essayée chez Infomaniak", async () => {
    for (const email of ["x@gmail.com", "x@sous.pharmagenedz.com", "x@pharmagenedz.com.evil.io"]) {
      expect((await essai(d, email, BON)).resultat).toBe("domaine-refuse");
    }
    expect(d.appelsImap).toEqual([]);
    expect(d.sessions.size).toBe(0);
    expect(d.verrous.size).toBe(0);
  });

  it("MAUVAIS MOT DE PASSE : refusé, compté sur l'adresse et sur l'IP, aucune session", async () => {
    const r = await essai(d, "Ali@PharmageneDZ.com", "faux");
    expect(r.resultat).toBe("identifiants-refuses");
    expect(r.jeton).toBeUndefined();
    expect(d.sessions.size).toBe(0);
    expect(d.verrous.get("webmail:ali@pharmagenedz.com")?.failures).toBe(1);
    expect(d.verrous.get(`webmail-ip:${IP}`)?.failures).toBe(1);
    expect(d.appelsImap).toEqual(["ali@pharmagenedz.com"]);
  });

  it("VERROUILLAGE PAR ADRESSE : après 5 échecs, même le bon mot de passe est refusé sans appel IMAP", async () => {
    for (let i = 0; i < 5; i++) expect((await essai(d, "ali@pharmagenedz.com", `faux-${i}`)).resultat).toBe("identifiants-refuses");
    expect(d.journal.some((l) => l.startsWith("LOGIN ali@pharmagenedz.com"))).toBe(true);
    const appels = d.appelsImap.length;
    expect((await essai(d, "ali@pharmagenedz.com", BON)).resultat).toBe("verrouille");
    expect(d.appelsImap.length).toBe(appels);
    expect(d.sessions.size).toBe(0);
    // Une autre boîte, depuis la même IP, n'est pas bloquée pour autant (seuil IP plus haut).
    expect((await essai(d, "sara@adventumdz.com", BON)).resultat).toBe("ok");
    // Le verrou se lève avec le temps.
    d.avancer(15 * 60_000);
    expect((await essai(d, "ali@pharmagenedz.com", BON)).resultat).toBe("ok");
    expect(d.verrous.has("webmail:ali@pharmagenedz.com")).toBe(false);
  });

  it("VERROUILLAGE PAR IP : on ne passe pas en revue les boîtes de l'entreprise depuis une même machine", async () => {
    for (let i = 0; i < 30; i++) await essai(d, `employe${i}@pharmagenedz.com`, "faux");
    const appels = d.appelsImap.length;
    expect((await essai(d, "nouvelle@pharmagenedz.com", BON)).resultat).toBe("verrouille");
    expect(d.appelsImap.length).toBe(appels);
    // Depuis une autre IP, la même boîte entre.
    expect((await essai(d, "nouvelle@pharmagenedz.com", BON, "198.51.100.1")).resultat).toBe("ok");
  });

  it("SERVEUR INJOIGNABLE : rien n'est compté (ce n'est pas la faute de la personne)", async () => {
    const x = doublures({ verdict: () => "injoignable" });
    for (let i = 0; i < 8; i++) expect((await essai(x, "ali@pharmagenedz.com", BON)).resultat).toBe("serveur-injoignable");
    expect(x.verrous.size).toBe(0);
  });

  it("SUCCÈS : session créée, mot de passe gardé CHIFFRÉ, jeton gardé en empreinte seulement, compteur remis à zéro", async () => {
    await essai(d, "ali@pharmagenedz.com", "faux");
    const r = await essai(d, " Ali@PharmageneDZ.com ", BON);
    expect(r.resultat).toBe("ok");
    expect(r.jeton).toBeTruthy();
    const [s] = [...d.sessions.values()];
    expect(s!.email).toBe("ali@pharmagenedz.com");
    expect(s!.passwordEnc).toBe(`chiffre:${BON}`);
    expect(s!.tokenHash).toBe(empreinteJeton(r.jeton!));
    expect(JSON.stringify(s)).not.toContain(r.jeton!);
    expect(s!.expiresAt.getTime() - s!.maintenant.getTime()).toBe(DUREE_SESSION_MS);
    expect(d.verrous.has("webmail:ali@pharmagenedz.com")).toBe(false);
  });
});

describe("webmail — la session", () => {
  it("se lit par son jeton ; ne rend jamais le mot de passe en clair ; expire à l'inactivité (et la ligne disparaît)", async () => {
    const d = doublures();
    const { jeton } = await essai(d, "ali@pharmagenedz.com", BON);
    const s = await lireSession(jeton, d.deps);
    expect(s?.email).toBe("ali@pharmagenedz.com");
    expect(s?.boite).toMatchObject({ email: "ali@pharmagenedz.com", imapHost: "mail.infomaniak.com", imapPort: 993, smtpPort: 465 });
    expect(s?.boite.passwordEnc).toBe(`chiffre:${BON}`); // seul le secret chiffré voyage
    expect(Object.values(s!.boite)).not.toContain(BON);
    expect(await lireSession("jeton-inconnu", d.deps)).toBeNull();
    expect(await lireSession(null, d.deps)).toBeNull();
    d.avancer(INACTIVITE_MAX_MS);
    expect(await lireSession(jeton, d.deps)).toBeNull();
    expect(d.sessions.size).toBe(0);
  });

  it("la déconnexion du webmail supprime SA ligne, et seulement elle", async () => {
    const d = doublures();
    const a = await essai(d, "ali@pharmagenedz.com", BON);
    const b = await essai(d, "ali@pharmagenedz.com", BON); // un deuxième appareil
    await seDeconnecter(a.jeton, IP, d.deps);
    expect(await lireSession(a.jeton, d.deps)).toBeNull();
    expect(await lireSession(b.jeton, d.deps)).not.toBeNull();
    expect(d.journal).toContain("LOGOUT ali@pharmagenedz.com");
  });
});

describe("webmail — SÉPARATION des sessions (webmail ≠ plateforme)", () => {
  const racine = process.cwd();
  const fichiers = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? fichiers(p) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
  const code = [...fichiers(path.join(racine, "src/modules/webmail")), ...fichiers(path.join(racine, "src/app/webmail"))];
  const sansCommentaires = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  it("PRÉMISSE : le parcours voit le code du webmail", () => {
    expect(code.length).toBeGreaterThan(10);
  });

  it("le webmail ne lit ni n'écrit la session de la plateforme (Auth.js, UserSession, `lib/session`)", () => {
    const fautes = code.filter((f) => /from\s+["'](@\/auth|next-auth[^"']*|@\/lib\/session[^"']*|@\/lib\/actions\/auth-actions)["']|userSession|authjs\.session-token|signOut\(/.test(sansCommentaires(f)));
    expect(fautes.map((f) => path.relative(racine, f))).toEqual([]);
  });

  it("la plateforme ne touche pas aux sessions du webmail (déconnexion, révocations)", () => {
    const plateforme = ["src/lib/actions/auth-actions.ts", "src/lib/session.ts", "src/auth.ts", "src/lib/actions/access-actions.ts"]
      .filter((f) => fs.existsSync(path.join(racine, f)));
    expect(plateforme.length).toBeGreaterThan(2);
    for (const f of plateforme) expect(sansCommentaires(path.join(racine, f)), f).not.toMatch(/WebmailSession|amd_webmail|modules\/webmail/);
  });

  it("chaque route d'écriture du webmail exige la preuve d'origine (anti-CSRF), et chaque route de boîte la session du webmail", () => {
    const routes = code.filter((f) => f.endsWith(`${path.sep}route.ts`));
    expect(routes.length).toBeGreaterThanOrEqual(9);
    for (const f of routes) {
      const src = sansCommentaires(f);
      const nom = path.relative(racine, f);
      if (/export async function POST/.test(src)) expect(src, nom).toMatch(/if \(!requeteDeConfiance\(req\)\) return requeteRefusee\(\);/);
      if (!/[\\/]api[\\/]connexion[\\/]route\.ts$/.test(f)) expect(src, nom).toMatch(/sessionDeLaRequete\(req\)|seDeconnecter\(/);
    }
  });
});
