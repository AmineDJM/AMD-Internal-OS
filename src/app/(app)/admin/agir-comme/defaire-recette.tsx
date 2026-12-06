"use client";

import * as React from "react";
import { Loader2, Undo2 } from "lucide-react";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { annulerGestesDeRecette } from "@/lib/actions/impersonation-actions";

/**
 * « DÉFAIRE LA RECETTE » (Direction, 06/12/2026) — vos gestes en « Agir comme » (et ceux de votre compte sur les fiches de la
 * recette), du plus récent au plus ancien ; jamais ceux d'un autre Super Admin ni le travail de fond. L'action travaille par
 * tranches : l'écran la rappelle tant qu'elle avance, et dit ce qui n'a pas pu se défaire.
 */
export function DefaireRecette() {
  const { rafraichir } = useRafraichir();
  const [enCours, setEnCours] = React.useState(false);
  const [etat, setEtat] = React.useState<{ faits: number; restants: number | null; refus: string[]; erreur: string | null } | null>(null);

  const lancer = async () => {
    setEnCours(true);
    let total = 0;
    try {
      for (let tour = 0; tour < 200; tour++) {
        const r = await annulerGestesDeRecette();
        if (!r.ok) { setEtat({ faits: total, restants: null, refus: [], erreur: r.error ?? "L'annulation n'a pas abouti." }); break; }
        total += r.faits ?? 0;
        setEtat({ faits: total, restants: r.restants ?? 0, refus: r.refus ?? [], erreur: null });
        if (!r.faits || !r.restants) break;
      }
    } catch {
      setEtat((e) => ({ faits: total, restants: e?.restants ?? null, refus: e?.refus ?? [], erreur: "Interrompu : relancez, l'annulation reprend où elle s'est arrêtée." }));
    } finally {
      setEnCours(false);
      rafraichir();
    }
  };

  return (
    <section className="space-y-2 rounded-xl border border-border p-3" data-testid="defaire-recette">
      <p className="text-sm font-semibold">Défaire la recette</p>
      <p className="text-xs text-muted-foreground">
        Défait tous VOS gestes en « Agir comme » (et ceux de votre compte sur les fiches qu&apos;ils ont créées), du plus récent au
        plus ancien. Jamais ceux d&apos;un autre Super Admin, ni le travail de fond du système. Chaque annulation reste au journal.
      </p>
      <BoutonDecisif type="button" size="sm" variant="destructive" disabled={enCours} confirmation="Défaire tous mes gestes de recette" onClick={() => void lancer()}>
        {enCours ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Défaire mes gestes de recette
      </BoutonDecisif>
      {etat && (
        <div className="space-y-1 text-sm" aria-live="polite">
          <p>
            {etat.faits} geste(s) défait(s){etat.restants != null ? ` — ${etat.restants} restant(s)` : ""}{enCours ? "…" : "."}
          </p>
          {etat.erreur && <p className="text-destructive">{etat.erreur}</p>}
          {!enCours && etat.refus.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {etat.refus.map((x) => <li key={x} className="[overflow-wrap:anywhere]">{x}</li>)}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
