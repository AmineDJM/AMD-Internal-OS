"use client";

import * as React from "react";
import { ExternalLink, ShoppingCart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";
import type { PageAchatVue } from "../../infra/requetes/achats-pec";
import { AcheterBc } from "./achats-acheter";

/** Un BC qu'on achète depuis la fiche : sa page d'achat (lue au serveur, `pageAchat`) et l'adresse de la page entière. */
export interface AchatOuvert {
  vue: PageAchatVue;
  lien: string;
}

/**
 * L'ACHAT D'UN BC, EN PANNEAU SUR LA FICHE (Direction, 13/12/2026 : « il faut qu'on arrive jusqu'à la facture finale… même les
 * demandes de paiement partent depuis là ») — la page « Acheter — BC n°k » (`AcheterBc` : mêmes gestes, mêmes gardes —
 * acheter, déposer billets et vouchers, « Remboursé ? », joindre la facture finale de l'agence et demander le paiement)
 * s'ouvre ici, depuis la ligne du BC, « À vous » et la fenêtre d'une case. La page entière reste au bout du lien.
 * JAMAIS UNE FEUILLE DANS UNE FEUILLE : depuis la fenêtre d'une case, le bouton la referme et le tableau ouvre le panneau
 * (`onOuvrir`) — Échap ne referme alors que l'achat.
 */
export function BoutonAchatBc({ achat, variant = "outline", onOuvrir }: {
  achat: AchatOuvert;
  variant?: "outline" | "primary";
  /** Le panneau s'ouvre ailleurs (le tableau, hors de la fenêtre d'une case) : le bouton le demande. */
  onOuvrir?: () => void;
}) {
  const [ouvert, setOuvert] = React.useState(false);
  const fermer = React.useCallback(() => setOuvert(false), []);
  const { vue } = achat;
  return (
    <>
      <Button type="button" size="sm" variant={variant} onClick={() => (onOuvrir ? onOuvrir() : setOuvert(true))}>
        <ShoppingCart className="h-4 w-4" /> {vue.paiement.demande ? `Achats du BC n°${vue.numero}` : `Acheter — BC n°${vue.numero}`}
      </Button>
      {!onOuvrir && <PanneauAchatBc achat={achat} open={ouvert} onClose={fermer} />}
    </>
  );
}

/** Le panneau de l'achat d'un BC — ouvert par `BoutonAchatBc`, ou par le tableau pour la fenêtre d'une case. */
export function PanneauAchatBc({ achat, open, onClose }: { achat: AchatOuvert; open: boolean; onClose: () => void }) {
  const { vue } = achat;
  return (
    <Sheet open={open} onClose={onClose} width="xl" title={`Acheter — BC n°${vue.numero}${vue.reference ? ` (${vue.reference})` : ""}`}
      description={[vue.nom, vue.dates, vue.phrase].filter(Boolean).join(" · ")}>
      <div className="space-y-4">
        {!vue.signeFinances && (
          <p className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
            Ce BC n&apos;est pas encore signé par les Finances : rien ne s&apos;achète avant leur signature.
          </p>
        )}
        <AcheterBc vue={vue} />
        <a href={achat.lien} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
          Ouvrir la page de l&apos;achat <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      </div>
    </Sheet>
  );
}
