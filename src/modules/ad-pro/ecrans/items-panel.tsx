"use client";

import * as React from "react";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { actionFailureMessage } from "@/lib/action-outcome";
import { Plus, CheckCircle2, XCircle, AlertTriangle, Split } from "lucide-react";
import type { AdProItemKind, AdProItemStatus, AdProItemBudgetKind, AdProItemOrderStage } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { InfoBulle } from "@/components/ui/info-bulle";
import { Badge } from "@/components/ui/badge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { breakdown, plannedGaps, type AdProParent } from "../domaine/postes";
import { addAdProItem } from "../actions-postes";
import type { DroitsValidation } from "../domaine/validation-poste";
import type { AgenceVue } from "../domaine/parcours-agence";
import type { PersonneDeLaListe } from "../domaine/fiches-saisie";
import type { SignaturePrete } from "@/lib/signature-en-ligne/partage";
import { SuiviSimple } from "./postes/suivi-simple";
import { kindLabel } from "../domaine/unified";
import type { NaturePieceSecretariat } from "../domaine/pieces-secretariat";
import { grouperParRepartition, resumeRepartition } from "../domaine/poste-etapes";
import type { LigneStockVue, ContexteMaterielStock } from "./materiel-stock";
import type { VoyageurVue } from "./voyageurs-bloc";
import type { HebergementVue } from "./hebergements-bloc";
import type { EnvoiVue } from "@/lib/reservation-fiche/etat";
import type { PiecesDuPoste, DemandeBCDuPoste } from "../infra/pieces-poste";
import type { DevisDePosteVue } from "../infra/requetes/devis-poste";
import type { MessageDuPoste } from "../infra/postes/discussion";
import { ancrePoste } from "@/lib/chemins/ad-pro";
import type { EtatPorteDg } from "@/lib/seuils/porte-dg-total";
import { CartePorteDg } from "./porte-dg-carte";
import { PosteCarte } from "./postes/poste-carte";
import { estPosteStock, RAFRAICHISSEMENT } from "./postes/elements";
import { AddItemForm, Figure } from "./postes/formulaires";
import { PostesDepuisFichier } from "./postes-depuis-fichier";
import { porteMixte, porteSignalSeule, regardDuPoste, type DroitsDesPostes } from "./postes/resume-poste";
import { TableauDesPostes } from "./postes/tableau-postes";

export type { LigneStockVue } from "./materiel-stock";

export type { VoyageurVue } from "./voyageurs-bloc";

export type { HebergementVue } from "./hebergements-bloc";

export interface ItemRow {
  id: string;
  kind: AdProItemKind;
  /** Comment le poste se paie (parcours agence, 15/11/2026) — `null` : la règle d'avant. */
  voie: "AGENCE" | "DIRECT" | null;
  /** Le bloc principal d'un sponsoring (le prix proposé par le médecin et le délégué). */
  principal: boolean;
  conformiteRequise: boolean;
  /** L'exécution d'un poste « par une agence » ; `null` pour les autres. */
  agence: AgenceVue | null;
  label: string;
  notes: string | null;
  supplier: string | null;
  amountEstimated: number | null;
  amountGranted: number | null;
  addedAfterDecision: boolean;
  promoMaterialId: string | null;
  promoMaterial: { reference: string; title: string; status: string } | null;
  expenseOrderId: string | null;
  expenseOrder: { id?: string; reference: string; status: string; centralStatus?: string | null } | null;
  /** Cycle de validation propre au poste. */
  status: AdProItemStatus;
  budgetKind: AdProItemBudgetKind;
  decisionNote: string | null;
  decidedAt: string | null;
  /** Budget (catégorie d'enveloppe) qui portera la dépense, choisi après accord. */
  budgetCategoryId: string | null;
  budgetCategoryLabel: string | null;
  /** Les demandes de pièce ouvertes au secrétariat pour ce poste (devis, facture). */
  demandes: { id: string; reference: string; nature: NaturePieceSecretariat; status: string }[];
  /** Le « BC à établir » de l'assistante — le travail qui suit la demande de bon de commande. */
  travauxBc: { id: string; reference: string; status: string }[];
  /**
   * Les BC déjà établis dans Legal pour ce poste, non annulés (`ad-pro/bc-etablis.ts`) : ils lisent
   * leur validation SUR le poste — retirer la demande de BC, la refuser ou la rendre à la Direction
   * les laisserait sans porte. L'écran ne propose donc pas ces gestes ; il dit pourquoi (§118.83).
   */
  bcEtablis: string[];
  /**
   * Ce qui empêche « Annuler la demande de BC » (constat 36) : un BC signé par les Finances, ou une facture
   * qui en découle. `null` : le geste unique annule le BC non signé au registre, puis retire la demande.
   */
  refusAnnulationBc: string | null;
  /** Combien de pièces jointes le poste porte — le détail se déplie à la demande. */
  documentCount: number;
  /** Les lettres de demande de devis du poste (PDF et Word), la plus récente d'abord (Direction, 07/10). */
  demandesDevis: { id: string; nom: string; pdf: boolean; le: string }[];
  /** Émission du bon de commande : demande → visa du centre (au-dessus du seuil) → Finances. */
  orderStage: AdProItemOrderStage;
  /** Vrai quand le BC est passé aux Finances SOUS le seuil, sans visa d'aucun centre (§118.149). */
  orderSansCentre?: boolean;
  /** Le message du DEMANDEUR : contenu du bon de commande, références, fournisseur. */
  orderNote: string | null;
  /** La note de la Direction sur son visa ou son refus — elle n'écrase plus la précédente. */
  orderDecisionNote: string | null;
  /** Historique des allers-retours avec la Direction (le plus récent en tête) — borné ; le total suit. */
  decisions: { decision: AdProItemStatus; note: string | null; amount: number | null; at: string; by: string | null }[];
  /** Combien de décisions le poste porte EN TOUT : l'historique affiché n'en montre que les dernières. */
  decisionsTotal: number;
  /** Le matériel du magasin listé par un poste « Matériel du stock » (§118.167) — vide sinon. */
  lignesStock: LigneStockVue[];
  /** Les postes nés d'une même répartition d'un sponsoring indirect (§118.175). */
  repartitionId: string | null;
  /** Le sujet de réservation d'une billetterie, s'il a été ouvert. */
  /** Le sujet de réservation ; `refusRetrait` : ce qui empêche de retirer la demande (`null` : elle se retire). */
  reservation: { id: string; reference: string; refusRetrait: string | null } | null;
  /** Les voyageurs d'un poste « billetterie » — vide sinon. */
  voyageurs: VoyageurVue[];
  /** Les fiches hôtellerie d'un poste « hôtellerie » — vide sinon (Direction, 06/10). */
  hebergements: HebergementVue[];
  /** L'état de chaque fiche (voyageur, fiche hôtellerie) chez l'assistante de direction — par fiche (14/10). */
  envois?: Record<string, EnvoiVue>;
  /**
   * Le poste vit dans un sponsoring INDIRECT (né d'une répartition, ou posé sur un sponsoring de
   * nature indirecte) : ses fiches par personne sont facultatives. Calculé au serveur.
   */
  priseEnChargeIndirecte: boolean;
  /** Les noms que la demande porte déjà — proposés à la saisie d'un voyageur, jamais imposés. */
  nomsSuggeres: string[];
  /** Premier temps de validation franchi (Direction des opérations) — `null` tant qu'il ne l'est pas (§118.204). */
  opsDecidedAt: string | null;
  opsDecisionNote: string | null;
  /** La création validée par la Direction Marketing (Direction, 06/12/2026) — `null` : pas encore ; absente : non lue. */
  creationValideeLe?: string | null;
  /** La chaîne d'achat du poste : devis / pro forma → bon de commande → factures. */
  pieces: PiecesDuPoste;
  /** La demande de BC OUVERTE chez l'assistante, s'il y en a une. */
  demandeBC: DemandeBCDuPoste | null;
  /** Les devis du poste lus avec leurs lignes structurées — d'après elles se génèrent les BC (§118.206). */
  devisLignes: DevisDePosteVue[];
  /**
   * UN POSTE HISTORIQUE (intégration des dépenses réelles Ad & Pro 2026) : déjà payé, il ne passe par aucun circuit —
   * ni validation, ni BC, ni paiement. La carte le montre payé, sans geste. `null` pour tout autre poste.
   */
  historique?: { montant: number; ligne: number | null; payeLe: string | null } | null;
  /** LA DISCUSSION DU POSTE (Direction, 23/11/2026) — ses messages et leurs pièces, le plus ancien d'abord. */
  discussion?: MessageDuPoste[];
}

interface Props {
  parent: AdProParent;
  parentId: string;
  items: ItemRow[];
  /** Enveloppe accordée par la Direction (DZD), ou null si elle n'a pas encore tranché. */
  amountGranted: number | null;
  decided: boolean;
  /**
   * Un poste ajouté MAINTENANT l'est-il après la décision sur l'ARGENT (§118.151) ? Par défaut,
   * `decided`. Un sponsoring dont la TENUE est pré-validée est décidé sans avoir d'enveloppe :
   * y ajouter des postes est l'étape même de la procédure, pas un dépassement à signaler.
   */
  tardif?: boolean;
  /**
   * La demande est CLÔTURÉE : postes, montants, décisions et budgets sont arrêtés (§118.151).
   * Ce qui EXÉCUTE ce qui a été validé reste offert — pièces, bon de commande, émission — sans
   * quoi la clôture laisserait en plan un poste accordé dont le BC n'était pas encore parti.
   */
  fige?: boolean;
  canEdit: boolean;
  /** Affecter les montants et engager la dépense : Direction uniquement. */
  canAllocate: boolean;
  /**
   * Siège au CENTRE DE VALIDATION AD & PRO — seul à viser un bon de commande (§118.148). Distinct
   * de `canAllocate` : répartir l'enveloppe entre les postes reste un geste de la Direction ; le
   * visa d'un BC ne l'est plus. Calculé au serveur, jamais deviné ici.
   */
  canViserBC?: boolean;
  promoOptions: { id: string; reference: string; title: string; status: string }[];
  /** Congrès : ce qui est ANNONCÉ (stand, symposium) et qu'il faudrait chiffrer. */
  plan?: { hasBooth?: boolean | null; hasSymposium?: boolean | null };
  /** Faux : la fiche porte déjà l'enveloppe et ce qui est affecté dans un bandeau commun (Direction, 07/10). */
  resume?: boolean;
  /**
   * LE TABLEAU DES POSTES (maquette « Fiche Ad & Pro », 24/11/2026) : une ligne par poste — ce qu'il est, où il en est (chez
   * qui), son montant — et « Ouvrir » déplie sa carte COMPLÈTE, avec tous ses gestes. L'en-tête porte « Postes · N » et, à
   * droite, « Ajouter un poste » et « Depuis un cahier des charges ». Faux : la liste des cartes, comme avant.
   */
  tableau?: boolean;
  /** (Sous-)catégories budgétaires proposées pour imputer un poste accordé. */
  budgetOptions?: { id: string; label: string }[];
  /** Les Finances émettent le bon de commande visé par la Direction. */
  canIssueOrder?: boolean;
  /**
   * Le magasin où un poste « Matériel du stock » pioche, et qui confirme après l'événement
   * (§118.167). Obligatoire : une page qui l'oublierait laisserait ses postes de stock sans
   * article à lister ni confirmation possible, en silence.
   */
  materiel: ContexteMaterielStock;
  /**
   * Ce que la personne qui regarde peut trancher dans les DEUX temps de validation, les assistantes de
   * direction qui établissent un BC, et qui elle est (`contextePostes`, calculé au serveur). Obligatoire :
   * une page qui l'oublierait laisserait ses postes sans validateur ni vérification du BC, en silence.
   */
  contexte: ContexteDesPostes;
}

/** Le contexte calculé par `contextePostes` (requêtes, côté serveur) — recopié en type pour rester client. */
export interface ContexteDesPostes {
  validation: DroitsValidation;
  assistantes: { id: string; name: string }[];
  userId: string;
  /** La demande vient de la Direction Marketing : le second temps revient à la Direction des opérations. */
  secondTempsParOperations: boolean;
  /** La personne qui regarde est Super Admin : elle lit l'historique des modifications des BC. */
  superAdmin: boolean;
  /** La porte du DG sur le total de la demande (27/10/2026) — calculée au serveur (`contextePostes`). */
  porteDg?: { etat: EtatPorteDg; phrase: string | null; total: number; seuil: number | null; note: string | null; peutStatuer: boolean };
  /** L'information médicale regarde (parcours agence, 15/11/2026). */
  infoMed?: boolean;
  /** Ce qui est prêt pour signer en ligne chez la personne qui regarde. */
  signature?: SignaturePrete;
  /** Le délégué médical suit ses postes SANS les détails (montants, devis, pièces) — 15/11/2026. */
  suiviSimple?: boolean;
  /** La demande ne prend pas de poste maintenant (avant la prévalidation, ou postes déclarés) — la phrase dit pourquoi. */
  ajoutFerme?: string | null;
  /** Modère le fil des postes (modifier, supprimer le message d'un autre) — la porte des actions canoniques. */
  modereLesFils?: boolean;
  /** Les professionnels d'une prise en charge, sans les écartés (06/12/2026) — « Tous les professionnels » du formulaire d'ajout. */
  professionnels?: PersonneDeLaListe[];
}

/** `avertissement` : un geste ACCEPTÉ qui a quelque chose à signaler (un ancien dossier détaillé encore actif) — dit à part. */
export type Run = (key: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string; avertissement?: string }>, okText: string) => Promise<void>;

/**
 * DE QUOI EST FAIT LE MONTANT — les postes d'une opération Ad & Pro (§118.175).
 *
 * « Ici c'est trop complexe : plus simple, plus séparé, plus lisible, moins de boutons et de CTA
 * partout » (Direction, 01/10). Un poste affichait jusqu'à neuf commandes à la fois, dont
 * plusieurs désactivées avec leur raison collée à côté ; on lisait tout pour trouver la seule
 * chose qu'on pouvait faire. Chaque poste est maintenant une CARTE :
 *
 *   1. ce qu'il est (nature, libellé, statut) et ce qu'il coûte, sur deux lignes ;
 *   2. une FRISE — chiffré → Direction → budget → bon de commande → paiement ;
 *   3. UN bouton, le prochain geste de la personne qui regarde — ou, s'il n'est pas le sien, une
 *      phrase qui dit ce qu'on attend et de qui (`prochainPas`, une règle pure et testée) ;
 *   4. la chaîne d'achat en trois cases — devis / pro forma → bon de commande → facture ;
 *   5. le reste dans un menu « ⋯ » : rien ne disparaît, rien ne crie.
 *
 * Les quatre principes d'avant tiennent toujours : chaque poste se valide À PART ; le dépassement
 * se voit ; le matériel promotionnel n'est pas recopié ici ; ce qui est annoncé doit être chiffré.
 * Et un sponsoring indirect se RÉPARTIT par nature : ses postes s'affichent ensemble, sous leur
 * total.
 */
/** Où vit chaque opération porteuse de postes — une seule table, jamais recopiée. */
const PARENT_PATH: Record<AdProParent, string> = {
  SPONSORING: "/sponsoring",
  CONGRESS_NATIONAL: "/congress-national",
  CONGRESS_INTERNATIONAL: "/congress-international",
  EVENT: "/events",
  AD_PRO_OTHER: "/ad-pro/autres",
};

export function AdProItemsPanel({
  parent, parentId, items, amountGranted, decided, tardif = decided, fige = false, canEdit: canEditBrut, canAllocate: canAllocateBrut, promoOptions, plan,
  budgetOptions = [], canIssueOrder = false, canViserBC = false, materiel, contexte, resume = true, tableau = false,
}: Props) {
  // CLÔTURÉE : on ne décrit, ne chiffre, ne décide et ne réimpute plus — l'action le refuserait
  // (`refusSiClos`), et un bouton qu'une action refuse n'est pas un bouton. Les gestes
  // d'EXÉCUTION (pièces, BC, émission) gardent leurs droits d'origine, passés à part.
  const canEdit = canEditBrut && !fige;
  // LE RAFRAÎCHISSEMENT SUIVI (§118.172) : entre la fin d'une action et l'arrivée des nouvelles
  // données, la carte montrerait l'état d'AVANT avec ses gestes déjà cliquables — « Modifier le
  // poste » ou un voyageur s'ouvriraient sur un instantané périmé, et l'enregistrer réécrirait
  // l'ancien état par-dessus le nouveau. Les gestes restent fermés jusqu'à ce que l'écran soit à jour.
  const { enCours: rafraichissement, rafraichir } = useRafraichir();
  const [busyAction, setBusy] = React.useState<string | null>(null);
  const busy = busyAction ?? (rafraichissement ? RAFRAICHISSEMENT : null);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string; avertissement?: string } | null>(null);
  const [adding, setAdding] = React.useState(false);
  const lock = React.useRef(false);

  // Le chemin de l'opération porteuse : la demande de pièce y renvoie, pour que celui qui a
  // demandé retrouve son dossier depuis le fil.
  const parentLink = `${PARENT_PATH[parent]}/${parentId}`;

  // LE REGARD DE LA PERSONNE QUI REGARDE — le même pour la carte d'un poste et pour sa ligne dans le tableau.
  const droits: DroitsDesPostes = { canEdit: canEditBrut, canAllocate: canAllocateBrut, canViserBC, canIssueOrder, fige, decided, contexte };

  // LES LIGNES DÉPLIÉES du tableau. Une adresse qui vise un poste (`#poste-…`, celle des notifications et de la carte « À
  // vous ») le déplie et y mène : sans cela, le lien aboutirait sur une ligne fermée.
  const [deplies, setDeplies] = React.useState<ReadonlySet<string>>(() => new Set());
  const basculer = (id: string) => setDeplies((cur) => {
    const n = new Set(cur);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  // Relu quand la LISTE des postes change (un poste ajouté peut être celui que vise l'adresse), pas à chaque rafraîchissement :
  // un poste refermé à la main ne se rouvre pas tout seul après un geste.
  const idsDesPostes = items.map((x) => x.id).join(",");
  React.useEffect(() => {
    if (!tableau) return;
    const lire = () => {
      const cible = decodeURIComponent(window.location.hash.slice(1));
      const id = idsDesPostes.split(",").find((x) => x && ancrePoste(x) === cible);
      if (!id) return;
      setDeplies((cur) => (cur.has(id) ? cur : new Set(cur).add(id)));
      requestAnimationFrame(() => document.getElementById(cible)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    };
    lire();
    window.addEventListener("hashchange", lire);
    return () => window.removeEventListener("hashchange", lire);
  }, [tableau, idsDesPostes]);

  const b = breakdown(items, amountGranted);
  const gaps = plannedGaps(items, plan ?? {});
  const groupes = grouperParRepartition(items);

  const run: Run = async (key, fn, okText) => {
    if (lock.current || rafraichissement) return;
    lock.current = true;
    setBusy(key);
    setMsg(null);
    try {
      const r = await fn();
      // La phrase de l'ACTION l'emporte quand elle en rend une : elle seule sait, par exemple,
      // qu'un BC sous le seuil est parti aux Finances sans passer par le centre (§118.149).
      setMsg({ ok: r.ok, text: r.ok ? (r.message ?? okText) : (r.error ?? "Le geste n'a pas abouti."), avertissement: r.ok ? r.avertissement : undefined });
      if (r.ok) rafraichir();
    } catch {
      // Une action qui LÈVE (connexion coupée, redéploiement) se dit ; elle ne remonte plus nue.
      setMsg({ ok: false, text: actionFailureMessage("THROWN") });
    } finally {
      setBusy(null);
      lock.current = false;
    }
  };

  const carte = (it: ItemRow) => it.historique ? (
    <li key={it.id} id={ancrePoste(it.id)} className="flex flex-wrap items-center gap-2 rounded-xl border border-purple-200 bg-purple-50/40 p-3 text-sm dark:bg-purple-500/5">
      <Badge tone="purple">Historique 2026</Badge>
      <span className="min-w-0 flex-1 font-medium">{it.label}</span>
      <span className="text-xs text-muted-foreground">
        {it.budgetCategoryLabel ?? "—"}{it.historique.ligne ? ` · fichier L${it.historique.ligne}` : ""}{it.historique.payeLe ? ` · payé le ${formatDate(it.historique.payeLe)}` : ""}
      </span>
      <Badge tone="success">payé</Badge>
      <span className="font-semibold tabular-nums">{formatCurrency(it.historique.montant)}</span>
    </li>
  ) : (
    <PosteCarte
      key={it.id}
      item={it}
      parent={parent}
      parentId={parentId}
      regard={regardDuPoste(it, droits)}
      freres={items.filter((x) => x.id !== it.id && !estPosteStock(x) && x.status !== "REJECTED").map((x) => ({ id: x.id, label: x.label, kind: x.kind }))}
      assistantes={contexte.assistantes}
      budgetOptions={budgetOptions}
      promoOptions={promoOptions}
      materiel={materiel}
      busy={busy}
      run={run}
      parentLink={parentLink}
      moduleLibelle={`Ad & Pro — ${kindLabel(parent === "AD_PRO_OTHER" ? "OTHER" : parent)}`}
      porteDg={contexte.porteDg}
      infoMed={contexte.infoMed === true}
      signature={contexte.signature ?? { signature: false, cachet: false }}
      modereLeFil={contexte.modereLesFils === true}
    />
  );

  // AJOUTER — le formulaire, et ses deux portes : à la main, ou depuis un cahier des charges. Montés en bas de la liste des
  // cartes, ou dans l'en-tête du tableau (24/11/2026) ; les mêmes, jamais recopiés.
  const phraseAjoutFerme = canEdit && contexte.ajoutFerme ? (
    <p className="rounded-xl bg-muted/50 px-3 py-2 text-xs text-muted-foreground">{contexte.ajoutFerme}</p>
  ) : null;
  const formulaireAjout = adding ? (
    <AddItemForm
      parent={parent}
      parentId={parentId}
      decided={tardif}
      assistantes={contexte.assistantes}
      marketing={contexte.validation.marketing}
      professionnels={contexte.professionnels}
      busy={busy === "add"}
      onCancel={() => setAdding(false)}
      onSubmit={(fd) => void run("add", () => addAdProItem(undefined, fd).then((r) => {
        if (r.ok) setAdding(false);
        return r;
      }), "Poste ajouté.")}
    />
  ) : null;
  const boutonsAjout = (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {!adding && (
        <Button size="sm" variant="outline" className="h-10 w-full sm:h-8 sm:w-auto" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" /> Ajouter un poste
        </Button>
      )}
      {/* LES POSTES DEPUIS UN FICHIER (recette 24/11/2026) : la même porte que « Ajouter un poste » ; chaque ligne
          relue se crée par `addAdProItem`, et le panneau se rafraîchit dès qu'un poste est créé. Toujours monté :
          une proposition en attente survit à l'ouverture du formulaire manuel ; seul son bouton se retire. */}
      <PostesDepuisFichier
        parent={parent}
        parentId={parentId}
        tardif={tardif}
        verrouille={Boolean(busy)}
        masquerLeBouton={adding}
        assistantes={contexte.assistantes}
        marketing={contexte.validation.marketing}
        professionnels={contexte.professionnels}
        onFait={(r) => { setMsg({ ok: r.ok, text: r.text, avertissement: r.avertissement }); if (r.crees > 0) rafraichir(); }}
        libelle={tableau ? "Depuis un cahier des charges" : undefined}
      />
    </div>
  );
  const enTete = tableau ? <h2 className="text-base font-semibold">Postes · {items.length}</h2> : null;
  const retours = (
    <>
      {msg && (
        <p className={`flex items-start gap-2 rounded-xl px-3 py-2 text-sm ${msg.ok ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive"}`}>
          {msg.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          {msg.text}
        </p>
      )}
      {/* UN GESTE ACCEPTÉ QUI A QUELQUE CHOSE À SIGNALER (06/12/2026) — l'ancien dossier détaillé d'une prise en charge vit
          encore : une billetterie ou une hôtellerie ajoutée ici pourrait réserver deux fois. Dit à part, jamais en vert. */}
      {msg?.avertissement && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{msg.avertissement}</span>
        </p>
      )}
    </>
  );

  // LE DÉLÉGUÉ SUIT SANS LES DÉTAILS (Direction, 15/11/2026) : les étapes de ses postes, pas leurs montants ni leurs pièces.
  // IL AJOUTE SES POSTES (Direction, 06/12/2026) — le même formulaire, sans montant ; chacun attend la validation de sa création
  // par la Direction Marketing, puis il l’envoie à l’assistante depuis son suivi.
  if (contexte.suiviSimple) {
    const ajout = canEdit && !contexte.ajoutFerme;
    return (
      <div className="space-y-3">
        {(enTete || ajout) && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">{enTete}{ajout && boutonsAjout}</div>
        )}
        {phraseAjoutFerme}
        {ajout && formulaireAjout}
        {retours}
        <SuiviSimple items={items} moiId={contexte.userId} chemin={parentLink} parent={parent} canEdit={canEdit} assistantes={contexte.assistantes} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* ── L'en-tête du tableau : « Postes · N » ; à droite, les deux portes d'ajout — ou la phrase qui dit pourquoi pas encore. ── */}
      {tableau && (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            {enTete}
            {canEdit && !contexte.ajoutFerme && boutonsAjout}
          </div>
          {phraseAjoutFerme}
          {formulaireAjout}
        </div>
      )}
      {/* ── La porte du DG sur le total (27/10/2026) : visible dès qu'elle est requise. ── */}
      {contexte.porteDg && (
        <CartePorteDg
          parent={parent} parentId={parentId} porte={contexte.porteDg}
          signalSeul={porteSignalSeule(items)} mixte={porteMixte(items)}
        />
      )}
      {/* ── La ventilation, avant la liste : c'est la question qu'on se pose en arrivant. ── */}
      {resume && <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-3">
        <Figure
          label="Enveloppe accordée"
          value={b.envelopeDzd != null ? formatCurrency(b.envelopeDzd) : "—"}
          // DÉCIDÉE SANS ENVELOPPE : une tenue pré-validée (§118.151) n'a pas « rien de tranché »,
          // elle a un montant qui se fixera à la validation finale — le dire évite de lire un oubli.
          hint={b.envelopeDzd == null ? (decided && !tardif ? "fixée à la validation finale" : "Direction non tranchée") : undefined}
        />
        {/* LE MONTANT VIENT DES PIÈCES (23/11/2026) : sans estimation, « 0 DZD » se lirait comme un poste gratuit. */}
        <Figure
          label="Estimé par le demandeur" value={b.estimatedDzd > 0 ? formatCurrency(b.estimatedDzd) : "—"}
          hint={b.estimatedDzd > 0 ? `${b.itemCount} poste(s)` : `${b.itemCount} poste(s) — montants lus sur les devis`}
        />
        <Figure
          label="Affecté aux postes"
          value={formatCurrency(b.allocatedDzd)}
          hint={b.additionalDzd > 0 ? `+ ${formatCurrency(b.additionalDzd)} en budget supplémentaire` : undefined}
        />
        {b.overrunDzd > 0 ? (
          <Figure label="Dépassement" value={formatCurrency(b.overrunDzd)} tone="danger" hint="au-delà de l'enveloppe" />
        ) : (
          <Figure
            label="Reste à affecter"
            value={b.envelopeDzd != null ? formatCurrency(b.unallocatedDzd) : "—"}
            tone={b.balanced ? "success" : undefined}
            hint={b.balanced ? "ventilation complète" : undefined}
          />
        )}
      </div>}

      {fige && (
        <p className="flex items-start gap-2 rounded-xl border border-border bg-secondary/40 p-3 text-sm text-muted-foreground">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
          <span className="flex-1">Demande <strong className="text-foreground">clôturée</strong> : postes et montants arrêtés.</span>
          <InfoBulle label="Ce que veut dire « clôturée »">
            Les bons de commande et factures des postes accordés suivent leur cours. Pour corriger un poste, rouvrez la demande.
          </InfoBulle>
        </p>
      )}

      {/* Une RALLONGE assumée n'est pas un dépassement subi : deux lignes distinctes, deux décisions. */}
      {(b.additionalDzd > 0 || b.pendingDzd > 0) && (
        <p className="rounded-xl border border-border bg-secondary/30 p-3 text-sm text-muted-foreground">
          {b.additionalDzd > 0 && (
            <>Postes demandés <strong className="text-foreground">en plus</strong> de l&apos;enveloppe : <strong className="tabular-nums text-foreground">{formatCurrency(b.additionalDzd)}</strong>. </>
          )}
          {b.pendingDzd > 0 && (
            <>En attente de décision de la Direction : <strong className="tabular-nums text-foreground">{formatCurrency(b.pendingDzd)}</strong>.</>
          )}
        </p>
      )}

      {b.overrunDzd > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">Dépassement de l&apos;enveloppe : <strong>{formatCurrency(b.overrunDzd)}</strong>.</span>
          <InfoBulle label="Que faire du dépassement">
            {b.hasLateAdditions
              ? "Des postes ont été ajoutés après la décision — c'est autorisé, mais la Direction doit le savoir avant le règlement."
              : "Réduisez un poste ou faites relever l'enveloppe."}
          </InfoBulle>
        </p>
      )}

      {/* Annoncé mais pas chiffré : le budget est incomplet, et personne ne le voyait. */}
      {gaps.any && (
        <p className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/5 p-3 text-sm text-muted-foreground">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>
            {gaps.boothUnbudgeted && <>Un <strong>stand</strong> est annoncé sur cet événement mais aucun poste ne le chiffre. </>}
            {gaps.symposiumUnbudgeted && <>Un <strong>symposium</strong> est annoncé mais aucun poste ne le chiffre. </>}
          </span>
          <InfoBulle label="Faut-il le chiffrer ?">S&apos;il est offert par l&apos;organisateur, ignorez ce rappel — sinon le budget est incomplet.</InfoBulle>
        </p>
      )}

      {/* ── Les postes ── */}
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {canEdit && !contexte.ajoutFerme
            ? "Aucun poste. Ajoutez ce que couvre l'opération : appui, stand, imprimerie, billetterie, prestation…"
            : "Aucun poste pour l'instant."}
        </p>
      ) : tableau ? (
        <TableauDesPostes
          groupes={groupes} droits={droits} deplies={deplies} basculer={basculer} carte={carte} parent={parent}
        />
      ) : (
        <ul className="space-y-3">
          {groupes.map((g) => {
            if (!g.repartitionId) return carte(g.items[0]!);
            // Un poste scindé par agence compte dans le total, comme un poste de plus — pas comme une nature de plus.
            const r = resumeRepartition(g.items);
            return (
              <li key={g.cle} className="space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-2.5">
                <p className="flex flex-wrap items-center gap-2 px-1 text-sm">
                  <Split className="h-4 w-4 text-primary" />
                  <strong>Sponsoring indirect</strong>
                  <span className="tabular-nums text-muted-foreground">{formatCurrency(r.total)}</span>
                  <span className="text-muted-foreground">
                    · {r.natures} nature{r.natures > 1 ? "s" : ""}{r.postes > r.natures ? ` · ${r.postes} postes` : ""}
                  </span>
                </p>
                <ul className="space-y-2">{g.items.map(carte)}</ul>
              </li>
            );
          })}
        </ul>
      )}

      {retours}

      {/* ── Ajouter ── (fermé dès que les postes sont déclarés à l'information médicale : l'action le refuserait) */}
      {!tableau && phraseAjoutFerme}
      {!tableau && canEdit && !contexte.ajoutFerme && (
        <div className="space-y-2">
          {formulaireAjout}
          {boutonsAjout}
        </div>
      )}
    </div>
  );
}
