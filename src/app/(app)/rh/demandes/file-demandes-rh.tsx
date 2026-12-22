"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { HR_REQUEST_TYPE } from "@/lib/labels";
import { cn, formatCurrency, formatDate, formatMonth, initials } from "@/lib/utils";
import { joursCivilsDepuis } from "@/lib/calendar-tz";
import type { HrQueueItem } from "@/modules/rh/api";
import { A_GENERER, etapeDuDocument, MenuDemande } from "./traitement-demande";

/**
 * LA FILE DES DEMANDES RH (Direction, 07/10 — maquette « Demandes RH ») : UNE ligne par demande, la plus ancienne en
 * tête, UN geste (« Traiter », « Reprendre », « Ouvrir »). Les gestes rares vont dans « ⋯ ».
 *
 * LA FILE EST UNE LISTE (20/12/2026) : TOUTE LA LIGNE est un vrai lien vers la fiche de la demande (`/rh/demandes/<id>`),
 * au clavier comme à la souris — le lien est « étiré » sur la ligne (`after:inset-0`), et les contrôles intérieurs (le nom
 * qui mène à la fiche du salarié, « ⋯ ») sont posés AU-DESSUS (`relative z-10`) : ils reçoivent leur clic sans ouvrir la
 * demande. Le panneau de traitement qui se dépliait sous la ligne vit désormais sur la fiche (`traitement-demande.tsx`).
 */

export type FiltreDemandes = "a-traiter" | "en-cours" | "pretes";

const VIDE: Record<FiltreDemandes, string> = {
  "a-traiter": "Aucune demande à traiter.",
  "en-cours": "Aucune demande en cours.",
  pretes: "Aucune demande prête ces 30 derniers jours.",
};

export function FileDemandesRh({ demandes, filtre, lienFiche, maintenant, peutTraiter }: {
  demandes: HrQueueItem[];
  filtre: FiltreDemandes;
  /** La personne voit-elle les fiches des salariés (module Employés) ? Le nom mène alors à la fiche. */
  lienFiche: boolean;
  /** L'instant du serveur (ISO) : le rendu et l'hydratation disent la même ancienneté. */
  maintenant: string;
  /** « Modifier » sur les demandes RH : sans lui, ni « ⋯ » (note, suppression), ni « Traiter » — la ligne s'« Ouvre ». */
  peutTraiter: boolean;
}) {
  return (
    <section className="surface overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Demandes des salariés</h2>
        <span className="text-xs text-muted-foreground">{filtre === "pretes" ? "les plus récentes d'abord" : "les plus anciennes d'abord"}</span>
      </header>
      {demandes.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{VIDE[filtre]}</p>
      ) : (
        <ul className="divide-y divide-border">
          {demandes.map((r) => (
            <LigneDemande key={r.id} r={r} lienFiche={lienFiche} maintenant={maintenant} peutTraiter={peutTraiter} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Initiales({ nom }: { nom: string }) {
  return (
    <span aria-hidden className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
      {initials(nom || "?")}
    </span>
  );
}

/** L'état de la ligne : l'ancienneté d'une demande soumise, sinon où elle en est — et chez qui (au survol). */
function etatDeLaLigne(r: HrQueueItem, maintenant: string): { texte: string; chezQui: string; ton: string; etape?: string } {
  // LE DOCUMENT GÉNÉRÉ (Lot B, 20/12/2026) : « Titre à générer — RH », puis « À signer — <nom> » jusqu'à la signature en ligne.
  // `aSignerPar` n'est posé que si la pièce attend vraiment sa signature (l'entrevue confirmée, « prête », comprise — 22/12/2026).
  const etape = r.status === "PENDING" || r.status === "IN_PROGRESS" || r.aSignerPar ? etapeDuDocument(r) : null;
  if (r.aSignerPar && etape) return { texte: "à signer", chezQui: etape, ton: "bg-primary/10 text-primary", etape };
  const avec = <T extends { texte: string; chezQui: string; ton: string }>(e: T) => (etape ? { ...e, etape } : e);
  switch (r.status) {
    case "PENDING": {
      const n = joursCivilsDepuis(new Date(r.createdAt), new Date(maintenant));
      return avec({ texte: n <= 0 ? "aujourd'hui" : n === 1 ? "hier" : `il y a ${n} j`, chezQui: etape ?? "Soumise — chez les RH", ton: "bg-warning/15 text-warning-foreground" });
    }
    case "IN_PROGRESS": return avec({ texte: "en cours", chezQui: etape ?? "En préparation — chez les RH", ton: "bg-primary/10 text-primary" });
    case "READY": {
      // L'ENTREVUE CONFIRMÉE est « prête » (elle quitte la file ouverte) : tant que le rendez-vous est à venir et qu'aucune
      // convocation n'est jointe, le filtre « Prêtes » dit « Convocation à générer — RH » (Lot B, 20/12/2026).
      const convocation = r.type === "HR_INTERVIEW" && r.meetingConfirmedAt && !r.fulfilmentDocId && r.meetingAt && new Date(r.meetingAt).getTime() > new Date(maintenant).getTime()
        ? A_GENERER.HR_INTERVIEW : undefined;
      const pret = { texte: "prête", chezQui: "Prête — chez le salarié", ton: "bg-success/10 text-success" };
      return convocation ? { ...pret, etape: convocation } : pret;
    }
    case "DELIVERED": return { texte: "remise", chezQui: "Remise — au salarié", ton: "bg-secondary text-muted-foreground" };
    case "APPROVED": return { texte: "accordée", chezQui: "Accordée — au salarié", ton: "bg-success/10 text-success" };
    case "REJECTED": return { texte: "refusée", chezQui: "Refusée — au salarié", ton: "bg-destructive/10 text-destructive" };
    default: return { texte: "annulée", chezQui: "Annulée par le salarié", ton: "bg-secondary text-muted-foreground" };
  }
}

/** Le motif en une ligne : ce que le salarié a écrit, ou ce qui décrit la demande (montant, période). */
function motifCourt(r: HrQueueItem): string | null {
  if (r.type === "EXPENSE_REPORT") {
    const morceaux = [
      r.expenseAmount != null ? formatCurrency(r.expenseAmount) : null,
      r.expenseMonth ? formatMonth(r.expenseMonth) : null,
      r.documents.length > 0 ? `${r.documents.length} justificatif${r.documents.length > 1 ? "s" : ""}` : null,
    ].filter(Boolean);
    return morceaux.length ? morceaux.join(" · ") : r.details;
  }
  if (r.periodStart) {
    return `${formatDate(r.periodStart)}${r.periodEnd ? ` → ${formatDate(r.periodEnd)}` : ""}${r.periodDays ? ` · ${r.periodDays} j` : ""}`;
  }
  return r.details ? `« ${r.details} »` : null;
}

function LigneDemande({ r, lienFiche, maintenant, peutTraiter }: { r: HrQueueItem; lienFiche: boolean; maintenant: string; peutTraiter: boolean }) {
  const etat = etatDeLaLigne(r, maintenant);
  const motif = motifCourt(r);
  const type = HR_REQUEST_TYPE[r.type] ?? r.type;
  const geste = !peutTraiter ? "Ouvrir" : r.status === "PENDING" ? "Traiter" : r.status === "IN_PROGRESS" ? "Reprendre" : "Ouvrir";
  const href = `/rh/demandes/${encodeURIComponent(r.id)}`;

  return (
    <li id={`demande-${r.id}`} className="relative scroll-mt-20 transition-colors focus-within:bg-secondary/40 hover:bg-secondary/40">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_auto_auto]">
        <div className="flex min-w-0 items-center gap-2.5">
          <Initiales nom={r.employeeName} />
          <div className="min-w-0">
            {lienFiche
              ? <a href={`/rh/${r.employeeId}`} className="relative z-10 block truncate text-sm font-medium hover:underline">{r.employeeName}</a>
              : <p className="truncate text-sm font-medium">{r.employeeName}</p>}
            {r.employeePosition && <p className="truncate text-xs text-muted-foreground">{r.employeePosition}</p>}
          </div>
        </div>
        <div className="order-3 col-span-full min-w-0 md:order-none md:col-span-1">
          {/* LE LIEN DE LA LIGNE — étiré sur toute la ligne ; son nom accessible dit ce qu'il ouvre. */}
          <Link
            href={href}
            aria-label={`${type} — ${r.employeeName} : ouvrir la demande`}
            className="text-sm font-medium after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            {type}
          </Link>
          {motif && <p className="line-clamp-1 text-xs text-muted-foreground [overflow-wrap:anywhere]" title={r.details ?? undefined}>{motif}</p>}
          {etat.etape && <p className="line-clamp-1 text-xs font-medium text-primary [overflow-wrap:anywhere]">{etat.etape}</p>}
        </div>
        <span title={etat.chezQui} className={cn("hidden whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium md:inline-flex", etat.ton)}>{etat.texte}</span>
        <div className="flex items-center gap-1.5">
          {/* Le geste visible mène à la même fiche — il n'est que l'étiquette du lien de la ligne (pas un second arrêt Tab). */}
          <span
            aria-hidden
            className={cn(
              "inline-flex h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium sm:h-8",
              geste === "Ouvrir" ? "border border-border text-foreground" : "bg-primary text-primary-foreground",
            )}
          >
            {geste} <ChevronRight className="h-4 w-4" />
          </span>
          {peutTraiter && <MenuDemande r={r} lienFiche={lienFiche} />}
        </div>
      </div>
    </li>
  );
}
