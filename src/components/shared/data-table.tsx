"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpDown,
  ChevronDown,
  ChevronUp,
  Download,
  Search,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { celluleCsv } from "@/lib/formats/csv-cellule";
import { BarreListe, CADRE_TABLEAU, ENTETE_COLLANT, NOM_DEMANDES, libelleCompte } from "@/components/shared/liste-compacte";

export interface Column<T> {
  key: string;
  header: string;
  className?: string;
  align?: "left" | "right" | "center";
  sortable?: boolean;
  /** Cell renderer. Defaults to the string value of `accessor`. */
  render?: (row: T) => React.ReactNode;
  /** Primitive value used for sorting, searching and CSV export. */
  accessor?: (row: T) => string | number | null | undefined;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  searchPlaceholder?: string;
  getRowHref?: (row: T) => string | undefined;
  filename?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  toolbar?: React.ReactNode;
  pageSize?: number;
  enableExport?: boolean;
  /**
   * LA LISTE COMPACTE D'AD & PRO (Super Admin, 07/12/2026 : « que le tableau domine ») — la recherche, les outils et le
   * compte sur une ligne (`BarreListe`), puis TOUTES les lignes dans un cadre qui prend la hauteur restante de l'écran et
   * défile sous un en-tête collant : plus de pagination. La même mise en page que « Toutes les demandes ».
   */
  compact?: boolean;
  /** Le nom de ce que compte la liste compacte, au singulier et au pluriel — « demande(s) » par défaut. */
  nomCompte?: readonly [string, string];
}

/**
 * Un clic sur un lien, un bouton ou un champ DE la ligne — ou dans une fenêtre qu'elle a ouverte, rendue ailleurs dans la
 * page (portail) — fait son propre travail : il n'ouvre pas, en plus, la fiche de la ligne.
 */
function clicSurUnControle(e: React.MouseEvent<HTMLElement>): boolean {
  const cible = e.target as Element;
  if (!e.currentTarget.contains(cible)) return true;
  const controle = cible.closest("a, button, input, select, textarea, label");
  return controle !== null && e.currentTarget.contains(controle);
}

function accessorValue<T>(col: Column<T>, row: T): string {
  if (col.accessor) {
    const v = col.accessor(row);
    return v === null || v === undefined ? "" : String(v);
  }
  const raw = (row as Record<string, unknown>)[col.key];
  return raw === null || raw === undefined ? "" : String(raw);
}

/** La valeur BRUTE d'une colonne : un nombre reste un nombre, pour que le CSV ne le prenne pas pour une formule. */
function valeurBrute<T>(col: Column<T>, row: T): unknown {
  return col.accessor ? col.accessor(row) : (row as Record<string, unknown>)[col.key];
}

function toCsv<T>(columns: Column<T>[], rows: T[]): string {
  // `celluleCsv` neutralise `= + - @` en tête de texte (une formule dans le tableur de qui ouvre le fichier).
  const escape = (v: unknown) => celluleCsv(v, { separateur: ",", guillemets: "toujours" });
  const header = columns.map((c) => escape(c.header)).join(",");
  const body = rows
    .map((row) => columns.map((c) => escape(valeurBrute(c, row))).join(","))
    .join("\n");
  return `﻿${header}\n${body}`; // BOM for Excel UTF-8
}

export function DataTable<T>({
  columns,
  rows,
  searchPlaceholder = "Rechercher…",
  getRowHref,
  filename = "export",
  emptyTitle = "Aucune donnée",
  emptyDescription,
  toolbar,
  pageSize = 12,
  enableExport = true,
  compact = false,
  nomCompte = NOM_DEMANDES,
}: DataTableProps<T>) {
  const router = useRouter();
  const idRecherche = React.useId();
  const [query, setQuery] = React.useState("");
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(0);
  // La liste compacte montre TOUTES ses lignes : la frappe reste fluide, le tableau suit la recherche un battement après.
  const queryDifferee = React.useDeferredValue(query);
  const recherche = compact ? queryDifferee : query;

  const filtered = React.useMemo(() => {
    if (!recherche.trim()) return rows;
    const q = recherche.toLowerCase();
    return rows.filter((row) =>
      columns.some((col) => accessorValue(col, row).toLowerCase().includes(q)),
    );
  }, [rows, columns, recherche]);

  const sorted = React.useMemo(() => {
    if (!sortKey) return filtered;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filtered;
    const copy = [...filtered];
    copy.sort((a, b) => {
      const av = accessorValue(col, a);
      const bv = accessorValue(col, b);
      const an = Number(av);
      const bn = Number(bv);
      const bothNumeric = av !== "" && bv !== "" && !Number.isNaN(an) && !Number.isNaN(bn);
      const cmp = bothNumeric ? an - bn : av.localeCompare(bv, "fr");
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [filtered, sortKey, sortDir, columns]);

  const taillePage = compact ? Number.POSITIVE_INFINITY : pageSize;
  const pageCount = Math.max(1, Math.ceil(sorted.length / taillePage));
  const currentPage = Math.min(page, pageCount - 1);
  const paged = compact ? sorted : sorted.slice(currentPage * pageSize, currentPage * pageSize + pageSize);

  React.useEffect(() => setPage(0), [query, sortKey, sortDir]);

  function toggleSort(key: string) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
    } else if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortKey(null);
    }
  }

  function exportCsv() {
    const csv = toCsv(columns, sorted);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filename}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const entetes = (
    <TableRow>
      {columns.map((col) => (
        <TableHead
          key={col.key}
          className={cn(
            col.align === "right" && "text-right",
            col.align === "center" && "text-center",
            col.className,
          )}
          aria-sort={col.sortable ? (sortKey === col.key ? (sortDir === "asc" ? "ascending" : "descending") : "none") : undefined}
        >
          {/* UN VRAI BOUTON (audit 27/10/2026, FRONTEND-UX-03) : un `<th onClick>` ne se trie
              ni au clavier ni au lecteur d'écran — Tab ne s'y arrête pas. */}
          {col.sortable ? (
            <button
              type="button"
              onClick={() => toggleSort(col.key)}
              className="inline-flex select-none items-center gap-1 rounded focus-ring hover:text-foreground"
            >
              {col.header}
              {sortKey === col.key ? (
                sortDir === "asc" ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                )
              ) : (
                <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden />
              )}
            </button>
          ) : (
            col.header
          )}
        </TableHead>
      ))}
    </TableRow>
  );

  const lignes = paged.map((row, i) => {
    const href = getRowHref?.(row);
    return (
      <TableRow
        key={i}
        className={href ? "cursor-pointer focus-ring" : undefined}
        onClick={href ? (e) => { if (!clicSurUnControle(e)) router.push(href); } : undefined}
        // La ligne cliquable s'ouvre AUSSI au clavier : Tab s'y arrête, Entrée l'ouvre.
        tabIndex={href ? 0 : undefined}
        onKeyDown={href ? (e) => { if (e.key === "Enter" && e.target === e.currentTarget) router.push(href); } : undefined}
      >
        {columns.map((col) => (
          <TableCell
            key={col.key}
            className={cn(
              col.align === "right" && "text-right",
              col.align === "center" && "text-center",
              col.className,
            )}
          >
            {col.render ? col.render(row) : accessorValue(col, row) || "—"}
          </TableCell>
        ))}
      </TableRow>
    );
  });

  const vide = sorted.length === 0 && (
    <div className="p-4">
      <EmptyState title={emptyTitle} description={emptyDescription} icon="SearchX" />
    </div>
  );

  if (compact) {
    return (
      <div className="space-y-2">
        <BarreListe
          id={idRecherche} etiquette={searchPlaceholder}
          valeur={query} onValeur={setQuery}
          placeholder={searchPlaceholder}
          outils={toolbar || enableExport ? (
            <div className="flex shrink-0 items-center gap-2">
              {toolbar}
              {enableExport && (
                <Button variant="outline" size="sm" onClick={exportCsv} title="Exporter en CSV (Excel)" aria-label="Export">
                  <Download className="h-4 w-4" />
                  {/* Au téléphone, l'icône seule : la recherche garde la place. */}
                  <span className="hidden sm:inline">Export</span>
                </Button>
              )}
            </div>
          ) : undefined}
          compte={libelleCompte(sorted.length, rows.length, nomCompte)}
        />

        {/* Le cadre prend la hauteur restante de l'écran et le tableau défile DEDANS, sous un en-tête collant. Les filets
            sont portés par les cellules : un filet de ligne (`<tr>`) ne suit pas un en-tête collant. */}
        <div className={CADRE_TABLEAU}>
          <table className="w-full border-separate border-spacing-0 text-sm [&_td]:border-b [&_td]:border-border [&_tbody>tr:last-child>td]:border-b-0 [&_th]:border-b [&_th]:border-border">
            <TableHeader className={ENTETE_COLLANT}>{entetes}</TableHeader>
            <TableBody>{lignes}</TableBody>
          </table>
          {vide}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="pl-8"
          />
        </div>
        <div className="flex items-center gap-2">
          {toolbar}
          {enableExport && (
            <Button variant="outline" size="sm" onClick={exportCsv} title="Exporter en CSV (Excel)">
              <Download className="h-4 w-4" />
              Export
            </Button>
          )}
        </div>
      </div>

      <div className="surface overflow-hidden">
        <Table>
          <TableHeader>{entetes}</TableHeader>
          <TableBody>{lignes}</TableBody>
        </Table>

        {vide}
      </div>
      {sorted.length > pageSize && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            {sorted.length} résultat{sorted.length > 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="icon"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={currentPage === 0}
              aria-label="Page précédente"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="px-2">
              {currentPage + 1} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
              disabled={currentPage >= pageCount - 1}
              aria-label="Page suivante"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
