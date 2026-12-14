"use client";

import * as React from "react";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NOTICE_POINTAGE } from "@/modules/visite-medicale/partage";
import { accordPointage, donnerAccordPointage } from "./pointage-client";

/**
 * LA NOTICE DU POINTAGE (lot 6 du plan CRM & délégués, 12/2026) — montrée UNE fois, en tête de « Ma journée » : trois
 * phrases simples et un gros bouton. Tant qu'elle n'est pas acceptée, aucune position n'est prise. Rien d'autre à faire
 * pour le délégué : la position se prend ensuite toute seule à l'enregistrement d'une visite.
 */
export function NoticePointage() {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    setVisible("geolocation" in navigator && !accordPointage());
  }, []);
  if (!visible) return null;
  return (
    <section data-testid="notice-pointage" className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-4">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <MapPin className="h-5 w-5 text-primary" aria-hidden /> {NOTICE_POINTAGE.titre}
      </h2>
      <ul className="list-disc space-y-1.5 pl-5 text-sm">
        {NOTICE_POINTAGE.lignes.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <Button
        type="button" className="h-12 w-full text-base sm:w-auto sm:px-8"
        onClick={() => { donnerAccordPointage(); setVisible(false); }}
      >
        {NOTICE_POINTAGE.bouton}
      </Button>
    </section>
  );
}
