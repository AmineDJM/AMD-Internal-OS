import { prisma } from "@/lib/prisma";
import { sansBloquer } from "@/lib/journal";
import { typeDeDepot } from "@/lib/drive/mime-nom";
import { sanitizeMailHtml } from "@/platform/mail/assainir";
import {
  loadInbox, getMessage, getAttachment, sendMail, saveDraft, deleteDraft, setMessageFlag, moveMessage, deleteMessage,
  listRecentContacts, friendlyMailError, classifyMailError, type MailAttachment, type SendOptions,
} from "@/lib/mail";
import { DOMAINES_WEBMAIL } from "../domaine/acces";
import { adressesInvalides, lireAdresses, texteVersHtml, type MessageLu } from "../domaine/redaction";
import { fermerSessionRefusee, type SessionWebmail } from "./connexion";

/**
 * LA BOÎTE DU WEBMAIL — chaque geste passe par `lib/mail.ts` (même pool IMAP, même verrou par boîte, même
 * disjoncteur que le reste de l'application) avec la boîte de la SESSION : aucune fonction ne prend une adresse
 * en argument, on ne peut donc pas ouvrir la boîte de quelqu'un d'autre.
 */

/** Une erreur de boîte déjà traduite pour l'écran ; `reconnexion` = la session est tombée (mot de passe changé). */
export class ErreurBoite extends Error {
  constructor(message: string, readonly statut: number, readonly reconnexion = false) {
    super(message);
    this.name = "ErreurBoite";
  }
}

/** Traduit une erreur IMAP/SMTP ; un refus d'identifiants ferme la session (le mot de passe a changé chez Infomaniak). */
async function traduire(session: SessionWebmail, e: unknown): Promise<ErreurBoite> {
  if (e instanceof ErreurBoite) return e;
  if (classifyMailError(e) === "AUTH_FAILED") {
    await fermerSessionRefusee(session);
    return new ErreurBoite("Votre mot de passe a été refusé par le serveur de messagerie. Reconnectez-vous.", 401, true);
  }
  return new ErreurBoite(friendlyMailError(e), 502);
}

async function avec<T>(session: SessionWebmail, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) { throw await traduire(session, e); }
}

/** Un chemin de dossier IMAP raisonnable (le serveur refusera de toute façon un dossier inconnu). */
export function cheminDossier(brut: string | null | undefined): string {
  const p = (brut ?? "").trim();
  if (!p || p.length > 300 || /[\r\n\0]/.test(p)) return "INBOX";
  return p;
}

export async function listerBoite(session: SessionWebmail, opts: { mailbox: string; limit: number; dossiers: boolean; recherche?: string }) {
  return avec(session, () => loadInbox(session.boite, opts.mailbox, opts.limit, opts.dossiers, opts.recherche));
}

/** Le message, corps HTML ASSAINI côté serveur (l'écran l'affiche en plus dans un cadre sans script). */
export async function lireMessage(session: SessionWebmail, mailbox: string, uid: number): Promise<MessageLu | null> {
  const m = await avec(session, () => getMessage(session.boite, mailbox, uid));
  if (!m) return null;
  return { ...m, html: m.html ? sanitizeMailHtml(m.html) : null };
}

export async function pieceJointe(session: SessionWebmail, mailbox: string, uid: number, index: number) {
  return avec(session, () => getAttachment(session.boite, mailbox, uid, index));
}

export async function marquer(session: SessionWebmail, mailbox: string, uid: number, drapeau: "seen" | "flagged", actif: boolean) {
  return avec(session, () => setMessageFlag(session.boite, mailbox, uid, drapeau, actif));
}

export async function deplacer(session: SessionWebmail, mailbox: string, uid: number, cible: string) {
  return avec(session, () => moveMessage(session.boite, mailbox, uid, cible));
}

export async function supprimer(session: SessionWebmail, mailbox: string, uid: number) {
  return avec(session, () => deleteMessage(session.boite, mailbox, uid));
}

// ───────────────────────────── Rédaction ─────────────────────────────

/** Pièces jointes : 25 Mo au total (la limite usuelle des serveurs de messagerie), 20 fichiers au plus. */
export const TAILLE_MAX_PIECES = 25 * 1024 * 1024;
export const NOMBRE_MAX_PIECES = 20;

export interface Redaction {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo: string | null;
  references: string[];
  fichiers: File[];
  /** Pièces d'un message transféré, relues dans la boîte de la session. */
  transfert: { mailbox: string; uid: number; indexes: number[] } | null;
  brouillonUid: number | null;
}

const nettoyerEntete = (s: string, max = 998) => s.replace(/[\r\n]+/g, " ").trim().slice(0, max);

/** Lit le formulaire de rédaction (multipart) — tout ce qui vient du navigateur est borné ici. */
export function lireRedaction(fd: FormData): Redaction {
  const s = (k: string) => (typeof fd.get(k) === "string" ? String(fd.get(k)) : "");
  let transfert: Redaction["transfert"] = null;
  try {
    const t = JSON.parse(s("transfert") || "null") as Redaction["transfert"];
    if (t && typeof t.uid === "number" && Array.isArray(t.indexes)) {
      transfert = { mailbox: cheminDossier(t.mailbox), uid: Math.trunc(t.uid), indexes: t.indexes.filter((i) => Number.isInteger(i) && i >= 0).slice(0, NOMBRE_MAX_PIECES) };
    }
  } catch { transfert = null; }
  let references: string[] = [];
  try {
    const r = JSON.parse(s("references") || "[]");
    if (Array.isArray(r)) references = r.filter((x): x is string => typeof x === "string").map((x) => nettoyerEntete(x, 300)).slice(-30);
  } catch { references = []; }
  const brouillon = Number(s("brouillonUid"));
  return {
    to: nettoyerEntete(s("to"), 4000),
    cc: nettoyerEntete(s("cc"), 4000),
    bcc: nettoyerEntete(s("bcc"), 4000),
    subject: nettoyerEntete(s("subject"), 500),
    body: s("body").slice(0, 500_000),
    inReplyTo: s("inReplyTo") ? nettoyerEntete(s("inReplyTo"), 300) : null,
    references,
    fichiers: fd.getAll("attachments").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && (f as File).size > 0),
    transfert,
    brouillonUid: Number.isInteger(brouillon) && brouillon > 0 ? brouillon : null,
  };
}

async function piecesDe(session: SessionWebmail, r: Redaction): Promise<MailAttachment[]> {
  const pieces: MailAttachment[] = [];
  for (const f of r.fichiers.slice(0, NOMBRE_MAX_PIECES)) {
    const nom = (f.name || "piece-jointe").replace(/[\r\n"\\/]/g, "_").slice(0, 200);
    pieces.push({ filename: nom, content: Buffer.from(await f.arrayBuffer()), contentType: typeDeDepot(nom, f.type) });
  }
  if (r.transfert) {
    for (const i of r.transfert.indexes) {
      const a = await avec(session, () => getAttachment(session.boite, r.transfert!.mailbox, r.transfert!.uid, i));
      if (a) pieces.push({ filename: a.filename, content: a.content, contentType: a.contentType });
    }
  }
  if (pieces.length > NOMBRE_MAX_PIECES) throw new ErreurBoite(`${NOMBRE_MAX_PIECES} pièces jointes au plus.`, 400);
  const total = pieces.reduce((n, p) => n + p.content.length, 0);
  if (total > TAILLE_MAX_PIECES) throw new ErreurBoite("Les pièces jointes dépassent 25 Mo au total.", 400);
  return pieces;
}

function versOptions(r: Redaction, pieces: MailAttachment[]): SendOptions {
  return {
    to: lireAdresses(r.to).join(", "),
    cc: lireAdresses(r.cc).join(", ") || undefined,
    bcc: lireAdresses(r.bcc).join(", ") || undefined,
    subject: r.subject || "(sans objet)",
    text: r.body,
    html: texteVersHtml(r.body),
    inReplyTo: r.inReplyTo ?? undefined,
    references: r.references,
    attachments: pieces,
  };
}

/** Envoie le message (SMTP Infomaniak, copie dans « Envoyés ») ; supprime le brouillon d'où il venait. */
export async function envoyer(session: SessionWebmail, r: Redaction): Promise<void> {
  const fautives = [...adressesInvalides(r.to), ...adressesInvalides(r.cc), ...adressesInvalides(r.bcc)];
  if (fautives.length) throw new ErreurBoite(`Adresse invalide : ${fautives.slice(0, 3).join(", ")}`, 400);
  if (lireAdresses(r.to).length + lireAdresses(r.cc).length + lireAdresses(r.bcc).length === 0) {
    throw new ErreurBoite("Indiquez au moins un destinataire.", 400);
  }
  if (lireAdresses(`${r.to},${r.cc},${r.bcc}`).length > 100) throw new ErreurBoite("100 destinataires au plus.", 400);
  const pieces = await piecesDe(session, r);
  await avec(session, () => sendMail(session.boite, versOptions(r, pieces)));
  if (r.brouillonUid) await deleteDraft(session.boite, r.brouillonUid).catch(sansBloquer("webmail.envoyer.supprimerBrouillon"));
}

/** Enregistre le brouillon dans « Brouillons » (remplace la version précédente). */
export async function enregistrerBrouillon(session: SessionWebmail, r: Redaction): Promise<{ uid: number | null }> {
  const pieces = await piecesDe(session, r);
  return avec(session, () => saveDraft(session.boite, versOptions(r, pieces), r.brouillonUid));
}

// ───────────────────────────── Carnet d'adresses ─────────────────────────────

/**
 * Le carnet pour l'autocomplétion : les collègues (comptes actifs de la plateforme aux adresses de l'entreprise —
 * un employé connecté y a droit, c'est l'annuaire interne) et les correspondants récents de la boîte.
 */
export async function carnet(session: SessionWebmail): Promise<{ name: string; address: string }[]> {
  const parAdresse = new Map<string, { name: string; address: string }>();
  const collegues = await prisma.user.findMany({
    where: { isActive: true, OR: DOMAINES_WEBMAIL.map((d) => ({ email: { endsWith: `@${d}`, mode: "insensitive" as const } })) },
    select: { name: true, email: true },
    orderBy: { name: "asc" },
    take: 1000,
  }).catch(sansBloquer("webmail.carnet.collegues", [] as { name: string; email: string }[]));
  for (const u of collegues) {
    const a = u.email.trim().toLowerCase();
    if (a && a !== session.email && !parAdresse.has(a)) parAdresse.set(a, { name: u.name, address: a });
  }
  const recents = await listRecentContacts(session.boite).catch(sansBloquer("webmail.carnet.recents", [] as { name: string; address: string }[]));
  for (const c of recents) if (c.address && !parAdresse.has(c.address)) parAdresse.set(c.address, c);
  return [...parAdresse.values()].slice(0, 1500);
}
