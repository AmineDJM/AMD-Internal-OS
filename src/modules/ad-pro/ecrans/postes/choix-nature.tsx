"use client";

import * as React from "react";
import type { NatureProposee } from "../../domaine/postes";

/**
 * LE MENU « NATURE » DU FORMULAIRE D'AJOUT D'UN POSTE (Direction, 06/12/2026) — les natures que la demande propose
 * (`naturesProposees`), dans leur ordre. Sur une prise en charge : ce qu'on y prend en charge et les préréglages
 * (inscription, frais de visa, per diem), puis les besoins ponctuels dans un groupe à part ; ce que la nature choisie couvre
 * se lit dessous. Partout ailleurs, la liste d'avant, telle quelle, sans groupe ni aide.
 *
 * Le menu ne porte pas de `name` : une entrée peut être un préréglage (`preset:…`) — le formulaire envoie la NATURE choisie
 * dans son propre champ caché `kind`.
 */
export function ChoixNature({ natures, valeur, onChange }: {
  natures: readonly NatureProposee[];
  /** La clé de l'entrée choisie (`NatureProposee.cle`). */
  valeur: string;
  onChange: (cle: string) => void;
}) {
  // Plusieurs formulaires d'ajout peuvent être ouverts ensemble (les postes proposés depuis un fichier) : un id par menu.
  const idAide = React.useId();
  const choix = natures.find((n) => n.cle === valeur) ?? null;
  const courantes = natures.filter((n) => !n.ponctuelle);
  const ponctuelles = natures.filter((n) => n.ponctuelle);
  const option = (n: NatureProposee) => <option key={n.cle} value={n.cle}>{n.option}</option>;
  return (
    <label className="text-xs">
      Nature
      <select
        value={valeur} onChange={(e) => onChange(e.target.value)} aria-describedby={choix?.aide ? idAide : undefined}
        className="mt-1 w-full rounded-lg border border-border bg-background px-2.5 py-2 text-base outline-none focus:border-primary/60 sm:text-sm"
      >
        {ponctuelles.length > 0 ? (
          <>
            <optgroup label="Prise en charge">{courantes.map(option)}</optgroup>
            <optgroup label="Besoins ponctuels">{ponctuelles.map(option)}</optgroup>
          </>
        ) : courantes.map(option)}
      </select>
      {choix?.aide && <span id={idAide} className="mt-1 block text-[0.6875rem] text-muted-foreground">{choix.aide}</span>}
    </label>
  );
}
