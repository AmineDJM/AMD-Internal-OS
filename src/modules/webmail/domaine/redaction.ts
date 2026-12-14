/**
 * RÉPONDRE, RÉPONDRE À TOUS, TRANSFÉRER — et l'écriture d'un message — les règles, pas l'écran.
 *
 * Une réponse part vers `Reply-To` s'il existe, sinon vers l'expéditeur. « Répondre à tous » garde le Cc et
 * n'écrit jamais à soi-même. L'objet prend « Re: » / « Tr: » UNE fois. Le fil est gardé par `In-Reply-To`
 * et `References`.
 *
 * Module PUR — partagé par l'écran (navigateur) et par la route d'envoi.
 */

export interface AdresseMail { name: string; address: string }

/** Le message tel que l'API du webmail le rend à l'écran. */
export interface MessageLu {
  uid: number;
  subject: string;
  from: string;
  fromAddr: string;
  to: string;
  cc: string;
  date: string | null;
  /** HTML DÉJÀ assaini par le serveur. */
  html: string | null;
  text: string | null;
  attachments: { index: number; filename: string; contentType: string; size: number }[];
  messageId?: string | null;
  references?: string[];
  replyTo?: AdresseMail[];
  toList?: AdresseMail[];
  ccList?: AdresseMail[];
}

export type ModeRedaction = "nouveau" | "repondre" | "repondre-tous" | "transferer" | "brouillon";

export interface Brouillon {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo: string | null;
  references: string[];
  /** Pièces jointes du message transféré à reprendre (index dans le message d'origine). */
  transfert: { mailbox: string; uid: number; indexes: number[] } | null;
  /** Brouillon en cours d'édition (uid dans « Brouillons »), à remplacer à l'enregistrement, à supprimer à l'envoi. */
  brouillonUid: number | null;
}

export const BROUILLON_VIDE: Brouillon = { to: "", cc: "", bcc: "", subject: "", body: "", inReplyTo: null, references: [], transfert: null, brouillonUid: null };

const norm = (a: string) => a.trim().toLowerCase();

/** Découpe une saisie « a@x.com, B <b@y.com>; c@z.com » en adresses (sans doublon, ordre gardé). */
export function lireAdresses(saisie: string): string[] {
  const out: string[] = [];
  const vus = new Set<string>();
  for (const morceau of (saisie ?? "").split(/[,;\n]+/)) {
    const m = /<([^<>\s]+@[^<>\s]+)>/.exec(morceau) ?? /([^\s<>"',;]+@[^\s<>"',;]+)/.exec(morceau);
    const a = m?.[1]?.trim();
    if (!a) continue;
    const k = norm(a);
    if (vus.has(k)) continue;
    vus.add(k);
    out.push(a);
  }
  return out;
}

/** Une adresse e-mail plausible (contrôle de forme, pas de validité). */
export function adresseValide(a: string): boolean {
  return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(a.trim());
}

/** Les adresses mal formées d'une saisie, pour les signaler avant l'envoi. */
export function adressesInvalides(saisie: string): string[] {
  return (saisie ?? "").split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)
    .filter((s) => { const l = lireAdresses(s); return l.length === 0 || !adresseValide(l[0]!); });
}

export function objetReponse(sujet: string): string {
  const s = (sujet ?? "").trim();
  return /^(re|rép|rep|aw|sv)\s*:/i.test(s) ? s : `Re: ${s}`;
}

export function objetTransfert(sujet: string): string {
  const s = (sujet ?? "").trim();
  return /^(tr|fwd?|wg)\s*:/i.test(s) ? s : `Tr: ${s}`;
}

const formatAdresse = (a: AdresseMail) => (a.name && a.name !== a.address ? `${a.name.replace(/[",<>]/g, "")} <${a.address}>` : a.address);

function dedoublonner(liste: readonly AdresseMail[], exclure: readonly string[]): AdresseMail[] {
  const skip = new Set(exclure.map(norm));
  const vus = new Set<string>();
  const out: AdresseMail[] = [];
  for (const a of liste) {
    const k = norm(a?.address ?? "");
    if (!k || skip.has(k) || vus.has(k)) continue;
    vus.add(k);
    out.push(a);
  }
  return out;
}

const dateFr = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short", timeZone: "Africa/Algiers" });
};

/** Le texte du message d'origine cité sous la réponse (« > » devant chaque ligne). */
export function citer(m: Pick<MessageLu, "from" | "fromAddr" | "date" | "text">): string {
  const qui = m.from && m.from !== m.fromAddr ? `${m.from} <${m.fromAddr}>` : m.fromAddr || m.from;
  const tete = `Le ${dateFr(m.date)}, ${qui} a écrit :`;
  const corps = (m.text ?? "").replace(/\r\n/g, "\n").split("\n").map((l) => `> ${l}`).join("\n");
  return `\n\n${tete}\n${corps}`;
}

function enteteTransfert(m: MessageLu): string {
  return [
    "",
    "",
    "-------- Message transféré --------",
    `De : ${m.from && m.from !== m.fromAddr ? `${m.from} <${m.fromAddr}>` : m.fromAddr}`,
    `Date : ${dateFr(m.date)}`,
    `Objet : ${m.subject}`,
    `À : ${m.to}`,
    ...(m.cc ? [`Cc : ${m.cc}`] : []),
    "",
    m.text ?? "",
  ].join("\n");
}

/**
 * Le brouillon de départ d'une réponse, d'une réponse à tous ou d'un transfert.
 * `moi` = l'adresse de la boîte : jamais parmi les destinataires d'une réponse.
 */
export function preparerRedaction(mode: Exclude<ModeRedaction, "nouveau" | "brouillon">, m: MessageLu, moi: string, mailbox: string): Brouillon {
  const refs = [...(m.references ?? []), ...(m.messageId ? [m.messageId] : [])].filter(Boolean);
  if (mode === "transferer") {
    return {
      ...BROUILLON_VIDE,
      subject: objetTransfert(m.subject),
      body: enteteTransfert(m),
      transfert: m.attachments.length ? { mailbox, uid: m.uid, indexes: m.attachments.map((a) => a.index) } : null,
    };
  }
  const expediteur: AdresseMail = { name: m.from, address: m.fromAddr };
  const repondreA = m.replyTo?.length ? m.replyTo : m.fromAddr ? [expediteur] : [];
  // Répondre à son propre message (depuis « Envoyés ») : la réponse va aux destinataires d'origine.
  const aMoiMeme = norm(m.fromAddr) === norm(moi);
  const principaux = aMoiMeme ? (m.toList ?? []) : repondreA;
  const to = dedoublonner(principaux, [moi]);
  const cc = mode === "repondre-tous"
    ? dedoublonner([...(aMoiMeme ? [] : (m.toList ?? [])), ...(m.ccList ?? [])], [moi, ...to.map((a) => a.address)])
    : [];
  return {
    ...BROUILLON_VIDE,
    to: to.map(formatAdresse).join(", "),
    cc: cc.map(formatAdresse).join(", "),
    subject: objetReponse(m.subject),
    body: citer(m),
    inReplyTo: m.messageId ?? null,
    references: refs,
  };
}

const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Le corps HTML d'un message écrit en texte : échappé, retours à la ligne gardés, citations en retrait. */
export function texteVersHtml(texte: string): string {
  const lignes = (texte ?? "").replace(/\r\n/g, "\n").split("\n");
  const html = lignes.map((l) => {
    const cite = /^>\s?/.test(l);
    const contenu = echapper(cite ? l.replace(/^>\s?/, "") : l) || "&nbsp;";
    return cite ? `<div style="border-left:2px solid #ccc;padding-left:8px;color:#555">${contenu}</div>` : `<div>${contenu}</div>`;
  }).join("");
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px">${html}</div>`;
}

/** Taille lisible d'une pièce jointe. */
export function tailleLisible(octets: number): string {
  if (!Number.isFinite(octets) || octets <= 0) return "";
  if (octets < 1024) return `${octets} o`;
  if (octets < 1024 * 1024) return `${Math.round(octets / 1024)} Ko`;
  return `${(octets / (1024 * 1024)).toFixed(1).replace(".", ",")} Mo`;
}
