"use client";

import * as React from "react";
import { Plane, BedDouble, Plus, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChampsVoyageur } from "./voyageurs-bloc";
import { ChampsHebergement } from "./hebergements-bloc";
import { CHAMP_FICHES, FICHES_MAX, prefixeFiche, professionnelsAAjouter, type PersonneDeLaListe } from "../domaine/fiches-saisie";
import { nomComplet } from "../domaine/voyageurs";

/**
 * Une fiche en cours de saisie dans le formulaire d'ajout d'un poste — ses fichiers choisis (les champs vivent dans le DOM),
 * et la personne de la prise en charge qui l'a fait naître (« Tous les professionnels ») : son prénom et son nom, pré-remplis.
 */
export interface FicheBrouillon { cle: number; identite: File[]; documents: File[]; personne?: PersonneDeLaListe }

let suivante = 0;
export const nouvelleFiche = (personne?: PersonneDeLaListe): FicheBrouillon =>
  ({ cle: suivante++, identite: [], documents: [], ...(personne ? { personne } : {}) });

/**
 * JOINDRE LES FICHIERS DES FICHES au formulaire d'ajout — sous le préfixe de chaque fiche, avec les noms que
 * lit l'action (`passeport` pour un voyageur, `pieceIdentite` pour une personne logée, `documents`).
 */
export function joindreFichiersDesFiches(fd: FormData, fiches: readonly FicheBrouillon[], nature: "VOYAGEUR" | "HEBERGEMENT"): void {
  const cleIdentite = nature === "VOYAGEUR" ? "passeport" : "pieceIdentite";
  for (const f of fiches) {
    const p = prefixeFiche(f.cle);
    for (const x of f.identite) fd.append(`${p}${cleIdentite}`, x);
    for (const x of f.documents) fd.append(`${p}documents`, x);
  }
}

/**
 * LES FICHES SAISIES AVEC LE POSTE (Direction, 10/2026) — « Prise en charge de la billetterie » : ses voyageurs ;
 * « de l'hôtellerie » : ses personnes logées. Les MÊMES champs que « Ajouter un voyageur » / « Ajouter une fiche »
 * (`ChampsVoyageur`, `ChampsHebergement`), un bloc par fiche, « + Ajouter une fiche ». Le poste et ses fiches
 * partent ensemble à l'enregistrement : une fiche refusée, aucun poste créé.
 *
 * SUR UNE PRISE EN CHARGE (Direction, 06/12/2026) : « Tous les professionnels » fait une fiche par professionnel de la liste —
 * ni les refusés par la Direction Marketing, ni les retirés (`professionnelsDeLaPriseEnCharge`) —, nom pré-rempli, sans
 * doubler une fiche déjà née de la liste ; et chaque fiche propose les noms de la liste, comme la saisie d'une fiche seule.
 */
export function FichesNouveauPoste({ nature, fiches, onChange, professionnels = [] }: {
  nature: "VOYAGEUR" | "HEBERGEMENT";
  fiches: FicheBrouillon[];
  onChange: (fiches: FicheBrouillon[]) => void;
  /** Les professionnels de la prise en charge — vide hors prise en charge : ni bouton, ni noms proposés. */
  professionnels?: readonly PersonneDeLaListe[];
}) {
  const maj = (cle: number, patch: Partial<FicheBrouillon>) => onChange(fiches.map((f) => (f.cle === cle ? { ...f, ...patch } : f)));
  const voyageur = nature === "VOYAGEUR";
  const Icone = voyageur ? Plane : BedDouble;
  const suggestions = React.useMemo(() => professionnels.map((p) => nomComplet(p)), [professionnels]);
  const { aAjouter, restants } = professionnelsAAjouter(professionnels, fiches.map((f) => f.personne), fiches.length);
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-2.5">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-medium text-foreground">
        <Icone className="h-3.5 w-3.5 text-muted-foreground" />
        {voyageur ? "Voyageurs" : "Personnes logées"} ({fiches.length})
      </legend>
      {fiches.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {voyageur ? "Saisissez les voyageurs ici, ou plus tard depuis le poste." : "Saisissez les personnes logées ici, ou plus tard depuis le poste."}
          {professionnels.length > 0 && " « Tous les professionnels » fait une fiche par professionnel de la prise en charge."}
        </p>
      )}
      {fiches.map((f, i) => (
        <div key={f.cle} className="space-y-2 rounded-lg border border-border bg-background p-2">
          <input type="hidden" name={CHAMP_FICHES} value={prefixeFiche(f.cle)} />
          <div className="flex items-center gap-2 text-[0.6875rem] font-medium text-muted-foreground">
            <span className="flex-1">{voyageur ? "Voyageur" : "Fiche hôtellerie"} {i + 1}</span>
            <button
              type="button" onClick={() => onChange(fiches.filter((x) => x.cle !== f.cle))}
              aria-label={`Retirer la fiche ${i + 1}`}
              className="inline-flex h-9 w-9 items-center justify-center rounded hover:bg-secondary sm:h-auto sm:w-auto sm:p-1"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
          {voyageur ? (
            <ChampsVoyageur
              prefixe={prefixeFiche(f.cle)} suggestions={suggestions} nomInitial={f.personne}
              passeports={f.identite} setPasseports={(x) => maj(f.cle, { identite: x })}
              documents={f.documents} setDocuments={(x) => maj(f.cle, { documents: x })}
            />
          ) : (
            <ChampsHebergement
              prefixe={prefixeFiche(f.cle)} suggestions={suggestions} nomInitial={f.personne}
              pieces={f.identite} setPieces={(x) => maj(f.cle, { identite: x })}
              documents={f.documents} setDocuments={(x) => maj(f.cle, { documents: x })}
            />
          )}
        </div>
      ))}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button" size="sm" variant="outline" className="h-10 w-full sm:h-8 sm:w-auto"
          disabled={fiches.length >= FICHES_MAX} onClick={() => onChange([...fiches, nouvelleFiche()])}
        >
          <Plus className="h-4 w-4" /> Ajouter une fiche
        </Button>
        {professionnels.length > 0 && (
          <Button
            type="button" size="sm" variant="outline" className="h-10 w-full sm:h-8 sm:w-auto"
            disabled={aAjouter.length === 0}
            title={aAjouter.length === 0 ? "Chaque professionnel de la prise en charge a déjà sa fiche ici." : undefined}
            onClick={() => onChange([...fiches, ...aAjouter.map((p) => nouvelleFiche(p))])}
          >
            <Users className="h-4 w-4" /> Tous les professionnels ({professionnels.length})
          </Button>
        )}
      </div>
      {restants > 0 && (
        <p className="text-[0.6875rem] text-muted-foreground">
          {restants} professionnel{restants > 1 ? "s" : ""} au-delà de {FICHES_MAX} fiches : ajoutez-les ensuite depuis le poste.
        </p>
      )}
    </fieldset>
  );
}
