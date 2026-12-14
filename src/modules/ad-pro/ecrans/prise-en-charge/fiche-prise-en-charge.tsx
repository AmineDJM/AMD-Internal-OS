import * as React from "react";
import { ArrowLeft } from "lucide-react";
import { userCan, hasGlobalView, hasRole } from "@/lib/rbac";
import type { CurrentUser } from "@/lib/session";
import { NATIONAL_EVENT_TYPE, CONGRESS_REQUEST_STATUS, ROLE_LABELS } from "@/lib/labels";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils";
import { lienLigneCentreAdPro } from "@/lib/chemins/ad-pro";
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
import { pageAchat, vueAchatsPec } from "../../infra/requetes/achats-pec";
import { adProEditValues } from "../../infra/requetes/edition";
import { envoiAuxFinances } from "../../infra/prise-en-charge/realisation";
import { faitsDuDossierDetaille } from "../../infra/prise-en-charge/dossier-detaille";
import { lireLaFichePec, personnesDeLaPriseEnCharge } from "../../infra/requetes/fiche-pec";
import { chargerTableauPec } from "../../infra/requetes/tableau-pec";
import { attachHint, canAttachToAdPro } from "../../domaine/attachments";
import { canEditAdProRequest, isAdProDecided } from "../../domaine/edition";
import { barreDesEtapes, postesTousRegles, type EntreeBarre } from "../../domaine/barre-etapes";
import { budgetDesPostesAccordes, noteBudgetDesPostes } from "../../domaine/budget-demande";
import { refusSuppressionDefinitive } from "../../domaine/suppression-definitive";
import { MODE_LIBELLE, peutMarquerRealisee, peutTeleverserBillet, resumeDesFiches } from "../../domaine/prise-en-charge/fiches";
import { careProgress, financeReadiness } from "../../domaine/prise-en-charge/regles";
import { casesARegler, dossierDetaille, refusRealisationDuTableau, refusRealisationPec, resumeDuDossierDetaille } from "../../domaine/prise-en-charge/dossier-detaille";
import { couvertureDesProfessionnels } from "../../domaine/prise-en-charge/couverture";
import { etapesDuTableau, laSuite, phraseDeLaSuite } from "../../domaine/prise-en-charge/prochaine-etape";
import { BlocHistorique } from "../bloc-historique";
import { DiscussionEnBulle } from "../discussion-en-bulle";
import { SupprimerDemandeAdPro } from "../supprimer-demande";
import { SupprimerDefinitivementDemandeAdPro } from "../supprimer-definitivement";
import { ThirdPartyInvolveButton } from "../third-party-involve";
import { AdProTransferButton } from "../transfer-button";
import { AdProEditButton } from "../edit-request-button";
import { AdProItemsPanel } from "../items-panel";
import { BoutonVersAncre } from "../lien-vers-poste";
import { BarreEtapes, CarteAVous, CartePostes, FaitsDeLaDemande, PlusDInformations, SectionDeclaration, SectionPieces, ligneDeLaDemande, type GesteAVous } from "../fiche";
import { droitsDesPostes, gesteDeLaDeclaration, gesteDuCircuit, gestesDesPostes } from "../fiche-gestes";
import { BandeauArgent, Chiffre, SectionTracabilite } from "../carte-demande";
import { CarePanel } from "./care-panel";
import { BoutonLivret } from "./bouton-livret";
import { BoutonMarquerRealisee } from "./marquer-realisee";
import { Professionnels, type ProfessionnelVue } from "./professionnels";
import { TableauPriseEnCharge } from "./tableau/tableau-pec";
import { BonsDeCommandePec } from "./achats-tableau";
import { BoutonAchatBc, type AchatOuvert } from "./achat-en-panneau";
import { OuvrirSurAncre } from "./tableau/ouvrir-sur-ancre";
import { BoutonInformationEvenement } from "./information-evenement";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA FICHE D'UNE PRISE EN CHARGE, NATIONALE OU INTERNATIONALE (Direction, 06/12/2026) — « revue, simplifiée, et qui
 * ressemble davantage aux prises en charge des sponsorings ».
 *
 *   1. l'en-tête et « ⋯ » ; 2. la barre (Demande · Validation · Postes · Déclaration), le circuit détaillé dans « Détails » ;
 *   3. « À vous » ; 4. pour une prise en charge « Historique 2026 », son bloc (`BlocHistorique`, 07/12/2026). « La demande »
 *   — type, lieu, dates, professionnels, origine, et UN chiffre : le budget de la demande, somme des postes accordés — n'est
 *   plus dans le corps de la fiche : « ⋯ » › « Information sur l'événement » l'ouvre dans un panneau (Direction, 13/12/2026) ;
 *   5. « Postes » — CE QUI est pris en charge, poste par nature (billetterie, hôtellerie,
 *   déplacement, repas, inscription au congrès, frais de visa, per diem…), chacun validé par la Direction Marketing ;
 *   6. le « Dossier détaillé (circuit d'avant) » d'une prise en charge déjà commencée dans la grille par professionnel ou le
 *   circuit d'achat — son écran d'avant, sans conversion ; 7. « Professionnels » — POUR QUI, ce que les postes couvrent pour
 *   chacun, et l'accord ou le refus de la Direction Marketing, personne par personne ; 8. la déclaration ; 9. « Plus
 *   d'informations » ; la discussion en bulle.
 *
 * LE TABLEAU (Direction, 07/12/2026) : quand la lecture du tableau répond (`chargerTableauPec`), la carte « Prise en charge
 * des professionnels » (`tableau/tableau-pec.tsx` — une ligne par professionnel, une colonne par nature) prend, sous « À
 * vous », la place des postes, du dossier détaillé et de « Professionnels ». Les postes d'avant le tableau restent
 * lisibles et opérables dans « Plus d'informations » (« Postes d'avant le tableau »), où mènent leurs liens. Quand elle
 * ne répond pas (`null`), la fiche est celle d'avant, à l'identique.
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

  const [fiche, items, promoOptions, budgetOptions, contexte, care, directory, envoi, faits, tableau] = await Promise.all([
    lireLaFichePec(scope, detail.id, detail.requesterId),
    loadAdProItems(nature, detail.id),
    promoMaterialOptions(),
    adProBudgetOptions(user),
    contextePostes(user, nature, detail.id),
    getCareDossier(scope, detail.id),
    careDirectoryOptions(),
    envoiAuxFinances(scope, detail.id),
    faitsDuDossierDetaille(scope, detail.id),
    // LE TABLEAU (07/12/2026) : null tant que la lecture ne répond pas — la fiche reste alors celle d'avant. Avec le menu de
    // son budget, pour la Direction qui le choisit (08/12/2026).
    chargerTableauPec(user, nature, detail.id, { optionsBudget: true }),
  ]);
  // LE DOSSIER DÉTAILLÉ (circuit d'avant) : une prise en charge déjà commencée dans la grille ou le circuit d'achat le garde.
  const dossierActif = dossierDetaille(faits);
  // LES CASES DU TABLEAU, telles que « Marquer réalisée » les juge (Direction, 14/12/2026) : chacune payée ou refusée.
  const casesDuTableau = tableau ? casesARegler(tableau) : null;
  const [budgetPostes, materielStock, personnes, achats, carePromo, peutSupprimer] = await Promise.all([
    // LES POSTES ne se voient proposer que les catégories que la règle accepte pour CETTE prise en charge (recette 01/12/2026) —
    // les devis et « Lancer les achats » du dossier détaillé aussi (audit budget, 08/12/2026 : ils proposaient toute la famille).
    categoriesQuiConviennentALaDemande(budgetOptions, nature, detail.id),
    // LE MAGASIN où un poste « Matériel du stock » pioche, et qui confirme après l'événement (§118.167).
    contexteMaterielStock(user, nature, detail.id, surLesPostes.canAllocate),
    personnesDeLaPriseEnCharge(scope, detail.id, items.map((i) => i.id)),
    // Le tableau aussi lit le circuit d'achat : ses BC (signature de la Direction Marketing, achats, paiement) s'affichent sous lui.
    dossierActif || tableau ? vueAchatsPec(user, scope, detail.id) : Promise.resolve(null),
    dossierActif ? carePromoOptions() : Promise.resolve([]),
    peutSupprimerUneDemandeAdPro(user, nature, detail.id),
  ]);

  // L'ACHAT DES BC EN PANNEAU (13/12/2026) : pour qui achète — la garde de la page d'achat (`tientLesMontantsDe` : la Direction
  // Marketing, l'assistante sollicitée) —, chaque BC signé par les Finances s'ouvre sur la fiche, de sa ligne ou de la fenêtre
  // d'une case : acheter, déposer, joindre la facture finale de l'agence, demander le paiement.
  const achatsOuverts: AchatOuvert[] = tableau && achats?.peut.montants
    ? (await Promise.all(achats.bcs.filter((b) => b.etape === "ACHAT" || b.etape === "PAIEMENT").map(async (b) => {
      const vue = await pageAchat(scope, detail.id, b.numero);
      return vue ? { vue, lien: b.lienAchat } : null;
    }))).filter((a): a is AchatOuvert => a !== null)
    : [];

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
  // LA PORTE DU DG, AVEC LE TABLEAU : sa carte n'est pas sur la fiche — « À vous » mène à la ligne du centre où il statue.
  const postes = gestesDesPostes(items, droitsPostes, tableau ? lienLigneCentreAdPro(detail.id) : null);
  const barre = barreDesEtapes({
    nature,
    circuit: p.circuitDeLaBarre,
    deposee: { detail: formatDate(detail.createdAt, { day: "numeric", month: "short" }) },
    postes: {
      ouverts: postesDecides && !realisee,
      // FAITE quand plus rien n'attend : réalisée, ou chaque poste réglé — payé ou refusé (comme l'événement). Avec le tableau,
      // la règle de « Marquer réalisée » : chaque case payée ou refusée, chaque poste d'avant le tableau réglé — et elle les compte.
      termines: realisee || (postesDecides && !postes.posteAVous
        && (casesDuTableau ? refusRealisationDuTableau(casesDuTableau, items) === null : postesTousRegles(items))),
      aVous: postes.posteAVous, n: (casesDuTableau?.length ?? 0) + items.length,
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
  // Avec le tableau, les professionnels à décider sont ses lignes que la personne qui regarde peut accepter.
  const aDecider = tableau
    ? tableau.lignes.filter((l) => !l.estGroupe && l.statut === "PROPOSED" && l.peut.accepter).map((l) => l.nom)
    : canDecide && ouverte && !dossierActif ? proposes.map((x) => x.nom) : [];
  const gesteDesProfessionnels: GesteAVous | null = aDecider.length > 0 ? {
    cle: "professionnels", titre: `accepter ou refuser ${pluriel(aDecider.length, "professionnel")} proposé${aDecider.length > 1 ? "s" : ""}`,
    phrase: aDecider.join(", "),
    contenu: tableau
      ? <BoutonVersAncre ancre="tableau-pec">Voir le tableau</BoutonVersAncre>
      : <BoutonVersAncre ancre="professionnels">Voir les professionnels</BoutonVersAncre>,
  } : null;
  // LA DIRECTION VALIDE D'UN CLIC LES CASES COCHÉES (décision 1, 07/12/2026) — le geste vit dans l'en-tête du tableau.
  const gesteDesCases: GesteAVous | null = tableau && tableau.peut.validerCases && tableau.aValider > 0 ? {
    cle: "cases-a-valider", titre: `valider les cases cochées (${tableau.aValider})`,
    phrase: "Le montant se décide ensuite, en acceptant la pièce qui couvre la case.",
    contenu: <BoutonVersAncre ancre="tableau-pec">Voir les cases à valider</BoutonVersAncre>,
  } : null;

  // LA SUITE DU TABLEAU (Direction, 13/12/2026 : « rien ne m'indique la prochaine étape ») : les gestes de la personne qui
  // regarde, comptés (`prochaine-etape.ts`) — hors ceux qu'« À vous » dit déjà (professionnels à décider, cases à valider).
  const maSuite = tableau ? laSuite(etapesDuTableau(tableau).values(), tableau.regard).find((l) => l.aVous) : undefined;
  const elementsSuite = maSuite?.elements.filter((e) => e.geste !== "DECIDER_PRO" && e.geste !== "VALIDER_CASE") ?? [];
  const achete = elementsSuite.some((e) => e.geste === "ACHETER" || e.geste === "PAYER_BC");
  const gesteDeLaSuite: GesteAVous | null = elementsSuite.length > 0 ? {
    cle: "suite-du-tableau", titre: phraseDeLaSuite({ elements: elementsSuite }),
    phrase: "Chaque case dit, dans sa fenêtre, qui agit ensuite et quoi faire.",
    contenu: (
      <div className="flex flex-wrap items-center gap-2">
        {achete && achatsOuverts.map((a) => <BoutonAchatBc key={a.vue.bcId} achat={a} variant="primary" />)}
        {elementsSuite.some((e) => e.geste === "SIGNER_BC_DM") && <BoutonVersAncre ancre="circuit-achat">Voir le BC à signer</BoutonVersAncre>}
        <BoutonVersAncre ancre="tableau-pec">Voir le tableau</BoutonVersAncre>
      </div>
    ),
  } : null;

  const readiness = financeReadiness(
    care.beneficiaries.map((b) => ({ status: b.status, name: b.name, progress: careProgress(b.cells) })),
    care.quotes.map((q) => ({ id: q.id, status: q.status, amountDzd: q.amountDzd, cellIds: q.cellIds })),
  );
  const devisEnAttente = care.quotes.filter((q) => q.status === "PENDING").length;
  // Le dossier détaillé n'est plus monté quand le tableau répond : rien n'y renvoie.
  const aFaireDansLeDossier = tableau || !dossierActif || !ouverte ? null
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

  // « MARQUER RÉALISÉE » : la règle de l'action (`refusRealisationPec`). Avec le tableau, chaque case payée ou refusée et chaque
  // poste d'avant le tableau réglé — le geste vit ici, le panneau du dossier d'avant n'étant plus monté ; en postes, chaque poste
  // réglé ; sans tableau, le dossier d'avant garde le sien, dans son panneau.
  const gesteRealisee: GesteAVous | null = (tableau || !dossierActif) && requestStatus === "APPROVED" && peutMarquer
    && refusRealisationPec({ envoyeeAuxFinances: Boolean(envoi), dossierDetaille: dossierActif, postes: items, tableau: casesDuTableau }) === null ? {
      cle: "realisee", titre: "marquer la prise en charge réalisée",
      phrase: envoi
        ? "Le dossier est parti aux Finances : une fois l'événement passé, la prise en charge se clôt."
        : casesDuTableau?.length
          ? "Chaque case du tableau est payée ou refusée : une fois l'événement passé, la prise en charge se clôt."
          : "Tous les postes sont réglés (payés ou refusés) : une fois l'événement passé, la prise en charge se clôt.",
      contenu: <BoutonMarquerRealisee scope={scope} requestId={detail.id} />,
    } : null;

  const aVous = [
    gesteDuCircuit(nature, detail.id, workflow),
    ...postes.gestes,
    gesteDesProfessionnels,
    gesteDesCases,
    gesteDeLaSuite,
    gesteDuDossier,
    gesteRealisee,
    gesteDeLaDeclaration(declaration, panneauDeclaration),
  ].filter((g): g is GesteAVous => g !== null);

  // ── « LA DEMANDE » : les faits, et UN chiffre — le budget, somme des postes accordés (Direction, 06/12/2026) ──
  const budget = budgetDesPostesAccordes(items);
  const suiviSimple = contexte.suiviSimple;
  const dates = detail.date
    ? `${formatDate(detail.date)}${detail.endDate && detail.endDate.slice(0, 10) !== detail.date.slice(0, 10) ? ` → ${formatDate(detail.endDate)}` : ""}`
    : null;
  const lieu = scope === "INTERNATIONAL" ? [detail.ville, detail.pays].filter(Boolean).join(", ") : detail.location;
  const acceptes = professionnels.filter((x) => x.statut === "APPROVED").length;
  // Avec le tableau, ses lignes (sans « Pour le groupe ») disent qui est pris en charge.
  const lignesPros = tableau ? tableau.lignes.filter((l) => !l.estGroupe) : null;
  const nbPros = lignesPros ? lignesPros.length : professionnels.length;
  const nbAcceptes = lignesPros ? lignesPros.filter((l) => l.statut === "APPROVED").length : acceptes;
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

  // « INFORMATION SUR L'ÉVÉNEMENT » (Direction, 13/12/2026 : « La demande » quitte le corps de la fiche pour « ⋯ ») — les mêmes
  // faits, notes et chiffres qu'avant, aux mêmes conditions, dans le panneau qu'ouvre le premier geste du menu.
  const informationSurLEvenement = (
    <BoutonInformationEvenement evenement={detail.name}>
      <FaitsDeLaDemande
        etroit
        faits={[
          { label: "Type", valeur: detail.eventType ? NATIONAL_EVENT_TYPE[detail.eventType] ?? detail.eventType : null },
          { label: "Lieu", valeur: lieu || null },
          { label: "Dates de l'événement", valeur: dates },
          { label: "Professionnels", valeur: nbPros ? `${nbPros} · ${pluriel(nbAcceptes, "accepté")}` : "aucun pour l'instant" },
          ...(origine ? [{ label: "Origine", valeur: origine }] : []),
          // LES DÉTAILS DE LA DEMANDE, REMONTÉS DE « PLUS D'INFORMATIONS » (recette 07/12/2026) — les mêmes faits, aux mêmes conditions.
          { label: "Demandeur", valeur: detail.requester },
          { label: "Référent Direction Marketing", valeur: detail.productManager },
          ...(detail.finalBy ? [{ label: "Validée par", valeur: [detail.finalBy, detail.finalAt ? `le ${formatDate(detail.finalAt)}` : null].filter(Boolean).join(", ") }] : []),
          ...(dossierActif ? [{ label: "Mode (dossier détaillé)", valeur: MODE_LIBELLE[care.reglages.mode] }] : []),
        ]}
      />
      {notes.map(([titre, texte]) => (
        <p key={titre} className="max-w-prose whitespace-pre-line text-sm [overflow-wrap:anywhere]"><span className="font-medium">{titre} : </span>{texte}</p>
      ))}
      {/* LE BUDGET, SEUL (Direction, 06/12/2026) : la SOMME DES POSTES ACCORDÉS. L'enveloppe d'un accord à montant global
          d'avant les postes ne s'affiche que si elle a été posée. Le délégué médical suit sans les montants (15/11/2026). */}
      {/* AVEC LE TABLEAU, le budget est la somme de ses cases acceptées (`totaux`) — aucun chiffre en regard sans montants ;
          les postes d'avant le tableau gardent le leur, à côté. */}
      {tableau ? (
        tableau.totaux && !suiviSimple && (
          <BandeauArgent etroit>
            <Chiffre label="Budget de la demande" valeur={formatCurrency(tableau.totaux.total)} note="somme des cases acceptées du tableau" />
            {items.length > 0 && <Chiffre label="Postes d'avant le tableau" valeur={formatCurrency(budget.total)} note={noteBudgetDesPostes(budget.postes)} />}
            {enveloppe != null && <Chiffre label="Enveloppe accordée" valeur={formatCurrency(enveloppe)} note="accord d'avant les postes" />}
          </BandeauArgent>
        )
      ) : !suiviSimple && (
        <BandeauArgent etroit>
          <Chiffre label="Budget de la demande" valeur={formatCurrency(budget.total)} note={noteBudgetDesPostes(budget.postes)} />
          {enveloppe != null && <Chiffre label="Enveloppe accordée" valeur={formatCurrency(enveloppe)} note="accord d'avant les postes" />}
        </BandeauArgent>
      )}
    </BoutonInformationEvenement>
  );

  // LE PANNEAU DES POSTES — la carte « Postes » de la fiche d'avant ; avec le tableau, les postes d'avant, repliés dans « Plus
  // d'informations », où l'on n'en ajoute plus : la prise en charge se coche dans le tableau.
  const panneauDesPostes = (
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
      contexte={tableau
        ? { ...contexte, ajoutFerme: contexte.ajoutFerme ?? "Ce qui est pris en charge se coche désormais dans le tableau « Prise en charge des professionnels »." }
        : contexte}
      resume={false}
      tableau
    />
  );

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
          {informationSurLEvenement}
          {dossierActif && peutTeleverser && <BoutonLivret scope={scope} requestId={detail.id} libelle="Livret général" />}
          {canEditRequest && editValues && <AdProEditButton kind={nature} id={detail.id} decided={requestDecided} values={editValues} />}
          {canInvolveThirdParty && <ThirdPartyInvolveButton type={detail.type} id={detail.id} people={fiche.personnes} />}
          {hasGlobalView(user) && <AdProTransferButton from={nature} sourceId={detail.id} title={detail.name} />}
          {workflow?.peutRetirer && <WithdrawForm entityType={nature} entityId={detail.id} dansUnMenu />}
          <SupprimerDemandeAdPro kind={nature} id={detail.id} name={detail.name} enabled={peutSupprimer} />
          <SupprimerDefinitivementDemandeAdPro kind={nature} id={detail.id} enabled={!refusSuppressionDefinitive(user)} />
        </MenuDossier>
      </PageHeader>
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

      {/* UNE PRISE EN CHARGE « HISTORIQUE 2026 » (intégration des dépenses réelles) : son bloc SOUS « À vous » (« La demande »,
          au-dessus jusqu'au 13/12/2026, est dans « ⋯ »), plus en tête — la barre et le circuit d'abord, comme sur toute fiche
          (recette 07/12/2026). Rien pour une autre demande. */}
      <BlocHistorique user={user} type={nature} id={detail.id} />

      {/* LE TABLEAU (07/12/2026) — « Prise en charge des professionnels » : une ligne par professionnel, une colonne par
          nature. Il remplace les postes, le dossier détaillé et « Professionnels » ; sans lui, la fiche d'avant, à l'identique. */}
      {tableau ? (
        <>
          <TableauPriseEnCharge tableau={tableau} directory={directory} achats={achatsOuverts} />
          {/* LES BC NÉS DU TABLEAU (« Préparer le BC ») : la signature de la Direction Marketing, puis le circuit d'achat
              d'avant (visa, Finances, achats de l'assistante, facture, paiement) — sans le chiffrage d'avant. */}
          {achats && achats.bcs.length > 0 && <BonsDeCommandePec vue={achats} achats={achatsOuverts} />}
        </>
      ) : (
        <>
          {/* LES POSTES — CE QUI est pris en charge, un poste par nature, chacun validé par la Direction Marketing. */}
          <CartePostes>
            {panneauDesPostes}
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
                budgetOptions={budgetPostes}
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
        </>
      )}

      {/* LA DÉCLARATION (information scientifique) — seulement à SON étape ; avant, la barre la montre grisée. */}
      <SectionDeclaration etape={declaration}>{panneauDeclaration}</SectionDeclaration>

      {/* PLUS D'INFORMATIONS, REPLIÉ : pièces, accompagnants ; la traçabilité au Super Admin seul. Les détails de la demande
          sont remontés dans « La demande » (recette 07/12/2026). PAS DE « MÉDECINS CONCERNÉS » ICI (Direction, 07/12/2026) :
          « Professionnels · N » dit déjà qui est pris en charge — deux listes des mêmes personnes, c'était une de trop. */}
      <PlusDInformations>
        {/* LES POSTES D'AVANT LE TABLEAU (décision 10, 07/12/2026) : repliés ici, toujours opérables ; la ligne « Pour le
            groupe » du tableau y renvoie (`#poste-…`), et un lien qui vise un poste ouvre les replis qui le cachent. */}
        {tableau && (items.length > 0 || tableau.postesHistoriques.length > 0) && (
          <SectionRepliable id="postes" titre="Postes d'avant le tableau" compte={items.length}>
            <OuvrirSurAncre />
            {panneauDesPostes}
          </SectionRepliable>
        )}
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
