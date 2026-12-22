"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { ComposerPieceSheet } from "@/components/pieces/composer-piece";
import { useKeyedAction } from "@/components/shared/use-action";
import { actionFailureMessage } from "@/lib/action-outcome";
import { formatCurrency } from "@/lib/utils";
import { PHRASE_MONTANTS_FIGES } from "../../../domaine/prise-en-charge/bc-brouillon";
import {
  apercuBrouillonBcPec, brouillonsBcPec, confirmerBrouillonBcPec, imprimerBrouillonBcPec, modifierBrouillonBcPec, previsualiserBrouillonBcPec,
  supprimerBrouillonBcPec, type ApercuBrouillonBcPec, type BrouillonBcPecVue,
} from "../../../actions-prise-en-charge-bc";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BROUILLON DU BC D'UNE PRISE EN CHARGE, À RELIRE (recette du 20/12/2026, PN12) — « Préparer le BC » et « Lancer les achats »
 * n'émettent plus : ils retiennent les cases dans un brouillon, que cet écran ouvre aussitôt. C'est le COMPOSEUR des pièces (le
 * même que l'aperçu du BC d'un poste, `ecrans/apercu-bc-poste.tsx`) en mode brouillon : le PDF à blanc (« N° À attribuer à la
 * confirmation »), tout se corrige SAUF les montants (ceux des cases validées) ; « Enregistrer le brouillon », « Supprimer le
 * brouillon » (rien n'est consommé) et « Confirmer le BC » — c'est lui qui attribue le numéro NNN/DG/AAAA.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Retour_ = { ok: boolean; error?: string; message?: string };

const avec = (brouillonId: string, fd: FormData) => { fd.set("brouillonId", brouillonId); return fd; };

export function ApercuBrouillonBcPec({ brouillonId, onClose }: { brouillonId: string; onClose: () => void }) {
  const [etat, setEtat] = React.useState<ApercuBrouillonBcPec | null>(null);
  const [retrait, setRetrait] = React.useState<string | null>(null);
  const [, start] = React.useTransition();

  React.useEffect(() => {
    setEtat(null);
    start(async () => {
      try {
        setEtat(await apercuBrouillonBcPec(avec(brouillonId, new FormData())));
      } catch {
        setEtat({ ok: false, error: actionFailureMessage("THROWN") });
      }
    });
  }, [brouillonId]);

  const titre = etat && etat.ok ? `Brouillon de BC — ${etat.fournisseur}` : "Brouillon de BC";
  if (!etat || !etat.ok) {
    return (
      <Sheet open onClose={onClose} width="xl" title={titre} description="Aucun numéro n'est attribué tant que le BC n'est pas confirmé.">
        {!etat ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Préparation de l&apos;aperçu…</p>
        ) : (
          <div className="space-y-3 text-sm">
            <Retour>{etat.error}</Retour>
            <BoutonDecisif
              type="button" variant="outline" size="sm" confirmation="Supprimer le brouillon de BC"
              onClick={() => start(async () => {
                let r: Retour_;
                try {
                  r = await supprimerBrouillonBcPec(avec(brouillonId, new FormData()));
                } catch {
                  setRetrait(actionFailureMessage("THROWN"));
                  return;
                }
                if (r.ok) onClose(); else setRetrait(r.error ?? "Le brouillon n'a pas été supprimé.");
              })}
            >
              Supprimer le brouillon
            </BoutonDecisif>
            {retrait && <Retour>{retrait}</Retour>}
          </div>
        )}
      </Sheet>
    );
  }

  return (
    <ComposerPieceSheet
      typeInitial="BON_DE_COMMANDE" typesAutorises={["BON_DE_COMMANDE"]}
      societes={[{ id: etat.societeId, label: etat.societeNom }]} societeParDefaut={etat.societeId}
      letterheads={etat.papeterie} peutReglerNumerotation={false}
      amont={{ options: [], tronquees: [], fermees: [], limite: 0 }}
      onClose={onClose}
      brouillon={{
        titre,
        valeurs: etat.valeurs,
        numeroExistant: null,
        numeroChoisi: etat.numeroChoisi,
        pdfInitial: etat.pdfBase64 ? { base64: etat.pdfBase64, pages: etat.pages } : null,
        apercu: (fd) => previsualiserBrouillonBcPec(avec(brouillonId, fd)),
        impression: (fd) => imprimerBrouillonBcPec(avec(brouillonId, fd)),
        enregistrer: (fd) => modifierBrouillonBcPec(avec(brouillonId, fd)),
        valider: (fd) => confirmerBrouillonBcPec(avec(brouillonId, fd)),
        retirer: () => supprimerBrouillonBcPec(avec(brouillonId, new FormData())),
        libelleRetirer: "Supprimer le brouillon",
        libelleValider: "Confirmer le BC",
        confirmationValider: "Confirmer le BC — attribuer son numéro",
        montantsFiges: `${PHRASE_MONTANTS_FIGES}${etat.annuaire ? "" : " Le fournisseur n'a pas de fiche d'annuaire : complétez son bloc si besoin."}`,
        moment: "la confirmation",
      }}
    />
  );
}

/**
 * LES BROUILLONS DE BC EN ATTENTE — la Direction Marketing seulement (l'action rend une liste vide aux autres) : chacun se
 * rouvre, ou se supprime. `cle` : change quand les brouillons du tableau changent, la liste se relit.
 */
export function BrouillonsBcPec({ entityType, entityId, cle }: { entityType: string; entityId: string; cle: string }) {
  const [liste, setListe] = React.useState<BrouillonBcPecVue[]>([]);
  const [ouvert, setOuvert] = React.useState<string | null>(null);
  const [tour, setTour] = React.useState(0);
  const { busy, error, setError, run } = useKeyedAction();

  React.useEffect(() => {
    let vivant = true;
    const fd = new FormData();
    fd.set("entityType", entityType); fd.set("entityId", entityId);
    brouillonsBcPec(fd).then((r) => { if (vivant) setListe(r.ok ? r.brouillons : []); }).catch(() => { if (vivant) setListe([]); });
    return () => { vivant = false; };
  }, [entityType, entityId, cle, tour]);

  if (liste.length === 0 && !ouvert) return null;
  return (
    <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
      <h3 className="font-semibold">Brouillons de BC à confirmer</h3>
      <p className="text-muted-foreground">Aucun numéro n&apos;est attribué : relisez chaque brouillon, puis « Confirmer le BC ».</p>
      <ul className="space-y-1">
        {liste.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{b.fournisseur} — {b.cases} case{b.cases > 1 ? "s" : ""}, <span className="tabular-nums">{formatCurrency(b.totalDzd)}</span></span>
            <span className="flex gap-2">
              <Button type="button" size="sm" onClick={() => setOuvert(b.id)}>Relire et confirmer</Button>
              <BoutonDecisif type="button" size="sm" variant="outline" disabled={busy !== null} confirmation={`Supprimer le brouillon ${b.fournisseur}`}
                onClick={() => void run(`suppr:${b.id}`, () => supprimerBrouillonBcPec(avec(b.id, new FormData())), { succes: "Brouillon supprimé : aucun numéro consommé." }).then(() => setTour((n) => n + 1))}>
                {busy === `suppr:${b.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Supprimer le brouillon
              </BoutonDecisif>
            </span>
          </li>
        ))}
      </ul>
      {error && <Retour onFermer={() => setError(null)}>{error}</Retour>}
      {ouvert && <ApercuBrouillonBcPec brouillonId={ouvert} onClose={() => { setOuvert(null); setTour((n) => n + 1); }} />}
    </div>
  );
}
