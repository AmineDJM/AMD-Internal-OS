"use client";

import * as React from "react";
import { Eye, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { cloreLaRecette, purgerLaRecette, retablirLaPurge } from "@/lib/actions/impersonation-actions";

/** Ce que l'écran cumule d'une vague de purge (ou de l'aperçu). */
interface Vague {
  purgees: number;
  lignes: number;
  parTable: Record<string, number>;
  attente: string[];
  gardees: string[];
  faits: string[];
  echecs: string[];
  total: number;
}

interface Etat {
  quoi: "apercu" | "purge" | "retablir";
  etape: string;
  purgees: number;
  lignes: number;
  parTable: Record<string, number>;
  /** La DERNIÈRE vague : ce qui reste vraiment (une fiche gardée à une vague peut partir à la suivante). */
  derniere: Vague | null;
  clos: number;
  refusCloture: string[];
  retablies: number;
  refusRetablir: string[];
  erreur: string | null;
  fini: boolean;
}

const VAGUES_MAX = 15;
const TRANCHES_MAX = 120;
const AFFICHES = 40;

const vide = (): Vague => ({ purgees: 0, lignes: 0, parTable: {}, attente: [], gardees: [], faits: [], echecs: [], total: 0 });
const ajouterTables = (a: Record<string, number>, b: Record<string, number>) => {
  const out = { ...a };
  for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) + n;
  return out;
};
const nf = (n: number) => n.toLocaleString("fr-FR");

function Liste({ titre, lignes }: { titre: string; lignes: readonly string[] }) {
  if (!lignes.length) return null;
  return (
    <div className="space-y-0.5">
      <p className="text-xs font-medium">{titre} ({lignes.length})</p>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
        {lignes.slice(0, AFFICHES).map((x, i) => <li key={i} className="[overflow-wrap:anywhere]">{x}</li>)}
        {lignes.length > AFFICHES && <li>… et {lignes.length - AFFICHES} autre(s).</li>}
      </ul>
    </div>
  );
}

/**
 * « PURGER TOUTE LA RECETTE » (Direction, 09/12/2026 : « supprime toutes les actions d'Agir comme, ne garde rien : on repart à
 * zéro »). L'APERÇU d'abord (rien n'est écrit) ; puis la purge, par vagues — une fiche qu'une autre fiche de la recette désigne
 * attend que celle-ci parte, et la vague suivante la prend — tant qu'une vague retire quelque chose ; puis la CLÔTURE des gestes,
 * qui ne remet que les fiches réelles que le test avait touchées. Chaque ligne retirée reste au journal : « Rétablir la purge »
 * la recrée. Le journal « Agir comme » et l'audit restent.
 */
export function PurgerLaRecette({ tranches }: { tranches: number }) {
  const { rafraichir } = useRafraichir();
  const [enCours, setEnCours] = React.useState(false);
  const [etat, setEtat] = React.useState<Etat | null>(null);

  const depart = (quoi: Etat["quoi"], etape: string): Etat => ({
    quoi, etape, purgees: 0, lignes: 0, parTable: {}, derniere: null, clos: 0, refusCloture: [], retablies: 0, refusRetablir: [], erreur: null, fini: false,
  });

  /** Une vague : les tranches jusqu'au bout de la liste. Rend la vague, ou une erreur. */
  const vague = async (mode: "apercu" | "purger", surTranche: (v: Vague) => void): Promise<Vague | string> => {
    let v = vide();
    let suite: string | null = null;
    for (let t = 0; t < TRANCHES_MAX; t++) {
      const fd = new FormData();
      fd.set("mode", mode);
      if (suite) fd.set("suite", suite);
      const r = await purgerLaRecette(fd);
      if (!r.ok || !r.bilan) return r.error ?? "La purge n'a pas abouti.";
      const b = r.bilan;
      v = {
        purgees: v.purgees + b.purgees, lignes: v.lignes + b.lignes, parTable: ajouterTables(v.parTable, b.parTable),
        attente: [...v.attente, ...b.attente], gardees: [...v.gardees, ...b.gardees], faits: [...new Set([...v.faits, ...b.faits])],
        echecs: [...v.echecs, ...b.echecs], total: t === 0 ? b.total : v.total,
      };
      surTranche(v);
      if (!b.suite || b.suite === suite) break;
      suite = b.suite;
    }
    return v;
  };

  const cloture = async (forcer: boolean, base: Etat) => {
    let e = { ...base, etape: forcer ? "Clôture (fiches réelles laissées telles quelles)…" : "Clôture des gestes…" };
    setEtat(e);
    let suite: string | null = null;
    for (let t = 0; t < TRANCHES_MAX; t++) {
      const fd = new FormData();
      if (suite) fd.set("suite", suite);
      if (forcer) fd.set("forcer", "1");
      const r = await cloreLaRecette(fd);
      if (!r.ok || !r.bilan) return { ...e, erreur: r.error ?? "La clôture n'a pas abouti." };
      e = { ...e, clos: e.clos + r.bilan.clos, refusCloture: [...(t === 0 ? [] : e.refusCloture), ...r.bilan.refus] };
      setEtat(e);
      if (!r.bilan.suite || r.bilan.suite === suite) break;
      suite = r.bilan.suite;
    }
    return e;
  };

  const executer = async (quoi: "apercu" | "purge") => {
    setEnCours(true);
    let e = depart(quoi, quoi === "apercu" ? "Aperçu en cours (rien n'est écrit)…" : "Purge — vague 1…");
    setEtat(e);
    try {
      for (let n = 1; n <= (quoi === "apercu" ? 1 : VAGUES_MAX); n++) {
        const base = e;
        const v = await vague(quoi === "apercu" ? "apercu" : "purger", (x) => setEtat({
          ...base, etape: quoi === "apercu" ? `Aperçu : ${nf(x.purgees)} fiche(s) lue(s)…` : `Purge — vague ${n} : ${nf(base.purgees + x.purgees)} fiche(s) retirée(s)…`,
          purgees: base.purgees + x.purgees, lignes: base.lignes + x.lignes, parTable: ajouterTables(base.parTable, x.parTable), derniere: x,
        }));
        if (typeof v === "string") { e = { ...e, erreur: v }; break; }
        e = { ...e, purgees: e.purgees + v.purgees, lignes: e.lignes + v.lignes, parTable: ajouterTables(e.parTable, v.parTable), derniere: v };
        setEtat(e);
        // Une vague qui n'a rien retiré : ce qui reste est gardé (ou attend une fiche gardée) — la purge est allée au bout.
        if (quoi === "apercu" || v.purgees === 0) break;
      }
      if (quoi === "purge" && !e.erreur) e = await cloture(false, e);
      e = { ...e, fini: true, etape: quoi === "apercu" ? "Aperçu terminé — rien n'a été écrit." : "Purge terminée." };
      setEtat(e);
    } catch {
      setEtat({ ...e, erreur: "Interrompu : relancez, la purge reprend avec ce qui reste (ce qui est parti est au journal)." });
    } finally {
      setEnCours(false);
      if (quoi === "purge") rafraichir();
    }
  };

  const forcerLaCloture = async () => {
    if (!etat) return;
    setEnCours(true);
    try {
      setEtat({ ...(await cloture(true, etat)), fini: true, etape: "Clôture terminée." });
    } catch {
      setEtat({ ...etat, erreur: "Interrompu : relancez la clôture." });
    } finally {
      setEnCours(false);
      rafraichir();
    }
  };

  const retablir = async () => {
    setEnCours(true);
    let e = depart("retablir", "Rétablissement de la purge…");
    setEtat(e);
    try {
      for (let t = 0; t < TRANCHES_MAX; t++) {
        const r = await retablirLaPurge();
        if (!r.ok || !r.bilan) { e = { ...e, erreur: r.error ?? "Le rétablissement n'a pas abouti." }; break; }
        e = { ...e, retablies: e.retablies + r.bilan.retablies, refusRetablir: r.bilan.refus };
        setEtat({ ...e, etape: `Rétablissement : ${e.retablies} tranche(s) rétablie(s)…` });
        if (!r.bilan.retablies || !r.bilan.restantes) break;
      }
      setEtat({ ...e, fini: true, etape: "Rétablissement terminé." });
    } catch {
      setEtat({ ...e, erreur: "Interrompu : relancez, le rétablissement reprend avec ce qui reste." });
    } finally {
      setEnCours(false);
      rafraichir();
    }
  };

  const tables = Object.entries(etat?.parTable ?? {}).sort((a, b) => b[1] - a[1]);
  const d = etat?.derniere;

  return (
    <section className="space-y-2 rounded-xl border border-destructive/40 p-3" data-testid="purger-la-recette">
      <p className="text-sm font-semibold">Purger toute la recette</p>
      <p className="text-xs text-muted-foreground">
        Retire chaque fiche née en « Agir comme » encore là (même modifiée depuis), avec ses branches, et ce que les annulations
        passées ont laissé (rectificatifs, écritures « à récupérer », entrées de corbeille, notifications vers une fiche de test
        disparue). Puis referme chaque geste « Agir comme » en ne remettant que les fiches réelles que le test avait touchées.
        Une fiche dont une fiche réelle dépend, ou qui emporterait une fiche d&apos;avant la recette, est gardée — l&apos;écran dit
        pourquoi. Chaque ligne retirée reste au journal : la purge se rétablit. Le journal « Agir comme » et l&apos;audit restent.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={enCours} onClick={() => void executer("apercu")}>
          {enCours && etat?.quoi === "apercu" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Aperçu de la purge
        </Button>
        <BoutonDecisif type="button" size="sm" variant="destructive" disabled={enCours} confirmation="Purger toute la recette « Agir comme »"
          onClick={() => void executer("purge")}>
          {enCours && etat?.quoi === "purge" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Purger toute la recette
        </BoutonDecisif>
        {tranches > 0 && (
          <BoutonDecisif type="button" size="sm" variant="outline" disabled={enCours} confirmation={`Rétablir la purge (${tranches} tranche(s))`}
            onClick={() => void retablir()}>
            {enCours && etat?.quoi === "retablir" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Rétablir la purge ({tranches})
          </BoutonDecisif>
        )}
      </div>
      {etat && (
        <div className="space-y-2 text-sm" aria-live="polite" data-testid="purge-bilan">
          <p>{etat.etape}</p>
          {etat.erreur && <p className="text-destructive">{etat.erreur}</p>}
          {etat.quoi !== "retablir" && (
            <p className="text-xs">
              {etat.quoi === "apercu" ? "Purgeables maintenant" : "Retirées"} : {nf(etat.purgees)} fiche(s), {nf(etat.lignes)} ligne(s) branches comprises
              {d && etat.quoi === "apercu" ? ` — sur ${nf(d.total)} fiche(s) de la recette encore là` : ""}.
            </p>
          )}
          {tables.length > 0 && (
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {tables.slice(0, 20).map(([t, n]) => `${t} : ${nf(n)}`).join(" · ")}{tables.length > 20 ? " …" : ""}
            </p>
          )}
          {d && (etat.fini || etat.quoi === "apercu") && (
            <>
              <Liste titre={etat.quoi === "apercu" ? "En attente d'une autre fiche de la recette (la purge les prend à la vague suivante)" : "En attente d'une fiche gardée"} lignes={d.attente} />
              <Liste titre="Gardées — et pourquoi" lignes={d.gardees} />
              <Liste titre="Faits sortis de l'ERP pendant les tests (retirés quand même : ce sont des tests)" lignes={d.faits} />
              <Liste titre="Échecs (la ligne est restée ; relancez)" lignes={d.echecs} />
            </>
          )}
          {etat.quoi === "purge" && etat.fini && (
            <p className="text-xs">Clôture : {nf(etat.clos)} geste(s) « Agir comme » refermé(s).</p>
          )}
          <Liste titre="Gestes restés ouverts — une fiche réelle a changé depuis le test" lignes={etat.refusCloture} />
          {etat.fini && etat.refusCloture.length > 0 && (
            <BoutonDecisif type="button" size="sm" variant="outline" disabled={enCours}
              confirmation="Refermer ces gestes : les fiches réelles restent telles quelles" onClick={() => void forcerLaCloture()}>
              Refermer aussi ces gestes (les fiches réelles restent telles quelles)
            </BoutonDecisif>
          )}
          {etat.quoi === "retablir" && <p className="text-xs">{nf(etat.retablies)} tranche(s) de purge rétablie(s).</p>}
          <Liste titre="Tranches non rétablies" lignes={etat.refusRetablir} />
        </div>
      )}
    </section>
  );
}
