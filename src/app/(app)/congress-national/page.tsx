import { userCan } from "@/lib/rbac";
import { getCongressList, getAdProCreateData, requireModuleOuAgences } from "@/modules/ad-pro/api";
import { CongressRequestButton } from "../congress-international/congress-request-form";
import { CongressTable } from "../congress-international/congress-table";
import { EnTeteAdPro } from "../ad-pro/en-tete-ad-pro";

export const dynamic = "force-dynamic";

export default async function CongressNationalPage() {
  const user = await requireModuleOuAgences("CONGRESS_NATIONAL");
  const canCreate = userCan(user, "CONGRESS_NATIONAL", "CREATE");

  // LES RÉFÉRENTIELS DU FORMULAIRE viennent du chargeur COMMUN du pôle Ad & Pro : médecins,
  // produits promouvables, spécialités, gammes. `getCongressFormData` n'en lisait que deux et
  // redonnait sa propre version des médecins — deux lectures du même fait, dont une plus
  // pauvre (§118.5). Chargés SEULEMENT si la personne peut créer : un écran en lecture seule
  // n'ouvre aucun formulaire.
  const [rows, form] = await Promise.all([
    getCongressList("NATIONAL", user),
    canCreate ? getAdProCreateData(user.id, ["CONGRESS_NATIONAL"]) : Promise.resolve(null),
  ]);

  // LA MISE EN PAGE DE « TOUTES LES DEMANDES » (Super Admin, 07/12/2026 : « que le tableau domine ») — l'en-tête commun du
  // pôle, puis le tableau. Les tuiles-compteurs d'en-tête sont parties, comme sur la liste commune : le compte vit à droite
  // de la recherche, et l'état de chaque demande dans sa ligne.
  return (
    <div className="space-y-2">
      <EnTeteAdPro
        user={user}
        action={canCreate && form && (
          <CongressRequestButton national size="sm" doctors={form.doctors} users={form.users}
            products={form.products} specialties={form.specialties} specialtiesHeritees={form.specialtiesHeritees}
            businessUnits={form.businessUnits} businessUnitDeduite={form.businessUnitDeduite} />
        )}
      />

      <CongressTable rows={rows} basePath="/congress-national" showType />
    </div>
  );
}
