"use client";

import * as React from "react";
import { Loader2, Trash2 } from "lucide-react";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { useRetours } from "@/components/ui/retour";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { formatDateTime } from "@/lib/utils";
import { purgerDemandeDeRecette } from "@/lib/actions/admin-delete-actions";
import type { DemandeDeRecette } from "@/lib/actions/internes/demandes-de-recette";

/**
 * « DEMANDES NÉES DE LA RECETTE » (Direction, 06/12/2026) — ce que « Défaire la recette » n'a pas pu retirer : les demandes
 * Ad & Pro créées en « Agir comme » pendant les tests, encore là parce qu'une branche porte un fait que la suppression
 * ordinaire refuse (un BC signé par les Finances pendant la recette). « Supprimer (recette) » met la demande à la corbeille
 * avec TOUTES ses branches, restaurables ensemble. Lu par la page ; l'action revérifie tout (Super Admin réel, naissance).
 * Le retour est un avis flottant : la ligne purgée quitte la liste (et la carte, avec la dernière).
 */
export function DemandesDeRecette({ demandes }: { demandes: readonly DemandeDeRecette[] }) {
  const { enCours: rafraichit, rafraichir } = useRafraichir();
  const retours = useRetours();
  const [occupe, setOccupe] = React.useState<string | null>(null);

  const purger = async (d: DemandeDeRecette) => {
    setOccupe(d.id);
    try {
      const fd = new FormData();
      fd.set("kind", d.kind);
      fd.set("id", d.id);
      const r = await purgerDemandeDeRecette(fd);
      if (r.ok) retours.succes(r.message ?? `« ${d.nom} » est à la corbeille avec toutes ses branches.`);
      else retours.erreur(r.error ?? "La suppression n'a pas eu lieu : rien n'a été retiré.");
    } catch {
      retours.erreur("La suppression a été interrompue : rechargez la page — si la demande est encore là, rien n'a été retiré.");
    } finally {
      setOccupe(null);
      rafraichir();
    }
  };

  return (
    <section className="space-y-2 rounded-xl border border-border p-3" data-testid="demandes-de-recette">
      <p className="text-sm font-semibold">Demandes nées de la recette</p>
      <p className="text-xs text-muted-foreground">
        Créées en « Agir comme » pendant les tests, encore là : une de leurs branches porte un fait que la suppression
        ordinaire refuse (un BC signé, un ordre réglé). « Supprimer (recette) » les met à la corbeille avec toutes leurs
        branches, ce fait compris — restaurables ensemble depuis Administration › Corbeille. Une demande créée normalement
        n&apos;apparaît jamais ici.
      </p>
      <ul className="divide-y divide-border">
        {demandes.map((d) => (
          <li key={`${d.kind}:${d.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
              {d.nom}
              <span className="block text-xs text-muted-foreground">
                {d.nature} · créée le {formatDateTime(d.quand)} en tant que {d.personne}, par {d.superAdmin}
              </span>
            </span>
            <BoutonDecisif type="button" size="sm" variant="destructive" disabled={occupe !== null || rafraichit}
              confirmation={`Supprimer (recette) « ${d.nom} » avec toutes ses branches`} onClick={() => void purger(d)}>
              {occupe === d.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Supprimer (recette)
            </BoutonDecisif>
          </li>
        ))}
      </ul>
    </section>
  );
}
