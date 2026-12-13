"use client";

import * as React from "react";
import { CheckCircle2, Download, FileText, Loader2, Upload, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { useAction } from "@/components/shared/use-action";
import { cn, formatDate } from "@/lib/utils";
import { peutTransmettreBat } from "@/lib/promo/conformite";
import { BadgeConformite } from "../stock-promotionnel/badge-conformite";
import { deciderConformiteSupport, transmettreBatSupport } from "@/lib/actions/promo-conformite-actions";
import type { FileSupports, LigneSupport } from "@/lib/queries/promo-conformite";

/**
 * « SUPPORTS DU STOCK PROMOTIONNEL » — dans « Contrôles de conformité », sous les BAT d'Ad & Pro (Direction,
 * 13/12/2026 — « Visa et BAT du support »). Le pharmacien décide sur la ligne : « Conforme » avec la référence
 * du visa publicitaire (et sa fin de validité), ou « Non conforme » avec ce qu'il faut corriger. La Direction
 * Marketing y transmet le BAT — premier envoi, BAT corrigé, ou renouvellement d'un visa qui expire. La ligne
 * porte l'ancre de la notification (`#support-<id>`).
 */

function Fichiers({ ligne }: { ligne: LigneSupport }) {
  if (ligne.fichiers.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {ligne.fichiers.map((f, i) => (
        <li key={f.id} className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm", i > 0 && "text-muted-foreground")}>
          <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <a href={`/api/documents/${f.id}`} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-medium text-primary hover:underline">{f.nom}</a>
          <span className="shrink-0 text-xs text-muted-foreground">{i === 0 ? "dernier BAT" : "version précédente"} · {formatDate(f.le, { day: "numeric", month: "short" })}</span>
          <a href={`/api/documents/${f.id}?dl=1`} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium hover:bg-secondary" aria-label={`Télécharger ${f.nom}`}>
            <Download className="h-3.5 w-3.5" /> Télécharger
          </a>
        </li>
      ))}
    </ul>
  );
}

function Decision({ ligne }: { ligne: LigneSupport }) {
  const { saving, err, run } = useAction();
  const [visa, setVisa] = React.useState("");
  const [fin, setFin] = React.useState("");
  const [note, setNote] = React.useState("");
  const decider = (decision: "CONFORME" | "NON_CONFORME") => {
    const fd = new FormData();
    fd.set("id", ligne.id);
    fd.set("decision", decision);
    fd.set("visa", visa);
    fd.set("valableJusquau", fin);
    fd.set("note", note);
    void run(() => deciderConformiteSupport(fd), () => { setVisa(""); setFin(""); setNote(""); }, {
      succes: decision === "CONFORME" ? "Support déclaré conforme." : "Support déclaré non conforme : la Direction Marketing est prévenue.",
    });
  };
  return (
    <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`visa-${ligne.id}`}>Référence du visa publicitaire (si conforme)</Label>
          <Input id={`visa-${ligne.id}`} value={visa} onChange={(e) => setVisa(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`fin-${ligne.id}`}>Valable jusqu&apos;au (facultatif)</Label>
          <Input id={`fin-${ligne.id}`} type="date" value={fin} onChange={(e) => setFin(e.target.value)} />
        </div>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`note-${ligne.id}`}>À corriger (exigé si non conforme)</Label>
        <Textarea id={`note-${ligne.id}`} value={note} rows={2} onChange={(e) => setNote(e.target.value)} />
      </div>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={saving} onClick={() => decider("CONFORME")}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Conforme
        </Button>
        <Button size="sm" variant="outline" disabled={saving} onClick={() => decider("NON_CONFORME")}>
          <XCircle className="h-4 w-4" /> Non conforme
        </Button>
      </div>
    </div>
  );
}

function Transmettre({ ligne }: { ligne: LigneSupport }) {
  const { saving, err, run } = useAction();
  const ref = React.useRef<HTMLFormElement>(null);
  const envoyer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("id", ligne.id);
    void run(() => transmettreBatSupport(fd), () => ref.current?.reset(), { succes: "BAT transmis à l'information médicale." });
  };
  return (
    <form ref={ref} onSubmit={envoyer} className="flex flex-wrap items-end gap-2 rounded-lg border border-dashed border-border p-3">
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={`bat-${ligne.id}`}>
          {ligne.etat === "NON_CONFORME" ? "BAT corrigé" : ligne.etat === "NON_SOUMIS" ? "BAT du support" : "BAT pour le renouvellement du visa"} (PDF ou image)
        </Label>
        <Input id={`bat-${ligne.id}`} name="bat" type="file" accept="application/pdf,image/*" multiple required />
      </div>
      <Button size="sm" type="submit" disabled={saving}>
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Transmettre à l&apos;information médicale
      </Button>
      {err && <p role="alert" className="w-full text-sm text-destructive">{err}</p>}
    </form>
  );
}

function Carte({ ligne, peutDecider, peutTransmettre, ancre = true }: { ligne: LigneSupport; peutDecider: boolean; peutTransmettre: boolean; ancre?: boolean }) {
  return (
    <li id={ancre ? `support-${ligne.id}` : undefined} className="scroll-mt-20 space-y-3 rounded-xl border border-border bg-card p-3 target:border-primary target:ring-2 target:ring-primary/30 sm:p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium [overflow-wrap:anywhere]">{ligne.libelle} <span className="font-mono text-xs font-normal text-muted-foreground">{ligne.reference}</span></p>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {ligne.societe ?? "Toutes sociétés"}
            {ligne.transmisLe ? ` · BAT transmis le ${formatDate(ligne.transmisLe)}${ligne.transmisPar ? ` par ${ligne.transmisPar}` : ""}` : ""}
            {ligne.decideLe ? ` · décidé le ${formatDate(ligne.decideLe)}${ligne.decidePar ? ` par ${ligne.decidePar}` : ""}` : ""}
          </p>
          {ligne.visa && (
            <p className="text-xs [overflow-wrap:anywhere]">
              Visa {ligne.visa}{ligne.valableJusquau ? ` — valable jusqu'au ${new Date(ligne.valableJusquau).toLocaleDateString("fr-FR", { timeZone: "UTC" })}` : " — sans fin de validité"}
            </p>
          )}
          {ligne.etat === "NON_CONFORME" && ligne.note && <p className="text-xs text-destructive [overflow-wrap:anywhere]">À corriger : « {ligne.note} »</p>}
        </div>
        <BadgeConformite etat={ligne.etat} />
      </div>
      <Fichiers ligne={ligne} />
      {ligne.etat === "EN_CONTROLE" && peutDecider && <Decision ligne={ligne} />}
      {peutTransmettre && (peutTransmettreBat(ligne.etat) || ligne.etat === "CONFORME") && ligne.etat !== "EN_CONTROLE" && <Transmettre ligne={ligne} />}
    </li>
  );
}

function Groupe({ titre, lignes, ouvert, ...droits }: { titre: string; lignes: LigneSupport[]; ouvert?: boolean; peutDecider: boolean; peutTransmettre: boolean }) {
  if (lignes.length === 0) return null;
  return (
    <details open={ouvert} className="rounded-lg border border-border px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">{titre} ({lignes.length})</summary>
      <ul className="mt-3 space-y-3">{lignes.map((l) => <Carte key={l.id} ligne={l} {...droits} />)}</ul>
    </details>
  );
}

export function SupportsAControler({ file, peutDecider, peutTransmettre }: { file: FileSupports; peutDecider: boolean; peutTransmettre: boolean }) {
  const droits = { peutDecider, peutTransmettre };
  return (
    <section id="supports" className="scroll-mt-20 space-y-3" aria-labelledby="titre-supports">
      <h2 id="titre-supports" className="text-base font-semibold">
        Supports du stock promotionnel à contrôler <span className="font-normal text-muted-foreground">({file.aControler.length})</span>
      </h2>
      {file.aControler.length === 0
        ? <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">Aucun BAT de support à contrôler.</p>
        : <ul className="space-y-3">{file.aControler.map((l) => <Carte key={l.id} ligne={l} {...droits} />)}</ul>}
      <Groupe titre="Non conformes — en attente d'un BAT corrigé" lignes={file.aCorriger} ouvert={peutTransmettre} {...droits} />
      <Groupe titre="Visas expirés ou qui expirent dans les 30 jours" lignes={file.aRenouveler} ouvert={peutTransmettre} {...droits} />
      <Groupe titre="Supports d'un produit sans BAT transmis" lignes={file.sansBat} {...droits} />
      <Groupe titre="Conformes — les dernières décisions" lignes={file.conformes} peutDecider={false} peutTransmettre={false} />
    </section>
  );
}
