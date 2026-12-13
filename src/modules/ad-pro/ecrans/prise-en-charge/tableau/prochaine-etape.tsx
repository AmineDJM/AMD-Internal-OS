"use client";

import * as React from "react";
import { ExternalLink } from "lucide-react";
import { cn } from "@/lib/utils";
import { estAVous, laSuite, majuscule, phraseDeLaSuite, type EtapeSuivante } from "../../../domaine/prise-en-charge/prochaine-etape";
import type { EcranDeService, TableauPec } from "../../../domaine/prise-en-charge/tableau";

/**
 * LA PROCHAINE ÉTAPE, À L'ÉCRAN (13/12/2026) — la règle est dans `domaine/prise-en-charge/prochaine-etape.ts`.
 *   • `ProchaineEtape` : dans la fenêtre d'une case, QUI agit (« À vous » quand c'est la personne qui regarde) et QUOI faire ;
 *     le lien vers l'écran du service quand l'étape s'y fait (visa du centre, signature des Finances, règlement) et que la
 *     personne peut l'ouvrir ; le geste lui-même quand il se fait d'ici (l'achat du BC, en panneau).
 *   • `LaSuiteDuTableau` : sous le titre du tableau, une ligne — qui doit quoi, compté (« Prénom Nom (assistante de
 *     direction) : 3 devis à obtenir »), la personne qui regarde d'abord.
 */
export function ProchaineEtape({ t, etape, children }: {
  t: Pick<TableauPec, "regard" | "ecrans">;
  etape: EtapeSuivante;
  /** Le geste qui se fait d'ici (l'achat du BC). */
  children?: React.ReactNode;
}) {
  const aVous = estAVous(t.regard, etape.acteur);
  const ecran = t.ecrans?.[etape.geste as EcranDeService];
  return (
    <section aria-label="Prochaine étape" className={cn("space-y-2 rounded-lg border px-3 py-2.5", aVous ? "border-primary bg-primary/5" : "border-border bg-secondary/60")}>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Prochaine étape</p>
      <p className="[overflow-wrap:anywhere]"><strong>{aVous ? "À vous" : majuscule(etape.qui)}</strong> : {etape.quoi}.</p>
      {(ecran || children) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {children}
          {ecran && (
            <a href={ecran.href} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
              {ecran.libelle} <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
          )}
        </div>
      )}
    </section>
  );
}

export function LaSuiteDuTableau({ t, etapes }: { t: Pick<TableauPec, "regard">; etapes: Iterable<EtapeSuivante> }) {
  const lignes = laSuite(etapes, t.regard);
  if (lignes.length === 0) return null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">La suite</span>
      <ul aria-label="La suite du tableau" className="contents">
        {lignes.map((l) => (
          <li key={l.acteur} className="[overflow-wrap:anywhere]">
            <strong className={cn(l.aVous && "text-primary")}>{l.aVous ? "À vous" : majuscule(l.qui)}</strong> : {phraseDeLaSuite(l)}
          </li>
        ))}
      </ul>
    </div>
  );
}
