import Link from "next/link";
import type { ConsultingBilling, ConsultingStatus } from "@prisma/client";
import { toNumber, formatCurrency, formatDate } from "@/lib/utils";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableauCompact, type ColonneCompacte, type LigneCompacte } from "@/components/shared/tableau-compact";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { CONSULTING_STATUS, CONSULTING_BILLING } from "@/lib/labels";
import { billingSuffix, isOverdue } from "@/modules/ad-pro/partage";

/**
 * LA LISTE DES CONTRATS DE CONSULTING — une seule, pour les deux pôles (§118.150).
 *
 * Ad & Pro › Consulting et RH › Consultants montent la MÊME table : deux rendus de la même ligne
 * finiraient par la montrer autrement — le terme dépassé signalé ici et pas là, une rémunération
 * mensuelle lue comme un forfait d'un côté (§118.5). La fiche, elle aussi, est commune
 * (`/consulting/[id]`) : c'est le même contrat, quelle que soit la maison qui le suit.
 *
 * Les cellules sont dessinées UNE fois (`ligneContrat`) ; `compact` les range dans la liste compacte d'Ad & Pro (Super Admin,
 * 07/12/2026 : recherche et compte sur une ligne, le tableau sur toute la hauteur), sinon dans le tableau simple des RH.
 */
export interface LigneContrat {
  id: string;
  reference: string;
  title: string;
  counterparty: string;
  company: { name: string } | null;
  startDate: Date | null;
  endDate: Date | null;
  /** Le `Decimal` de Prisma, tel qu'il sort de la base — converti ici, une fois. */
  amount: unknown;
  billing: ConsultingBilling;
  status: ConsultingStatus;
  tasks: { doneAt: Date | null }[];
}

const COLONNES: ColonneCompacte[] = [
  { cle: "reference", entete: "Référence", triable: true },
  { cle: "contrat", entete: "Contrat", triable: true },
  { cle: "prestataire", entete: "Consultant / cabinet", triable: true },
  { cle: "periode", entete: "Période", triable: true },
  { cle: "remuneration", entete: "Rémunération", align: "right", triable: true },
  { cle: "livrables", entete: "Livrables", triable: true },
  { cle: "statut", entete: "Statut", triable: true },
];

function ligneContrat(c: LigneContrat): LigneCompacte {
  const amount = c.amount == null ? null : toNumber(c.amount);
  const done = c.tasks.filter((t) => t.doneAt).length;
  return {
    id: c.id,
    href: `/consulting/${c.id}`,
    valeurs: {
      reference: c.reference,
      contrat: c.title,
      prestataire: c.counterparty,
      periode: c.startDate ? c.startDate.toISOString() : null,
      remuneration: amount,
      livrables: c.tasks.length > 0 ? `${done}/${c.tasks.length}` : null,
      statut: CONSULTING_STATUS[c.status]?.label ?? c.status,
    },
    cellules: {
      reference: <Link href={`/consulting/${c.id}`} className="font-mono text-xs hover:underline">{c.reference}</Link>,
      contrat: (
        <div className="min-w-0 font-medium">
          <Link href={`/consulting/${c.id}`} className="break-words hover:underline">{c.title}</Link>
          {c.company && <div className="mt-0.5 text-xs text-muted-foreground">{c.company.name}</div>}
        </div>
      ),
      prestataire: <span className="break-words">{c.counterparty}</span>,
      periode: (
        <div className="text-muted-foreground">
          {c.startDate ? formatDate(c.startDate.toISOString()) : "—"}
          {c.endDate ? ` → ${formatDate(c.endDate.toISOString())}` : ""}
          {isOverdue(c) && <Badge tone="danger" dot={false} className="ml-1.5">terme dépassé</Badge>}
        </div>
      ),
      remuneration: (
        <div className="tabular-nums">
          {amount != null ? `${formatCurrency(amount)}${billingSuffix(c.billing)}` : "—"}
          {amount != null && c.billing !== "ONE_OFF" && (
            <div className="text-[0.6875rem] text-muted-foreground">{CONSULTING_BILLING[c.billing]}</div>
          )}
        </div>
      ),
      livrables: <span className="text-muted-foreground">{c.tasks.length > 0 ? `${done}/${c.tasks.length}` : "—"}</span>,
      statut: <StatusBadge map={CONSULTING_STATUS} value={c.status} dot={false} />,
    },
  };
}

export function ContractsTable({ contracts, compact = false }: { contracts: LigneContrat[]; compact?: boolean }) {
  const lignes = contracts.map(ligneContrat);

  if (compact) {
    return (
      <TableauCompact
        colonnes={COLONNES} lignes={lignes}
        fichier="contrats-consulting"
        recherche="Rechercher un contrat, un consultant, un cabinet…"
        vide="Aucun contrat ne correspond à la recherche"
        nom={["contrat", "contrats"]}
      />
    );
  }

  return (
    <div className="surface overflow-hidden p-0">
      <Table>
        <TableHeader>
          <TableRow>
            {COLONNES.map((col) => (
              <TableHead key={col.cle} className={col.align === "right" ? "text-right" : undefined}>{col.entete}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {lignes.map((l) => (
            <TableRow key={l.id} className="cursor-pointer">
              {COLONNES.map((col) => (
                <TableCell key={col.cle} className={col.align === "right" ? "text-right" : undefined}>{l.cellules[col.cle]}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
