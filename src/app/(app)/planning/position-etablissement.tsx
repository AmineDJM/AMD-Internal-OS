"use client";

import * as React from "react";
import { Check, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Retour } from "@/components/ui/retour";
import { useAction } from "@/components/shared/use-action";
import { trancherCoordonneesEtablissement } from "@/modules/visite-medicale/actions-relecture";

/**
 * « LA POSITION DE L'ÉTABLISSEMENT » (lot 6 du plan CRM & délégués, 12/2026) — le premier pointage d'un délégué dans un
 * établissement sans coordonnées en propose la position ; le superviseur la valide ou l'écarte, ici, sur le rapport. Le
 * serveur revérifie l'équipe et l'état de la proposition.
 */
export function PositionEtablissement({ visitId, etablissement }: { visitId: string; etablissement: string }) {
  const { run, saving, err } = useAction();
  const trancher = (decision: "valider" | "ecarter") => {
    const fd = new FormData();
    fd.set("visitId", visitId);
    fd.set("decision", decision);
    void run(() => trancherCoordonneesEtablissement(fd), undefined, {
      succes: decision === "valider" ? `Position de « ${etablissement} » enregistrée.` : "Position écartée.",
    });
  };
  return (
    <div className="space-y-2 rounded-lg border border-border px-3 py-2" data-testid="position-etablissement">
      <p>
        <span className="font-medium">{etablissement}</span> n&apos;a pas encore de position. Celle prise pendant cette visite est
        proposée : si le délégué était bien sur place, validez-la — les visites suivantes s&apos;y compareront.
      </p>
      {err && <Retour ton="erreur">{err}</Retour>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={saving} onClick={() => trancher("valider")}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Valider cette position
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => trancher("ecarter")}>
          <X className="h-4 w-4" /> Écarter
        </Button>
      </div>
    </div>
  );
}
