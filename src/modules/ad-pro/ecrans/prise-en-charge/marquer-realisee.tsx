"use client";

import * as React from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { useKeyedAction } from "@/components/shared/use-action";
import { marquerPriseEnChargeRealisee } from "../../actions-prise-en-charge";

/**
 * « MARQUER RÉALISÉE » D'UNE PRISE EN CHARGE EN POSTES (Direction, 06/12/2026) — chaque poste réglé (payé ou refusé), le
 * demandeur ou la Direction Marketing clôt la prise en charge, sans « Transmettre aux Finances » : chaque poste a déjà
 * fait son chemin jusqu'au paiement. La fiche ne le propose que quand l'action l'accepterait (`refusRealisationPec`).
 */
export function BoutonMarquerRealisee({ scope, requestId }: { scope: "NATIONAL" | "INTERNATIONAL"; requestId: string }) {
  const { busy, error, setError, run } = useKeyedAction();
  const marquer = () => {
    const f = new FormData();
    f.set("scope", scope);
    f.set("requestId", requestId);
    return marquerPriseEnChargeRealisee(undefined, f);
  };
  return (
    <div className="space-y-2">
      <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation="Marquer la prise en charge réalisée"
        onClick={() => void run("realisee", marquer, { succes: "Prise en charge marquée réalisée." })}>
        {busy === "realisee" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Marquer réalisée
      </BoutonDecisif>
    </div>
  );
}
