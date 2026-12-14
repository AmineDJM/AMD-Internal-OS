"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Retour } from "@/components/ui/retour";
import { useAction } from "@/components/shared/use-action";
import { fixerObjectifVente } from "@/lib/actions/objectifs-vente-actions";

/**
 * LA CIBLE D'UN DÉLÉGUÉ, saisie sur sa ligne (lot 8 du plan CRM & délégués, 12/2026) — un champ, un bouton. Le
 * montant s'écrit comme on l'écrit (« 1 200 000 ») ; le serveur le relit et revérifie qui a le droit.
 */
export function CibleDelegue({ repId, nom, mois, cible }: { repId: string; nom: string; mois: string; cible: number | null }) {
  const { run, saving, err } = useAction();
  const [valeur, setValeur] = React.useState(cible === null ? "" : cible.toLocaleString("fr-FR"));
  const enregistrer = (e: React.FormEvent) => {
    e.preventDefault();
    const fd = new FormData();
    fd.set("repId", repId);
    fd.set("mois", mois);
    fd.set("cible", valeur);
    void run(() => fixerObjectifVente(fd), undefined, { succes: `Objectif de ${nom} enregistré.` });
  };
  return (
    <form onSubmit={enregistrer} className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          aria-label={`Objectif de ${nom} en DZD`}
          inputMode="decimal"
          placeholder="ex. 1 200 000"
          value={valeur}
          onChange={(e) => setValeur(e.target.value)}
          className="h-10 w-40"
        />
        <Button type="submit" size="sm" disabled={saving || !valeur.trim()}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Enregistrer
        </Button>
      </div>
      {err && <Retour ton="erreur">{err}</Retour>}
    </form>
  );
}
