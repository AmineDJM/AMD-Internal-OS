"use client";

import * as React from "react";
import { cn, formatCurrency } from "@/lib/utils";
import {
  LIBELLE_ETAT_CASE,
  REPAS,
  repasAffiches,
  type CaseVue,
  type DefinitionColonne,
  type EtatCase,
  type LigneVue,
  type PosteHistorique,
  type RepasDeLaCase,
} from "../../../domaine/prise-en-charge/tableau";
import { compteDesCases, MODE_REPAS, phraseDeLaCase, resumeDesCases, STYLE_ETAT } from "./regles";

/**
 * UNE CELLULE DU TABLEAU (professionnel × nature) — vide, une case, ou plusieurs (Activités, Autres postes).
 *
 * Vide : un « + » en pointillés quand la ligne se coche, un tiret sinon. Remplie : une pastille de la couleur de son état,
 * son montant (jamais en regard sans montants), et sa phrase (BC n°, « sans BC », « attend l'acceptation »). La colonne
 * Repas montre trois mini-pastilles Pdj · Déj · Dîner — les repas compris dans l'hôtel de la ligne y figurent. Un clic
 * ouvre la fenêtre de la cellule.
 */

const BASE = "flex min-h-[3.25rem] w-full min-w-0 flex-col items-start gap-0.5 rounded-lg px-2 py-1.5 text-left text-xs transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

export interface EtatVisuel {
  /** Cochée par la sélection lignes × colonnes. */
  choisie: boolean;
  /** Couverte par la pièce (ou le BC) qu'on éclaire. */
  eclairee: boolean;
  /** Une pièce est éclairée et ne couvre pas cette cellule. */
  attenuee: boolean;
}

/** Les trois mini-pastilles d'un repas : Pdj · Déj · Dîner, colorées par mode. */
export function PucesRepas({ repas }: { repas: RepasDeLaCase }) {
  return (
    <span className="flex flex-wrap gap-0.5">
      {REPAS.map((r) => {
        const d = repas[r.cle];
        const m = MODE_REPAS[d.mode];
        const detail = [m.libelle, d.nombre ? `× ${d.nombre}` : null, d.dates].filter(Boolean).join(", ");
        return (
          <span key={r.cle} title={`${r.libelle} : ${detail}`} className={cn("rounded px-1 py-px text-[10.5px] font-semibold", m.style)}>
            {r.court}<span className="sr-only"> : {m.libelle}</span>
          </span>
        );
      })}
    </span>
  );
}

/** La pastille d'un état, telle que dans la case (légende, frise, listes). */
export function PastilleEtat({ etat, className }: { etat: EtatCase; className?: string }) {
  return (
    <span className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-semibold", STYLE_ETAT[etat], etat === "REFUSEE" && "line-through", className)}>
      {LIBELLE_ETAT_CASE[etat]}
    </span>
  );
}

export function Cellule({ colonne, ligne, cases, hotel, montants, visuel, postes, onOuvrir, onPoste }: {
  colonne: DefinitionColonne;
  ligne: LigneVue;
  cases: CaseVue[];
  /** La case Hôtellerie de la ligne : ses repas compris s'affichent dans la colonne Repas. */
  hotel: CaseVue | null;
  /** Faux en regard sans montants : aucun montant n'est écrit, même si la donnée en portait un. */
  montants: boolean;
  visuel: EtatVisuel;
  /** Les postes d'avant le tableau, rangés dans la ligne du groupe sous leur colonne. */
  postes: PosteHistorique[];
  onOuvrir: () => void;
  onPoste: (ancre: string) => void;
}) {
  const anneau = cn(visuel.choisie && "ring-2 ring-primary", visuel.eclairee && "ring-2 ring-amber-400", visuel.attenuee && "opacity-40");
  const comprisHotel = hotel?.repasCompris ?? [];
  const contenu = (() => {
    if (cases.length === 0) {
      // LES REPAS COMPRIS DANS L'HÔTEL se lisent dans la colonne Repas, même sans case Repas à part.
      if (colonne.cle === "REPAS" && comprisHotel.length > 0) {
        return (
          <button type="button" onClick={onOuvrir} className={cn(BASE, "border border-dashed border-border bg-card hover:border-primary", anneau)}
            aria-label={`Repas de ${ligne.nom} : compris dans l'hôtel`}>
            <PucesRepas repas={repasAffiches(null, comprisHotel)} />
            <span className="text-[11px] text-muted-foreground">avec l&apos;hôtel</span>
          </button>
        );
      }
      if (!ligne.peut.cocher) return <span className="block px-2 py-1.5 text-muted-foreground" aria-label="Rien de coché">–</span>;
      return (
        <button type="button" onClick={onOuvrir} aria-label={`Cocher « ${colonne.libelle} » pour ${ligne.nom}`}
          className={cn(BASE, "items-center justify-center border border-dashed border-border text-muted-foreground hover:border-primary hover:text-primary", anneau)}>
          <span aria-hidden className="text-base leading-none">+</span>
          <span className="text-[11px]">cocher</span>
        </button>
      );
    }
    if (cases.length > 1) {
      const r = resumeDesCases(cases);
      return (
        <button type="button" onClick={onOuvrir} className={cn(BASE, STYLE_ETAT[r.etat], "hover:ring-1 hover:ring-primary/50", anneau)}
          aria-label={`${colonne.libelle} de ${ligne.nom} : ${compteDesCases(colonne, cases.length)}`}>
          <span className="font-semibold">{compteDesCases(colonne, cases.length)}</span>
          <span className="text-[11px] opacity-90">{r.phrase}</span>
          {montants && r.total !== null && <span className="tabular-nums text-muted-foreground">{formatCurrency(r.total)}</span>}
        </button>
      );
    }
    const c = cases[0];
    const phrase = phraseDeLaCase(c, ligne);
    return (
      <button type="button" onClick={onOuvrir} className={cn(BASE, STYLE_ETAT[c.etat], "hover:ring-1 hover:ring-primary/50", anneau)}
        aria-label={`${colonne.libelle} de ${ligne.nom} : ${LIBELLE_ETAT_CASE[c.etat]}`}>
        <span className={cn("font-semibold", c.etat === "REFUSEE" && "line-through")}>{LIBELLE_ETAT_CASE[c.etat]}</span>
        {colonne.cle === "REPAS" && <PucesRepas repas={repasAffiches(c.repas, comprisHotel)} />}
        {colonne.plusieursParPersonne && c.libelle && <span className="line-clamp-2 text-foreground [overflow-wrap:anywhere]">{c.libelle}</span>}
        {montants && c.montantDzd !== null && <span className="tabular-nums text-muted-foreground">{formatCurrency(c.montantDzd)}</span>}
        {phrase && <span className="text-[11px] text-muted-foreground">{phrase}</span>}
      </button>
    );
  })();

  if (postes.length === 0) return contenu;
  return (
    <div className="space-y-1">
      {contenu}
      {/* LES POSTES D'AVANT LE TABLEAU — dans la ligne du groupe, sous leur colonne, avec le lien vers leur carte. */}
      <ul className="space-y-1">
        {postes.map((p) => (
          <li key={p.id} className="rounded-md border border-border bg-card px-2 py-1 text-[11px]">
            <a href={`#${p.ancre}`} onClick={(e) => { e.preventDefault(); onPoste(p.ancre); }}
              className="font-medium text-primary hover:underline [overflow-wrap:anywhere]">
              {p.libelle}
            </a>
            <span className="block text-muted-foreground">
              Poste d&apos;avant · {p.etat}{montants && p.montantDzd !== null ? ` · ${formatCurrency(p.montantDzd)}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
