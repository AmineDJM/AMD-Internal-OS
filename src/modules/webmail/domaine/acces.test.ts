import { describe, expect, it } from "vitest";
import {
  adresseAutorisee, controlerSaisie, sessionValable, doitRafraichirActivite, optionsCookieWebmail,
  COOKIE_WEBMAIL, CHEMIN_WEBMAIL, DUREE_SESSION_MS, INACTIVITE_MAX_MS,
} from "./acces";
import { apresEchec, estVerrouille, cleVerrouAdresse, cleVerrouIp, SEUIL_ADRESSE, SEUIL_IP } from "./verrouillage";
import { dossiersAffiches, badgeDossier, roleDuDossier } from "./dossiers";
import { preparerRedaction, lireAdresses, adressesInvalides, objetReponse, objetTransfert, texteVersHtml, type MessageLu } from "./redaction";

describe("webmail — les domaines admis", () => {
  it("accepte les deux domaines de l'entreprise, sans tenir compte de la casse ni des espaces", () => {
    expect(adresseAutorisee("prenom.nom@pharmagenedz.com")).toBe(true);
    expect(adresseAutorisee("  Prenom.Nom@AdventumDZ.com ")).toBe(true);
  });

  it("refuse toute autre adresse — y compris les sous-domaines et les domaines qui ne font que ressembler", () => {
    for (const a of [
      "x@gmail.com", "x@sous.pharmagenedz.com", "x@pharmagenedz.com.evil.io", "x@adventumdz.co", "pharmagenedz.com",
      "x@@pharmagenedz.com", "a b@pharmagenedz.com", "", null, undefined, `${"a".repeat(260)}@adventumdz.com`,
    ]) expect(adresseAutorisee(a as string), String(a)).toBe(false);
  });

  it("refuse la saisie AVANT tout appel : domaine, champs vides, longueurs folles", () => {
    expect(controlerSaisie("x@gmail.com", "secret")).toBe("domaine-refuse");
    expect(controlerSaisie("", "secret")).toBe("adresse-vide");
    expect(controlerSaisie("x@pharmagenedz.com", "")).toBe("mot-de-passe-vide");
    expect(controlerSaisie("x@pharmagenedz.com", "p".repeat(600))).toBe("saisie-trop-longue");
    expect(controlerSaisie("x@pharmagenedz.com", "secret")).toBeNull();
  });
});

describe("webmail — la session", () => {
  const t0 = new Date("2026-12-14T08:00:00Z");
  const plus = (ms: number) => new Date(t0.getTime() + ms);

  it("expire au plus tard 12 h après la connexion, même active", () => {
    const s = { expiresAt: plus(DUREE_SESSION_MS), lastSeenAt: plus(DUREE_SESSION_MS - 1000), revokedAt: null };
    expect(sessionValable(s, plus(DUREE_SESSION_MS - 1))).toBe(true);
    expect(sessionValable(s, plus(DUREE_SESSION_MS))).toBe(false);
  });

  it("expire après 2 h sans activité, et dès qu'elle est révoquée", () => {
    const s = { expiresAt: plus(DUREE_SESSION_MS), lastSeenAt: t0, revokedAt: null };
    expect(sessionValable(s, plus(INACTIVITE_MAX_MS - 1))).toBe(true);
    expect(sessionValable(s, plus(INACTIVITE_MAX_MS))).toBe(false);
    expect(sessionValable({ ...s, revokedAt: t0 }, plus(1))).toBe(false);
  });

  it("ne réécrit l'activité qu'une fois par minute", () => {
    expect(doitRafraichirActivite(t0, plus(59_000))).toBe(false);
    expect(doitRafraichirActivite(t0, plus(60_000))).toBe(true);
  });

  it("SÉPARATION : le cookie du webmail n'est pas celui de la plateforme et ne sort pas de /webmail", () => {
    expect(COOKIE_WEBMAIL).toBe("amd_webmail");
    expect(COOKIE_WEBMAIL).not.toMatch(/authjs|next-auth|amd_portal|amd_impersonate/);
    const o = optionsCookieWebmail(true);
    expect(o).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: CHEMIN_WEBMAIL });
    expect(o.path).toBe("/webmail");
    expect(o.maxAge).toBe(DUREE_SESSION_MS / 1000);
    expect(optionsCookieWebmail(false, 0)).toMatchObject({ secure: false, maxAge: 0, path: "/webmail" });
  });
});

describe("webmail — le verrouillage", () => {
  const t0 = new Date("2026-12-14T08:00:00Z");

  it("verrouille l'adresse au 5e échec, pour 15 min", () => {
    let etat = null as ReturnType<typeof apresEchec> | null;
    for (let i = 1; i < SEUIL_ADRESSE; i++) {
      etat = apresEchec(etat, SEUIL_ADRESSE, t0);
      expect(etat.verrouilleMaintenant).toBe(false);
      expect(estVerrouille(etat, t0)).toBe(false);
    }
    etat = apresEchec(etat, SEUIL_ADRESSE, t0);
    expect(etat.verrouilleMaintenant).toBe(true);
    expect(estVerrouille(etat, new Date(t0.getTime() + 14 * 60_000))).toBe(true);
    expect(estVerrouille(etat, new Date(t0.getTime() + 15 * 60_000))).toBe(false);
  });

  it("repart de zéro après 15 min sans essai", () => {
    let etat = apresEchec(null, SEUIL_ADRESSE, t0);
    etat = apresEchec(etat, SEUIL_ADRESSE, new Date(t0.getTime() + 16 * 60_000));
    expect(etat.failures).toBe(1);
  });

  it("double la durée au palier suivant, plafonnée à 2 h", () => {
    let etat = { failures: 9, lockedUntil: null, lastAttempt: t0 };
    const r = apresEchec(etat, SEUIL_ADRESSE, t0);
    expect(r.lockedUntil!.getTime() - t0.getTime()).toBe(30 * 60_000);
    etat = { failures: 99, lockedUntil: null, lastAttempt: t0 };
    expect(apresEchec(etat, SEUIL_ADRESSE, t0).lockedUntil!.getTime() - t0.getTime()).toBe(2 * 60 * 60_000);
  });

  it("le seuil par IP est plus haut (un bureau partage son IP), et les clés ne croisent pas celles de la plateforme", () => {
    expect(SEUIL_IP).toBeGreaterThan(SEUIL_ADRESSE);
    expect(cleVerrouAdresse(" X@PharmageneDZ.com ")).toBe("webmail:x@pharmagenedz.com");
    expect(cleVerrouIp("10.0.0.1")).toBe("webmail-ip:10.0.0.1");
  });
});

describe("webmail — les dossiers", () => {
  it("reconnaît les dossiers spéciaux (SPECIAL-USE, puis nom) et les range dans l'ordre usuel", () => {
    const l = dossiersAffiches([
      { path: "Perso", name: "Perso", role: "", unseen: 0, total: 3 },
      { path: "Trash", name: "Trash", role: "Trash", unseen: 2, total: 9 },
      { path: "INBOX", name: "INBOX", role: "", unseen: 4, total: 40 },
      { path: "Drafts", name: "Drafts", role: "Drafts", unseen: 0, total: 2 },
      { path: "Envoyés", name: "Envoyés", role: "", unseen: 0, total: 12 },
    ]);
    expect(l.map((d) => d.libelle)).toEqual(["Réception", "Envoyés", "Brouillons", "Corbeille", "Perso"]);
    expect(l.map(badgeDossier)).toEqual([4, 0, 2, 0, 0]);
    expect(roleDuDossier({ path: "Spam", name: "Spam", role: "" })).toBe("junk");
  });
});

describe("webmail — répondre et transférer", () => {
  const moi = "moi@pharmagenedz.com";
  const m: MessageLu = {
    uid: 7, subject: "Point budget", from: "Ali", fromAddr: "ali@adventumdz.com", to: "moi@pharmagenedz.com, sara@x.dz", cc: "kamel@y.dz",
    date: "2026-12-10T09:00:00Z", html: null, text: "Bonjour\nVoici le point.", attachments: [{ index: 0, filename: "a.pdf", contentType: "application/pdf", size: 10 }],
    messageId: "<m1@x>", references: ["<m0@x>"],
    toList: [{ name: "", address: "moi@pharmagenedz.com" }, { name: "Sara", address: "sara@x.dz" }],
    ccList: [{ name: "", address: "kamel@y.dz" }],
  };

  it("répondre : à l'expéditeur seul, Re: une fois, fil gardé, texte cité", () => {
    const b = preparerRedaction("repondre", m, moi, "INBOX");
    expect(b.to).toBe("Ali <ali@adventumdz.com>");
    expect(b.cc).toBe("");
    expect(b.subject).toBe("Re: Point budget");
    expect(b.inReplyTo).toBe("<m1@x>");
    expect(b.references).toEqual(["<m0@x>", "<m1@x>"]);
    expect(b.body).toContain("> Voici le point.");
    expect(objetReponse("RE: x")).toBe("RE: x");
  });

  it("répondre à tous : garde les autres destinataires et le Cc, jamais soi-même", () => {
    const b = preparerRedaction("repondre-tous", m, moi, "INBOX");
    expect(b.to).toBe("Ali <ali@adventumdz.com>");
    expect(lireAdresses(b.cc)).toEqual(["sara@x.dz", "kamel@y.dz"]);
    expect(b.cc).not.toContain(moi);
  });

  it("Reply-To l'emporte sur l'expéditeur", () => {
    const b = preparerRedaction("repondre", { ...m, replyTo: [{ name: "Liste", address: "liste@x.dz" }] }, moi, "INBOX");
    expect(b.to).toBe("Liste <liste@x.dz>");
  });

  it("transférer : Tr: une fois, destinataires vides, pièces jointes reprises", () => {
    const b = preparerRedaction("transferer", m, moi, "INBOX");
    expect(b.to).toBe("");
    expect(b.subject).toBe("Tr: Point budget");
    expect(b.transfert).toEqual({ mailbox: "INBOX", uid: 7, indexes: [0] });
    expect(b.body).toContain("Message transféré");
    expect(objetTransfert("Fwd: y")).toBe("Fwd: y");
  });

  it("lit et contrôle les adresses saisies ; le HTML écrit est échappé", () => {
    expect(lireAdresses("a@x.dz; B <b@y.dz>, a@x.dz")).toEqual(["a@x.dz", "b@y.dz"]);
    expect(adressesInvalides("a@x.dz, pasune, c@d")).toEqual(["pasune", "c@d"]);
    expect(texteVersHtml("<script>alert(1)</script>")).not.toContain("<script>");
  });
});
