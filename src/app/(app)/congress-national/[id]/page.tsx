import { notFound } from "next/navigation";
import { hasGlobalView } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { getEntityMissions } from "@/lib/queries/missions";
import { getWorkflowForEntity } from "@/lib/queries/workflow";
import { getInvolvementThreads } from "@/lib/queries/involvement";
import { etapeDeclaration } from "@/lib/medical-info/etape-ad-pro";
import { circuitPourLaBarre } from "@/lib/workflow/frise-circuit";
import { onlyofficeConfigured } from "@/lib/onlyoffice";
import { getCongressDetail, requireModuleOuAgences, faitsDeReouverture, quiRouvreLaDemande } from "@/modules/ad-pro/api";
import { AD_PRO_DOC_CATEGORIES, categoriesDuDepotDeLaDemande, peutRouvrir, REOUVERTURE } from "@/modules/ad-pro/partage";
import { FichePriseEnCharge } from "@/modules/ad-pro/ecrans/prise-en-charge/fiche-prise-en-charge";
import { PiecesLegalDeLaDemande } from "@/modules/ad-pro/ecrans/pieces-legal-demande";
import { InvolvementConversations } from "@/modules/ad-pro/ecrans/involvement-conversations";
import { RouvrirLaDemande } from "@/modules/ad-pro/ecrans/rouvrir-demande";
import { EtapeDeclarationAdPro } from "../../information-medicale/etape-declaration-ad-pro";

// Une page qui dépend de QUI regarde ne se met jamais en cache : la même adresse rend autre chose pour le
// demandeur, pour la Direction et pour le Super Admin en Vue exacte (voir `lib/vue-exacte.ts`).
export const dynamic = "force-dynamic";

/**
 * LA FICHE D'UNE PRISE EN CHARGE NATIONALE — la fiche commune des prises en charge (`FichePriseEnCharge`, Direction,
 * 06/12/2026 : « elle doit ressembler davantage aux prises en charge des sponsorings »). La page lit ce qui n'est pas du
 * métier Ad & Pro — le circuit, la déclaration, les accompagnants, les conversations, le droit de modifier la fiche — et monte
 * les composants qui portent SA nature ; la fiche lit et range le reste.
 */
export default async function CongressNatDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireModuleOuAgences("CONGRESS_NATIONAL");
  const detail = await getCongressDetail("NATIONAL", user, params.id);
  if (!detail) notFound();

  const [workflow, missions, peutModifier, conversations] = await Promise.all([
    getWorkflowForEntity(user, "CONGRESS_NATIONAL", detail.id, detail.requesterId),
    getEntityMissions("CONGRESS_NATIONAL", detail.id),
    canAccessEntity(user, "CONGRESS_NATIONAL", detail.id, "UPDATE"),
    getInvolvementThreads("CONGRESS_NATIONAL", detail.id),
  ]);
  // LA DERNIÈRE ÉTAPE : la déclaration de la prise en charge (information scientifique, 08/11/2026).
  const declaration = await etapeDeclaration(user, "CONGRESS_NATIONAL", detail.id, workflow?.status === "APPROVED");
  // ROUVRIR UNE PRISE EN CHARGE RÉALISÉE (Direction, 06/12/2026) — la règle de `rouvrirPriseEnCharge`, lue au serveur : la
  // Direction Marketing (ou la Direction sur un parcours d'avant le 27/10), le Super Admin, jamais le demandeur. À la vue.
  const peutRouvrirLaDemande = detail.requestStatus === REOUVERTURE.CONGRESS_NATIONAL.close
    && peutRouvrir(faitsDeReouverture(user, [detail.requesterId]), await quiRouvreLaDemande("CONGRESS_NATIONAL", detail.id));

  return (
    <FichePriseEnCharge
      scope="NATIONAL" user={user} detail={detail}
      workflow={workflow} circuitDeLaBarre={circuitPourLaBarre(workflow)}
      declaration={declaration}
      panneauDeclaration={declaration ? <EtapeDeclarationAdPro etape={declaration} sourceType="CONGRESS_NATIONAL" sourceId={detail.id} /> : null}
      missions={missions} peutModifier={peutModifier}
      conversations={<InvolvementConversations threads={conversations} currentUserId={user.id} canManage={hasGlobalView(user)} />}
      piecesJointes={{ entityType: "CONGRESS_NATIONAL", categories: categoriesDuDepotDeLaDemande(AD_PRO_DOC_CATEGORIES) }}
      piecesLegal={<PiecesLegalDeLaDemande spectateur={user} entityType="CONGRESS_NATIONAL" entityId={detail.id} />}
      reouverture={peutRouvrirLaDemande ? <RouvrirLaDemande nature="CONGRESS_NATIONAL" id={detail.id} phrase="Prise en charge réalisée" /> : null}
      onlyoffice={onlyofficeConfigured()}
    />
  );
}
