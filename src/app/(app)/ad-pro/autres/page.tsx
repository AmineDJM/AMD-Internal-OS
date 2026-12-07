import Link from "next/link";
import { requireModuleOuAgences } from "@/modules/ad-pro/api";
import { userCan, scopeAdProOther } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { platformScope, getMyCompanies, companyOptions } from "@/lib/company";
import { toNumber, formatCurrency, formatDate } from "@/lib/utils";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { CreateRecordButton } from "@/components/shared/create-record-button";
import { PartagerButton } from "@/components/shared/partager-button";
import { TableauCompact, type ColonneCompacte, type LigneCompacte } from "@/components/shared/tableau-compact";
import { AD_PRO_OTHER_STATUS } from "@/lib/labels";
import { adProOtherCreateFields } from "@/modules/ad-pro/partage";
import { createAdProOtherRequest } from "@/modules/ad-pro/actions-autres";
import { EnTeteAdPro } from "../en-tete-ad-pro";

export const dynamic = "force-dynamic";

/**
 * « AUTRE » — la nature qui manquait.
 *
 * Sans elle, une dépense de promotion inhabituelle se déclarait « en sponsoring » faute de mieux,
 * et l'on perdait deux choses : la lisibilité du sponsoring, qui se remplissait d'objets qui n'en
 * étaient pas, et la trace de la dépense, rangée sous une étiquette fausse.
 *
 * L'écran est volontairement court. Une nature dont on ne connaît pas le contenu ne peut pas
 * avoir de circuit prédéfini : elle a un demandeur, une décision, et un motif.
 */
export default async function AdProOtherPage() {
  const user = await requireModuleOuAgences("AD_PRO_OTHER");
  const canCreate = userCan(user, "AD_PRO_OTHER", "CREATE");

  const [requests, companies, businessUnits] = await Promise.all([
    prisma.adProOtherRequest.findMany({
      // Le délégué ne voit que SES demandes (portée ASSIGNÉE, 27/10/2026) — la même porte que la fiche.
      where: { AND: [await platformScope(user.id), scopeAdProOther(user)] },
      orderBy: { createdAt: "desc" },
      include: { company: { select: { name: true } } },
    }),
    getMyCompanies(user.id),
      // LES GAMMES ACTIVES — c'est le budget Ad&Pro de l'une d'elles que la demande engage.
    prisma.businessUnit.findMany({
      where: { isActive: true }, select: { id: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
]);

  // LA MISE EN PAGE DE « TOUTES LES DEMANDES » (Super Admin, 07/12/2026 : « que le tableau domine ») — l'en-tête commun du
  // pôle, puis le tableau.
  const colonnes: ColonneCompacte[] = [
    { cle: "reference", entete: "Référence", triable: true },
    { cle: "objet", entete: "Objet", triable: true },
    { cle: "beneficiaire", entete: "Pour qui", triable: true },
    { cle: "montant", entete: "Montant", align: "right", triable: true },
    { cle: "statut", entete: "Statut", triable: true },
    { cle: "creeeLe", entete: "Créée le", triable: true },
  ];
  const lignes: LigneCompacte[] = requests.map((r) => {
    const montant = r.amount != null ? toNumber(r.amount) : null;
    return {
      id: r.id,
      href: `/ad-pro/autres/${r.id}`,
      valeurs: {
        reference: r.reference,
        objet: r.title,
        beneficiaire: r.beneficiary || null,
        montant,
        statut: AD_PRO_OTHER_STATUS[r.status]?.label ?? r.status,
        creeeLe: r.createdAt.toISOString(),
      },
      cellules: {
        reference: <Link href={`/ad-pro/autres/${r.id}`} className="font-mono text-xs hover:underline">{r.reference}</Link>,
        objet: (
          <div className="font-medium">
            <Link href={`/ad-pro/autres/${r.id}`} className="hover:underline [overflow-wrap:anywhere]">{r.title}</Link>
            {r.company && <div className="mt-0.5 text-xs text-muted-foreground">{r.company.name}</div>}
          </div>
        ),
        beneficiaire: <span className="text-muted-foreground">{r.beneficiary || "—"}</span>,
        montant: <span className="tabular-nums">{montant != null ? formatCurrency(montant) : "—"}</span>,
        statut: <StatusBadge map={AD_PRO_OTHER_STATUS} value={r.status} dot={false} />,
        creeeLe: (
          <span className="flex items-center gap-2 whitespace-nowrap text-muted-foreground">
            {formatDate(r.createdAt.toISOString())}
            <PartagerButton
              iconOnly variant="ghost"
              refType="AD_PRO_OTHER" refId={r.id}
              refLabel={`${r.reference} — ${r.title}`}
              href={`/ad-pro/autres/${r.id}`}
            />
          </span>
        ),
      },
    };
  });

  return (
    <div className="space-y-2">
      <EnTeteAdPro
        user={user}
        action={canCreate && (
          <CreateRecordButton
            size="sm"
            autoOpenParam="new"
            label="Nouvelle demande"
            title="Demande Ad & Pro — autre"
            description="Décrivez la demande : c'est sur cette description que la décision se prendra, puisqu'aucun formulaire ne la décrit pour nous."
            width="md"
            action={createAdProOtherRequest}
            redirectBase="/ad-pro/autres"
            fields={adProOtherCreateFields({ companies: companyOptions(companies), businessUnits })}
          />
        )}
      />

      {requests.length === 0 ? (
        <EmptyState
          icon="CircleEllipsis"
          title="Aucune demande"
          description={canCreate ? "Utilisez cette nature pour ce qui n'entre dans aucune autre — plutôt que de le déclarer sous une étiquette fausse." : "Les demandes apparaîtront ici."}
        />
      ) : (
        <TableauCompact
          colonnes={colonnes} lignes={lignes}
          fichier="autres-demandes"
          recherche="Rechercher une référence, un objet, un bénéficiaire…"
          vide="Aucune demande ne correspond à la recherche"
        />
      )}
    </div>
  );
}
