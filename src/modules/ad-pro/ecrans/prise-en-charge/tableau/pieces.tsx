"use client";

import * as React from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { useSaisir } from "@/components/ui/dialogue";
import { useKeyedAction } from "@/components/shared/use-action";
import { cn, formatCurrency } from "@/lib/utils";
import { LIBELLE_ETAT_PIECE, LIBELLE_TYPE_PIECE, type PieceVue, type TableauPec } from "../../../domaine/prise-en-charge/tableau";
import { deciderPiecePec, demanderPaiementPiecePec } from "../../../actions-prise-en-charge-tableau";
import { pluriel } from "./regles";

/**
 * LES PIÈCES DE LA PRISE EN CHARGE, SOUS LE TABLEAU (jamais pour le délégué demandeur) — devis, pro forma, reçus, factures,
 * et les BC numérotés. Un clic sur une pièce éclaire ses cases dans le tableau et pâlit les autres ; un second clic
 * rallume tout. Les gestes : accepter, refuser (motif exigé), demander le paiement d'une pièce acceptée (`deciderPiecePec`,
 * `demanderPaiementPiecePec`), selon ce que le serveur permet.
 */

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

const CARTE = "flex w-full min-w-0 flex-col gap-0.5 rounded-lg px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function Fichier({ url, libelle }: { url: string; libelle: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-9 items-center gap-1 rounded-[var(--radius)] px-2 text-xs text-primary hover:underline sm:h-8">
      {libelle} <ExternalLink className="h-3 w-3" aria-hidden />
    </a>
  );
}

export function PiecesDuTableau({ t, eclairee, onEclairer }: {
  t: TableauPec;
  /** La pièce (« piece:… ») ou le BC (« bc:… ») dont les cases sont éclairées. */
  eclairee: string | null;
  onEclairer: (cle: string | null) => void;
}) {
  const { busy, error, setError, run } = useKeyedAction();
  const saisir = useSaisir();
  const nom = (p: PieceVue) => `${LIBELLE_TYPE_PIECE[p.type]}${p.reference ? ` ${p.reference}` : ""}`;

  const accepter = (p: PieceVue) => run(`acc:${p.id}`, () => deciderPiecePec(undefined, fd({ id: p.id, decision: "ACCEPTER" })), {
    succes: `${nom(p)} acceptée : le montant de ses cases est retenu.`,
  });
  const refuser = async (p: PieceVue) => {
    const motif = await saisir({
      titre: `Refuser ${nom(p)} (${p.fournisseur}) ?`,
      message: "Ses cases reviennent « À chiffrer » ; l'assistante en est prévenue.",
      confirmer: "Refuser",
      saisie: { libelle: "Motif", obligatoire: true },
    });
    if (motif === null) return;
    await run(`ref:${p.id}`, () => deciderPiecePec(undefined, fd({ id: p.id, decision: "REFUSER", motif })), { succes: `${nom(p)} refusée.` });
  };
  const payer = (p: PieceVue) => run(`paie:${p.id}`, () => demanderPaiementPiecePec(undefined, fd({ id: p.id })), {
    succes: "Paiement demandé : il part au centre de paiement.",
  });

  const basculer = (cle: string) => onEclairer(eclairee === cle ? null : cle);
  if (t.pieces.length === 0 && t.bcs.length === 0) {
    return <p className="text-sm text-muted-foreground">Aucune pièce pour l&apos;instant.</p>;
  }
  return (
    <div className="space-y-2">
      <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {t.pieces.map((p) => {
          const cle = `piece:${p.id}`;
          const choisie = eclairee === cle;
          return (
            <li key={p.id} className={cn("flex flex-col rounded-lg border bg-card", choisie ? "border-amber-400 ring-2 ring-amber-400" : "border-border")}>
              <button type="button" aria-pressed={choisie} onClick={() => basculer(cle)} className={cn(CARTE, "hover:bg-secondary/60")}>
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground [overflow-wrap:anywhere]">{nom(p)}</span>
                <span className="text-sm font-semibold [overflow-wrap:anywhere]">{p.fournisseur}</span>
                <span className="text-xs text-muted-foreground">
                  {p.montantDzd !== null ? `${formatCurrency(p.montantDzd)} · ` : ""}{LIBELLE_ETAT_PIECE[p.etat]}
                </span>
                <span className="text-xs text-muted-foreground">
                  {pluriel(p.casesIds.length, "case")}{p.deposeeParLaDirection ? " · jointe par la Direction Marketing" : ""}
                </span>
              </button>
              {(p.peut.accepter || p.peut.refuser || p.peut.demanderPaiement || p.fichier) && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border px-2 py-1.5">
                  {p.peut.accepter && (
                    <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation={`Accepter ${nom(p)}`} onClick={() => void accepter(p)}>
                      {busy === `acc:${p.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Accepter
                    </BoutonDecisif>
                  )}
                  {p.peut.refuser && (
                    <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => void refuser(p)}>
                      {busy === `ref:${p.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Refuser
                    </Button>
                  )}
                  {p.peut.demanderPaiement && (
                    <BoutonDecisif type="button" size="sm" variant="outline" disabled={busy !== null} confirmation={`Demander le paiement de ${nom(p)}`} onClick={() => void payer(p)}>
                      {busy === `paie:${p.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Demander le paiement
                    </BoutonDecisif>
                  )}
                  {p.fichier && <Fichier url={p.fichier.url} libelle="Ouvrir" />}
                </div>
              )}
            </li>
          );
        })}
        {t.bcs.map((b) => {
          const cle = `bc:${b.id}`;
          const choisie = eclairee === cle;
          return (
            <li key={b.id} className={cn("flex flex-col rounded-lg border bg-card", choisie ? "border-amber-400 ring-2 ring-amber-400" : "border-border")}>
              <button type="button" aria-pressed={choisie} onClick={() => basculer(cle)} className={cn(CARTE, "hover:bg-secondary/60")}>
                <span className="text-[10.5px] font-bold uppercase tracking-wide text-muted-foreground">Bon de commande · BC n°{b.numero}</span>
                <span className="text-sm font-semibold [overflow-wrap:anywhere]">{b.fournisseur}</span>
                <span className="text-xs text-muted-foreground">{b.montantDzd !== null ? `${formatCurrency(b.montantDzd)} · ` : ""}{b.etat}</span>
                <span className="text-xs text-muted-foreground">{pluriel(b.casesIds.length, "case")}</span>
              </button>
              {b.pdfUrl && <div className="border-t border-border px-2 py-1"><Fichier url={b.pdfUrl} libelle="PDF du BC" /></div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
