"use client";

import * as React from "react";
import { Loader2, Undo2 } from "lucide-react";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { annulerGestesDeRecette } from "@/lib/actions/impersonation-actions";

/** Un Super Admin qui a encore des gestes de recette à défaire — lu par la page, REVÉRIFIÉ par l'action. */
interface Auteur {
  id: string;
  nom: string;
  restants: number;
}

interface Etat {
  qui: string;
  faits: number;
  restants: number | null;
  refus: string[];
  erreur: string | null;
}

const REFUS_AFFICHES = 60;

/** « vous et Amine Djouamai », « Amine Djouamai, Leila B. et vous » : qui un bouton défait, en clair. */
const nommer = (noms: readonly string[]): string => (noms.length > 1 ? `${noms.slice(0, -1).join(", ")} et ${noms[noms.length - 1]}` : noms[0] ?? "");

/**
 * « DÉFAIRE LA RECETTE » (Direction, 06/12/2026) — les gestes en « Agir comme » d'un Super Admin (et ceux de son compte sur
 * les fiches de la recette), du plus récent au plus ancien : les VÔTRES, ou ceux d'un AUTRE Super Admin sur choix explicite —
 * un bouton à son nom (la recette a été jouée à deux comptes). Jamais un compte qui n'est pas Super Admin, ni le travail de
 * fond. À plusieurs, « Défaire toute la recette » passe les comptes ENSEMBLE : un geste de l'un sur une fiche née d'un geste
 * de l'autre est défait avant elle, au lieu de la faire refuser. L'action travaille par tranches : l'écran la rappelle tant
 * que le passage avance, et dit ce qui n'a pas pu se défaire.
 */
export function DefaireRecette({ moiId, auteurs, ensemble }: { moiId: string; auteurs: readonly Auteur[]; ensemble: number }) {
  const { rafraichir } = useRafraichir();
  const [enCours, setEnCours] = React.useState(false);
  const [etat, setEtat] = React.useState<Etat | null>(null);

  /** `auteurIds` vide : les vôtres (l'action prend le Super Admin connecté par défaut). */
  const lancer = async (auteurIds: readonly string[], qui: string) => {
    setEnCours(true);
    let total = 0;
    let refus: string[] = [];
    let suite: string | null = null;
    setEtat({ qui, faits: 0, restants: null, refus: [], erreur: null });
    try {
      for (let tour = 0; tour < 200; tour++) {
        const fd = new FormData();
        for (const id of auteurIds) fd.append("auteurId", id);
        if (suite) fd.set("suite", suite);
        const r = await annulerGestesDeRecette(fd);
        if (!r.ok) { setEtat({ qui, faits: total, restants: null, refus, erreur: r.error ?? "L'annulation n'a pas abouti." }); break; }
        total += r.faits ?? 0;
        refus = [...refus, ...(r.refus ?? [])];
        setEtat({ qui, faits: total, restants: r.restants ?? 0, refus, erreur: null });
        // Chaque tranche reprend APRÈS la précédente : le passage s'arrête au bout de la liste, ou dès qu'il n'avance plus.
        if (!r.suite || r.suite === suite) break;
        suite = r.suite;
      }
    } catch {
      setEtat((e) => ({ qui, faits: total, restants: e?.restants ?? null, refus, erreur: "Interrompu : relancez, l'annulation reprend avec ce qui reste." }));
    } finally {
      setEnCours(false);
      rafraichir();
    }
  };

  const nomDe = (a: Auteur) => (a.id === moiId ? "vous" : a.nom);
  const comptes = [...auteurs].sort((a, b) => Number(b.id === moiId) - Number(a.id === moiId));
  const tous = nommer(comptes.map(nomDe));

  return (
    <section className="space-y-2 rounded-xl border border-border p-3" data-testid="defaire-recette">
      <p className="text-sm font-semibold">Défaire la recette</p>
      <p className="text-xs text-muted-foreground">
        Défait les gestes en « Agir comme » d&apos;un Super Admin (et ceux de son compte sur les fiches qu&apos;ils ont créées), du
        plus récent au plus ancien : les vôtres, ou ceux d&apos;un autre Super Admin si vous le choisissez. Jamais le travail de
        fond du système. Chaque annulation reste au journal.
      </p>
      {comptes.length > 1 && (
        <div className="space-y-1 rounded-lg bg-muted/40 p-2">
          <BoutonDecisif type="button" size="sm" variant="destructive" disabled={enCours} confirmation={`Défaire toute la recette (${tous})`}
            onClick={() => void lancer(comptes.map((a) => a.id), `Toute la recette (${tous})`)}>
            {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Défaire toute la recette — {tous} ({ensemble})
          </BoutonDecisif>
          <p className="text-xs text-muted-foreground">
            Recommandé : les comptes ensemble, du plus récent au plus ancien. Un geste de l&apos;un sur une fiche née d&apos;un geste de
            l&apos;autre est défait avant elle — séparément, la fiche serait refusée, ou gardée « annulée » au lieu d&apos;être retirée.
          </p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {comptes.map((a) => {
          const moi = a.id === moiId;
          return (
            <BoutonDecisif key={a.id} type="button" size="sm" variant={comptes.length > 1 ? "outline" : "destructive"} disabled={enCours}
              confirmation={moi ? "Défaire tous mes gestes de recette" : `Défaire tous les gestes de recette de ${a.nom}`}
              onClick={() => void lancer(moi ? [] : [a.id], moi ? "Vos gestes" : `Gestes de ${a.nom}`)}>
              {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}{" "}
              {moi ? `Défaire mes gestes de recette (${a.restants})` : `Défaire les gestes de recette — ${a.nom} (${a.restants})`}
            </BoutonDecisif>
          );
        })}
      </div>
      {etat && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p>
            {etat.qui} : {etat.faits} geste(s) défait(s){etat.restants != null ? ` — ${etat.restants} restant(s)` : ""}{enCours ? "…" : "."}
          </p>
          {etat.erreur && <p className="text-destructive">{etat.erreur}</p>}
          {!enCours && etat.refus.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {etat.refus.slice(0, REFUS_AFFICHES).map((x, i) => <li key={i} className="[overflow-wrap:anywhere]">{x}</li>)}
              {etat.refus.length > REFUS_AFFICHES && <li>… et {etat.refus.length - REFUS_AFFICHES} autre(s) refus.</li>}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
