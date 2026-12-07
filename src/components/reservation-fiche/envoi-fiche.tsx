"use client";

import * as React from "react";
import Link from "next/link";
import { Send, Loader2, BellRing, RotateCcw, Undo2, CheckCircle2, ExternalLink, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DocumentPreview } from "@/components/documents/document-preview";
import { envoyerFiche, envoyerFichesPretes, joindreDevisAgence, relancerFiche, retirerFiche } from "@/lib/actions/reservation-fiche-actions";
import { decideDocumentRequest } from "@/lib/actions/document-request-actions";
import { fichesAEnvoyer, NATURE_LIBELLE, peutEnvoyer, resumeEnvois, type DevisAgenceVue, type EnvoiVue, type NatureFiche } from "@/lib/reservation-fiche/etat";
import { montantDzd } from "@/lib/utils";

type Resultat = { ok: boolean; error?: string; message?: string };
/** Le `run` de l'écran hôte (bloc des voyageurs, fiche d'une prise en charge) : il verrouille, affiche et rafraîchit. */
export type RunEnvoi = (key: string, fn: () => Promise<Resultat>, okText: string) => Promise<unknown>;

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/**
 * L'ENVOI D'UNE FICHE À L'ASSISTANTE (Direction, 14/10/2026) — sa pastille d'état, le sous-état (« depuis 2 j ·
 * relancée 1 fois ») et SES gestes : envoyer, renvoyer la mise à jour, relancer (une fois par 24 h), retirer.
 * Chaque fiche part seule. La règle est `reservation-fiche/etat.ts`, calculée au serveur (`EnvoiVue`) : l'écran
 * n'offre pas un geste que l'action refuserait.
 */
export function EnvoiFiche({ envoi, peutEditer, busy, run, moiId, accepteLesDevis = false, freres = [] }: {
  envoi: EnvoiVue | undefined; peutEditer: boolean; busy: string | null; run: RunEnvoi;
  /** La personne qui regarde — le demandeur de la fiche accepte le devis de l'agence (l'action le revérifie). */
  moiId?: string;
  /**
   * La Direction Marketing (ou le Super Admin) : elle accepte le devis de l'agence, quelle que soit la personne qui a envoyé la
   * fiche (le délégué ne l'accepte jamais : il suit sans les montants), et elle le joint elle-même — accepté d'office (07/12/2026).
   */
  accepteLesDevis?: boolean;
  /** Les autres fiches du poste chez l'assistante — celles qu'un même devis peut couvrir (« Ce devis couvre aussi »). */
  freres?: readonly { demandeId: string; nom: string; nature: NatureFiche }[];
}) {
  const [retrait, setRetrait] = React.useState(false);
  const [joindre, setJoindre] = React.useState(false);
  const [motif, setMotif] = React.useState("");
  if (!envoi) return null;
  const e = envoi;
  const cle = (g: string) => `envoi-${g}:${e.ficheId}`;
  const chezElle = e.etat === "ENVOYEE" || e.etat === "PRISE" || e.etat === "DEVIS_RECU";
  const envoyable = peutEnvoyer(e.etat, e.manques);
  const retirable = chezElle || e.etat === "MANQUE_SIGNALE" || e.etat === "MODIFIEE_APRES_ENVOI";
  const joignable = accepteLesDevis && (e.etat === "ENVOYEE" || e.etat === "PRISE") && e.demandeId !== null && e.source !== "CARE_CELL";

  return (
    <div className="space-y-1 rounded-md bg-secondary/30 px-2 py-1.5" data-envoi-fiche={e.etat}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge tone={e.ton} dot={false}>{e.libelle}</Badge>
        {e.sousEtat && <span className="min-w-0 text-[0.6875rem] text-muted-foreground [overflow-wrap:anywhere]">{e.sousEtat}</span>}
        {e.reference && <span className="text-[0.6875rem] text-muted-foreground">réf. {e.reference}</span>}
        {peutEditer && (
          <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1">
            {envoyable && (
              <Button
                size="sm" disabled={busy !== null}
                onClick={() => void run(cle("envoyer"), () => envoyerFiche(fd({ source: e.source, id: e.ficheId })), "Fiche envoyée à l'assistante.")}
              >
                {busy === cle("envoyer") ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : e.etat === "PRETE" ? <Send className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                {e.etat === "PRETE" ? "Envoyer à l'assistante" : e.etat === "MODIFIEE_APRES_ENVOI" ? "Renvoyer la mise à jour" : "Renvoyer"}
              </Button>
            )}
            {chezElle && e.demandeId && (
              <Button
                size="sm" variant="outline" disabled={busy !== null || e.refusRelance !== null} title={e.refusRelance ?? undefined}
                onClick={() => void run(cle("relancer"), () => relancerFiche(fd({ id: e.demandeId! })), "Relance envoyée.")}
              >
                {busy === cle("relancer") ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />}
                {e.refusRelance && e.relances > 0 ? "Relancée" : "Relancer"}
              </Button>
            )}
            {retirable && e.demandeId && !retrait && (
              <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setRetrait(true)} aria-label="Retirer la fiche de chez l'assistante">
                <Undo2 className="h-3.5 w-3.5" /> Retirer
              </Button>
            )}
          </span>
        )}
      </div>
      {joignable && !joindre && (
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setJoindre(true)}>
          <FileText className="h-3.5 w-3.5" /> Joindre le devis de l&apos;agence
        </Button>
      )}
      {joignable && joindre && <JoindreDevisDirection demandeId={e.demandeId!} freres={freres.filter((x) => x.demandeId !== e.demandeId)} busy={busy} run={run} onAnnuler={() => setJoindre(false)} />}
      {e.devisAgence && <DevisAgence devis={e.devisAgence} moiId={moiId} peutEditer={peutEditer} accepteLesDevis={accepteLesDevis} busy={busy} run={run} />}
      {e.etat === "BROUILLON" && e.manques.length > 0 && (
        <p className="text-[0.6875rem] text-warning">Il manque : {e.manques.join(", ")} — la fiche part dès qu&apos;elle est complète.</p>
      )}
      {e.etat === "MANQUE_SIGNALE" && e.manques.length > 0 && (
        <p className="text-[0.6875rem] text-warning">Encore à préciser : {e.manques.join(", ")}.</p>
      )}
      {e.changements.length > 0 && (
        <ul className="space-y-0.5 text-[0.6875rem] text-muted-foreground">
          {e.changements.map((c) => (
            <li key={c.champ}><span className="font-medium text-foreground">{c.champ}</span> : <s>{c.avant}</s> → {c.apres}</li>
          ))}
        </ul>
      )}
      {e.pieces.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[0.6875rem] text-muted-foreground">{e.nature === "BILLET" ? "Billet" : "Confirmation"}</span>
          {e.pieces.map((p) => <DocumentPreview key={p.id} id={p.id} name={p.name} hasFile />)}
        </div>
      )}
      {retrait && e.demandeId && (
        <form
          className="space-y-1.5"
          onSubmit={(ev) => {
            ev.preventDefault();
            void run(cle("retirer"), () => retirerFiche(fd({ id: e.demandeId!, motif })), "Fiche retirée.").then(() => { setRetrait(false); setMotif(""); });
          }}
        >
          <label className="block text-[0.6875rem] font-medium" htmlFor={`motif-retrait-${e.ficheId}`}>
            Pourquoi la retirer ?{e.motifRetraitRequis ? ` (${e.priseParNom ?? "l'assistante"} l'a déjà prise : elle lira ce motif)` : " (facultatif)"}
          </label>
          <input
            id={`motif-retrait-${e.ficheId}`} value={motif} onChange={(ev) => setMotif(ev.target.value)}
            className="w-full rounded-lg border border-border bg-background px-2 py-1 text-xs"
          />
          <div className="flex gap-1.5">
            <Button type="submit" size="sm" variant="destructive" disabled={busy !== null || (e.motifRetraitRequis && motif.trim() === "")}>
              {busy === cle("retirer") ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Retirer
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRetrait(false)}>Annuler</Button>
          </div>
        </form>
      )}
    </div>
  );
}

/**
 * LE DEVIS DE L'AGENCE D'UNE FICHE (recette du 23/11/2026) — joint par l'assistante, il attend que le demandeur l'ACCEPTE.
 * Le geste est ICI, sur la fiche : la même action que « Pièce reçue » sur la page de la pièce (`decideDocumentRequest`).
 * Accepté, le devis rejoint l'onglet « Devis » des pièces du poste, avec l'agence et le montant saisis par l'assistante.
 * Qui n'a pas envoyé la fiche n'a pas le bouton — l'action le refuserait (§118.83) : il a le lien vers la pièce.
 */
function DevisAgence({ devis, moiId, peutEditer, accepteLesDevis, busy, run }: { devis: DevisAgenceVue; moiId?: string; peutEditer: boolean; accepteLesDevis: boolean; busy: string | null; run: RunEnvoi }) {
  const cle = `devis-agence:${devis.pieceId}`;
  const quoi = [devis.fournisseur, devis.montantDzd != null ? montantDzd(devis.montantDzd) : null].filter(Boolean).join(" · ");
  const commun = devis.fiches > 1 ? ` — un devis pour ${devis.fiches} fiches` : "";
  const lien = (texte: string) => (
    <Link href={`/pieces/${devis.pieceId}`} className="inline-flex min-h-9 items-center gap-1 font-medium text-primary hover:underline sm:min-h-0">
      {texte} <ExternalLink className="h-3 w-3" />
    </Link>
  );
  if (devis.statut === "ACCEPTE") {
    return (
      <p className="text-[0.6875rem] text-muted-foreground [overflow-wrap:anywhere]">
        <CheckCircle2 className="mr-0.5 inline h-3 w-3 text-success" />
        Devis de l&apos;agence accepté{quoi ? ` (${quoi})` : ""}{commun} : il est dans l&apos;onglet « Devis » des pièces du poste, où ses lignes se lisent puis se valident.
      </p>
    );
  }
  if (devis.statut !== "A_ACCEPTER") return <p className="text-[0.6875rem] text-muted-foreground">Devis de l&apos;agence {devis.reference} — {lien("voir la pièce")}</p>;
  const aMoi = (peutEditer && moiId !== undefined && moiId === devis.demandeurId) || accepteLesDevis;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-primary/30 bg-primary/5 px-2 py-1.5 text-[0.6875rem]" data-devis-agence={devis.statut}>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium text-foreground">Devis de l&apos;agence à accepter</span>{quoi ? ` — ${quoi}` : ""}{commun}
      </span>
      {aMoi && devis.fichiers.map((f) => <DocumentPreview key={f.id} id={f.id} name={f.name} hasFile={f.hasFile} />)}
      <span className="ml-auto inline-flex flex-wrap items-center justify-end gap-1.5">
        {aMoi && (
          <Button
            size="sm" disabled={busy !== null}
            onClick={() => void run(cle, () => decideDocumentRequest(fd({ id: devis.pieceId, accept: "1" })), "Devis accepté — il rejoint l'onglet « Devis » du poste.")}
          >
            {busy === cle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Accepter le devis
          </Button>
        )}
        {lien(aMoi ? "Voir la pièce" : moiId === undefined ? "Voir et accepter le devis" : "Voir le devis (à accepter par le demandeur de la fiche ou la Direction Marketing)")}
      </span>
    </div>
  );
}

/** Les fiches d'un poste chez l'assistante (envoyées ou prises) — celles qu'un même devis de l'agence peut couvrir. */
export function fichesChezLAssistante(fiches: readonly { id: string; nom: string }[], envois?: Record<string, EnvoiVue>): { demandeId: string; nom: string; nature: NatureFiche }[] {
  return fiches.flatMap((f) => {
    const e = envois?.[f.id];
    return e?.demandeId && (e.etat === "ENVOYEE" || e.etat === "PRISE") ? [{ demandeId: e.demandeId, nom: f.nom, nature: e.nature }] : [];
  });
}

const CHAMP_DEVIS = "mt-0.5 w-full rounded-lg border border-border bg-background px-2 py-1 text-xs outline-none focus:border-primary/60";

/**
 * LA DIRECTION MARKETING JOINT LE DEVIS DE L'AGENCE (Direction, 07/12/2026) — sur une fiche chez l'assistante, par l'action de
 * l'assistante (`joindreDevisAgence`) : joint par elle, il est accepté d'office — pas d'« Accepter le devis » — et rejoint
 * l'onglet « Devis » du poste. « Ce devis couvre aussi » : les autres fiches du poste, une seule pièce, le montant est le total.
 */
function JoindreDevisDirection({ demandeId, freres, busy, run, onAnnuler }: {
  demandeId: string; freres: readonly { demandeId: string; nom: string; nature: NatureFiche }[]; busy: string | null; run: RunEnvoi; onAnnuler: () => void;
}) {
  const cle = `devis-direction:${demandeId}`;
  return (
    <form
      className="space-y-1.5 rounded-md border border-primary/30 bg-primary/5 p-2 text-[0.6875rem]"
      onSubmit={(ev) => {
        ev.preventDefault();
        const f = new FormData(ev.currentTarget);
        f.set("id", demandeId);
        void run(cle, () => joindreDevisAgence(f), "Devis de l'agence joint et accepté.");
      }}
    >
      <p className="text-muted-foreground">Joint par vous, le devis est accepté : il rejoint l&apos;onglet « Devis » du poste, où ses lignes se lisent puis se valident.</p>
      <label className="block">Fichier du devis<input name="attachment" type="file" required className={CHAMP_DEVIS} /></label>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
        <label className="block">Agence<input name="fournisseur" className={CHAMP_DEVIS} /></label>
        <label className="block">{freres.length > 0 ? "Montant total" : "Montant"}<input name="montant" type="number" min="0" step="0.01" inputMode="decimal" className={CHAMP_DEVIS} /></label>
        <label className="block">Devise
          <select name="devise" defaultValue="DZD" className={CHAMP_DEVIS}><option value="DZD">DZD</option><option value="USD">USD</option></select>
        </label>
      </div>
      {freres.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="font-medium">Ce devis couvre aussi :</legend>
          {freres.map((x) => (
            <label key={x.demandeId} className="flex min-h-9 items-center gap-2 sm:min-h-0">
              <input type="checkbox" name="aussi" value={x.demandeId} className="shrink-0 max-sm:h-5 max-sm:w-5" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{x.nom} · {NATURE_LIBELLE[x.nature].toLowerCase()}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={busy !== null}>
          {busy === cle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />} Joindre — accepté
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onAnnuler}>Annuler</Button>
      </div>
    </form>
  );
}

/**
 * LE BANDEAU DU POSTE — où en sont ses fiches chez l'assistante, qui s'en occupe, et « Envoyer les fiches prêtes (n) »
 * (un raccourci : chaque fiche part seule, par la même action que son propre bouton).
 */
export function BandeauEnvois({ envois, lot, peutEditer, busy, run }: {
  envois: readonly (EnvoiVue | undefined)[];
  /** Le poste Ad & Pro, ou la prise en charge. */
  lot: { itemId: string } | { scope: "NATIONAL" | "INTERNATIONAL"; requestId: string };
  peutEditer: boolean;
  busy: string | null;
  run: RunEnvoi;
}) {
  const liste = envois.filter((x): x is EnvoiVue => Boolean(x));
  if (liste.length === 0) return null;
  const r = resumeEnvois(liste.map((e) => e.etat));
  const pretes = fichesAEnvoyer(liste).length;
  const qui = [...new Set(liste.map((e) => e.priseParNom).filter((x): x is string => Boolean(x)))];
  const cle = `envoi-lot:${"itemId" in lot ? lot.itemId : lot.requestId}`;
  const morceaux = [
    `chez l'assistante : ${r.chezElle} fiche${r.chezElle > 1 ? "s" : ""}`,
    r.reservees ? `réservées : ${r.reservees}` : null,
    r.aCompleter ? `à compléter : ${r.aCompleter}` : null,
    r.aRenvoyer ? `à renvoyer : ${r.aRenvoyer}` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-border bg-secondary/20 px-2 py-1.5 text-[0.6875rem]" role="status">
      <span className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
        {morceaux.join(" · ").replace(/^c/, "C")}
        {qui.length > 0 && <> · <span className="text-foreground">{qui.join(", ")}</span> s&apos;en occupe{qui.length > 1 ? "nt" : ""}</>}
      </span>
      {peutEditer && (
        <Button
          size="sm" className="ml-auto" disabled={busy !== null || pretes === 0}
          title={pretes === 0 ? "Aucune fiche prête : complétez celles qui le disent." : undefined}
          onClick={() => void run(cle, () => envoyerFichesPretes(fd("itemId" in lot ? { itemId: lot.itemId } : { scope: lot.scope, requestId: lot.requestId })), "Fiches envoyées.")}
        >
          {busy === cle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Envoyer les fiches prêtes ({pretes})
        </Button>
      )}
    </div>
  );
}
