"use client";

import * as React from "react";
import { FileSignature, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { ChampReference } from "@/components/references/champ-reference";
import { genererConvocationEntretien, preparerConvocationEntretien } from "@/modules/rh/actions-generation-rh";
// Les RÈGLES pures du module : le formulaire ne tire ni le modèle Word (jszip) ni le serveur.
import { CIVILITES, dateAvecJourFr, heureFr, PHRASE_AUCUN_SIGNATAIRE_RH, type ChampsConvocation } from "@/modules/rh/partage";
import { sansBloquer } from "@/lib/journal";

type Preparation = Extract<Awaited<ReturnType<typeof preparerConvocationEntretien>>, { ok: true }>;

/**
 * « GÉNÉRER LA CONVOCATION » (Direction, 20/12/2026 — Lot B) — sur une demande d'entrevue dont la date est CONFIRMÉE par les
 * deux parties. Prérempli : la date et l'heure du rendez-vous (Alger), l'objet (ce que le salarié a écrit), le lieu (le siège
 * de la société, à corriger s'il le faut), la société ; le signataire se choisit parmi qui tient le droit « Signer les
 * documents RH ». Le salarié reçoit la convocation une fois signée et cachetée en ligne.
 */
export function ConvocationForm({ requestId, dejaGeneree = false }: { requestId: string; dejaGeneree?: boolean }) {
  const { enCours, rafraichir } = useRafraichir();
  const [ouvert, setOuvert] = React.useState(false);
  const [prep, setPrep] = React.useState<Preparation | null>(null);
  const [chargement, setChargement] = React.useState(false);
  const [champs, setChamps] = React.useState<ChampsConvocation | null>(null);
  const [signataireId, setSignataireId] = React.useState("");
  const [garderRef, setGarderRef] = React.useState(false);
  const [refRefusee, setRefRefusee] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; texte: string } | null>(null);

  const ouvrir = async () => {
    setOuvert(true); setChargement(true); setMsg(null);
    const fd = new FormData(); fd.set("requestId", requestId);
    const r = await preparerConvocationEntretien(fd).catch(sansBloquer("convocation-form.ouvrir", { ok: false as const, error: "Le préremplissage a échoué." }));
    setChargement(false);
    if (!r.ok) { setMsg({ ok: false, texte: r.error }); return; }
    setPrep(r);
    setChamps(r.champs);
    setSignataireId(r.signataireId ?? "");
    setGarderRef(Boolean(r.referenceExistante));
  };

  if (!ouvert) {
    return (
      <div className="space-y-1">
        <Button size="sm" variant={dejaGeneree ? "outline" : "primary"} onClick={ouvrir}>
          <FileSignature className="h-4 w-4" /> {dejaGeneree ? "Régénérer la convocation (nouvelle version)" : "Générer la convocation"}
        </Button>
        {msg?.ok && <p className="text-xs text-success [overflow-wrap:anywhere]">{msg.texte}</p>}
      </div>
    );
  }
  if (chargement || !prep || !champs) {
    return (
      <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
        {chargement
          ? <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Préremplissage…</p>
          : msg && <p className="text-xs text-destructive [overflow-wrap:anywhere]">{msg.texte}</p>}
        {!chargement && <Button size="sm" variant="ghost" onClick={() => setOuvert(false)}>Fermer</Button>}
      </div>
    );
  }

  const maj = (k: keyof ChampsConvocation, v: string) => setChamps((c) => (c ? { ...c, [k]: v } : c));
  const champ = (k: keyof ChampsConvocation, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`cv-${k}-${requestId}`}>{label}</Label>
      <Input id={`cv-${k}-${requestId}`} name={k} value={champs[k]} onChange={(e) => maj(k, e.target.value)} autoComplete="off" {...props} />
    </div>
  );
  const civiliteSelect = (k: "civilite" | "signataireCivilite", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`cv-${k}-${requestId}`}>{label}</Label>
      <Select id={`cv-${k}-${requestId}`} name={k} value={champs[k]} onChange={(e) => maj(k, e.target.value)}>
        <option value="">—</option>
        {CIVILITES.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
    </div>
  );
  const choisirSignataire = (id: string) => {
    setSignataireId(id);
    const s = prep.signataires.find((x) => x.userId === id);
    if (s) setChamps((c) => (c ? { ...c, signataire: s.nom, signataireFonction: s.fonction || c.signataireFonction, signataireCivilite: s.civilite || c.signataireCivilite } : c));
  };
  const registreActif = prep.registre.ok && prep.registre.actif;
  const choisi = prep.signataires.find((x) => x.userId === signataireId) ?? null;

  return (
    <form
      className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("requestId", requestId);
        setBusy(true); setMsg(null);
        const r = await genererConvocationEntretien(fd).catch(sansBloquer("convocation-form.generer", { ok: false as const, error: "La génération a échoué.", message: undefined }));
        setBusy(false);
        setMsg({ ok: r.ok, texte: r.ok ? (r.message ?? "Convocation générée.") : (r.error ?? "La convocation n'a pas été générée.") });
        if (r.ok) { setOuvert(false); rafraichir(); }
      }}
    >
      <p className="text-sm font-medium">Convocation à un entretien — sur le papier à en-tête de la société{prep.version > 1 ? ` · version ${prep.version}` : ""}</p>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Le salarié</legend>
        {civiliteSelect("civilite", "Civilité")}
        {champ("salarie", "Nom et prénom(s)", { required: true })}
        {champ("poste", "Poste (facultatif)")}
        {champ("societe", "Société (dans le texte)", { required: true })}
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">L&apos;entretien</legend>
        {champ("dateEntretien", "Date (Alger)", { type: "date", required: true })}
        {champ("heureEntretien", "Heure (Alger)", { type: "time", required: true })}
        <div className="sm:col-span-2">{champ("lieu", "Lieu", { required: true, placeholder: "Adresse du siège" })}</div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`cv-objet-${requestId}`}>Objet</Label>
          <Textarea id={`cv-objet-${requestId}`} name="objet" rows={2} value={champs.objet} onChange={(e) => maj("objet", e.target.value)} required />
        </div>
        {(champs.dateEntretien || champs.heureEntretien) && (
          <p className="text-xs text-muted-foreground sm:col-span-2">Imprimé : le {dateAvecJourFr(champs.dateEntretien)} à {heureFr(champs.heureEntretien)}.</p>
        )}
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Référence et date</legend>
        {registreActif && garderRef && prep.referenceExistante ? (
          <div className="space-y-1">
            <Label htmlFor={`cv-ref-${requestId}`}>Référence (version précédente)</Label>
            <Input id={`cv-ref-${requestId}`} name="reference" value={prep.referenceExistante} readOnly />
            <button type="button" onClick={() => setGarderRef(false)} className="inline-flex items-center gap-1 py-1 text-xs text-primary hover:underline sm:py-0">
              <RotateCcw className="h-3 w-3" /> Prendre un nouveau numéro
            </button>
          </div>
        ) : registreActif ? (
          <ChampReference label="Référence (N°)" cle={`cv-${requestId}`} charger={() => Promise.resolve(prep.registre)} onChange={(e) => setRefRefusee(e.erreur !== null)} />
        ) : (
          champ("reference", "Référence (facultative)", { placeholder: "—" })
        )}
        {champ("lieuSignature", "Fait à", { required: true })}
        {champ("dateSignature", "Le", { type: "date", required: true })}
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Le signataire — il signera et cachettera en ligne</legend>
        {prep.signataires.some((s) => s.designe) ? null : <p className="text-xs text-warning sm:col-span-2 [overflow-wrap:anywhere]">{PHRASE_AUCUN_SIGNATAIRE_RH} En attendant, seul le Super Admin peut signer.</p>}
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`cv-choix-${requestId}`}>Choisir dans la liste</Label>
          <Select id={`cv-choix-${requestId}`} name="signataireId" value={signataireId} onChange={(e) => choisirSignataire(e.target.value)} required>
            <option value="">— Sélectionner le signataire —</option>
            {prep.signataires.map((s) => <option key={s.userId} value={s.userId}>{s.nom}{s.fonction ? ` — ${s.fonction}` : ""}{s.designe ? "" : " (Super Admin)"}</option>)}
          </Select>
        </div>
        <input type="hidden" name="societeSignature" value={champs.societeSignature} />
        {civiliteSelect("signataireCivilite", "Civilité du signataire")}
        {champ("signataire", "Signataire (le nom imprimé)", { required: true, readOnly: true })}
        <div className="sm:col-span-2">{champ("signataireFonction", "Fonction du signataire", { required: true })}</div>
      </fieldset>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button size="sm" type="submit" className="w-full sm:w-auto" disabled={busy || enCours || (refRefusee && !garderRef)}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSignature className="h-4 w-4" />}
          {prep.version > 1 ? " Générer la nouvelle version" : " Générer"}{choisi ? ` — à signer par ${choisi.nom}` : ""}
        </Button>
        <Button size="sm" type="button" variant="ghost" className="w-full sm:w-auto" onClick={() => setOuvert(false)}>Annuler</Button>
      </div>
      {msg && <p className={`text-xs ${msg.ok ? "text-success" : "text-destructive"} [overflow-wrap:anywhere]`}>{msg.texte}</p>}
    </form>
  );
}
