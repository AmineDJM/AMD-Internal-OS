"use client";

import * as React from "react";
import { Eraser, Eye, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { nettoyerLIndexDeLaRecette } from "@/lib/actions/impersonation-actions";

type Bilan = NonNullable<Awaited<ReturnType<typeof nettoyerLIndexDeLaRecette>>["bilan"]>;

interface Etat {
  quoi: "apercu" | "nettoyer";
  bilan: Bilan | null;
  erreur: string | null;
  fini: boolean;
}

const AFFICHES = 60;
const nf = (n: number) => n.toLocaleString("fr-FR");

function Liste({ titre, lignes, total }: { titre: string; lignes: readonly string[]; total: number }) {
  if (!lignes.length) return null;
  return (
    <div className="space-y-0.5">
      <p className="text-xs font-medium">{titre} ({nf(total)})</p>
      <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
        {lignes.slice(0, AFFICHES).map((x, i) => <li key={i} className="[overflow-wrap:anywhere]">{x}</li>)}
        {total > AFFICHES && <li>… et {nf(total - AFFICHES)} autre(s).</li>}
      </ul>
    </div>
  );
}

/**
 * « NETTOYER L'INDEX D'ADAM » (Direction, 10/12/2026 : « nettoie-les ») — après la purge, l'index de recherche garde encore la
 * trace de la recette : le texte des fichiers purgés, les noms des contacts de test. L'APERÇU d'abord (rien n'est écrit), puis
 * le nettoyage : seules partent les entrées posées depuis le début de la recette dont la source n'existe plus
 * (`knowledge/orphelins.ts`). Index dérivés, hors journal : ils se recalculent si la source revient.
 */
export function NettoyerLIndex() {
  const { rafraichir } = useRafraichir();
  const [enCours, setEnCours] = React.useState(false);
  const [etat, setEtat] = React.useState<Etat | null>(null);

  const lancer = async (quoi: Etat["quoi"]) => {
    setEnCours(true);
    setEtat({ quoi, bilan: null, erreur: null, fini: false });
    try {
      const fd = new FormData();
      fd.set("mode", quoi);
      const r = await nettoyerLIndexDeLaRecette(fd);
      setEtat({ quoi, bilan: r.bilan ?? null, erreur: r.ok ? null : (r.error ?? "Le nettoyage n'a pas abouti."), fini: true });
    } catch {
      setEtat({ quoi, bilan: null, erreur: "Interrompu : relancez l'aperçu, il dira ce qui reste.", fini: true });
    } finally {
      setEnCours(false);
      if (quoi === "nettoyer") rafraichir();
    }
  };

  const b = etat?.bilan;
  const etape = !etat ? "" : !etat.fini
    ? (etat.quoi === "apercu" ? "Aperçu en cours (rien n'est écrit)…" : "Nettoyage en cours…")
    : (etat.quoi === "apercu" ? "Aperçu terminé — rien n'a été écrit." : "Nettoyage terminé.");

  return (
    <section className="space-y-2 rounded-xl border p-3" data-testid="nettoyer-l-index">
      <p className="text-sm font-semibold">Nettoyer l&apos;index d&apos;Adam</p>
      <p className="text-xs text-muted-foreground">
        Après la purge, l&apos;index de recherche d&apos;Adam garde encore la trace de la recette : le texte des fichiers
        purgés, que la recherche du Super Admin retrouve, et les noms des contacts de test, qu&apos;Adam reconnaît. Ce
        nettoyage retire les entrées posées depuis le début de la recette dont la source n&apos;existe plus — documents et
        leurs versions, travaux d&apos;analyse, noms — et rien d&apos;autre : une source encore là, même à la corbeille, garde
        ses entrées, comme tout ce qui précède la recette. Ce sont des index dérivés, hors journal : ils se recalculent si
        leur source revient (« Rétablir la purge »).
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={enCours} onClick={() => void lancer("apercu")}>
          {enCours && etat?.quoi === "apercu" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Aperçu du nettoyage
        </Button>
        <BoutonDecisif type="button" size="sm" variant="destructive" disabled={enCours} confirmation="Nettoyer l'index d'Adam"
          onClick={() => void lancer("nettoyer")}>
          {enCours && etat?.quoi === "nettoyer" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eraser className="h-4 w-4" />} Nettoyer l&apos;index
        </BoutonDecisif>
      </div>
      {etat && (
        <div className="space-y-2 text-sm" aria-live="polite" data-testid="nettoyage-bilan">
          <p>{etape}</p>
          {etat.erreur && <p className="text-destructive">{etat.erreur}</p>}
          {b && (
            <>
              <p className="text-xs">
                {etat.quoi === "apercu" ? "À retirer" : "Retiré"} (entrées posées depuis le {b.depuis}) : {nf(b.totaux.documents)} document(s)
                {" "}({nf(b.totaux.passages)} passage(s)), {nf(b.totaux.travaux)} travail(aux) d&apos;analyse, {nf(b.totaux.noms)} nom(s)
                {" "}({nf(b.totaux.alias)} alias, {nf(b.totaux.liens)} lien(s) vers eux).
              </p>
              <Liste titre="Documents dont la source a disparu" lignes={b.documents} total={b.totaux.documents} />
              <Liste titre="Noms dont la fiche a disparu" lignes={b.noms} total={b.totaux.noms} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
