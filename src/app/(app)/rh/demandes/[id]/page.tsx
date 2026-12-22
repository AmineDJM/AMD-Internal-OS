import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import { requireModule, requireUser } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { demandeSigneePar, estSuperAdminRh, lireDemandeRh, peutSignerDocumentsRh, referenceOrdreMissionSuggeree, signatureEnAttente } from "@/modules/rh/api";
import { hrNature } from "@/modules/rh/partage";
import { BackLink } from "@/components/shared/back-link";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DocumentList } from "@/components/documents/document-list";
import { HR_REQUEST_STATUS, HR_REQUEST_TYPE } from "@/lib/labels";
import { formatCurrency, formatDate, formatDateTime, formatMonth } from "@/lib/utils";
import { EchangesDemande, FriseDemande, MenuDemande, PanneauTraitement } from "../traitement-demande";
import { CarteSignature } from "./carte-signature";

export const dynamic = "force-dynamic";
export const metadata = { title: "Demande RH — AMD Internal OS" };

/**
 * LA FICHE D'UNE DEMANDE RH (20/12/2026) — l'adresse propre de chaque demande : ce que le salarié a demandé, les pièces
 * (et le document remis, avec ce que le salarié en voit), le traitement, l'historique et le fil. Ouverte depuis la file
 * (toute la ligne est un lien) et depuis les notifications (`?demande=` y est redirigé).
 *
 * MÊME PÉRIMÈTRE QUE LA FILE (`lireDemandeRh` → `clauseSalariesVisibles`) mais TOUS LES STATUTS et tous les âges : une
 * demande refusée ou annulée garde son adresse. Hors périmètre : « introuvable ». Les GESTES ne s'affichent que pour qui a
 * « Modifier » sur les demandes RH (`userCan(HR_REQUESTS, UPDATE)`) : la lecture seule voit la demande, pas des boutons
 * qui lui répondraient « Non autorisé » (même règle pour « ⋯ », la suppression des pièces et « Écrire au salarié »).
 *
 * LE SIGNATAIRE RH (20/12/2026) : la personne désignée pour signer le document d'une demande l'ouvre ici même sans le module
 * « Demandes RH » — la carte « Signature » seule, pour CETTE demande et tant que le document l'attend ; le Super Admin aussi.
 */
export default async function DemandeRhPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const base = await requireUser();
  const signataire = peutSignerDocumentsRh(base);
  const user = userCan(base, "HR_REQUESTS", "VIEW") || !signataire ? await requireModule("HR_REQUESTS") : base;
  if (user.mustChangePassword) redirect("/change-password");
  const d = userCan(user, "HR_REQUESTS", "VIEW") ? await lireDemandeRh(user.id, id) : null;
  if (!d) {
    // Hors de la file : le signataire désigné de CE document, et lui seul (ou le Super Admin), voit de quoi signer.
    const attente = signataire ? await signatureEnAttente(id) : null;
    const aSigner = attente && (attente.signataireId === user.id || estSuperAdminRh(user)) ? attente : null;
    // JUSTE APRÈS SA SIGNATURE (revue, 22/12/2026) : la pièce n'attend plus personne, mais la personne qui vient de la
    // signer (la page se rafraîchit, la notification et la tâche y mènent encore) voit la signature posée, pas « introuvable ».
    const signee = !aSigner && signataire ? await demandeSigneePar(id, user.id) : null;
    const vue = aSigner ? { type: aSigner.type, employeeName: aSigner.employeeName } : signee;
    if (!vue) notFound();
    const libelle = HR_REQUEST_TYPE[vue.type] ?? vue.type;
    return (
      <div className="space-y-5">
        <PageHeader title={`${libelle} — ${vue.employeeName}`} description={aSigner ? "Document à signer et cacheter en ligne" : "Document signé et remis au salarié"} />
        <CarteSignature requestId={id} type={vue.type} user={user} />
      </div>
    );
  }
  const peutTraiter = userCan(user, "HR_REQUESTS", "UPDATE");
  const lienFiche = userCan(user, "EMPLOYEES", "VIEW");
  const nature = hrNature(d.type);
  const type = HR_REQUEST_TYPE[d.type] ?? d.type;
  // Un ordre de mission encore chez le N+1 ne se traite pas aux RH (`refusTraitementRh`) : pas de gestes avant son accord.
  const chezLeN1 = d.managerGate === "PENDING";
  const referenceOrdreMission = peutTraiter && d.type === "MISSION_ORDER" ? await referenceOrdreMissionSuggeree() : "";
  const chemin = `/rh/demandes/${d.id}`;

  const lignes: { libelle: string; valeur: ReactNode }[] = [
    { libelle: "Type", valeur: type },
    { libelle: "Déposée le", valeur: formatDateTime(d.createdAt) },
  ];
  if (d.periodStart) {
    lignes.push({
      libelle: "Période",
      valeur: `${formatDate(d.periodStart)}${d.periodEnd ? ` → ${formatDate(d.periodEnd)}` : ""}${d.periodDays != null ? ` · ${d.periodDays} j` : ""}${d.balanceApplied ? " · solde débité" : ""}`,
    });
  }
  if (nature === "EXPENSE") {
    lignes.push({ libelle: "Montant", valeur: d.expenseAmount != null ? <span className="font-semibold tabular-nums">{formatCurrency(d.expenseAmount)}</span> : "—" });
    lignes.push({ libelle: "Mois", valeur: `${formatMonth(d.expenseMonth)}${d.approvedMonth ? ` · validée pour ${formatMonth(d.approvedMonth)}` : ""}` });
  }
  if (nature === "INTERVIEW") {
    lignes.push({
      libelle: "Rendez-vous",
      valeur: d.meetingAt ? `${formatDateTime(d.meetingAt)} — ${d.meetingConfirmedAt ? "confirmé" : "proposé, à confirmer"}` : "Aucune date proposée",
    });
  }
  if (d.missionPrefill && (d.missionPrefill.objet || d.missionPrefill.destination)) {
    lignes.push({ libelle: "Mission", valeur: [d.missionPrefill.objet, d.missionPrefill.destination].filter(Boolean).join(" — ") });
  }
  if (d.details) lignes.push({ libelle: "Motif / détails", valeur: <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">« {d.details} »</span> });
  if (d.managerGate) {
    lignes.push({
      libelle: "N+1",
      valeur: `${d.managerName ?? "—"} : ${d.managerGate === "PENDING" ? "en attente" : d.managerGate === "APPROVED" ? "validé" : "refusé"}${d.managerDecidedAt ? ` le ${formatDateTime(d.managerDecidedAt)}` : ""}${d.managerNote ? ` — « ${d.managerNote} »` : ""}`,
    });
  }
  if (d.hrNote) lignes.push({ libelle: "Note RH", valeur: <span className="[overflow-wrap:anywhere]">{d.hrNote}</span> });
  if (d.handledByName || d.handledAt) {
    lignes.push({ libelle: "Traitée par", valeur: `${d.handledByName ?? "—"}${d.handledAt ? ` le ${formatDateTime(d.handledAt)}` : ""}` });
  }

  return (
    <div className="space-y-5">
      <BackLink href="/rh/demandes">
        <ArrowLeft className="h-4 w-4" /> Demandes RH
      </BackLink>

      <PageHeader
        title={`${type} — ${d.employeeName}`}
        description={[d.employeePosition, d.employeeCompany].filter(Boolean).join(" · ") || undefined}
      >
        <StatusBadge map={HR_REQUEST_STATUS} value={d.status} />
        {peutTraiter && <MenuDemande r={d} lienFiche={lienFiche} retourApresSuppression="/rh/demandes" />}
      </PageHeader>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader><CardTitle className="text-base">La demande</CardTitle></CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              {lignes.map((l) => (
                <div key={l.libelle} className="contents">
                  <dt className="text-muted-foreground">{l.libelle}</dt>
                  <dd className="min-w-0">{l.valeur}</dd>
                </div>
              ))}
            </dl>
            {lienFiche && <a href={`/rh/${d.employeeId}`} className="mt-3 inline-block text-sm text-primary hover:underline">Fiche du salarié</a>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Traitement</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <FriseDemande r={d} nature={nature} />
            {chezLeN1 ? (
              <p className="text-sm text-muted-foreground">
                Chez le N+1{d.managerName ? ` (${d.managerName})` : ""} : la demande arrivera aux RH après son accord.
              </p>
            ) : peutTraiter ? (
              <PanneauTraitement r={d} nature={nature} referenceOrdreMission={referenceOrdreMission} currentUserId={user.id} />
            ) : (
              <p className="text-sm text-muted-foreground">Lecture seule : le traitement est réservé à qui peut modifier les demandes RH.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <CarteSignature requestId={d.id} type={d.type} user={user} />

      <Card>
        <CardHeader><CardTitle className="text-base">Pièces</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {d.fulfilment ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
              <a href={`/api/rh/document/${d.fulfilment.id}?dl=1`} className="inline-flex min-w-0 items-center gap-1.5 font-medium text-primary hover:underline">
                <Download className="h-4 w-4 shrink-0" /> <span className="[overflow-wrap:anywhere]">{d.fulfilment.name}</span>
              </a>
              <span className="text-xs text-muted-foreground">
                {d.aSignerPar ? `À signer — ${d.aSignerPar}` : "Document remis"} · {formatDateTime(d.fulfilment.createdAt)}{d.fulfilment.uploadedBy ? ` · ${d.fulfilment.uploadedBy}` : ""}
              </span>
              <span className={d.fulfilment.visibleToEmployee ? "text-xs text-success" : "text-xs text-warning-foreground"}>
                {d.fulfilment.visibleToEmployee ? "Visible du salarié" : "Masqué au salarié"}
              </span>
            </div>
          ) : (
            nature === "DOCUMENT" && <p className="text-sm text-muted-foreground">Aucun document remis pour l&apos;instant.</p>
          )}
          {d.documents.length > 0
            ? <DocumentList documents={d.documents} canDelete={peutTraiter} path={chemin} />
            : <p className="text-sm text-muted-foreground">Aucune pièce jointe à la demande.</p>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader><CardTitle className="text-base">Historique</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <ol className="space-y-2 border-l border-border pl-3">
              {d.historique.map((e, i) => (
                <li key={`${e.at}-${i}`} className="text-sm">
                  <span className="text-xs text-muted-foreground">{formatDateTime(e.at)}</span>
                  <p className="[overflow-wrap:anywhere]">{e.texte}{e.par ? <span className="text-muted-foreground"> — {e.par}</span> : null}</p>
                </li>
              ))}
            </ol>
            {d.manques.map((m) => <p key={m} className="text-xs text-muted-foreground">{m}</p>)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Échanges</CardTitle></CardHeader>
          <CardContent>
            <EchangesDemande r={d} currentUserId={user.id} peutEcrire={peutTraiter && !chezLeN1} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
