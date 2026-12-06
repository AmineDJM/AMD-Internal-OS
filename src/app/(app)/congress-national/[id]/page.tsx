import { BlocHistorique } from "@/modules/ad-pro/ecrans/bloc-historique";
import { DiscussionEnBulle } from "@/modules/ad-pro/ecrans/discussion-en-bulle";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { userCan, hasGlobalView, hasRole } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { prisma } from "@/lib/prisma";
import { getCongressDetail, peutSupprimerUneDemandeAdPro, loadAdProItems, adProBudgetOptions, categoriesQuiConviennentALaDemande, contexteMaterielStock, contextePostes, droitsSurLesPostes, getCareDossier, envoiAuxFinances, adProEditValues, requireModuleOuAgences, vueAchatsPec, faitsDeReouverture, quiRouvreLaDemande } from "@/modules/ad-pro/api";
import { getEntityMissions } from "@/lib/queries/missions";
import { getWorkflowForEntity } from "@/lib/queries/workflow";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { SupprimerDemandeAdPro } from "@/modules/ad-pro/ecrans/supprimer-demande";
import { SupprimerDefinitivementDemandeAdPro } from "@/modules/ad-pro/ecrans/supprimer-definitivement";
import { type DocItem } from "@/components/documents/document-list";
import { CONGRESS_REQUEST_STATUS, ROLE_LABELS } from "@/lib/labels";
import { CongressDetailView, AccompagnantsDeLaPriseEnCharge } from "../../congress-international/congress-detail-view";
import { SectionRepliable } from "@/components/shared/section-repliable";
import { circuitPourLaBarre } from "@/lib/workflow/frise-circuit";
import { WithdrawForm } from "@/components/workflow/workflow-panel";
import { MenuDossier } from "@/components/shared/menu-dossier";
import { ThirdPartyInvolveButton } from "@/modules/ad-pro/ecrans/third-party-involve";
import { BarreEtapes, CarteAVous, PlusDInformations, SectionDeclaration, ligneDeLaDemande, type GesteAVous } from "@/modules/ad-pro/ecrans/fiche";
import { droitsDesPostes, gesteDuCircuit, gesteDeLaDeclaration, gestesDesPostes } from "@/modules/ad-pro/ecrans/fiche-gestes";
import { etapeDeclaration } from "@/lib/medical-info/etape-ad-pro";
import { EtapeDeclarationAdPro } from "../../information-medicale/etape-declaration-ad-pro";
import { CartePriseEnCharge } from "@/modules/ad-pro/ecrans/prise-en-charge/carte-prise-en-charge";
import { getInvolvementThreads } from "@/lib/queries/involvement";
import { formatDate, toNumber } from "@/lib/utils";
import { promoMaterialOptions } from "@/modules/ad-pro/actions-postes";
import { AdProItemsPanel } from "@/modules/ad-pro/ecrans/items-panel";
import { PiecesLegalDeLaDemande } from "@/modules/ad-pro/ecrans/pieces-legal-demande";
import { InvolvementConversations } from "@/modules/ad-pro/ecrans/involvement-conversations";
import { CarePanel } from "@/modules/ad-pro/ecrans/prise-en-charge/care-panel";
import { careDirectoryOptions, carePromoOptions } from "@/modules/ad-pro/actions-prise-en-charge-logistique";
import { BoutonLivret } from "@/modules/ad-pro/ecrans/prise-en-charge/bouton-livret";
import { peutMarquerRealisee, peutTeleverserBillet, resumeDesFiches, canEditAdProRequest, isAdProDecided, AD_PRO_DOC_CATEGORIES, categoriesDuDepotDeLaDemande, canAttachToAdPro, siegeAuCentreAdPro, barreDesEtapes, refusSuppressionDefinitive, peutRouvrir, REOUVERTURE } from "@/modules/ad-pro/partage";
import { RouvrirLaDemande } from "@/modules/ad-pro/ecrans/rouvrir-demande";
import { AdProTransferButton } from "@/modules/ad-pro/ecrans/transfer-button";
import { AdProEditButton } from "@/modules/ad-pro/ecrans/edit-request-button";
import { BackLink } from "@/components/shared/back-link";
import { MedecinsConcernesSection } from "@/modules/ad-pro/ecrans/medecins-concernes";
import { onlyofficeConfigured } from "@/lib/onlyoffice";

// Une page qui dépend de QUI regarde ne se met jamais en cache : la même adresse rend autre chose pour le
// demandeur, pour la Direction et pour le Super Admin en Vue exacte (voir `lib/vue-exacte.ts`).
export const dynamic = "force-dynamic";

export default async function CongressNatDetailPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const user = await requireModuleOuAgences("CONGRESS_NATIONAL");
  const detail = await getCongressDetail("NATIONAL", user, params.id);
  if (!detail) notFound();

  // Impliquer une tierce personne : ouvert aux acteurs du circuit (le moteur pilote la validation).
  const canInvolveThirdParty = hasGlobalView(user) || hasRole(user, "NATIONAL_SALES") || detail.productManagerId === user.id;
  // QUI PEUT DÉCIDER DU DOSSIER PEUT Y JOINDRE SA FACTURE. La règle vit dans
  // `ad-pro/attachments.ts`, la MÊME sur les cinq écrans Ad&Pro : chacun l'épelait à sa façon, et
  // chaque orthographe oubliait quelqu'un — la Direction qui valide, la Direction Marketing qui
  // analyse — qui envoyait alors la facture par mail, dossier vide.
  const attacheur = {
    id: user.id,
    canUploadModule: userCan(user, "CONGRESS_NATIONAL", "UPLOAD"),
    canUpdateModule: userCan(user, "CONGRESS_NATIONAL", "UPDATE"),
    canValidateModule: userCan(user, "CONGRESS_NATIONAL", "VALIDATE"),
    hasGlobalView: hasGlobalView(user),
  };
  const dossierAdPro = { requesterId: detail.requesterId, productManagerId: detail.productManagerId };
  const canUpload = canAttachToAdPro(attacheur, dossierAdPro);
  const canDelete = userCan(user, "CONGRESS_NATIONAL", "DELETE") || hasGlobalView(user);
  const docs = await prisma.document.findMany({
    where: { entityType: "CONGRESS_NATIONAL", entityId: detail.id },
    include: { uploadedBy: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
  const docItems: DocItem[] = docs.map((dc) => ({
    id: dc.id, name: dc.name, category: dc.category, version: dc.version, sizeBytes: dc.sizeBytes,
    confidentiality: dc.confidentiality, uploadedBy: dc.uploadedBy?.name ?? null, createdAt: dc.createdAt.toISOString(), hasFile: Boolean(dc.fileKey),
  }));

  const [missions, canManageMissions, missionUsers, workflow] = await Promise.all([
    getEntityMissions("CONGRESS_NATIONAL", detail.id),
    canAccessEntity(user, "CONGRESS_NATIONAL", detail.id, "UPDATE"),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    getWorkflowForEntity(user, "CONGRESS_NATIONAL", detail.id, detail.requesterId),
  ]);
  // LA DERNIÈRE ÉTAPE : la déclaration de la prise en charge (information scientifique, 08/11/2026).
  const declaration = await etapeDeclaration(user, "CONGRESS_NATIONAL", detail.id, workflow?.status === "APPROVED");

  // Postes de l'événement : de quoi est fait le montant, et à qui va l'argent. Le stand et le
  // symposium n'étaient jusqu'ici que des drapeaux — annoncés, jamais chiffrés.
  const congress = await prisma.congressNational.findUnique({
    where: { id: detail.id },
    select: { finalAmount: true, requestStatus: true, hasBooth: true, hasSymposium: true },
  });
  const [items, promoOptions, budgetOptions, contexte, involvementThreads] = await Promise.all([
    loadAdProItems("CONGRESS_NATIONAL", detail.id),
    promoMaterialOptions(),
    adProBudgetOptions(user),
    contextePostes(user, "CONGRESS_NATIONAL", detail.id),
    getInvolvementThreads("CONGRESS_NATIONAL", detail.id),
  ]);
  // LES POSTES ne se voient proposer que les catégories que la règle accepte pour CETTE prise en charge (recette 01/12/2026) :
  // sa nature, son exercice, sa gamme. Le circuit d'achat par BC (`CarePanel`) garde la liste entière, comme avant.
  const budgetPostes = await categoriesQuiConviennentALaDemande(budgetOptions, "CONGRESS_NATIONAL", detail.id);
  // L'enveloppe d'un congrès, c'est le montant accordé par la Direction à la décision définitive.
  const canAllocate = hasGlobalView(user) || userCan(user, "CONGRESS_NATIONAL", "VALIDATE");
  // LES POSTES SE LISENT SUR LA RÈGLE DES ACTIONS (recette 03/12/2026) — décrire, arbitrer : `droitsSurLesPostes`. Le dossier de
  // prise en charge (`CarePanel`) garde ses droits.
  const surLesPostes = droitsSurLesPostes(user, { parent: "CONGRESS_NATIONAL", requesterId: detail.requesterId ?? null });
  // LE MAGASIN où un poste « Matériel du stock » pioche, et qui confirme après l'événement (§118.167).
  const materielStock = await contexteMaterielStock(user, "CONGRESS_NATIONAL", detail.id, surLesPostes.canAllocate);

  // Le dossier de prise en charge : les personnes, ce qu'il faut pour chacune, et les devis.
  const [care, directory, carePromo] = await Promise.all([getCareDossier("NATIONAL", detail.id), careDirectoryOptions(), carePromoOptions()]);
  const canEditCare = userCan(user, "CONGRESS_NATIONAL", "CREATE") || userCan(user, "CONGRESS_NATIONAL", "UPDATE") || canAllocate;
  // LE CIRCUIT D'ACHAT PAR BC NUMÉROTÉS (24/11/2026) : professionnels, chiffrage, validation, BC — pour les demandes qui le suivent.
  const achats = await vueAchatsPec(user, "NATIONAL", detail.id);
  // LES FICHES VOYAGEUR : l'estimé et les fiches prêtes, lus une fois pour le bandeau (`resumeDesFiches`).
  const fiches = resumeDesFiches("NATIONAL", care.beneficiaries, care.quotes, care.groupPostes);
  const peutTeleverser = peutTeleverserBillet(
    { id: user.id, roles: [user.role, user.secondaryRole].filter((r): r is NonNullable<typeof r> => Boolean(r)), vueGlobale: hasGlobalView(user) },
    { requesterId: detail.requesterId },
  );

  // « Marquer réalisée » (Direction, 27/10) : après l'envoi aux Finances, le demandeur ou la Direction Marketing.
  // L'envoi aux Finances DATÉ (recette 03/12/2026) : le panneau dit quand il est parti, au lieu de reproposer « Transmettre ».
  const envoi = await envoiAuxFinances("NATIONAL", detail.id);
  const realisation = {
    envoyee: Boolean(envoi),
    envoyeeLe: envoi ? envoi.toISOString() : null,
    realisee: detail.requestStatus === "COMPLETED",
    peutMarquer: peutMarquerRealisee(
      { id: user.id, roles: [user.role, user.secondaryRole].filter((r): r is NonNullable<typeof r> => Boolean(r)) },
      { requesterId: detail.requesterId },
    ),
  };
  // ROUVRIR UNE PRISE EN CHARGE RÉALISÉE (Direction, 06/12/2026) — la règle de `rouvrirPriseEnCharge`, lue au serveur : la
  // Direction Marketing (ou la Direction sur un parcours d'avant le 27/10), le Super Admin, jamais le demandeur. À la vue.
  const peutRouvrirLaDemande = detail.requestStatus === REOUVERTURE.CONGRESS_NATIONAL.close
    && peutRouvrir(faitsDeReouverture(user, [detail.requesterId]), await quiRouvreLaDemande("CONGRESS_NATIONAL", detail.id));

  // Corriger la demande : le demandeur tant qu'elle n'est pas tranchée, la Direction toujours.
  const requestDecided = isAdProDecided("CONGRESS_NATIONAL", detail.requestStatus);
  const canEditRequest = canEditAdProRequest(
    { id: user.id, hasGlobalView: hasGlobalView(user), canManage: userCan(user, "CONGRESS_NATIONAL", "VALIDATE") },
    { requesterId: detail.requesterId, decided: requestDecided },
  );
  const editValues = canEditRequest ? await adProEditValues("CONGRESS_NATIONAL", detail.id) : null;

  // ── LE CADRE COMMUN DES FICHES (maquette « Fiche Ad & Pro » validée, 24/11/2026) : la barre d'étapes et la carte « À
  // vous ». Le bloc des professionnels et « Ce que couvre la prise en charge » (`CartePriseEnCharge`) ne changent pas. ──
  const postesDecides = ["APPROVED", "COMPLETED"].includes(congress?.requestStatus ?? "");
  const droitsPostes = droitsDesPostes(user, { surLesPostes, decided: postesDecides, contexte });
  const postes = gestesDesPostes(items, droitsPostes);
  const panneauDeclaration = declaration ? <EtapeDeclarationAdPro etape={declaration} sourceType="CONGRESS_NATIONAL" sourceId={detail.id} /> : null;
  const barre = barreDesEtapes({
    nature: "CONGRESS_NATIONAL",
    circuit: circuitPourLaBarre(workflow),
    deposee: { detail: formatDate(detail.createdAt, { day: "numeric", month: "short" }) },
    postes: { ouverts: postesDecides && detail.requestStatus !== "COMPLETED", termines: detail.requestStatus === "COMPLETED", aVous: postes.posteAVous, n: items.length },
    validationFinale: null,
    declaration: declaration ? { etat: declaration.etat, detail: declaration.detail, aVous: declaration.aVous } : null,
  });
  const aVous = [
    gesteDuCircuit("CONGRESS_NATIONAL", detail.id, workflow),
    ...postes.gestes,
    gesteDeLaDeclaration(declaration, panneauDeclaration),
  ].filter((g): g is GesteAVous => g !== null);
  const roleDemandeur = detail.requesterId
    ? (await prisma.user.findUnique({ where: { id: detail.requesterId }, select: { role: true } }))?.role ?? null
    : null;

  return (
    <div className="space-y-5">
      <BackLink href="/congress-national">
        <ArrowLeft className="h-4 w-4" /> Prises en charge Nationales
      </BackLink>
      {/* L'EN-TÊTE COMMUN DES FICHES AD & PRO (24/11/2026) : une ligne grise, UN badge d'état, et les gestes secondaires —
          livret, corriger, impliquer, transférer, retirer, supprimer — rangés dans « ⋯ » (ils étaient à plat). */}
      <PageHeader
        title={detail.name}
        description={ligneDeLaDemande({ reference: "Prise en charge — événement national", par: detail.requester || null, role: roleDemandeur ? ROLE_LABELS[roleDemandeur] ?? null : null, le: detail.createdAt })}
      >
        <StatusBadge map={CONGRESS_REQUEST_STATUS} value={detail.requestStatus} />
        <MenuDossier>
          {peutTeleverser && <BoutonLivret scope="NATIONAL" requestId={detail.id} libelle="Livret général" />}
          {canEditRequest && editValues && (
            <AdProEditButton kind="CONGRESS_NATIONAL" id={detail.id} decided={requestDecided} values={editValues} />
          )}
          {canInvolveThirdParty && <ThirdPartyInvolveButton type={detail.type} id={detail.id} people={missionUsers} />}
          {hasGlobalView(user) && <AdProTransferButton from="CONGRESS_NATIONAL" sourceId={detail.id} title={detail.name} />}
          {workflow?.peutRetirer && <WithdrawForm entityType="CONGRESS_NATIONAL" entityId={detail.id} dansUnMenu />}
          <SupprimerDemandeAdPro kind="CONGRESS_NATIONAL" id={detail.id} name={detail.name} enabled={await peutSupprimerUneDemandeAdPro(user, "CONGRESS_NATIONAL", detail.id)} />
          <SupprimerDefinitivementDemandeAdPro kind="CONGRESS_NATIONAL" id={detail.id} enabled={!refusSuppressionDefinitive(user)} />
        </MenuDossier>
      </PageHeader>
      <BlocHistorique user={user} type="CONGRESS_NATIONAL" id={detail.id} />
      {/* LE CIRCUIT DÉTAILLÉ, DANS LA BARRE (Direction, 06/12/2026) : « Détails du circuit » le déplie sous les étapes — la
          frise complète et la phrase de statut, sans les gestes (ils sont dans « À vous ») ; il n'est plus une section de
          « Plus d'informations ». */}
      <BarreEtapes
        etapes={barre}
        details={(
          <>
          <CongressDetailView enSection partie="frise" detail={detail} workflow={workflow} canInvolveThirdParty={false} entityType="CONGRESS_NATIONAL" entityId={detail.id} missionUsers={missionUsers} />
          </>
        )}
      />
      <CarteAVous gestes={aVous} />
      {peutRouvrirLaDemande && <RouvrirLaDemande nature="CONGRESS_NATIONAL" id={detail.id} phrase="Prise en charge réalisée" />}
      {/* LA PRISE EN CHARGE EN UNE CARTE (Direction, 07/10) — la même que l'international. */}
      <CartePriseEnCharge
        evenement={{ eventType: detail.eventType, location: detail.location, ville: detail.ville, pays: detail.pays, medecinsOrigine: detail.medecinsOrigine, date: detail.date, endDate: detail.endDate, requester: detail.requester, initiative: detail.initiative }}
        pieces={{
          entityType: "CONGRESS_NATIONAL", entityId: detail.id, documents: docItems,
          peutDeposer: canUpload, categories: categoriesDuDepotDeLaDemande(AD_PRO_DOC_CATEGORIES),
          canDelete, canRename: canUpload, canEdit: onlyofficeConfigured() && canUpload,
          path: `/congress-national/${detail.id}`,
        }}
        beneficiaires={care.beneficiaries}
        devis={care.quotes.map((q) => ({ id: q.id, status: q.status, amountDzd: q.amountDzd, cellIds: q.cellIds }))}
        postes={items.map((i) => ({ amountGranted: i.amountGranted, status: i.status }))}
        enveloppe={congress?.finalAmount != null ? toNumber(congress.finalAmount) : null}
        fiches={{ estime: fiches.estimations.total, pretes: fiches.pretes, vivantes: fiches.vivantes }}
        professionnels={
          <CarePanel
            scope="NATIONAL"
            requestId={detail.id}
            beneficiaries={care.beneficiaries}
            quotes={care.quotes}
            groupPostes={care.groupPostes}
            reglages={care.reglages}
            envois={care.envois}
            enveloppe={congress?.finalAmount != null ? toNumber(congress.finalAmount) : null}
            directory={directory}
            promoOptions={carePromo}
            eventApproved={["APPROVED", "COMPLETED"].includes(congress?.requestStatus ?? "")}
            canEdit={canEditCare}
            canDecide={canAllocate}
            peutTeleverser={peutTeleverser}
            budgetOptions={budgetOptions}
            realisation={realisation}
            achats={achats.circuit ? { vue: achats, peutAjouter: canEditCare } : undefined}
          />
        }
        couverture={
          <AdProItemsPanel
            parent="CONGRESS_NATIONAL"
            parentId={detail.id}
            items={items}
            amountGranted={congress?.finalAmount != null ? toNumber(congress.finalAmount) : null}
            decided={["APPROVED", "COMPLETED"].includes(congress?.requestStatus ?? "")}
            canEdit={droitsPostes.canEdit}
            canAllocate={droitsPostes.canAllocate}
            promoOptions={promoOptions}
            plan={{ hasBooth: congress?.hasBooth, hasSymposium: congress?.hasSymposium }}
            budgetOptions={budgetPostes}
            materiel={materielStock}
            canIssueOrder={userCan(user, "FINANCES", "UPDATE") || userCan(user, "FINANCES", "VALIDATE")}
            canViserBC={siegeAuCentreAdPro(user)}
            contexte={contexte}
            resume={false}
          />
        }
      />

      {/* LES PIÈCES LEGAL RATTACHÉES À LA DEMANDE ELLE-MÊME, hors postes — d'avant les postes, ou qui ne sont pas des achats. */}
      <PiecesLegalDeLaDemande spectateur={user} entityType="CONGRESS_NATIONAL" entityId={detail.id} />

      {/* LA DÉCLARATION (information scientifique) — seulement à SON étape ; avant, la barre la montre grisée. */}
      <SectionDeclaration etape={declaration}>{panneauDeclaration}</SectionDeclaration>

      {/* PLUS D'INFORMATIONS, REPLIÉ (cadre commun des fiches, 24/11/2026) : médecins concernés, discussion, accompagnants, circuit
          détaillé — chacun avec son composant d'avant. Le circuit y perd ses gestes : ils sont dans « À vous ». */}
      <PlusDInformations>
        {/* LES MÉDECINS CONCERNÉS (Direction, 08/10) — choisis dans l'annuaire : le lien que lisent le cockpit marketing et la fiche du praticien. */}
        <MedecinsConcernesSection user={user} entityType="CONGRESS_NATIONAL" entityId={detail.id} />
        <SectionRepliable titre="Accompagnants et délégués" compte={missions.length} sansCadre>
          <AccompagnantsDeLaPriseEnCharge entityType="CONGRESS_NATIONAL" entityId={detail.id} missions={missions} missionUsers={missionUsers} canManageMissions={canManageMissions} currentUserId={user.id} path={`/congress-national/${detail.id}`} />
        </SectionRepliable>
      </PlusDInformations>
      {/* LA DISCUSSION EN BULLE FLOTTANTE (Direction, 06/12/2026) : le fil de la demande et les échanges avec les personnes
          impliquées, dans la bulle en bas à droite — un point rouge dit les nouveaux messages. */}
      <DiscussionEnBulle
        entityType="CONGRESS_NATIONAL" entityId={detail.id} user={user}
        autres={<InvolvementConversations threads={involvementThreads} currentUserId={user.id} canManage={hasGlobalView(user)} />}
      />

    </div>
  );
}
