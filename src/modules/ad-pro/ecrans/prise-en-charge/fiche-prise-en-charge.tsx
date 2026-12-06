import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { userCan, hasGlobalView, hasRole } from "@/lib/rbac";
import type { CurrentUser } from "@/lib/session";
import { NATIONAL_EVENT_TYPE, CONGRESS_REQUEST_STATUS, ROLE_LABELS } from "@/lib/labels";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { MenuDossier } from "@/components/shared/menu-dossier";
import { BackLink } from "@/components/shared/back-link";
import { SectionRepliable } from "@/components/shared/section-repliable";
import { MissionAssignmentsCard } from "@/components/missions/mission-assignments-card";
import { HistoriqueDuCircuit, WithdrawForm, WorkflowPanel } from "@/components/workflow/workflow-panel";
import { promoMaterialOptions } from "../../actions-postes";
import { careDirectoryOptions, carePromoOptions } from "../../actions-prise-en-charge-logistique";
import type { CongressDetail } from "../../infra/requetes/congres";
import { peutSupprimerUneDemandeAdPro } from "../../infra/requetes/suppression";
import { adProBudgetOptions, contexteMaterielStock, contextePostes, loadAdProItems } from "../../infra/requetes/postes";
import { categoriesQuiConviennentALaDemande } from "../../infra/categorie-budgetaire-serveur";
import { droitsSurLesPostes } from "../../infra/postes/commun";
import { getCareDossier } from "../../infra/requetes/prise-en-charge";
import { vueAchatsPec } from "../../infra/requetes/achats-pec";
import { adProEditValues } from "../../infra/requetes/edition";
import { envoiAuxFinances } from "../../infra/prise-en-charge/realisation";
import { faitsDuDossierDetaille } from "../../infra/prise-en-charge/dossier-detaille";
import { lireLaFichePec, personnesDeLaPriseEnCharge } from "../../infra/requetes/fiche-pec";
import { attachHint, canAttachToAdPro } from "../../domaine/attachments";
import { canEditAdProRequest, isAdProDecided } from "../../domaine/edition";
import { barreDesEtapes, postesTousRegles, type EntreeBarre } from "../../domaine/barre-etapes";
import { budgetDesPostesAccordes, noteBudgetDesPostes } from "../../domaine/budget-demande";
import { refusSuppressionDefinitive } from "../../domaine/suppression-definitive";
import { MODE_LIBELLE, peutMarquerRealisee, peutTeleverserBillet, resumeDesFiches } from "../../domaine/prise-en-charge/fiches";
import { careProgress, financeReadiness } from "../../domaine/prise-en-charge/regles";
import { dossierDetaille, refusRealisationPec, resumeDuDossierDetaille } from "../../domaine/prise-en-charge/dossier-detaille";
import { couvertureDesProfessionnels } from "../../domaine/prise-en-charge/couverture";
import { BlocHistorique } from "../bloc-historique";
import { DiscussionEnBulle } from "../discussion-en-bulle";
import { SupprimerDemandeAdPro } from "../supprimer-demande";
import { SupprimerDefinitivementDemandeAdPro } from "../supprimer-definitivement";
import { ThirdPartyInvolveButton } from "../third-party-involve";
import { AdProTransferButton } from "../transfer-button";
import { AdProEditButton } from "../edit-request-button";
import { MedecinsConcernesSection } from "../medecins-concernes";
import { AdProItemsPanel } from "../items-panel";
import { BoutonVersAncre } from "../lien-vers-poste";
import { BarreEtapes, CarteAVous, CarteLaDemande, CartePostes, PlusDInformations, SectionDeclaration, SectionPieces, ligneDeLaDemande, type GesteAVous } from "../fiche";
import { droitsDesPostes, gesteDeLaDeclaration, gesteDuCircuit, gestesDesPostes } from "../fiche-gestes";
import { BandeauArgent, Chiffre, Fait, Faits, SectionTracabilite } from "../carte-demande";
import { CarePanel } from "./care-panel";
import { BoutonLivret } from "./bouton-livret";
import { BoutonMarquerRealisee } from "./marquer-realisee";
import { Professionnels, type ProfessionnelVue } from "./professionnels";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA FICHE D'UNE PRISE EN CHARGE, NATIONALE OU INTERNATIONALE (Direction, 06/12/2026) — « revue, simplifiée, et qui
 * ressemble davantage aux prises en charge des sponsorings ».
 *
 *   1. l'en-tête et « ⋯ » ; 2. la barre (Demande · Validation · Postes · Déclaration), le circuit détaillé dans « Détails » ;
 *   3. « À vous » ; 4. « La demande » — type, lieu, dates, professionnels, origine, et UN chiffre : le budget de la demande,
 *   somme des postes accordés ; 5. « Postes » — CE QUI est pris en charge, poste par nature (billetterie, hôtellerie,
 *   déplacement, repas, inscription au congrès, frais de visa, per diem…), chacun validé par la Direction Marketing ;
 *   6. le « Dossier détaillé (circuit d'avant) » d'une prise en charge déjà commencée dans la grille par professionnel ou le
 *   circuit d'achat — son écran d'avant, sans conversion ; 7. « Professionnels » — POUR QUI, ce que les postes couvrent pour
 *   chacun, et l'accord ou le refus de la Direction Marketing, personne par personne ; 8. la déclaration ; 9. « Plus
 *   d'informations » ; la discussion en bulle.
 *
 * Une seule fiche pour les deux périmètres : la page lit ce qui n'est pas du métier Ad & Pro (circuit, déclaration,
 * accompagnants, conversations, droit de modifier la fiche) et monte les composants qui portent SA nature (le panneau de la
 * déclaration, les pièces Legal, « Rouvrir ») ; la fiche lit et range le reste. Mêmes gestes, mêmes droits qu'avant.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Perimetre = "NATIONAL" | "INTERNATIONAL";
type VueDuCircuit = React.ComponentProps<typeof WorkflowPanel>["view"];

const NATURE = { NATIONAL: "CONGRESS_NATIONAL", INTERNATIONAL: "CONGRESS_INTERNATIONAL" } as const;
const CHEMIN = { NATIONAL: "/congress-national", INTERNATIONAL: "/congress-international" } as const;
const RETOUR = { NATIONAL: "Prises en charge Nationales", INTERNATIONAL: "Prises en charge Internationales" } as const;
const REFERENCE = { NATIONAL: "Prise en charge — événement national", INTERNATIONAL: "Prise en charge — congrès international" } as const;
const INITIATIVE: Record<string, string> = { DEMANDEUR: "Initiative du demandeur", MEDECIN: "Initiative du médecin" };
/** Une demande close pour de bon : plus de geste à proposer sur ses professionnels ni sur son dossier d'avant. */
const CLOSE = ["COMPLETED", "REJECTED", "CANCELLED"];

/** L'étape de déclaration telle que la fiche la lit (`etapeDeclaration`). */
interface EtapeDeLaDeclaration { titre: string; phrase: string; detail: string | null; etat: "done" | "current" | "todo"; aVous: boolean }

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;

export async function FichePriseEnCharge(p: {
  scope: Perimetre;
  /** La personne qui regarde — telle que la page l'a lue (rôles, accès, « Vue exacte »). */
  user: CurrentUser;
  detail: CongressDetail;
  /** Le circuit de la demande (`getWorkflowForEntity`) et tel que la barre le lit (`circuitPourLaBarre`). */
  workflow: VueDuCircuit | null;
  circuitDeLaBarre: EntreeBarre["circuit"];
  /** La déclaration (information scientifique) et son panneau, monté par la page pour SA nature. */
  declaration: EtapeDeLaDeclaration | null;
  panneauDeclaration: React.ReactNode;
  /** Accompagnants et délégués (`getEntityMissions`). */
  missions: React.ComponentProps<typeof MissionAssignmentsCard>["assignments"];
  /** La personne qui regarde peut MODIFIER la fiche (`canAccessEntity` … « UPDATE ») : missions, ajout d'un professionnel. */
  peutModifier: boolean;
  /** Les échanges avec les personnes impliquées — la bulle de discussion les porte. */
  conversations: React.ReactNode;
  /** Les pièces générales : la nature et les catégories du dépôt (`categoriesDuDepotDeLaDemande`). */
  piecesJointes: { entityType: (typeof NATURE)[Perimetre]; categories: string[] };
  /** Les pièces Legal rattachées à la demande, hors postes (`PiecesLegalDeLaDemande`). */
  piecesLegal: React.ReactNode;
  /** « Rouvrir la demande » (`RouvrirLaDemande`) quand la personne qui regarde rouvre la prise en charge réalisée. */
  reouverture: React.ReactNode;
  /** L'éditeur en ligne est configuré (OnlyOffice). */
  onlyoffice: boolean;
}) {
  const { scope, user, detail, workflow, declaration, panneauDeclaration } = p;
  const nature = NATURE[scope];
  const chemin = `${CHEMIN[scope]}/${detail.id}`;
  const roles = [user.role, user.secondaryRole].filter((r): r is NonNullable<typeof r> => Boolean(r));

  // ── LES DROITS — ceux des pages d'avant, inchangés. ──
  // Impliquer une tierce personne : les acteurs du circuit (National Sales, référent Direction Marketing, Direction).
  const canInvolveThirdParty = hasGlobalView(user) || hasRole(user, "NATIONAL_SALES") || detail.productManagerId === user.id;
  // QUI PEUT DÉCIDER DU DOSSIER PEUT Y JOINDRE SA FACTURE — la règle commune des fiches Ad & Pro (`attachments.ts`).
  const attacheur = {
    id: user.id, canUploadModule: userCan(user, nature, "UPLOAD"), canUpdateModule: userCan(user, nature, "UPDATE"),
    canValidateModule: userCan(user, nature, "VALIDATE"), hasGlobalView: hasGlobalView(user),
  };
  const dossierAdPro = { requesterId: detail.requesterId, productManagerId: detail.productManagerId };
  const canUpload = canAttachToAdPro(attacheur, dossierAdPro);
  const canDelete = userCan(user, nature, "DELETE") || hasGlobalView(user);
  // Trancher (accepter un professionnel, un devis d'avant) : la règle de `decideCareBeneficiary`.
  const canDecide = hasGlobalView(user) || userCan(user, nature, "VALIDATE");
  // Décrire les professionnels : la règle de `addCareBeneficiary` / `removeCareBeneficiary` (`canEdit`).
  const canEditListe = userCan(user, nature, "CREATE") || userCan(user, nature, "UPDATE") || hasGlobalView(user);
  const canEditCare = userCan(user, nature, "CREATE") || userCan(user, nature, "UPDATE") || canDecide;
  // LES POSTES SE LISENT SUR LA RÈGLE DES ACTIONS (recette 03/12/2026) — décrire, arbitrer : `droitsSurLesPostes`.
  const surLesPostes = droitsSurLesPostes(user, { parent: nature, requesterId: detail.requesterId ?? null });

  const [fiche, items, promoOptions, budgetOptions, contexte, care, directory, envoi, faits] = await Promise.all([
    lireLaFichePec(scope, detail.id, detail.requesterId),
    loadAdProItems(nature, detail.id),
    promoMaterialOptions(),
    adProBudgetOptions(user),
    contextePostes(user, nature, detail.id),
    getCareDossier(scope, detail.id),
    careDirectoryOptions(),
    envoiAuxFinances(scope, detail.id),
    faitsDuDossierDetaille(scope, detail.id),
  ]);
  // LE DOSSIER DÉTAILLÉ (circuit d'avant) : une prise en charge déjà commencée dans la grille ou le circuit d'achat le garde.
  const dossierActif = dossierDetaille(faits);
  const [budgetPostes, materielStock, personnes, achats, carePromo, peutSupprimer] = await Promise.all([
    // LES POSTES ne se voient proposer que les catégories que la règle accepte pour CETTE prise en charge (recette 01/12/2026).
    categoriesQuiConviennentALaDemande(budgetOptions, nature, detail.id),
    // LE MAGASIN où un poste « Matériel du stock » pioche, et qui confirme après l'événement (§118.167).
    contexteMaterielStock(user, nature, detail.id, surLesPostes.canAllocate),
    personnesDeLaPriseEnCharge(scope, detail.id, items.map((i) => i.id)),
    dossierActif ? vueAchatsPec(user, scope, detail.id) : Promise.resolve(null),
    dossierActif ? carePromoOptions() : Promise.resolve([]),
    peutSupprimerUneDemandeAdPro(user, nature, detail.id),
  ]);

  const requestStatus = fiche.demande?.requestStatus ?? detail.requestStatus;
  const enveloppe = fiche.demande?.enveloppe ?? null;
  const realisee = requestStatus === "COMPLETED";
  const postesDecides = requestStatus === "APPROVED" || realisee;
  const peutTeleverser = peutTeleverserBillet({ id: user.id, roles, vueGlobale: hasGlobalView(user) }, { requesterId: detail.requesterId });
  const peutMarquer = peutMarquerRealisee({ id: user.id, roles }, { requesterId: detail.requesterId });

  // Corriger la demande : le demandeur tant qu'elle n'est pas tranchée, la Direction toujours.
  const requestDecided = isAdProDecided(nature, detail.requestStatus);
  const canEditRequest = canEditAdProRequest(
    { id: user.id, hasGlobalView: hasGlobalView(user), canManage: userCan(user, nature, "VALIDATE") },
    { requesterId: detail.requesterId, decided: requestDecided },
  );
  const editValues = canEditRequest ? await adProEditValues(nature, detail.id) : null;

  // ── LES POSTES ET LA BARRE (cadre commun des fiches, 24/11/2026) ──
  const droitsPostes = droitsDesPostes(user, { surLesPostes, decided: postesDecides, contexte });
  const postes = gestesDesPostes(items, droitsPostes);
  const barre = barreDesEtapes({
    nature,
    circuit: p.circuitDeLaBarre,
    deposee: { detail: formatDate(detail.createdAt, { day: "numeric", month: "short" }) },
    postes: {
      ouverts: postesDecides && !realisee,
      // FAITE quand plus rien n'attend : réalisée, ou chaque poste réglé — payé ou refusé (comme l'événement).
      termines: realisee || (postesDecides && !postes.posteAVous && postesTousRegles(items)),
      aVous: postes.posteAVous, n: items.length,
    },
    validationFinale: null,
    declaration: declaration ? { etat: declaration.etat, detail: declaration.detail, aVous: declaration.aVous } : null,
  });

  // ── LES PROFESSIONNELS : pour qui, ce que les postes couvrent pour chacun, l'accord de la Direction Marketing ──
  const couverture = couvertureDesProfessionnels(
    care.beneficiaries.map((b) => ({
      id: b.id, nom: b.name, personneId: personnes.professionnel.get(b.id) ?? null,
      prestations: dossierActif ? b.cells.filter((c) => c.kind === "SERVICE").map((c) => ({ serviceKind: c.serviceKind, label: c.label, status: c.status })) : undefined,
    })),
    items.map((i) => ({ kind: i.kind, label: i.label, notes: i.notes, status: i.status, personnes: personnes.fiches.get(i.id) ?? [] })),
  );
  const professionnels: ProfessionnelVue[] = care.beneficiaries.map((b) => ({
    id: b.id, nom: b.name, sousTitre: b.subtitle || null, annuaire: b.fromDirectory, statut: b.status, noteDecision: b.decisionNote,
    puces: couverture.parProfessionnel[b.id] ?? [],
    retirable: b.status !== "APPROVED" && !b.cells.some((c) => c.expenseOrderId || (c.lignesBc?.length ?? 0) > 0),
  }));
  const proposes = professionnels.filter((x) => x.statut === "PROPOSED");
  const ouverte = !CLOSE.includes(requestStatus);

  // ── « À VOUS » : le circuit, les postes, les professionnels à décider, le dossier d'avant, « réalisée », la déclaration ──
  const gesteDesProfessionnels: GesteAVous | null = canDecide && ouverte && !dossierActif && proposes.length > 0 ? {
    cle: "professionnels", titre: `accepter ou refuser ${pluriel(proposes.length, "professionnel")} proposé${proposes.length > 1 ? "s" : ""}`,
    phrase: proposes.map((x) => x.nom).join(", "),
    contenu: <BoutonVersAncre ancre="professionnels">Voir les professionnels</BoutonVersAncre>,
  } : null;

  const readiness = financeReadiness(
    care.beneficiaries.map((b) => ({ status: b.status, name: b.name, progress: careProgress(b.cells) })),
    care.quotes.map((q) => ({ id: q.id, status: q.status, amountDzd: q.amountDzd, cellIds: q.cellIds })),
  );
  const devisEnAttente = care.quotes.filter((q) => q.status === "PENDING").length;
  const aFaireDansLeDossier = !dossierActif || !ouverte ? null
    : achats?.circuit && achats.peut.piloter && achats.aValider.ids.length > 0 ? `${pluriel(achats.aValider.ids.length, "professionnel")} chiffré${achats.aValider.ids.length > 1 ? "s" : ""} à valider.`
      : achats?.circuit && achats.peut.piloter && achats.prochainBc.postes > 0 ? `${pluriel(achats.prochainBc.postes, "poste")} validé${achats.prochainBc.postes > 1 ? "s" : ""} à mettre dans un BC — « Lancer les achats ».`
        : canDecide && devisEnAttente > 0 ? `${devisEnAttente} devis attend${devisEnAttente > 1 ? "ent" : ""} votre décision.`
          : canDecide && !envoi && readiness.ready ? "Le dossier est complet : transmettez-le aux Finances."
            : envoi && peutMarquer && requestStatus === "APPROVED" ? "Le dossier est parti aux Finances : une fois l'événement passé, marquez la prise en charge réalisée."
              : canDecide ? "Cette prise en charge a commencé avant les postes par nature : elle se termine dans son dossier détaillé, sous les postes."
                : null;
  const gesteDuDossier: GesteAVous | null = aFaireDansLeDossier ? {
    cle: "dossier-detaille", titre: "terminer le dossier détaillé (circuit d'avant)", phrase: aFaireDansLeDossier,
    contenu: <BoutonVersAncre ancre="dossier-detaille">Ouvrir le dossier détaillé</BoutonVersAncre>,
  } : null;

  // « MARQUER RÉALISÉE » EN POSTES : chaque poste réglé (`refusRealisationPec`, la règle de l'action) ; le dossier d'avant garde
  // le sien, dans son panneau.
  const gesteRealisee: GesteAVous | null = !dossierActif && requestStatus === "APPROVED" && peutMarquer
    && refusRealisationPec({ envoyeeAuxFinances: Boolean(envoi), dossierDetaille: false, postes: items }) === null ? {
      cle: "realisee", titre: "marquer la prise en charge réalisée",
      phrase: envoi
        ? "Le dossier est parti aux Finances : une fois l'événement passé, la prise en charge se clôt."
        : "Tous les postes sont réglés (payés ou refusés) : une fois l'événement passé, la prise en charge se clôt.",
      contenu: <BoutonMarquerRealisee scope={scope} requestId={detail.id} />,
    } : null;

  const aVous = [
    gesteDuCircuit(nature, detail.id, workflow),
    ...postes.gestes,
    gesteDesProfessionnels,
    gesteDuDossier,
    gesteRealisee,
    gesteDeLaDeclaration(declaration, panneauDeclaration),
  ].filter((g): g is GesteAVous => g !== null);

  // ── « LA DEMANDE » : les faits, et UN chiffre — le budget, somme des postes accordés (Direction, 06/12/2026) ──
  const budget = budgetDesPostesAccordes(items);
  const suiviSimple = contexte.suiviSimple;
  const taux = care.reglages.taux;
  const dates = detail.date
    ? `${formatDate(detail.date)}${detail.endDate && detail.endDate.slice(0, 10) !== detail.date.slice(0, 10) ? ` → ${formatDate(detail.endDate)}` : ""}`
    : null;
  const lieu = scope === "INTERNATIONAL" ? [detail.ville, detail.pays].filter(Boolean).join(", ") : detail.location;
  const acceptes = professionnels.filter((x) => x.statut === "APPROVED").length;
  const origine = detail.initiative
    ? [INITIATIVE[detail.initiative] ?? detail.initiative, ...(detail.medecinsOrigine.length ? [detail.medecinsOrigine.join(", ")] : [])].join(" — ")
    : null;
  const fiches = dossierActif ? resumeDesFiches(scope, care.beneficiaries, care.quotes, care.groupPostes) : null;
  const notes = ([
    ["Analyse de la Direction Marketing", detail.productManagerNotes],
    ["Note de la validation préliminaire", detail.preliminaryNote],
    ["Note de la décision", detail.finalNote],
    ["Motif du refus", detail.rejectionReason],
  ] as const).filter(([, texte]) => Boolean(texte));

  return (
    <div className="space-y-5">
      <BackLink href={CHEMIN[scope]}>
        <ArrowLeft className="h-4 w-4" /> {RETOUR[scope]}
      </BackLink>
      {/* L'EN-TÊTE COMMUN DES FICHES AD & PRO : une ligne grise, UN badge d'état, et les gestes secondaires dans « ⋯ ». Le livret
          (fiches voyageur d'avant) ne s'y propose que pour un dossier détaillé : une prise en charge en postes n'en a pas. */}
      <PageHeader
        title={detail.name}
        description={ligneDeLaDemande({ reference: REFERENCE[scope], par: detail.requester || null, role: fiche.roleDemandeur ? ROLE_LABELS[fiche.roleDemandeur] ?? null : null, le: detail.createdAt })}
      >
        <StatusBadge map={CONGRESS_REQUEST_STATUS} value={detail.requestStatus} />
        <MenuDossier>
          {dossierActif && peutTeleverser && <BoutonLivret scope={scope} requestId={detail.id} libelle="Livret général" />}
          {canEditRequest && editValues && <AdProEditButton kind={nature} id={detail.id} decided={requestDecided} values={editValues} />}
          {canInvolveThirdParty && <ThirdPartyInvolveButton type={detail.type} id={detail.id} people={fiche.personnes} />}
          {hasGlobalView(user) && <AdProTransferButton from={nature} sourceId={detail.id} title={detail.name} />}
          {workflow?.peutRetirer && <WithdrawForm entityType={nature} entityId={detail.id} dansUnMenu />}
          <SupprimerDemandeAdPro kind={nature} id={detail.id} name={detail.name} enabled={peutSupprimer} />
          <SupprimerDefinitivementDemandeAdPro kind={nature} id={detail.id} enabled={!refusSuppressionDefinitive(user)} />
        </MenuDossier>
      </PageHeader>
      <BlocHistorique user={user} type={nature} id={detail.id} />
      {/* LE CIRCUIT DÉTAILLÉ, DANS LA BARRE (Direction, 06/12/2026) : « Détails du circuit » le déplie sous les étapes — la
          frise complète et la phrase de statut, sans les gestes (ils sont dans « À vous »). */}
      <BarreEtapes
        etapes={barre}
        details={(
          <div className="space-y-4">
            {workflow
              ? <WorkflowPanel entityType={nature} entityId={detail.id} view={workflow} partie="frise" />
              : <p className="text-sm text-muted-foreground">Circuit indisponible.</p>}
          </div>
        )}
      />
      <CarteAVous gestes={aVous} />
      {p.reouverture}

      <CarteLaDemande
        faits={[
          { label: "Type", valeur: detail.eventType ? NATIONAL_EVENT_TYPE[detail.eventType] ?? detail.eventType : null },
          { label: "Lieu", valeur: lieu || null },
          { label: "Dates de l'événement", valeur: dates },
          { label: "Professionnels", valeur: professionnels.length ? `${professionnels.length} · ${pluriel(acceptes, "accepté")}` : "aucun pour l'instant" },
          ...(origine ? [{ label: "Origine", valeur: origine }] : []),
        ]}
      >
        {/* LE BUDGET, SEUL (Direction, 06/12/2026) : la SOMME DES POSTES ACCORDÉS. L'enveloppe d'un accord à montant global
            d'avant les postes ne s'affiche que si elle a été posée. Le délégué médical suit sans les montants (15/11/2026). */}
        {!suiviSimple && (
          <BandeauArgent>
            <Chiffre label="Budget de la demande" valeur={formatCurrency(budget.total)} note={noteBudgetDesPostes(budget.postes)} />
            {enveloppe != null && <Chiffre label="Enveloppe accordée" valeur={formatCurrency(enveloppe)} note="accord d'avant les postes" />}
          </BandeauArgent>
        )}
        {!suiviSimple && taux != null && (
          <p className="text-xs text-muted-foreground">Montants en DZD — taux figé de la demande : 1 USD = {taux} DZD.</p>
        )}
      </CarteLaDemande>

      {/* LES POSTES — CE QUI est pris en charge, un poste par nature, chacun validé par la Direction Marketing. */}
      <CartePostes>
        <AdProItemsPanel
          parent={nature}
          parentId={detail.id}
          items={items}
          amountGranted={enveloppe}
          decided={postesDecides}
          canEdit={droitsPostes.canEdit}
          canAllocate={droitsPostes.canAllocate}
          promoOptions={promoOptions}
          plan={fiche.demande?.plan}
          budgetOptions={budgetPostes}
          materiel={materielStock}
          canIssueOrder={droitsPostes.canIssueOrder}
          canViserBC={droitsPostes.canViserBC}
          contexte={contexte}
          resume={false}
          tableau
        />
      </CartePostes>

      {/* LE DOSSIER DÉTAILLÉ (circuit d'avant) — une prise en charge commencée dans la grille par professionnel ou le circuit
          d'achat par BC numérotés s'y termine, sur son écran d'avant : fiches voyageur, devis, BC, Finances, « réalisée ». */}
      {dossierActif && (
        <section id="dossier-detaille" aria-labelledby="dossier-detaille-titre" className="scroll-mt-20 space-y-3 rounded-[var(--radius)] border border-border bg-card px-4 py-4 shadow-sm sm:px-5">
          <div>
            <h2 id="dossier-detaille-titre" className="text-base font-semibold">Dossier détaillé (circuit d&apos;avant)</h2>
            <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              Cette prise en charge a commencé avant les postes par nature ({resumeDuDossierDetaille(faits)}) : elle se termine ici, sur son écran d&apos;avant.
              {fiches && fiches.estimations.total > 0 ? ` Estimé des fiches : ${formatCurrency(fiches.estimations.total)}.` : ""}
            </p>
          </div>
          <CarePanel
            scope={scope}
            requestId={detail.id}
            beneficiaries={care.beneficiaries}
            quotes={care.quotes}
            groupPostes={care.groupPostes}
            reglages={care.reglages}
            envois={care.envois}
            enveloppe={enveloppe}
            directory={directory}
            promoOptions={carePromo}
            eventApproved={postesDecides}
            canEdit={canEditCare}
            canDecide={canDecide}
            peutTeleverser={peutTeleverser}
            budgetOptions={budgetOptions}
            realisation={{ envoyee: Boolean(envoi), envoyeeLe: envoi ? envoi.toISOString() : null, realisee, peutMarquer }}
            achats={achats?.circuit ? { vue: achats, peutAjouter: canEditCare } : undefined}
          />
        </section>
      )}

      {/* LES PROFESSIONNELS — POUR QUI : ce que les postes couvrent pour chacun, et l'accord de la Direction Marketing. */}
      <section id="professionnels" aria-labelledby="pec-professionnels" className="scroll-mt-20 rounded-[var(--radius)] border border-border bg-card px-4 py-4 shadow-sm sm:px-5">
        <Professionnels
          scope={scope} requestId={detail.id} professionnels={professionnels} groupe={couverture.groupe} horsListe={couverture.horsListe}
          directory={directory} peutAjouter={canEditListe && p.peutModifier} peutRetirer={canEditListe} peutDecider={canDecide}
        />
      </section>

      {/* LA DÉCLARATION (information scientifique) — seulement à SON étape ; avant, la barre la montre grisée. */}
      <SectionDeclaration etape={declaration}>{panneauDeclaration}</SectionDeclaration>

      {/* PLUS D'INFORMATIONS, REPLIÉ : détails, médecins concernés, pièces, accompagnants ; la traçabilité au Super Admin seul. */}
      <PlusDInformations>
        <SectionRepliable titre="Détails de la demande" resume={[detail.requester, detail.productManager].filter(Boolean).join(" · ")}>
          <div className="space-y-3">
            <Faits>
              <Fait label="Demandeur" valeur={detail.requester} />
              <Fait label="Référent Direction Marketing" valeur={detail.productManager} />
              {detail.finalBy && <Fait label="Validée par" valeur={[detail.finalBy, detail.finalAt ? `le ${formatDate(detail.finalAt)}` : null].filter(Boolean).join(", ")} />}
              {taux != null && <Fait label="Taux figé" valeur={`1 USD = ${taux} DZD`} />}
              {dossierActif && <Fait label="Mode (dossier détaillé)" valeur={MODE_LIBELLE[care.reglages.mode]} />}
            </Faits>
            {notes.map(([titre, texte]) => (
              <p key={titre} className="max-w-prose whitespace-pre-line text-sm [overflow-wrap:anywhere]"><span className="font-medium">{titre} : </span>{texte}</p>
            ))}
          </div>
        </SectionRepliable>
        {/* LES MÉDECINS CONCERNÉS (Direction, 08/10) — choisis dans l'annuaire : le lien que lisent le cockpit marketing et la fiche du praticien. */}
        <MedecinsConcernesSection user={user} entityType={nature} entityId={detail.id} />
        <SectionPieces
          pieces={{
            entityType: p.piecesJointes.entityType, entityId: detail.id, documents: fiche.documents,
            peutDeposer: canUpload, motif: canUpload ? null : (attachHint(attacheur, dossierAdPro) ?? null),
            categories: p.piecesJointes.categories,
            canDelete, canRename: canUpload, canEdit: p.onlyoffice && canUpload,
            path: chemin,
          }}
        >
          {p.piecesLegal}
        </SectionPieces>
        <SectionRepliable titre="Accompagnants et délégués" compte={p.missions.length} sansCadre>
          <MissionAssignmentsCard
            entityType={nature} entityId={detail.id} assignments={p.missions} users={fiche.personnes}
            canManage={p.peutModifier} currentUserId={user.id} path={chemin}
          />
        </SectionRepliable>
        {/* « TRAÇABILITÉ ET HISTORIQUE » : le Super Admin SEUL la voit (Direction, 06/12/2026). */}
        {user.role === "SUPER_ADMIN" && (
          <SectionTracabilite
            creeeLe={formatDateTime(detail.createdAt)}
            modifieeLe={formatDateTime(fiche.demande?.modifieeLe ?? detail.createdAt)}
            historique={workflow && workflow.events.length > 0 ? <HistoriqueDuCircuit events={workflow.events} /> : null}
          />
        )}
      </PlusDInformations>
      {/* LA DISCUSSION EN BULLE FLOTTANTE (Direction, 06/12/2026) : le fil de la demande et les échanges avec les personnes
          impliquées, dans la bulle en bas à droite. */}
      <DiscussionEnBulle entityType={nature} entityId={detail.id} user={user} autres={p.conversations} />
    </div>
  );
}
