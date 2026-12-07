"use client";

import * as React from "react";
import { DataTable, type Column } from "@/components/shared/data-table";

/**
 * LE TABLEAU COMPACT D'UNE PAGE SERVEUR — la liste compacte d'Ad & Pro (`DataTable compact`) pour une page qui dessine ses
 * cellules côté serveur (liens, pastilles, bouton « Partager »…).
 *
 * Une fonction ne passe pas du serveur au navigateur : la page ne peut pas donner à `DataTable` ses `render`. Elle lui donne
 * donc, ligne par ligne, ce que chaque cellule AFFICHE (`cellules`, déjà rendu) et ce qu'elle VAUT (`valeurs` : la recherche,
 * le tri et l'export lisent celles-ci). La mise en page, elle, est celle de « Toutes les demandes », et d'elle seule.
 */
export interface ColonneCompacte {
  cle: string;
  entete: string;
  align?: "left" | "right" | "center";
  triable?: boolean;
  className?: string;
}

export interface LigneCompacte {
  id: string;
  /** La fiche qu'ouvre un clic sur la ligne. */
  href?: string;
  /** Ce que la cellule affiche, par clé de colonne — rendu par le serveur. */
  cellules: Record<string, React.ReactNode>;
  /** Ce que la cellule vaut, par clé de colonne : la recherche, le tri et l'export CSV lisent ceci. */
  valeurs: Record<string, string | number | null>;
}

export function TableauCompact({ colonnes, lignes, fichier, recherche, vide, nom }: {
  colonnes: ColonneCompacte[];
  lignes: LigneCompacte[];
  /** Le nom du fichier exporté (sans extension). */
  fichier: string;
  /** Le texte d'attente du champ de recherche. */
  recherche: string;
  /** Le titre affiché quand la recherche n'en garde aucune. */
  vide: string;
  /** Ce que compte la liste, au singulier et au pluriel — « demande(s) » par défaut. */
  nom?: readonly [string, string];
}) {
  const columns = React.useMemo<Column<LigneCompacte>[]>(
    () => colonnes.map((c) => ({
      key: c.cle,
      header: c.entete,
      align: c.align,
      sortable: c.triable,
      className: c.className,
      accessor: (l) => l.valeurs[c.cle] ?? null,
      render: (l) => l.cellules[c.cle] ?? "—",
    })),
    [colonnes],
  );

  return (
    <DataTable
      compact
      rows={lignes}
      columns={columns}
      getRowHref={(l) => l.href}
      filename={fichier}
      searchPlaceholder={recherche}
      emptyTitle={vide}
      nomCompte={nom}
    />
  );
}
