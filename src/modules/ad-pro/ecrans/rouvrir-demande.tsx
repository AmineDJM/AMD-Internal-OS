"use client";

import * as React from "react";
import { Loader2, Lock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Retour } from "@/components/ui/retour";
import { useAction } from "@/components/shared/use-action";
import type { ActionResult } from "@/lib/actions/types";
import { rouvrirSponsoring } from "../actions-sponsoring";
import { rouvrirAutreDemande } from "../actions-autres";
import { rouvrirPriseEnCharge } from "../actions-prise-en-charge";
import { rouvrirContratConsulting } from "@/lib/actions/consulting-actions";
import { REOUVERTURE, type NatureReouvrable } from "../domaine/reouverture";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « ROUVRIR LA DEMANDE » — le geste de la Direction Marketing sur une demande validée et clôturée (Direction,
 * 06/12/2026), le même sur toutes les fiches qui ont une clôture : sponsoring, demande « autre », prise en charge
 * nationale et internationale, contrat de consulting.
 *
 * VISIBLE SUR LA FICHE, à côté de l'état clos — jamais replié. Le geste du sponsoring vivait dans le panneau de la
 * clôture, rangé avec le circuit détaillé dans « Détails du circuit », fermé par défaut : la Direction Marketing devant
 * un sponsoring clôturé ne voyait aucun « Rouvrir » sans savoir où le chercher. La page ne le monte QUE pour qui peut
 * rouvrir (la règle de l'action, `peutRouvrir`, lue au serveur) : pour les autres, la barre d'étapes et le badge
 * disent déjà « clôturée ».
 *
 * Le geste en deux temps, comme au sponsoring : « Rouvrir la demande », puis le MOTIF (obligatoire — l'action le
 * revérifie) et la confirmation. La phrase dit ce qui revient et le geste qui referme (`REOUVERTURE`) : rouvrir n'est
 * pas une impasse, et la personne le sait avant de cliquer.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** L'action de chaque nature, et ce qu'elle attend pour désigner sa demande. */
const ROUVRIR: Record<NatureReouvrable, (id: string, motif: string) => Promise<ActionResult>> = {
  SPONSORING: (id, motif) => rouvrirSponsoring(champs({ id, reason: motif })),
  AD_PRO_OTHER: (id, motif) => rouvrirAutreDemande(champs({ id, reason: motif })),
  CONGRESS_NATIONAL: (id, motif) => rouvrirPriseEnCharge(champs({ scope: "NATIONAL", requestId: id, reason: motif })),
  CONGRESS_INTERNATIONAL: (id, motif) => rouvrirPriseEnCharge(champs({ scope: "INTERNATIONAL", requestId: id, reason: motif })),
  CONSULTING_CONTRACT: (id, motif) => rouvrirContratConsulting(champs({ id, reason: motif })),
};

function champs(valeurs: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(valeurs)) fd.set(k, v);
  return fd;
}

export function RouvrirLaDemande({ nature, id, phrase, note = null }: {
  nature: NatureReouvrable;
  id: string;
  /** L'état clos, dit en clair : « Validée et clôturée le …, par … », « Prise en charge réalisée »… */
  phrase: string;
  /** La note posée à la clôture, quand il y en a une. */
  note?: string | null;
}) {
  const [ouvert, setOuvert] = React.useState(false);
  const [motif, setMotif] = React.useState("");
  // Gardé (levée, délai) et rafraîchi par `useAction` : rouvrir ne peut pas figer le panneau, et le bouton reste « en
  // cours » jusqu'à ce que la fiche rouverte soit à l'écran.
  const { busy, err, setErr, run } = useAction();
  const masculin = nature === "CONSULTING_CONTRACT";

  const rouvrir = () => {
    const raison = motif.trim();
    if (!raison) return;
    void run(() => ROUVRIR[nature](id, raison), () => { setMotif(""); setOuvert(false); });
  };

  return (
    <section aria-label={masculin ? "Contrat clos" : "Demande clôturée"} className="space-y-2.5 rounded-[var(--radius)] border border-border bg-card px-4 py-3 text-sm shadow-sm sm:px-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <p className="flex min-w-0 items-center gap-1.5 font-medium [overflow-wrap:anywhere]">
          <Lock className="h-4 w-4 shrink-0 text-success" aria-hidden /> {phrase}
        </p>
        {!ouvert && (
          <Button size="sm" variant="outline" onClick={() => { setOuvert(true); setErr(null); }}>
            <RotateCcw className="h-4 w-4" /> {masculin ? "Rouvrir le contrat" : "Rouvrir la demande"}
          </Button>
        )}
      </div>
      {note && <p className="text-muted-foreground [overflow-wrap:anywhere]">« {note} »</p>}
      {ouvert && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {REOUVERTURE[nature].consequence} {masculin ? "Son porteur" : "Le demandeur"} est prévenu, avec votre motif.
          </p>
          <Textarea
            value={motif} onChange={(e) => setMotif(e.target.value)} className="min-h-[60px]" aria-label="Motif de la réouverture"
            placeholder="Pourquoi rouvrir ? (obligatoire — une facture d'un autre montant, un poste oublié…)"
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy || !motif.trim()} onClick={rouvrir}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} {masculin ? "Rouvrir le contrat" : "Rouvrir la demande"}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOuvert(false); setErr(null); }}>Annuler</Button>
          </div>
        </div>
      )}
      <Retour ton="erreur">{err}</Retour>
    </section>
  );
}
