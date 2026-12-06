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
 * LA FICHE D'UNE PRISE EN CHARGE INTERNATIONALE — la même fiche que la nationale (`FichePriseEnCharge`, Direction,
 * 06/12/2026), montée pour SA nature. Les montants se saisissent en DZD ; le taux USD figé de la demande se lit en indice.
 */
export default async function CongressIntlDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireModuleOuAgences("CONGRESS_INTERNATIONAL");
  const detail = await getCongressDetail("INTL", user, params.id);
  if (!detail) notFound();

  const [workflow, missions, peutModifier, conversations] = await Promise.all([
    getWorkflowForEntity(user, "CONGRESS_INTERNATIONAL", detail.id, detail.requesterId),
    getEntityMissions("CONGRESS_INTERNATIONAL", detail.id),
    canAccessEntity(user, "CONGRESS_INTERNATIONAL", detail.id, "UPDATE"),
    getInvolvementThreads("CONGRESS_INTERNATIONAL", detail.id),
  ]);
  // LA DERNIÈRE ÉTAPE : la déclaration de la prise en charge (information scientifique, 08/11/2026).
  const declaration = await etapeDeclaration(user, "CONGRESS_INTERNATIONAL", detail.id, workflow?.status === "APPROVED");
  // ROUVRIR UNE PRISE EN CHARGE RÉALISÉE (Direction, 06/12/2026) — la règle de `rouvrirPriseEnCharge`, lue au serveur.
  const peutRouvrirLaDemande = detail.requestStatus === REOUVERTURE.CONGRESS_INTERNATIONAL.close
    && peutRouvrir(faitsDeReouverture(user, [detail.requesterId]), await quiRouvreLaDemande("CONGRESS_INTERNATIONAL", detail.id));

  return (
    <FichePriseEnCharge
      scope="INTERNATIONAL" user={user} detail={detail}
      workflow={workflow} circuitDeLaBarre={circuitPourLaBarre(workflow)}
      declaration={declaration}
      panneauDeclaration={declaration ? <EtapeDeclarationAdPro etape={declaration} sourceType="CONGRESS_INTERNATIONAL" sourceId={detail.id} /> : null}
      missions={missions} peutModifier={peutModifier}
      conversations={<InvolvementConversations threads={conversations} currentUserId={user.id} canManage={hasGlobalView(user)} />}
      piecesJointes={{ entityType: "CONGRESS_INTERNATIONAL", categories: categoriesDuDepotDeLaDemande(AD_PRO_DOC_CATEGORIES) }}
      piecesLegal={<PiecesLegalDeLaDemande spectateur={user} entityType="CONGRESS_INTERNATIONAL" entityId={detail.id} />}
      reouverture={peutRouvrirLaDemande ? <RouvrirLaDemande nature="CONGRESS_INTERNATIONAL" id={detail.id} phrase="Prise en charge réalisée" /> : null}
      onlyoffice={onlyofficeConfigured()}
    />
  );
}
