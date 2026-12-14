"use client";

import * as React from "react";
import {
  RefreshCw, Search, Send, Reply, ReplyAll, Forward, Trash2, MailOpen, Mail as MailIcon, Paperclip, X, Loader2,
  ChevronLeft, PenSquare, LogOut, Inbox, FileEdit, Archive, ShieldAlert, Folder, Star, Image as ImageIcon, Save, Menu,
} from "lucide-react";
import { Input, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  dossiersAffiches, badgeDossier, preparerRedaction, tailleLisible, lireAdresses, adressesInvalides,
  BROUILLON_VIDE, ENTETE_WEBMAIL, CHEMIN_CONNEXION_WEBMAIL,
  type DossierImap, type DossierAffiche, type MessageLu, type Brouillon, type RoleDossier,
} from "../partage";

/**
 * LE WEBMAIL — trois volets, comme toutes les messageries : dossiers · liste · lecture.
 * Sur téléphone, les trois volets deviennent trois écrans successifs (la flèche « retour » remonte d'un cran).
 *
 * Tout passe par l'API du webmail (`/webmail/api/*`) avec l'en-tête `x-webmail` ; une réponse 401 « reconnexion »
 * renvoie à la page de connexion du webmail — jamais à celle de la plateforme.
 */

interface Enveloppe {
  uid: number;
  subject: string;
  from: string;
  fromAddr: string;
  to?: string;
  date: string | null;
  seen: boolean;
  flagged?: boolean;
}

type Volet = "dossiers" | "liste" | "lecture";
interface Contact { name: string; address: string }

const PAS = 50;

const ICONE: Record<RoleDossier, React.ComponentType<{ className?: string }>> = {
  inbox: Inbox, sent: Send, drafts: FileEdit, archive: Archive, junk: ShieldAlert, trash: Trash2,
};

class Reconnexion extends Error {}

/** Un appel à l'API du webmail ; 401 « reconnexion » ⇒ page de connexion du webmail. */
async function appel<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, credentials: "same-origin", headers: { ...(init?.headers ?? {}), [ENTETE_WEBMAIL]: "1" } });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string; reconnexion?: boolean };
  if (r.status === 401 || data.reconnexion) {
    window.location.assign(CHEMIN_CONNEXION_WEBMAIL);
    throw new Reconnexion("Session expirée.");
  }
  if (!r.ok) throw new Error(data.error ?? "Une erreur est survenue.");
  return data;
}

function dateCourte(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const memeJour = d.toDateString() === now.toDateString();
  return memeJour
    ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "2-digit" });
}

function dateLongue(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" });
}

const imagesDistantes = (html: string | null) => !!html && /<img[^>]+src\s*=\s*["']?https?:/i.test(html);

/** Le document du cadre de lecture : HTML déjà assaini, aucun script, images distantes bloquées tant qu'on ne les demande pas. */
function documentDuCadre(html: string, images: boolean): string {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src ${images ? "https: http: data:" : "data:"}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.45;margin:0;padding:4px;color:#111;word-wrap:break-word;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}</style></head><body>${html}</body></html>`;
}

export function BoiteWebmail({ adresse, nom }: { adresse: string; nom: string }) {
  const [dossiers, setDossiers] = React.useState<DossierAffiche[]>([]);
  const [dossier, setDossier] = React.useState("INBOX");
  const [messages, setMessages] = React.useState<Enveloppe[]>([]);
  const [limite, setLimite] = React.useState(PAS);
  const [recherche, setRecherche] = React.useState("");
  const [saisieRecherche, setSaisieRecherche] = React.useState("");
  const [chargement, setChargement] = React.useState(true);
  const [perime, setPerime] = React.useState(false);
  const [erreur, setErreur] = React.useState<string | null>(null);
  const [avis, setAvis] = React.useState<string | null>(null);

  const [selection, setSelection] = React.useState<number | null>(null);
  const [lu, setLu] = React.useState<MessageLu | null>(null);
  const [lecture, setLecture] = React.useState(false);
  const [images, setImages] = React.useState(false);

  const [volet, setVolet] = React.useState<Volet>("liste");
  const [redaction, setRedaction] = React.useState<Brouillon | null>(null);
  const [contacts, setContacts] = React.useState<Contact[] | null>(null);

  const dossierCourant = dossiers.find((d) => d.path === dossier) ?? null;
  const role = dossierCourant?.roleConnu ?? (dossier.toUpperCase() === "INBOX" ? "inbox" : null);

  const montrerAvis = React.useCallback((t: string) => {
    setAvis(t);
    window.setTimeout(() => setAvis((a) => (a === t ? null : a)), 4000);
  }, []);

  const charger = React.useCallback(async (opts: { dossiers?: boolean } = {}) => {
    setChargement(true);
    setErreur(null);
    try {
      const q = new URLSearchParams({ mailbox: dossier, limit: String(limite) });
      if (opts.dossiers) q.set("folders", "1");
      if (recherche) q.set("search", recherche);
      const data = await appel<{ messages: Enveloppe[]; mailboxes?: DossierImap[]; stale: boolean }>(`/webmail/api/messages?${q}`);
      setMessages(data.messages);
      setPerime(data.stale);
      if (data.mailboxes) setDossiers(dossiersAffiches(data.mailboxes));
    } catch (e) {
      if (!(e instanceof Reconnexion)) setErreur((e as Error).message);
    } finally {
      setChargement(false);
    }
  }, [dossier, limite, recherche]);

  // Premier chargement, et à chaque changement de dossier / recherche / page : les dossiers aussi (compteurs).
  React.useEffect(() => { void charger({ dossiers: true }); }, [charger]);

  // Actualisation discrète toutes les 60 s quand l'onglet est visible.
  React.useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void charger({ dossiers: true }); }, 60_000);
    return () => window.clearInterval(t);
  }, [charger]);

  function ouvrirDossier(path: string) {
    setDossier(path);
    setLimite(PAS);
    setRecherche("");
    setSaisieRecherche("");
    setSelection(null);
    setLu(null);
    setVolet("liste");
  }

  async function ouvrirMessage(m: Enveloppe) {
    setSelection(m.uid);
    setImages(false);
    setLecture(true);
    setLu(null);
    try {
      const data = await appel<{ message: MessageLu }>(`/webmail/api/message?mailbox=${encodeURIComponent(dossier)}&uid=${m.uid}`);
      if (role === "drafts") {
        // Un brouillon s'ouvre dans l'éditeur, pas en lecture.
        setRedaction({
          ...BROUILLON_VIDE,
          to: data.message.to, cc: data.message.cc, subject: data.message.subject === "(sans objet)" ? "" : data.message.subject,
          body: data.message.text ?? "", brouillonUid: m.uid,
          transfert: data.message.attachments.length ? { mailbox: dossier, uid: m.uid, indexes: data.message.attachments.map((a) => a.index) } : null,
        });
        setSelection(null);
        return;
      }
      setLu(data.message);
      setVolet("lecture");
      if (!m.seen) setMessages((l) => l.map((x) => (x.uid === m.uid ? { ...x, seen: true } : x)));
    } catch (e) {
      if (!(e instanceof Reconnexion)) setErreur((e as Error).message);
    } finally {
      setLecture(false);
    }
  }

  async function geste(op: "lu" | "non-lu" | "suivi" | "non-suivi" | "deplacer" | "supprimer", uid: number, cible?: string) {
    try {
      const r = await appel<{ definitif?: boolean }>("/webmail/api/gestes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, mailbox: dossier, uid, cible }),
      });
      if (op === "supprimer" || op === "deplacer") {
        setMessages((l) => l.filter((x) => x.uid !== uid));
        if (selection === uid) { setSelection(null); setLu(null); setVolet("liste"); }
        montrerAvis(op === "supprimer" ? (r.definitif ? "Message supprimé définitivement." : "Message placé dans la Corbeille.") : "Message déplacé.");
      } else if (op === "lu" || op === "non-lu") {
        setMessages((l) => l.map((x) => (x.uid === uid ? { ...x, seen: op === "lu" } : x)));
        if (op === "non-lu") { setSelection(null); setLu(null); setVolet("liste"); }
      } else {
        setMessages((l) => l.map((x) => (x.uid === uid ? { ...x, flagged: op === "suivi" } : x)));
      }
      void charger({ dossiers: true });
    } catch (e) {
      if (!(e instanceof Reconnexion)) setErreur((e as Error).message);
    }
  }

  async function seDeconnecter() {
    try {
      await fetch("/webmail/api/deconnexion", { method: "POST", credentials: "same-origin", headers: { [ENTETE_WEBMAIL]: "1" } });
    } finally {
      window.location.assign(CHEMIN_CONNEXION_WEBMAIL);
    }
  }

  function rediger(b: Brouillon) {
    setRedaction(b);
    if (contacts === null) {
      appel<{ contacts: Contact[] }>("/webmail/api/contacts").then((d) => setContacts(d.contacts)).catch(() => setContacts([]));
    }
  }

  const corbeille = dossiers.find((d) => d.roleConnu === "trash");

  return (
    <div className="flex h-[100dvh] flex-col">
      {/* En-tête du webmail (le sien, pas celui de la plateforme). */}
      <header className="flex items-center gap-2 border-b bg-card px-3 py-2 sm:px-4">
        <button type="button" className="rounded-md p-2 hover:bg-secondary md:hidden" aria-label="Dossiers" onClick={() => setVolet("dossiers")}>
          <Menu className="h-5 w-5" />
        </button>
        <MailIcon className="hidden h-5 w-5 text-primary sm:block" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">Webmail</p>
          <p className="truncate text-xs text-muted-foreground">{nom ? `${nom} · ${adresse}` : adresse}</p>
        </div>
        <Button size="sm" onClick={() => rediger({ ...BROUILLON_VIDE })}>
          <PenSquare className="h-4 w-4" /> <span className="hidden sm:inline">Nouveau message</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={seDeconnecter} title="Se déconnecter du webmail">
          <LogOut className="h-4 w-4" /> <span className="hidden sm:inline">Déconnexion</span>
        </Button>
      </header>

      {avis && <div role="status" className="border-b bg-success/10 px-4 py-2 text-sm text-success">{avis}</div>}
      {erreur && (
        <div role="alert" className="flex items-start justify-between gap-2 border-b bg-destructive/10 px-4 py-2 text-sm text-destructive">
          <span>{erreur}</span>
          <button type="button" aria-label="Fermer" onClick={() => setErreur(null)}><X className="h-4 w-4" /></button>
        </div>
      )}
      {perime && (
        <div className="border-b bg-warning/10 px-4 py-2 text-xs text-warning">
          Le serveur de messagerie est momentanément saturé : la liste affichée est la dernière synchronisée.
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Volet 1 — dossiers */}
        <nav className={`${volet === "dossiers" ? "flex" : "hidden"} w-full shrink-0 flex-col overflow-y-auto border-r bg-muted/20 p-2 md:flex md:w-56`}>
          {dossiers.length === 0 && chargement && <p className="p-3 text-sm text-muted-foreground">Chargement…</p>}
          {dossiers.map((d) => {
            const Ic = d.roleConnu ? ICONE[d.roleConnu] : Folder;
            const n = badgeDossier(d);
            return (
              <button
                key={d.path}
                type="button"
                onClick={() => ouvrirDossier(d.path)}
                className={`flex items-center gap-2 rounded-md px-3 py-2.5 text-left text-sm md:py-2 ${d.path === dossier ? "bg-primary/10 font-medium text-primary" : "hover:bg-secondary"}`}
              >
                <Ic className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{d.libelle}</span>
                {n > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-xs font-medium text-primary">{n}</span>}
              </button>
            );
          })}
        </nav>

        {/* Volet 2 — liste */}
        <section className={`${volet === "liste" ? "flex" : "hidden"} min-w-0 flex-1 flex-col border-r md:flex md:max-w-md lg:max-w-lg`}>
          <div className="flex items-center gap-2 border-b p-2">
            <form
              className="relative flex-1"
              onSubmit={(e) => { e.preventDefault(); setLimite(PAS); setRecherche(saisieRecherche.trim()); }}
            >
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                type="search"
                placeholder={`Rechercher dans ${dossierCourant?.libelle ?? "ce dossier"}`}
                value={saisieRecherche}
                onChange={(e) => { setSaisieRecherche(e.target.value); if (!e.target.value) setRecherche(""); }}
              />
            </form>
            <Button size="icon" variant="ghost" aria-label="Actualiser" onClick={() => charger({ dossiers: true })} disabled={chargement}>
              <RefreshCw className={`h-4 w-4 ${chargement ? "animate-spin" : ""}`} />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {!chargement && messages.length === 0 && (
              <p className="p-6 text-center text-sm text-muted-foreground">{recherche ? "Aucun message ne correspond." : "Aucun message."}</p>
            )}
            <ul>
              {messages.map((m) => {
                const qui = role === "sent" || role === "drafts" ? (m.to ? `À : ${m.to}` : "(sans destinataire)") : m.from || m.fromAddr;
                return (
                  <li key={m.uid}>
                    <button
                      type="button"
                      onClick={() => ouvrirMessage(m)}
                      className={`flex w-full flex-col gap-0.5 border-b px-3 py-2.5 text-left ${selection === m.uid ? "bg-primary/5" : "hover:bg-secondary/60"}`}
                    >
                      <span className="flex items-center gap-2">
                        {!m.seen && <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Non lu" />}
                        <span className={`min-w-0 flex-1 truncate text-sm ${m.seen ? "" : "font-semibold"}`}>{qui}</span>
                        {m.flagged && <Star className="h-3.5 w-3.5 shrink-0 fill-warning text-warning" />}
                        <span className="shrink-0 text-xs text-muted-foreground">{dateCourte(m.date)}</span>
                      </span>
                      <span className={`truncate text-sm ${m.seen ? "text-muted-foreground" : "font-medium"}`}>{m.subject}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {messages.length >= limite && (
              <div className="p-3 text-center">
                <Button size="sm" variant="outline" onClick={() => setLimite((l) => Math.min(500, l + PAS))} disabled={chargement || limite >= 500}>
                  Charger plus
                </Button>
              </div>
            )}
          </div>
        </section>

        {/* Volet 3 — lecture */}
        <section className={`${volet === "lecture" ? "flex" : "hidden"} min-w-0 flex-1 flex-col md:flex`}>
          {lecture && <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
          {!lecture && !lu && (
            <div className="hidden flex-1 items-center justify-center text-sm text-muted-foreground md:flex">Sélectionnez un message.</div>
          )}
          {!lecture && lu && (
            <Lecture
              message={lu}
              dossier={dossier}
              adresse={adresse}
              dossiers={dossiers}
              images={images}
              surImages={() => setImages(true)}
              retour={() => setVolet("liste")}
              rediger={rediger}
              geste={geste}
              dansCorbeille={!!corbeille && corbeille.path === dossier}
            />
          )}
        </section>
      </div>

      {redaction && (
        <Redaction
          initial={redaction}
          contacts={contacts ?? []}
          fermer={(raison) => {
            setRedaction(null);
            if (raison === "envoye") { montrerAvis("Message envoyé."); void charger({ dossiers: true }); }
            if (raison === "brouillon") { montrerAvis("Brouillon enregistré."); void charger({ dossiers: true }); }
          }}
        />
      )}
    </div>
  );
}

function Lecture(props: {
  message: MessageLu;
  dossier: string;
  adresse: string;
  dossiers: DossierAffiche[];
  images: boolean;
  surImages: () => void;
  retour: () => void;
  rediger: (b: Brouillon) => void;
  geste: (op: "lu" | "non-lu" | "suivi" | "non-suivi" | "deplacer" | "supprimer", uid: number, cible?: string) => void;
  dansCorbeille: boolean;
}) {
  const { message: m, dossier, adresse, dossiers, images } = props;
  const cadre = React.useRef<HTMLIFrameElement>(null);
  const [hauteur, setHauteur] = React.useState(300);

  const ajuster = () => {
    const doc = cadre.current?.contentDocument;
    if (doc?.body) setHauteur(Math.min(20000, Math.max(120, doc.documentElement.scrollHeight + 8)));
  };

  const pj = (index: number, inline = false) =>
    `/webmail/api/piece-jointe?mailbox=${encodeURIComponent(dossier)}&uid=${m.uid}&index=${index}${inline ? "&inline=1" : ""}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        <Button size="sm" variant="ghost" className="md:hidden" onClick={props.retour} aria-label="Retour à la liste">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.rediger(preparerRedaction("repondre", m, adresse, dossier))}>
          <Reply className="h-4 w-4" /> <span className="hidden sm:inline">Répondre</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.rediger(preparerRedaction("repondre-tous", m, adresse, dossier))}>
          <ReplyAll className="h-4 w-4" /> <span className="hidden sm:inline">Répondre à tous</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.rediger(preparerRedaction("transferer", m, adresse, dossier))}>
          <Forward className="h-4 w-4" /> <span className="hidden sm:inline">Transférer</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={() => props.geste("non-lu", m.uid)} title="Marquer comme non lu">
          <MailOpen className="h-4 w-4" />
        </Button>
        <select
          aria-label="Déplacer vers"
          className="h-9 max-w-[10rem] rounded-md border bg-card px-2 text-xs sm:h-8"
          value=""
          onChange={(e) => { if (e.target.value) props.geste("deplacer", m.uid, e.target.value); }}
        >
          <option value="">Déplacer vers…</option>
          {dossiers.filter((d) => d.path !== dossier).map((d) => <option key={d.path} value={d.path}>{d.libelle}</option>)}
        </select>
        <Button
          size="sm"
          variant="ghost"
          className="text-destructive"
          onClick={() => {
            if (props.dansCorbeille && !window.confirm("Supprimer définitivement ce message ? Cette action est irréversible.")) return;
            props.geste("supprimer", m.uid);
          }}
          title={props.dansCorbeille ? "Supprimer définitivement" : "Placer dans la Corbeille"}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
        <h2 className="mb-2 text-lg font-semibold [overflow-wrap:anywhere]">{m.subject}</h2>
        <div className="mb-3 space-y-0.5 text-sm">
          <p className="[overflow-wrap:anywhere]"><span className="font-medium">{m.from || m.fromAddr}</span>{m.from && m.fromAddr && m.from !== m.fromAddr && <span className="text-muted-foreground"> &lt;{m.fromAddr}&gt;</span>}</p>
          {m.to && <p className="text-muted-foreground [overflow-wrap:anywhere]">À : {m.to}</p>}
          {m.cc && <p className="text-muted-foreground [overflow-wrap:anywhere]">Cc : {m.cc}</p>}
          <p className="text-xs text-muted-foreground">{dateLongue(m.date)}</p>
        </div>

        {m.attachments.length > 0 && (
          <ul className="mb-3 flex flex-wrap gap-2">
            {m.attachments.map((a) => (
              <li key={a.index}>
                <a
                  href={pj(a.index)}
                  className="inline-flex max-w-[16rem] items-center gap-1.5 rounded-md border bg-card px-2 py-1.5 text-xs hover:bg-secondary"
                  title={`Télécharger ${a.filename}`}
                >
                  <Paperclip className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{a.filename}</span>
                  <span className="shrink-0 text-muted-foreground">{tailleLisible(a.size)}</span>
                </a>
              </li>
            ))}
          </ul>
        )}

        {m.html && imagesDistantes(m.html) && !images && (
          <button type="button" onClick={props.surImages} className="mb-3 inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs hover:bg-secondary">
            <ImageIcon className="h-3.5 w-3.5" /> Les images distantes sont masquées — les afficher
          </button>
        )}

        {m.html ? (
          <iframe
            ref={cadre}
            title="Contenu du message"
            // Sans `allow-scripts` : aucun script ne s'exécute. `allow-same-origin` sert seulement à mesurer la hauteur.
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            srcDoc={documentDuCadre(m.html, images)}
            onLoad={ajuster}
            className="w-full rounded-md border-0 bg-white"
            style={{ height: hauteur }}
          />
        ) : (
          <pre className="whitespace-pre-wrap font-sans text-sm [overflow-wrap:anywhere]">{m.text ?? ""}</pre>
        )}
      </div>
    </div>
  );
}

/** Le champ d'adresses avec suggestions sur le DERNIER destinataire saisi. */
function ChampAdresses(props: { label: string; value: string; onChange: (v: string) => void; contacts: Contact[]; autoFocus?: boolean }) {
  const [ouvert, setOuvert] = React.useState(false);
  const dernier = props.value.split(/[,;]/).pop()?.trim().toLowerCase() ?? "";
  const suggestions = dernier.length >= 2
    ? props.contacts.filter((c) => c.address.includes(dernier) || c.name.toLowerCase().includes(dernier)).slice(0, 6)
    : [];
  const choisir = (c: Contact) => {
    const morceaux = props.value.split(/[,;]/);
    morceaux.pop();
    const libelle = c.name ? `${c.name.replace(/[",<>]/g, "")} <${c.address}>` : c.address;
    props.onChange([...morceaux.map((s) => s.trim()).filter(Boolean), libelle].join(", ") + ", ");
    setOuvert(false);
  };
  return (
    <label className="relative flex items-center gap-2 border-b px-3 py-1.5">
      <span className="w-10 shrink-0 text-sm text-muted-foreground">{props.label}</span>
      <input
        className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none"
        value={props.value}
        autoFocus={props.autoFocus}
        autoCapitalize="none"
        spellCheck={false}
        inputMode="email"
        onChange={(e) => { props.onChange(e.target.value); setOuvert(true); }}
        onBlur={() => window.setTimeout(() => setOuvert(false), 150)}
      />
      {ouvert && suggestions.length > 0 && (
        <ul className="absolute left-12 right-2 top-full z-20 mt-1 overflow-hidden rounded-md border bg-card shadow-lg">
          {suggestions.map((c) => (
            <li key={c.address}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => choisir(c)} className="block w-full px-3 py-2 text-left text-sm hover:bg-secondary">
                <span className="font-medium">{c.name || c.address}</span>
                {c.name && <span className="ml-1 text-xs text-muted-foreground">{c.address}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}

function Redaction(props: { initial: Brouillon; contacts: Contact[]; fermer: (raison: "annule" | "envoye" | "brouillon") => void }) {
  const [b, setB] = React.useState<Brouillon>(props.initial);
  const [copies, setCopies] = React.useState(!!(props.initial.cc || props.initial.bcc));
  const [fichiers, setFichiers] = React.useState<File[]>([]);
  const [envoi, setEnvoi] = React.useState<null | "envoi" | "brouillon">(null);
  const [erreur, setErreur] = React.useState<string | null>(null);
  const maj = (p: Partial<Brouillon>) => setB((x) => ({ ...x, ...p }));

  function formulaire(): FormData {
    const fd = new FormData();
    fd.set("to", b.to);
    fd.set("cc", b.cc);
    fd.set("bcc", b.bcc);
    fd.set("subject", b.subject);
    fd.set("body", b.body);
    if (b.inReplyTo) fd.set("inReplyTo", b.inReplyTo);
    fd.set("references", JSON.stringify(b.references));
    if (b.transfert && b.transfert.indexes.length) fd.set("transfert", JSON.stringify(b.transfert));
    if (b.brouillonUid) fd.set("brouillonUid", String(b.brouillonUid));
    for (const f of fichiers) fd.append("attachments", f);
    return fd;
  }

  async function envoyer(mode: "envoi" | "brouillon") {
    setErreur(null);
    if (mode === "envoi") {
      const fautives = [...adressesInvalides(b.to), ...adressesInvalides(b.cc), ...adressesInvalides(b.bcc)];
      if (fautives.length) return setErreur(`Adresse invalide : ${fautives.slice(0, 3).join(", ")}`);
      if (lireAdresses(`${b.to},${b.cc},${b.bcc}`).length === 0) return setErreur("Indiquez au moins un destinataire.");
      if (!b.subject.trim() && !window.confirm("Envoyer ce message sans objet ?")) return;
    }
    setEnvoi(mode);
    try {
      await appel(mode === "envoi" ? "/webmail/api/envoyer" : "/webmail/api/brouillon", { method: "POST", body: formulaire() });
      props.fermer(mode === "envoi" ? "envoye" : "brouillon");
    } catch (e) {
      if (!(e instanceof Reconnexion)) setErreur((e as Error).message);
    } finally {
      setEnvoi(null);
    }
  }

  const annuler = () => {
    const modifie = b.to !== props.initial.to || b.subject !== props.initial.subject || b.body !== props.initial.body || fichiers.length > 0;
    if (modifie && !window.confirm("Abandonner ce message ? Ce qui n'est pas enregistré sera perdu.")) return;
    props.fermer("annule");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Rédaction">
      <div className="flex h-[100dvh] w-full flex-col bg-card shadow-xl sm:h-[85vh] sm:max-w-3xl sm:rounded-xl sm:border">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <p className="flex-1 truncate text-sm font-semibold">{b.subject || "Nouveau message"}</p>
          <button type="button" aria-label="Fermer" onClick={annuler} className="rounded-md p-1.5 hover:bg-secondary"><X className="h-4 w-4" /></button>
        </div>
        <ChampAdresses label="À" value={b.to} onChange={(v) => maj({ to: v })} contacts={props.contacts} autoFocus={!b.to} />
        {copies ? (
          <>
            <ChampAdresses label="Cc" value={b.cc} onChange={(v) => maj({ cc: v })} contacts={props.contacts} />
            <ChampAdresses label="Cci" value={b.bcc} onChange={(v) => maj({ bcc: v })} contacts={props.contacts} />
          </>
        ) : (
          <button type="button" className="border-b px-3 py-1.5 text-left text-xs text-primary hover:underline" onClick={() => setCopies(true)}>Ajouter Cc / Cci</button>
        )}
        <label className="flex items-center gap-2 border-b px-3 py-1.5">
          <span className="w-10 shrink-0 text-sm text-muted-foreground">Objet</span>
          <input className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none" value={b.subject} onChange={(e) => maj({ subject: e.target.value })} />
        </label>
        <Textarea
          className="min-h-0 flex-1 resize-none rounded-none border-0 shadow-none focus-visible:ring-0"
          value={b.body}
          autoFocus={!!b.to}
          onChange={(e) => maj({ body: e.target.value })}
          placeholder="Votre message…"
        />
        {(fichiers.length > 0 || (b.transfert && b.transfert.indexes.length > 0)) && (
          <ul className="flex flex-wrap gap-2 border-t px-3 py-2">
            {b.transfert && b.transfert.indexes.length > 0 && (
              <li className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                <Paperclip className="h-3 w-3" /> {b.transfert.indexes.length} pièce(s) du message d&apos;origine
                <button type="button" aria-label="Retirer" onClick={() => maj({ transfert: null })}><X className="h-3 w-3" /></button>
              </li>
            )}
            {fichiers.map((f, i) => (
              <li key={`${f.name}-${i}`} className="inline-flex max-w-[14rem] items-center gap-1 rounded-md border px-2 py-1 text-xs">
                <Paperclip className="h-3 w-3 shrink-0" /> <span className="truncate">{f.name}</span>
                <span className="shrink-0 text-muted-foreground">{tailleLisible(f.size)}</span>
                <button type="button" aria-label={`Retirer ${f.name}`} onClick={() => setFichiers((l) => l.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button>
              </li>
            ))}
          </ul>
        )}
        {erreur && <p role="alert" className="border-t bg-destructive/10 px-3 py-2 text-sm text-destructive">{erreur}</p>}
        <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <Button onClick={() => envoyer("envoi")} disabled={envoi !== null}>
            {envoi === "envoi" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Envoyer
          </Button>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md px-3 text-sm hover:bg-secondary">
            <Paperclip className="h-4 w-4" /> <span className="hidden sm:inline">Joindre</span>
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => {
                const l = Array.from(e.target.files ?? []);
                setFichiers((x) => [...x, ...l]);
                e.target.value = "";
              }}
            />
          </label>
          <Button variant="ghost" onClick={() => envoyer("brouillon")} disabled={envoi !== null}>
            {envoi === "brouillon" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span className="hidden sm:inline">Enregistrer le brouillon</span>
          </Button>
          <span className="flex-1" />
          <Button variant="ghost" onClick={annuler} disabled={envoi !== null}>Annuler</Button>
        </div>
      </div>
    </div>
  );
}
