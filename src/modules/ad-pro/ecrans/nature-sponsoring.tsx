"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, HandCoins, Loader2, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { choisirNatureSponsoring } from "../actions-sponsoring";

type Nature = "DIRECT" | "INDIRECT";

const CHOIX: { valeur: Nature; titre: string; aide: string; Icone: typeof HandCoins }[] = [
  {
    valeur: "DIRECT", titre: "Sponsoring direct", Icone: HandCoins,
    aide: "Versé à l'association : elle est le bénéficiaire du poste, chiffré à ce que suggère le délégué.",
  },
  {
    valeur: "INDIRECT", titre: "Sponsoring indirect", Icone: Users,
    aide: "Prise en charge de prestations ou de médecins : les prestataires sont payés, le poste se répartit par nature.",
  },
];

/**
 * LA NATURE DU SPONSORING, AU CHOIX DE LA DIRECTION MARKETING (Direction, 07/12/2026) — deux grandes cases, l'une ou
 * l'autre, sur la carte « À vous » : elle n'est plus demandée à la création, et la prévalidation ne conclut pas sans elle.
 * Modifiable tant que le poste du sponsoring n'est pas né (`choisirNatureSponsoring`).
 */
export function ChoixNatureSponsoring({ id, nature }: { id: string; nature: Nature | null }) {
  const router = useRouter();
  const [enCours, demarrer] = React.useTransition();
  const [enAttente, setEnAttente] = React.useState<Nature | null>(null);
  const [retour, setRetour] = React.useState<{ ok: boolean; texte: string } | null>(null);
  const choisir = (valeur: Nature) => {
    if (valeur === nature || enCours) return;
    setEnAttente(valeur);
    setRetour(null);
    demarrer(async () => {
      const fd = new FormData();
      fd.set("id", id);
      fd.set("nature", valeur);
      const r = await choisirNatureSponsoring(fd);
      setRetour(r.ok ? { ok: true, texte: r.message ?? "Nature enregistrée." } : { ok: false, texte: r.error ?? "Le choix n'a pas été enregistré." });
      setEnAttente(null);
      if (r.ok) router.refresh();
    });
  };
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        {nature
          ? "La nature ouvre le premier poste de la demande — vous pouvez encore la changer, tant que ce poste n'est pas né."
          : "Choisissez la nature du sponsoring : c'est elle qui ouvre le premier poste de la demande à la prévalidation."}
      </p>
      <div role="radiogroup" aria-label="Nature du sponsoring" className="grid gap-2 sm:grid-cols-2">
        {CHOIX.map(({ valeur, titre, aide, Icone }) => {
          const choisie = nature === valeur;
          return (
            <button
              key={valeur} type="button" role="radio" aria-checked={choisie} disabled={enCours}
              onClick={() => choisir(valeur)}
              className={cn(
                "flex items-start gap-3 rounded-xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                choisie ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/50 hover:bg-primary/5",
              )}
            >
              <Icone className={cn("mt-0.5 h-5 w-5 shrink-0", choisie ? "text-primary" : "text-muted-foreground")} />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-medium">
                  {titre}
                  {choisie && <Check className="h-4 w-4 text-primary" />}
                  {enAttente === valeur && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                </span>
                <span className="block text-xs text-muted-foreground">{aide}</span>
              </span>
            </button>
          );
        })}
      </div>
      {retour && <p className={cn("text-xs", retour.ok ? "text-success" : "text-destructive")}>{retour.texte}</p>}
    </div>
  );
}
