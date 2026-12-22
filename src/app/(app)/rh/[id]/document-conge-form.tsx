"use client";

import * as React from "react";
import { FileSignature, Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { ChampReference } from "@/components/references/champ-reference";
import { genererTitreOuAttestationConge, preparerTitreOuAttestationConge } from "@/modules/rh/actions-generation-rh";
// Les RÈGLES pures du module : le formulaire ne tire ni le modèle Word (jszip) ni le serveur.
import { CIVILITES, LIBELLE_DOCUMENT_CONGE, NATURE_DOCUMENT_CONGE, PHRASE_AUCUN_SIGNATAIRE_RH, type ChampsDocumentConge } from "@/modules/rh/partage";
import { sansBloquer } from "@/lib/journal";

type Preparation = Extract<Awaited<ReturnType<typeof preparerTitreOuAttestationConge>>, { ok: true }>;

/**
 * « GÉNÉRER LE TITRE / L'ATTESTATION DE CONGÉ » (Direction, 20/12/2026 — Lot B) — sur la demande du salarié, côté RH, comme
 * l'attestation de travail. La demande ne porte pas de période : le formulaire propose les CONGÉS ACCORDÉS du salarié (le
 * plus récent d'abord) et remplit période, jours, reprise et solde depuis celui qu'on choisit ; tout reste modifiable. La DATE
 * DE REPRISE est proposée au lendemain du dernier jour : elle ne tient compte ni des week-ends ni des jours fériés — à
 * corriger s'il le faut. Le signataire se choisit parmi qui tient le droit « Signer les documents RH » : il signera et
 * cachettera en ligne, et le salarié ne reçoit le document qu'alors.
 */
export function DocumentCongeForm({ requestId, type, details, dejaGeneree = false }: {
  requestId: string; type: string; details: string | null; dejaGeneree?: boolean;
}) {
  const { enCours, rafraichir } = useRafraichir();
  const nature = NATURE_DOCUMENT_CONGE[type] ?? "TITRE";
  const libelle = LIBELLE_DOCUMENT_CONGE[nature];
  const [ouvert, setOuvert] = React.useState(false);
  const [prep, setPrep] = React.useState<Preparation | null>(null);
  const [chargement, setChargement] = React.useState(false);
  const [champs, setChamps] = React.useState<ChampsDocumentConge | null>(null);
  const [congeId, setCongeId] = React.useState("");
  const [signataireId, setSignataireId] = React.useState("");
  const [garderRef, setGarderRef] = React.useState(false);
  const [refRefusee, setRefRefusee] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; texte: string } | null>(null);

  const ouvrir = async () => {
    setOuvert(true); setChargement(true); setMsg(null);
    const fd = new FormData(); fd.set("requestId", requestId);
    const r = await preparerTitreOuAttestationConge(fd).catch(sansBloquer("document-conge-form.ouvrir", { ok: false as const, error: "Le préremplissage a échoué." }));
    setChargement(false);
    if (!r.ok) { setMsg({ ok: false, texte: r.error }); return; }
    setPrep(r);
    setChamps(r.champs);
    setCongeId(r.congeId ?? "");
    setSignataireId(r.signataireId ?? "");
    setGarderRef(Boolean(r.referenceExistante));
  };

  if (!ouvert) {
    return (
      <div className="space-y-1">
        <Button size="sm" variant={dejaGeneree ? "outline" : "primary"} onClick={ouvrir}>
          <FileSignature className="h-4 w-4" /> {dejaGeneree ? "Régénérer" : "Générer"} {nature === "TITRE" ? "le titre de congé" : "l'attestation de congé"}{dejaGeneree ? " (nouvelle version)" : ""}
        </Button>
        {msg?.ok && <p className="text-xs text-success [overflow-wrap:anywhere]">{msg.texte}</p>}
      </div>
    );
  }
  if (chargement || !prep || !champs) {
    return (
      <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
        {chargement
          ? <p className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Préremplissage — fiche RH et congés accordés…</p>
          : msg && <p className="text-xs text-destructive [overflow-wrap:anywhere]">{msg.texte}</p>}
        {!chargement && <Button size="sm" variant="ghost" onClick={() => setOuvert(false)}>Fermer</Button>}
      </div>
    );
  }

  const maj = (k: keyof ChampsDocumentConge, v: string) => setChamps((c) => (c ? { ...c, [k]: v } : c));
  const champ = (k: keyof ChampsDocumentConge, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`cg-${k}-${requestId}`}>{label}</Label>
      <Input id={`cg-${k}-${requestId}`} name={k} value={champs[k]} onChange={(e) => maj(k, e.target.value)} autoComplete="off" {...props} />
    </div>
  );
  const civiliteSelect = (k: "civilite" | "signataireCivilite", label: string) => (
    <div className="space-y-1">
      <Label htmlFor={`cg-${k}-${requestId}`}>{label}</Label>
      <Select id={`cg-${k}-${requestId}`} name={k} value={champs[k]} onChange={(e) => maj(k, e.target.value)}>
        <option value="">—</option>
        {CIVILITES.map((c) => <option key={c} value={c}>{c}</option>)}
      </Select>
    </div>
  );
  const choisirConge = (id: string) => {
    setCongeId(id);
    const c = prep.conges.find((x) => x.id === id);
    if (c) setChamps((v) => (v ? { ...v, ...c.champs } : v));
  };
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
        const r = await genererTitreOuAttestationConge(fd).catch(sansBloquer("document-conge-form.generer", { ok: false as const, error: "La génération a échoué.", message: undefined }));
        setBusy(false);
        setMsg({ ok: r.ok, texte: r.ok ? (r.message ?? `${libelle} généré(e).`) : (r.error ?? `${libelle} n'a pas été généré(e).`) });
        if (r.ok) { setOuvert(false); rafraichir(); }
      }}
    >
      <div className="space-y-0.5">
        <p className="text-sm font-medium">{libelle} — sur le papier à en-tête de la société{prep.version > 1 ? ` · version ${prep.version}` : ""}</p>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{prep.note}</p>
      </div>
      {details && <p className="rounded bg-background px-2 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">Demande du salarié : « {details} »</p>}

      {prep.conges.length > 0 && (
        <div className="space-y-1">
          <Label htmlFor={`cg-conge-${requestId}`}>Le congé accordé</Label>
          <Select id={`cg-conge-${requestId}`} value={congeId} onChange={(e) => choisirConge(e.target.value)}>
            {prep.conges.map((c) => <option key={c.id} value={c.id}>{c.libelle}</option>)}
          </Select>
        </div>
      )}

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Le salarié</legend>
        {civiliteSelect("civilite", "Civilité")}
        {champ("salarie", "Nom et prénom(s)", { required: true })}
        {champ("poste", "Poste (« en qualité de »)", { required: true })}
        {champ("dateEmbauche", "Date d'embauche (facultative)", { type: "date" })}
        {champ("societe", "Société (dans le texte)", { required: true })}
        {champ("societeSignature", "Société (« Pour … »)")}
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Le congé</legend>
        {champ("typeConge", "Type de congé", { required: true, placeholder: "congé annuel" })}
        {champ("jours", "Nombre de jours", { required: true, inputMode: "decimal" })}
        {champ("du", "Du", { type: "date", required: true })}
        {champ("au", "Au (inclus)", { type: "date", required: true })}
        <div className="space-y-1">
          {champ("dateReprise", "Date de reprise", { type: "date", required: true })}
          <p className="text-[11px] text-muted-foreground">Proposée au lendemain du dernier jour, sans tenir compte des week-ends ni des jours fériés : corrigez-la au besoin.</p>
        </div>
        <div className="space-y-1">
          {champ("solde", "Solde de congé restant (facultatif)", { inputMode: "decimal", placeholder: "—" })}
          <p className="text-[11px] text-muted-foreground">Prérempli depuis la fiche quand il se lit sans deviner (dernier congé annuel accordé) ; vide, la ligne ne s&apos;imprime pas.</p>
        </div>
      </fieldset>

      <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Référence et date</legend>
        {registreActif && garderRef && prep.referenceExistante ? (
          <div className="space-y-1">
            <Label htmlFor={`cg-ref-${requestId}`}>Référence (version précédente)</Label>
            <Input id={`cg-ref-${requestId}`} name="reference" value={prep.referenceExistante} readOnly />
            <button type="button" onClick={() => setGarderRef(false)} className="inline-flex items-center gap-1 py-1 text-xs text-primary hover:underline sm:py-0">
              <RotateCcw className="h-3 w-3" /> Prendre un nouveau numéro
            </button>
          </div>
        ) : registreActif ? (
          <ChampReference label="Référence (N°)" cle={`cg-${requestId}`} charger={() => Promise.resolve(prep.registre)} onChange={(e) => setRefRefusee(e.erreur !== null)} />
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
          <Label htmlFor={`cg-choix-${requestId}`}>Choisir dans la liste</Label>
          <Select id={`cg-choix-${requestId}`} name="signataireId" value={signataireId} onChange={(e) => choisirSignataire(e.target.value)} required>
            <option value="">— Sélectionner le signataire —</option>
            {prep.signataires.map((s) => <option key={s.userId} value={s.userId}>{s.nom}{s.fonction ? ` — ${s.fonction}` : ""}{s.designe ? "" : " (Super Admin)"}</option>)}
          </Select>
        </div>
        {civiliteSelect("signataireCivilite", "Civilité du signataire")}
        {champ("signataire", "Signataire (le nom imprimé)", { required: true, readOnly: true })}
        <div className="sm:col-span-2">{champ("signataireFonction", "Fonction du signataire (« agissant en qualité de »)", { required: true })}</div>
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
