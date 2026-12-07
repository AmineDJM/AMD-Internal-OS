import Link from "next/link";
import { StatusBadge } from "@/components/shared/status-badge";
import { EmptyState } from "@/components/shared/empty-state";
import { TableauCompact, type ColonneCompacte, type LigneCompacte } from "@/components/shared/tableau-compact";
import { CONGRESS_REQUEST_STATUS, NATIONAL_EVENT_TYPE } from "@/lib/labels";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { CongressListRow } from "@/modules/ad-pro/api";

/**
 * LES PRISES EN CHARGE — nationales et internationales, une seule table. La mise en page est celle de « Toutes les demandes »
 * (Super Admin, 07/12/2026 : la recherche et le compte sur une ligne, le tableau sur toute la hauteur — `TableauCompact`).
 */
export function CongressTable({ rows, basePath, showType }: { rows: CongressListRow[]; basePath: string; showType?: boolean }) {
  if (rows.length === 0) {
    return <EmptyState icon="CalendarDays" title="Aucune demande" description="Les demandes de prise en charge apparaîtront ici." />;
  }

  const colonnes: ColonneCompacte[] = [
    { cle: "evenement", entete: "Événement", triable: true },
    ...(showType ? [{ cle: "type", entete: "Type", triable: true }] : []),
    { cle: "lieu", entete: "Lieu", triable: true },
    { cle: "date", entete: "Date", triable: true },
    { cle: "demandeur", entete: "Demandeur", triable: true },
    { cle: "budget", entete: "Budget estimé", align: "right", triable: true },
    { cle: "budgetChefProduit", entete: "Budget chef produit", align: "right", triable: true },
    { cle: "statut", entete: "Statut", triable: true },
  ];

  const lignes: LigneCompacte[] = rows.map((r) => {
    const type = r.eventType ? NATIONAL_EVENT_TYPE[r.eventType] ?? r.eventType : null;
    return {
      id: r.id,
      href: `${basePath}/${r.id}`,
      valeurs: {
        evenement: r.name,
        type,
        lieu: r.location || null,
        date: r.date,
        demandeur: r.requester || null,
        budget: r.estimatedBudget,
        budgetChefProduit: r.productManagerBudget,
        statut: CONGRESS_REQUEST_STATUS[r.requestStatus]?.label ?? r.requestStatus,
      },
      cellules: {
        evenement: (
          <div className="min-w-0 w-full font-medium">
            <Link href={`${basePath}/${r.id}`} className="break-words hover:underline">{r.name}</Link>
            {(r.specialty || r.doctorCount > 0) && (
              <p className="text-xs text-muted-foreground">{[r.specialty, r.doctorCount > 0 ? `${r.doctorCount} médecin·s` : ""].filter(Boolean).join(" · ")}</p>
            )}
          </div>
        ),
        type: <span className="text-muted-foreground">{type ?? "—"}</span>,
        lieu: <span className="text-muted-foreground">{r.location || "—"}</span>,
        date: <span className="text-muted-foreground">{r.date ? formatDate(r.date) : "—"}</span>,
        demandeur: <span className="text-muted-foreground">{r.requester || "—"}</span>,
        budget: r.estimatedBudget !== null ? formatCurrency(r.estimatedBudget) : "—",
        budgetChefProduit: r.productManagerBudget !== null ? formatCurrency(r.productManagerBudget) : "—",
        statut: <StatusBadge map={CONGRESS_REQUEST_STATUS} value={r.requestStatus} />,
      },
    };
  });

  return (
    <TableauCompact
      colonnes={colonnes} lignes={lignes}
      fichier={basePath === "/congress-national" ? "prises-en-charge-nationales" : "prises-en-charge-internationales"}
      recherche="Rechercher un événement, un lieu, un demandeur…"
      vide="Aucune demande ne correspond à la recherche"
    />
  );
}
