import Link from "next/link";
import { requireModule } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { getPromoMaterials } from "@/lib/queries/promo-material";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { NouvelleDemandeMaterielButton } from "@/modules/ad-pro/ecrans/demande-materiel-form";
import { optionsDesArticlesDemandes } from "@/lib/queries/promo-achats";
import { TableauCompact, type ColonneCompacte, type LigneCompacte } from "@/components/shared/tableau-compact";
import { PROMO_MATERIAL_STATUS, MATERIAL_TYPE } from "@/lib/labels";
import { libelleEtape, type PromoState } from "@/lib/promo-material/circuit";
import { CompanyBadge } from "@/components/shared/company-badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { EnTeteAdPro } from "../ad-pro/en-tete-ad-pro";

export const dynamic = "force-dynamic";

export default async function PromoMaterialPage() {
  const user = await requireModule("PROMO_MATERIAL");
  const canCreate = userCan(user, "PROMO_MATERIAL", "CREATE");
  // LE CATALOGUE ET LES PRODUITS, pour composer la demande en LIGNES dès sa création (§118.171) —
  // le même chargement que la fiche, et le même formulaire que le panneau commun d'Ad & Pro.
  // Plus de gamme, d'assistante, de budget ni d'entité à choisir (décision du 01/10) : rien
  // d'autre à charger.
  const [items, options] = await Promise.all([
    getPromoMaterials(user),
    canCreate ? optionsDesArticlesDemandes() : Promise.resolve(null),
  ]);

  // LA MISE EN PAGE DE « TOUTES LES DEMANDES » (Super Admin, 07/12/2026 : « que le tableau domine ») — l'en-tête commun du
  // pôle, puis le tableau ; les tuiles-compteurs sont parties, comme sur la liste commune : le compte vit à droite de la
  // recherche, et l'état de chaque dossier dans sa ligne.
  const colonnes: ColonneCompacte[] = [
    { cle: "reference", entete: "Référence", triable: true },
    { cle: "campagne", entete: "Campagne", triable: true },
    { cle: "articles", entete: "Articles", triable: true },
    { cle: "agence", entete: "Agence", triable: true },
    { cle: "montant", entete: "Montant", align: "right", triable: true },
    { cle: "statut", entete: "Statut", triable: true },
    { cle: "creeLe", entete: "Créé le", triable: true },
  ];
  const lignes: LigneCompacte[] = items.map((i) => {
    // LES ARTICLES DE LA DEMANDE (§118.173) — ses lignes, et non plus un « type » saisi à côté. Trois noms au plus, le reste
    // COMPTÉ : une coupe muette se lirait comme la liste entière. Un dossier d'avant les lignes garde son type d'alors.
    const articles = i.articles.length > 0
      ? `${i.articles.slice(0, 3).join(", ")}${i.articles.length > 3 ? ` (+${i.articles.length - 3})` : ""}`
      : i.typeHerite ? MATERIAL_TYPE[i.typeHerite] ?? i.typeHerite : null;
    // Un dossier au circuit court affiche l'état du circuit ; un dossier d'avant la réforme garde son ancien statut.
    // LE LIBELLÉ D'UNE ÉTAPE VIENT DU CIRCUIT (`libelleEtape`), comme sur la fiche : une table recopiée ici disait encore
    // « Validation du N+1 » pour l'étape de la Direction Marketing, et ne connaissait pas celle du Directeur Général. Un
    // dossier annulé se lit « Annulé », pas « Refusé ».
    const parCircuit = i.circuitState && i.status !== "CANCELLED" ? i.circuitState : null;
    const etape = parCircuit ? libelleEtape(parCircuit as PromoState, i.circuitVersion === 2 ? 2 : 1) : null;
    return {
      id: i.id,
      href: `/promo-material/${i.id}`,
      valeurs: {
        reference: i.reference,
        campagne: i.title,
        articles,
        agence: i.chosenAgency || null,
        montant: i.amount,
        statut: etape ?? PROMO_MATERIAL_STATUS[i.status]?.label ?? i.status,
        creeLe: i.createdAt,
      },
      cellules: {
        reference: <Link href={`/promo-material/${i.id}`} className="font-mono text-xs hover:underline">{i.reference}</Link>,
        campagne: (
          <div className="font-medium">
            <Link href={`/promo-material/${i.id}`} className="hover:underline">{i.title}</Link>
            {i.company && <div className="mt-0.5"><CompanyBadge company={i.company} /></div>}
          </div>
        ),
        articles: <span className="text-muted-foreground">{articles ?? "—"}</span>,
        agence: <span className="text-muted-foreground">{i.chosenAgency || "—"}</span>,
        montant: i.amount != null ? formatCurrency(i.amount) : "—",
        statut: parCircuit && etape
          ? <StatusBadge map={{ [parCircuit]: { label: etape, tone: parCircuit === "REFUSED" ? "danger" : parCircuit === "COMPLETED" ? "success" : "info" } }} value={parCircuit} dot={false} />
          : <StatusBadge map={PROMO_MATERIAL_STATUS} value={i.status} dot={false} />,
        creeLe: <span className="whitespace-nowrap text-muted-foreground">{formatDate(i.createdAt)}</span>,
      },
    };
  });

  return (
    <div className="space-y-2">
      <EnTeteAdPro
        user={user}
        action={canCreate && options && <NouvelleDemandeMaterielButton size="sm" catalogue={options.catalogue} produits={options.produits} />}
      />

      {items.length === 0 ? (
        <EmptyState icon="Megaphone" title="Aucun dossier" description={canCreate ? "Créez une demande de matériel promotionnel pour démarrer." : "Les dossiers de matériel promotionnel apparaîtront ici."} />
      ) : (
        <TableauCompact
          colonnes={colonnes} lignes={lignes}
          fichier="materiel-promotionnel"
          recherche="Rechercher une référence, une campagne, un article…"
          vide="Aucun dossier ne correspond à la recherche"
        />
      )}
    </div>
  );
}
