import { requireModule } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { platformScope, getMyCompanies, companyOptions } from "@/lib/company";
import { EmptyState } from "@/components/shared/empty-state";
import { CreateRecordButton } from "@/components/shared/create-record-button";
import { consultingCreateFields } from "@/modules/ad-pro/partage";
import { createConsultingContract } from "@/lib/actions/consulting-actions";
import { ContractsTable } from "@/components/consulting/contracts-table";
import { EnTeteAdPro } from "../ad-pro/en-tete-ad-pro";

export const dynamic = "force-dynamic";

/**
 * CONSULTING — les engagements pris avec des prestataires.
 *
 * Un contrat n'est pas une demande qu'on approuve puis qu'on oublie : c'est une relation qui
 * court dans le temps. La liste répond donc à trois questions, et dans cet ordre : lesquels sont
 * ACTIFS, lesquels ARRIVENT À TERME, et combien ils nous engagent.
 */
export default async function ConsultingPage() {
  const user = await requireModule("CONSULTING");
  const canCreate = userCan(user, "CONSULTING", "CREATE");

  const [contracts, companies, businessUnits] = await Promise.all([
    // LE PÔLE AD & PRO SEULEMENT (§118.150) — un contrat passé aux RH se lit dans RH › Consultants.
    // La clause se COMPOSE avec la portée de la plateforme, jamais par étalement : deux objets qui
    // porteraient la même clé perdraient le premier en silence (§118.133).
    prisma.consultingContract.findMany({
      where: { AND: [await platformScope(user.id), { pole: "AD_PRO" }] },
      orderBy: { createdAt: "desc" },
      include: { company: { select: { name: true } }, tasks: { select: { doneAt: true } } },
    }),
    getMyCompanies(user.id),
      // LES GAMMES ACTIVES — c'est le budget Ad&Pro de l'une d'elles que la demande engage.
    prisma.businessUnit.findMany({
      where: { isActive: true }, select: { id: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
]);

  // LA MISE EN PAGE DE « TOUTES LES DEMANDES » (Super Admin, 07/12/2026 : « que le tableau domine ») — l'en-tête commun du
  // pôle, puis le tableau. Les tuiles-compteurs sont parties, comme sur la liste commune : le compte vit à droite de la
  // recherche, l'état de chaque contrat dans sa ligne, et le terme dépassé reste SIGNALÉ sur la sienne (`ContractsTable`).
  return (
    <div className="space-y-2">
      <EnTeteAdPro
        user={user}
        action={canCreate && (
          <CreateRecordButton
            size="sm"
            autoOpenParam="new"
            label="Nouveau contrat"
            title="Nouveau contrat de consulting"
            description="Un contrat a deux parties : indiquez le prestataire, ce qu'il doit livrer, et à quelles conditions."
            action={createConsultingContract}
            redirectBase="/consulting"
            fields={consultingCreateFields({ companies: companyOptions(companies), businessUnits })}
          />
        )}
      />

      {contracts.length === 0 ? (
        <EmptyState
          icon="Handshake"
          title="Aucun contrat de consulting"
          description={canCreate ? "Créez un contrat pour suivre la mission, la rémunération et ce qui reste à livrer." : "Les contrats apparaîtront ici."}
        />
      ) : (
        <ContractsTable contracts={contracts} compact />
      )}
    </div>
  );
}
