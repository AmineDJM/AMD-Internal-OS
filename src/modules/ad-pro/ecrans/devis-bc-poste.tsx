"use client";

import * as React from "react";
import { Loader2, FileText, FileCheck, Wand2, Pencil, ScanText, CheckCircle2, AlertTriangle, Paperclip, Clock, Circle, XCircle, Eye, History, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoBulle } from "@/components/ui/info-bulle";
import { formatCurrency, formatDate } from "@/lib/utils";
import type { DevisDePosteVue } from "../infra/requetes/devis-poste";
import type { BcDePoste } from "../infra/pieces-poste";
import { lienFichierEmis } from "@/lib/legal/fichiers-emis";
import { refusMontantDesDevis } from "../domaine/devis-poste";
import { modifierBcDuPoste, previsualiserBcDuPoste } from "../actions-postes-paiement";
import { validerLignesDuDevis, enregistrerLignesDuDevis, lireLesLignesDuDevis, preparerBrouillonPoste, historiqueBrouillonBcPoste, type VersionBrouillonBc } from "../actions-postes-lignes";
import { ApercuBonDeCommande } from "./apercu-bc-poste";
import { LIBELLE_GESTE_BROUILLON, ETIQUETTE_BROUILLON } from "@/lib/bons-de-commande/brouillon";
import { ReviserPieceButton } from "@/components/legal/reviser-piece";
import { ModifierNumeroBc } from "@/components/references/modifier-numero-bc";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES LIGNES D'UN DEVIS DE POSTE ET LE BON DE COMMANDE QU'ELLES FONT GÉNÉRER (§118.206).
 *
 * Deux morceaux de la carte d'un poste :
 *
 *   • `BlocBonDeCommande` — le contenu de la case « Bon de commande » : les BC du poste (un PAR DEVIS), et, pour chaque
 *     devis validé sans BC, son BROUILLON EXCEL (Direction, 11/2026 — né de la validation, numéro réservé, pas encore dans
 *     Legal) : on le télécharge, on le fait signer, on dépose la version signée, qui fait naître le BC signé au registre.
 *     « Préparer le brouillon » reste là quand un brouillon manque, inactif avec sa raison s'il ne peut pas aboutir — la
 *     même règle (`refusGenerationBC`, `refusMontantDesDevis`) que l'action (§118.83). « Joindre un BC existant » demande
 *     le BC à l'assistante. Une copie de la même pièce, ou une proposition écartée d'un voyageur, ne compte pas
 *     (`devisMisAPart`).
 *   • `PanneauLignesDevis` — les lignes d'UN devis : référence ou désignation, unité, quantité, prix unitaire, total ;
 *     une case « validée » par ligne (« S'il oublie une référence, il peut juste la cocher »), la correction à la main,
 *     et la relecture du fichier. Une ligne lue par Luna est une PROPOSITION : elle ne se valide que complète, et après
 *     l'attestation « j'ai comparé au devis ».
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Run = (key: string, fn: () => Promise<{ ok: boolean; error?: string; message?: string }>, okText: string) => Promise<void>;

const dzd = (n: number): string => formatCurrency(n);

/**
 * LE PDF D'UN BC GÉNÉRÉ, sous la porte de la pièce. PDF SEUL (Direction, 11/2026) : le BC se modifie dans la plateforme, jamais
 * en dehors — son Word n'est plus proposé.
 */
function LiensBC({ bc }: { bc: BcDePoste }) {
  if (!bc.emis.pdf) return null;
  const lien = "inline-flex min-h-9 items-center gap-0.5 text-primary hover:underline sm:min-h-0";
  return (
    <a className={lien} href={lienFichierEmis(bc.id, "pdf")} target="_blank" rel="noreferrer" aria-label={`Ouvrir le PDF de ${bc.reference ?? bc.titre}`}><FileText className="h-3 w-3" /> PDF</a>
  );
}

/**
 * LE NOM D'UN DEVIS, CLIQUABLE (Direction, 10/2026) : quand le fichier uploadé existe, la référence l'ouvre — la même route
 * (`/api/documents/<id>`) que les autres pièces du poste ; sans fichier, le nom reste du texte.
 */
function NomDuDevis({ d }: { d: Pick<DevisDePosteVue, "reference" | "titre" | "fichierId"> }) {
  const nom = d.reference ?? d.titre;
  return d.fichierId
    ? <a href={`/api/documents/${d.fichierId}`} target="_blank" rel="noreferrer" className="text-primary hover:underline" aria-label={`Ouvrir le fichier du devis ${nom}`}>{nom}</a>
    : <>{nom}</>;
}

function phraseEtat(d: DevisDePosteVue): { texte: string; ton: "ok" | "attente" | "alerte" } | null {
  // LE BC À VÉRIFIER (Direction, 11/2026) : généré à la validation du devis, il attend que son déposant le vérifie et le valide.
  if (d.brouillon && d.etat === "A_GENERER") return { texte: "BC à vérifier et valider", ton: "attente" };
  // Un aperçu préparé mais pas encore validé : « Brouillon — à vérifier par le demandeur » (rien n'est numéroté ni envoyé).
  if (d.brouillon && d.etat === "A_REGENERER") return { texte: ETIQUETTE_BROUILLON, ton: "attente" };
  switch (d.etat) {
    case "A_GENERER": return { texte: "BC à générer", ton: "attente" };
    case "A_REGENERER": return { texte: `BC à régénérer (${d.nbAjoutees > 0 ? `+${d.nbAjoutees}` : ""}${d.nbAjoutees > 0 && d.nbRetirees > 0 ? " " : ""}${d.nbRetirees > 0 ? `−${d.nbRetirees}` : ""} ligne${d.nbAjoutees + d.nbRetirees > 1 ? "s" : ""})`, ton: "attente" };
    case "A_JOUR": return { texte: "BC à jour", ton: "ok" };
    case "FIGE": return { texte: "BC figé — voir ci-dessous", ton: "alerte" };
    case "A_ANNULER": return { texte: "plus aucune ligne validée", ton: "alerte" };
    case "MIS_A_PART": return { texte: "ne compte pas", ton: "ok" };
    default: return null;
  }
}

/**
 * LE BC SIGNÉ REMPLACE LE BC NON SIGNÉ (Direction, 06/10) : la copie que les Finances ont téléversée est LA pièce qu'on
 * ouvre, avec son signataire et ce que Luna a repéré. Avant la signature : le PDF du BC, et « Modifier le BC » — une
 * nouvelle version à chaque fois, sans limite.
 */
function PieceDuBC({ bc, itemId, peutModifier }: { bc: BcDePoste; itemId: string; peutModifier: boolean }) {
  const lien = "inline-flex min-h-9 items-center gap-0.5 text-primary hover:underline sm:min-h-0";
  if (bc.copieSignee) {
    return (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <a className={lien} href={`/api/documents/${bc.copieSignee.documentId}`} target="_blank" rel="noreferrer" aria-label={`Ouvrir le bon de commande signé ${bc.reference ?? bc.titre}`}>
          <FileCheck className="h-3 w-3" /> Voir le BC signé
        </a>
        {bc.copieSignee.constat && <InfoBulle label="Ce que Luna a vérifié" align="left">{bc.copieSignee.constat}</InfoBulle>}
        {/* SIGNÉ, SEUL SON NUMÉRO SE MODIFIE ENCORE (Direction, 14/10/2026) : circuit et signature conservés. */}
        {peutModifier && bc.revision && (
          <ModifierNumeroBc
            legalDocumentId={bc.id} numero={bc.revision.numero} version={bc.revision.version} valeurs={bc.revision.valeurs} signe
            extra={{ id: itemId }} envoyer={modifierBcDuPoste}
          />
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3">
      <LiensBC bc={bc} />
      {peutModifier && bc.revision && bc.etape !== "SIGNE" && (
        <ReviserPieceButton
          discret libelle="Modifier le BC" motifFacultatif sansImpression
          legalDocumentId={bc.id} type="BON_DE_COMMANDE" numero={bc.revision.numero} version={bc.revision.version}
          valeurs={bc.revision.valeurs}
          envoyer={(fd) => { fd.set("id", itemId); return modifierBcDuPoste(fd); }}
          apercu={(fd) => { fd.set("id", itemId); fd.set("legalDocumentId", bc.id); return previsualiserBcDuPoste(fd); }}
        />
      )}
    </span>
  );
}

/**
 * LA FRISE D'UN BC — dates à l'appui (Direction, 07/10 : « je ne sais pas si le BC a été envoyé aux Finances ou pas »).
 * Une ligne par étape franchie ou en cours, et QUI a la main : l'écran répond à la question sans paragraphe.
 */
function FriseBC({ bc }: { bc: BcDePoste }) {
  const etape = bc.etape ?? "HORS_CIRCUIT";
  type Ton = "fait" | "en-cours" | "alerte" | "refus" | "a-venir";
  const lignes: { cle: string; ton: Ton; texte: string; aide?: string }[] = [
    { cle: "cree", ton: "fait", texte: `Validé le ${formatDate(bc.creeLe)}` },
  ];
  if (etape === "HORS_CIRCUIT") lignes.push({ cle: "hors", ton: "a-venir", texte: "Antérieur au circuit de signature" });
  if (etape === "SANS_PORTE") lignes.push({ cle: "centre", ton: "alerte", texte: "À adresser au centre de validation" });
  if (etape === "A_VALIDER") lignes.push({ cle: "centre", ton: "en-cours", texte: "En validation — centre Ad & Pro" });
  if (etape === "A_REVOIR") lignes.push({ cle: "centre", ton: "alerte", texte: "À revoir — demandé par le centre" });
  if (etape === "REFUSE") lignes.push({ cle: "centre", ton: "refus", texte: "Refusé par le centre" });
  if (etape === "A_SIGNER") {
    lignes.push({
      cle: "finances", ton: "en-cours", texte: "Page Bons de commande — en attente de signature",
      aide: "Le responsable des bons de commande le télécharge en PDF, le signe et dépose la version signée. Signé, il entre dans Legal ; la facture se dépose ensuite.",
    });
  }
  if (etape === "A_CORRIGER") {
    // CE QU'IL FAUT CORRIGER, dit par le signataire (23/11/2026) : sans cette phrase, qui corrige devait la retrouver ailleurs.
    const note = bc.renvoi?.note ? ` : « ${bc.renvoi.note} »` : "";
    lignes.push({ cle: "finances", ton: "alerte", texte: `Renvoyé par ${bc.renvoi?.par ?? "le signataire"} — à corriger${note}` });
  }
  if (etape === "SIGNE") {
    lignes.push({ cle: "signe", ton: "fait", texte: `Signé${bc.signeLe ? ` le ${formatDate(bc.signeLe)}` : ""}${bc.copieSignee?.signataire ? ` par ${bc.copieSignee.signataire}` : ""} — dans Legal` });
  } else if (etape === "A_VALIDER" || etape === "A_REVOIR" || etape === "SANS_PORTE") {
    lignes.push({ cle: "signe", ton: "a-venir", texte: "Signature (page Bons de commande)" });
  }
  const style: Record<Ton, { classe: string; icone: React.ReactNode }> = {
    "fait": { classe: "text-success", icone: <CheckCircle2 className="h-3.5 w-3.5" /> },
    "en-cours": { classe: "font-medium text-primary", icone: <Clock className="h-3.5 w-3.5" /> },
    "alerte": { classe: "font-medium text-warning", icone: <AlertTriangle className="h-3.5 w-3.5" /> },
    "refus": { classe: "font-medium text-destructive", icone: <XCircle className="h-3.5 w-3.5" /> },
    "a-venir": { classe: "text-muted-foreground", icone: <Circle className="h-3.5 w-3.5" /> },
  };
  return (
    <ol className="space-y-1" aria-label={`Étapes du bon de commande ${bc.reference ?? bc.titre}`}>
      {lignes.map((l) => (
        <li key={l.cle} className={`flex items-center gap-1.5 ${style[l.ton].classe}`}>
          {style[l.ton].icone}<span>{l.texte}</span>
          {l.aide && <InfoBulle label="Ce qui se passe à cette étape" align="left">{l.aide}</InfoBulle>}
        </li>
      ))}
    </ol>
  );
}

export function BlocBonDeCommande({ itemId, bcs, devis, accorde, refusGeneration, peutTraiter, moi, peutJoindre, peutModifier, busy, run, onJoindre, onReviser, onAccorder, parAgence = false, repli }: {
  itemId: string;
  bcs: BcDePoste[];
  devis: DevisDePosteVue[];
  accorde: number | null;
  /** Pourquoi le BC ne peut pas être généré (`refusGenerationBC`) — `null` : il le peut. */
  refusGeneration: string | null;
  /** Relancer la génération du BC : qui traite les devis du poste (le droit de les valider). */
  peutTraiter: boolean;
  /** Qui regarde : le BC d'un devis se vérifie, se modifie et se valide par la personne qui a ajouté le devis (ou le Super Admin). */
  moi: { id: string; superAdmin: boolean };
  peutJoindre: boolean;
  /** Le demandeur peut-il modifier le BC généré (« Modifier le BC », tant qu'il n'est pas signé) ? */
  peutModifier: boolean;
  busy: string | null;
  run: Run;
  onJoindre: () => void;
  /** « Demander une révision » du poste, quand la personne peut la demander — le geste qui lève un dépassement. */
  onReviser?: () => void;
  /** « Accorder le poste », quand la personne qui regarde peut l'accorder et qu'il ne l'est pas encore. */
  onAccorder?: () => void;
  /**
   * PARCOURS AGENCE (15/11/2026) : l'assistante corrige le BC et le SOUMET à la Direction Marketing (bouton de la carte) ; c'est la
   * Direction Marketing qui le valide, le signe et le cachette. Ici donc, ni « Valider le BC » (que le serveur refuse), ni sa promesse.
   */
  parAgence?: boolean;
  /** Ce que la case montrait avant (demande chez l'assistante, déposé, centre…) quand aucun BC n'est encore rattaché. */
  repli: React.ReactNode;
}) {
  const vivants = devis.filter((d) => !d.annule);
  // LE BC NAÎT DE LA VALIDATION DU DEVIS (Direction, 11/2026) : chaque devis à lignes validées sans BC a le sien à vérifier — ou l'aura.
  const aVerifier = vivants.filter((d) => d.etat === "A_GENERER");
  const manquants = aVerifier.filter((d) => !d.brouillon);
  // LE PLAFOND SUR LES DEVIS QUI COMPTENT — une copie de la même pièce, une proposition écartée n'y entrent pas (§118.5 :
  // le même calcul que l'action, `refusMontantDuPoste`).
  const depasse = refusMontantDesDevis(vivants, accorde);
  const pourquoiPas = refusGeneration ?? depasse;
  const figes = vivants.filter((d) => (d.etat === "FIGE" || d.etat === "A_ANNULER") && d.refus);
  const [ouvert, setOuvert] = React.useState<string | null>(null);
  const devisOuvert = ouvert ? vivants.find((d) => d.pieceId === ouvert) ?? null : null;
  const preparer = () => {
    const fd = new FormData();
    fd.set("id", itemId);
    void run(`brw:${itemId}`, () => preparerBrouillonPoste(fd), "Bon de commande généré — à vérifier par la personne qui a ajouté le devis.");
  };
  const enPreparation = busy === `brw:${itemId}`;
  const siens = (d: DevisDePosteVue) => moi.superAdmin || (d.depose !== null && d.depose.id === moi.id);

  return (
    <>
      {bcs.length === 0 && aVerifier.length === 0 ? repli : bcs.map((bc) => {
        const source = vivants.find((d) => d.bc?.id === bc.id);
        return (
          <div key={bc.id} className="min-w-0 space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="inline-flex min-w-0 items-center gap-1.5 font-medium" title={bc.titre}>
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" /> {bc.reference ?? bc.titre}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {bc.montant != null ? dzd(bc.montant) : "montant non saisi"}
                {source?.reference && <span className="text-xs"> · d&apos;après {source.reference}</span>}
              </span>
            </div>
            <FriseBC bc={bc} />
            <PieceDuBC bc={bc} itemId={itemId} peutModifier={peutModifier} />
            {moi.superAdmin && source && <HistoriqueDuBc itemId={itemId} pieceId={source.pieceId} />}
          </div>
        );
      })}

      {aVerifier.filter((d) => d.brouillon).map((d) => (
        <div key={d.pieceId} className="min-w-0 space-y-2 rounded-lg border border-dashed border-border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-medium">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" /> Bon de commande
              <span className="rounded-full border border-dashed border-border px-2 text-[0.6875rem] font-normal text-muted-foreground">À vérifier</span>
            </span>
            <span className="tabular-nums text-muted-foreground">
              {d.entete.tvaRate === null ? `${dzd(d.totalValideHt)} · sans TVA` : `${dzd(d.totalValideTtc)} TTC`}
              <span className="text-xs"> · d&apos;après <NomDuDevis d={d} /></span>
            </span>
          </div>
          <p className="text-muted-foreground">
            {parAgence
              ? siens(d)
                ? "Préparé d'après le devis de l'agence retenue. Vérifiez-le et modifiez-le ici — chaque modification est enregistrée — puis « Soumettre à la Direction Marketing » sur la carte : elle le valide, le signe et le cachette."
                : `Préparé d'après le devis de l'agence retenue — ${d.depose ? `${d.depose.nom} le finalise` : "l'assistante le finalise"}, puis la Direction Marketing le valide, le signe et le cachette.`
              : siens(d)
                ? "Généré à la validation du devis. Vérifiez-le et modifiez-le ici — chaque modification est enregistrée — puis validez-le : il partira à la page Bons de commande pour être signé."
                : `Généré à la validation du devis — ${d.depose ? `${d.depose.nom} le vérifie et le valide` : "la personne qui a ajouté le devis le vérifie et le valide"}.`}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button size="sm" variant={siens(d) ? "primary" : "outline"} onClick={() => setOuvert(d.pieceId)}>
              {siens(d) ? <><Pencil className="h-3.5 w-3.5" /> {parAgence ? "Vérifier et modifier le BC" : "Vérifier, modifier et valider"}</> : <><Eye className="h-3.5 w-3.5" /> Voir le BC</>}
            </Button>
          </div>
          {moi.superAdmin && <HistoriqueDuBc itemId={itemId} pieceId={d.pieceId} />}
        </div>
      ))}

      {vivants.some((d) => d.structure && d.bc && d.etat !== "A_JOUR") && (
        <ul className="space-y-0.5 border-t border-border/60 pt-1">
          {vivants.filter((d) => d.structure && d.bc && d.etat !== "A_JOUR").map((d) => {
            const e = phraseEtat(d);
            return (
              <li key={d.pieceId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere] sm:truncate" title={d.titre}>
                  <NomDuDevis d={d} /> — {d.nbValidees} ligne{d.nbValidees > 1 ? "s" : ""} validée{d.nbValidees > 1 ? "s" : ""}
                </span>
                {e && <span className={e.ton === "ok" ? "text-success" : e.ton === "alerte" ? "text-destructive" : "text-warning"}>{e.texte}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {figes.map((d) => <p key={d.pieceId} className="flex gap-1 text-destructive"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {d.refus}</p>)}
      {manquants.length > 0 && pourquoiPas && (
        <p className="flex gap-1 text-warning"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {pourquoiPas}</p>
      )}
      {onAccorder && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button size="sm" onClick={onAccorder}><ThumbsUp className="h-3.5 w-3.5" /> Valider le poste (montant)</Button>
          <span className="text-xs text-muted-foreground">Montant validé : le bon de commande s&apos;ouvre aussitôt ; le budget se choisit en parallèle.</span>
        </div>
      )}

      {devisOuvert && (
        <ApercuBonDeCommande
          itemId={itemId} pieceId={devisOuvert.pieceId} nomDevis={devisOuvert.reference ?? devisOuvert.titre}
          peutEditer={siens(devisOuvert)} peutValider={siens(devisOuvert) && !parAgence} run={run}
          onClose={() => setOuvert(null)}
        />
      )}

      {(peutTraiter && manquants.length > 0) || peutJoindre ? (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {/* LE GESTE EST TOUJOURS LÀ quand un BC manque : inactif, il porte sa raison (écrite au-dessus) — §118.83. */}
          {peutTraiter && manquants.length > 0 && (
            <Button size="sm" onClick={preparer} disabled={enPreparation || Boolean(pourquoiPas)} title={pourquoiPas ?? undefined}>
              {enPreparation ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
              Générer le bon de commande
            </Button>
          )}
          {peutTraiter && depasse && onReviser && (
            <button type="button" onClick={onReviser} className="inline-flex min-h-9 items-center gap-1 text-primary hover:underline sm:min-h-0">
              Demander une révision du poste
            </button>
          )}
          {peutJoindre && (
            <button type="button" onClick={onJoindre} className="inline-flex min-h-9 items-center gap-1 text-primary hover:underline sm:min-h-0">
              <Paperclip className="h-3 w-3" /> Joindre un BC existant
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}

/**
 * L'HISTORIQUE DES MODIFICATIONS DU BC (Direction, 11/2026) — « le Super Admin voit ce qui a changé » : chaque geste (créé,
 * modifié, retiré, validé), qui, quand, et chaque champ avant → après. Chargé à la demande : la carte ne le porte pas.
 */
function HistoriqueDuBc({ itemId, pieceId }: { itemId: string; pieceId: string }) {
  const [versions, setVersions] = React.useState<VersionBrouillonBc[] | null>(null);
  const [erreur, setErreur] = React.useState<string | null>(null);
  const [ouvert, setOuvert] = React.useState(false);
  const [charge, start] = React.useTransition();
  const basculer = () => {
    if (ouvert) { setOuvert(false); return; }
    setOuvert(true);
    const fd = new FormData();
    fd.set("id", itemId);
    fd.set("pieceId", pieceId);
    start(async () => {
      // Une levée (connexion coupée, redéploiement) se dit au lieu de figer le panneau.
      try {
        const r = await historiqueBrouillonBcPoste(fd);
        if (r.ok) { setVersions(r.versions); setErreur(null); } else setErreur(r.error);
      } catch {
        setErreur("Historique indisponible pour l'instant — réessayez.");
      }
    });
  };
  return (
    <div className="border-t border-border/60 pt-1.5 text-xs">
      <button type="button" onClick={basculer} className="inline-flex min-h-9 items-center gap-1 text-primary hover:underline sm:min-h-0" aria-expanded={ouvert}>
        <History className="h-3 w-3" /> Historique des modifications
      </button>
      {ouvert && (
        <div className="mt-1 space-y-1.5">
          {charge && <p className="flex items-center gap-1 text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Chargement…</p>}
          {erreur && <p className="text-destructive">{erreur}</p>}
          {versions && versions.length === 0 && <p className="text-muted-foreground">Aucune version enregistrée.</p>}
          {versions && versions.length > 0 && (
            <ol className="space-y-1.5">
              {versions.map((v) => (
                <li key={v.numero} className="rounded-md border border-border bg-background p-2">
                  <p className="font-medium text-foreground">
                    v{v.numero} · {LIBELLE_GESTE_BROUILLON[v.geste] ?? v.geste}
                    <span className="font-normal text-muted-foreground"> — {v.auteur ?? "—"}, {formatDate(v.le)}</span>
                  </p>
                  {v.changements.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5">
                      {v.changements.map((c, i) => (
                        <li key={i} className="[overflow-wrap:anywhere]">
                          <span className="text-muted-foreground">{c.champ} : </span>
                          <span className="line-through decoration-muted-foreground/60">{c.avant}</span> → <span className="font-medium text-foreground">{c.apres}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Les lignes d'un devis ─────────────────────────

interface LigneSaisie { id: string; reference: string; unit: string; quantity: string; unitPrice: string }

const saisieDe = (l: DevisDePosteVue["lignes"][number]): LigneSaisie => ({
  id: l.id, reference: l.reference, unit: l.unit ?? "", quantity: l.quantity != null ? String(l.quantity) : "", unitPrice: l.unitPrice != null ? String(l.unitPrice) : "",
});

const champ = "w-full rounded border border-border bg-background px-1.5 py-2 text-xs outline-none focus:border-primary/60 sm:py-1";

/** Une ligne qui PEUT être validée pour ce poste : complète, sans réserve de lecture, libre ailleurs. */
const validable = (l: DevisDePosteVue["lignes"][number]): boolean =>
  !l.refusValidation && !l.valideeAilleurs && !l.aVerifier && l.quantity != null && l.unitPrice != null;

/**
 * LES CASES COCHÉES À L'OUVERTURE (Direction, 11/2026) : les lignes déjà validées ; et, tant que rien ne l'est ni qu'aucun BC ne
 * porte le devis, les lignes BIEN LUES — proposées, pas validées : la validation reste un geste (elle fait naître le brouillon).
 */
function cochesInitiales(devis: DevisDePosteVue): Set<string> {
  const validees = devis.lignes.filter((l) => l.validee);
  if (validees.length > 0 || devis.bc) return new Set(validees.map((l) => l.id));
  return new Set(devis.lignes.filter((l) => l.lue !== null && validable(l)).map((l) => l.id));
}

export function PanneauLignesDevis({ itemId, devis, peutEditer, peutValider = peutEditer, busy, run, onClose, comparer = false, enEdition = false, retenuesGardees = false }: {
  itemId: string;
  devis: DevisDePosteVue;
  /** Corriger les lignes (« Corriger les lignes », « Relire le devis »). */
  peutEditer: boolean;
  /**
   * Cocher les lignes à commander. Par défaut, qui corrige ; l'agence d'un poste choisie (07/12/2026), la Direction Marketing
   * seule — l'assistante corrige, elle ne change pas la commande.
   */
  peutValider?: boolean;
  /**
   * COMPARER, PAS VALIDER (recette du parcours agence, 18-19/11/2026) — un poste « agence » dont l'agence n'est pas encore
   * choisie : on y compare les lignes au papier, rien de plus. Le choix de l'agence valide les lignes du devis retenu ;
   * des cases « Valider » cochées d'office et un « validé : … » faisaient croire l'inverse à l'assistante.
   */
  comparer?: boolean;
  /** S'ouvre directement sur la correction (le choix des lignes, 07/12/2026) : enregistrée ou annulée, le panneau se ferme. */
  enEdition?: boolean;
  /**
   * L'AGENCE CHOISIE (07/12/2026) : une ligne retenue corrigée RESTE retenue — complète, et sur l'attestation « J'ai comparé
   * ces lignes au devis » quand elle vient de la lecture ; le montant du poste et le BC suivent les lignes corrigées.
   */
  retenuesGardees?: boolean;
  busy: string | null;
  run: Run;
  onClose: () => void;
}) {
  const [coches, setCoches] = React.useState<Set<string>>(() => cochesInitiales(devis));
  const [compare, setCompare] = React.useState(false);
  const [edition, setEdition] = React.useState(enEdition);
  const [rows, setRows] = React.useState<LigneSaisie[]>(() => devis.lignes.map(saisieDe));
  const [tva, setTva] = React.useState(devis.entete.tvaRate !== null ? String(devis.entete.tvaRate) : "");
  const [taxeLibelle, setTaxeLibelle] = React.useState(devis.entete.extraTaxLabel ?? "");
  const [taxeTaux, setTaxeTaux] = React.useState(devis.entete.extraTaxRate != null ? String(devis.entete.extraTaxRate) : "");
  const [totalImprime, setTotalImprime] = React.useState(devis.entete.announcedTotal != null ? String(devis.entete.announcedTotal) : "");

  // L'état se recale sur le devis rechargé : une validation faite ailleurs ne reste pas affichée comme cochée ici.
  const signature = devis.lignes.map((l) => `${l.id}:${l.validee ? 1 : 0}:${l.quantity}:${l.unitPrice}`).join("|");
  React.useEffect(() => {
    setCoches(cochesInitiales(devis));
    setRows(devis.lignes.map(saisieDe));
    setCompare(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const gele = Boolean(devis.bc && (devis.bc.signe || devis.bc.facture));
  const porteUnBc = devis.bc !== null;
  const dejaValidees = new Set(devis.lignes.filter((l) => l.validee).map((l) => l.id));
  const changees = devis.lignes.some((l) => coches.has(l.id) !== dejaValidees.has(l.id));
  const nouvellesLues = devis.lignes.some((l) => coches.has(l.id) && !dejaValidees.has(l.id) && l.lue !== null);
  // « TOUT VALIDER » (Direction, 11/2026) : chaque ligne validable du devis, en un clic — un devis qui ne sert qu'à ce poste.
  const toutes = devis.lignes.filter((l) => validable(l) || dejaValidees.has(l.id)).map((l) => l.id);
  const toutDejaValide = toutes.every((lid) => dejaValidees.has(lid));
  const toutLues = devis.lignes.some((l) => toutes.includes(l.id) && !dejaValidees.has(l.id) && l.lue !== null);
  const occupe = busy !== null && busy.endsWith(`:${devis.pieceId}`);

  const fd = (extra: Record<string, string> = {}) => {
    const f = new FormData();
    f.set("id", itemId);
    f.set("pieceId", devis.pieceId);
    for (const [k, v] of Object.entries(extra)) f.set(k, v);
    return f;
  };
  const valider = (ids: ReadonlySet<string> = coches) => {
    const f = fd();
    for (const l of devis.lignes) if (ids.has(l.id)) f.append("ligneId", l.id);
    if (compare) f.set("compare", "1");
    void run(`val:${devis.pieceId}`, () => validerLignesDuDevis(f), "Lignes validées.");
  };
  const toutValider = () => {
    const ids = new Set(toutes);
    setCoches(ids);
    valider(ids);
  };
  // UNE LIGNE RETENUE, LUE PAR LA PLATEFORME, QU'ON CORRIGE (07/12/2026) : elle reste commandée sur l'attestation de qui corrige.
  const nombreSaisi = (s: string): number | null => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));
  const retenueLueModifiee = retenuesGardees && rows.some((r) => {
    const l = devis.lignes.find((x) => x.id === r.id);
    return Boolean(l?.validee && l.lue !== null) && (r.reference.trim() !== l!.reference || (r.unit.trim() || null) !== l!.unit
      || nombreSaisi(r.quantity) !== l!.quantity || nombreSaisi(r.unitPrice) !== l!.unitPrice);
  });
  const enregistrer = () => {
    const f = fd({ tvaRate: tva, extraTaxLabel: taxeLibelle, extraTaxRate: taxeTaux, announcedTotal: totalImprime });
    for (const r of rows) {
      f.append("ligneId", r.id); f.append("ligneReference", r.reference); f.append("ligneUnite", r.unit);
      f.append("ligneQuantite", r.quantity); f.append("lignePrix", r.unitPrice);
    }
    if (retenuesGardees && compare) f.set("compare", "1");
    // `run` garde déjà l'appel (levée, délai) : la promesse ne fait que refermer l'édition sur un succès.
    void run(`edit:${devis.pieceId}`, () => enregistrerLignesDuDevis(f).then((r) => {
      if (r.ok) { if (enEdition) onClose(); else setEdition(false); }
      return r;
    }), "Lignes enregistrées.");
  };
  const relire = () => void run(`lire:${devis.pieceId}`, () => lireLesLignesDuDevis(fd()), "Devis relu.");

  const modifier = (i: number, k: keyof LigneSaisie, v: string) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const ajouter = () => setRows((rs) => [...rs, { id: "", reference: "", unit: "", quantity: "", unitPrice: "" }]);

  const totalCoche = devis.lignes
    .filter((l) => coches.has(l.id) && l.totalHt != null)
    .reduce((s, l) => s + Math.round((l.totalHt as number) * 100), 0) / 100;

  return (
    <div className="space-y-2 rounded-lg border border-border bg-background p-2.5 text-xs" aria-label={`Lignes du devis ${devis.reference ?? devis.titre}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">Lignes du devis <NomDuDevis d={devis} />{devis.fournisseur ? ` — ${devis.fournisseur}` : ""}</p>
        <button type="button" onClick={onClose} className="min-h-9 px-2 text-muted-foreground hover:text-foreground sm:min-h-0 sm:px-0">Fermer</button>
      </div>
      {comparer && devis.structure && !edition && (
        <p className="rounded-md bg-primary/5 px-2 py-1.5 text-foreground">
          Comparez ces lignes au devis papier. Une erreur ? « Corriger les lignes ». Rien à valider ici : la Direction Marketing
          validera les lignes du devis qu&apos;elle retiendra.
        </p>
      )}
      {devis.entete.lectureNote && !comparer && (
        <p className="text-muted-foreground">
          Lignes lues par la plateforme — {devis.entete.lectureNote}
          {devis.lignes.some((l) => l.validee) ? "" : " Les lignes bien lues sont cochées : comparez-les au devis, puis validez — la validation prépare le brouillon du bon de commande."}
        </p>
      )}

      {!devis.structure && !edition && (
        <p className="text-muted-foreground">Ce devis n&apos;a pas encore de lignes. Faites-le lire, ou saisissez-les depuis le papier.</p>
      )}

      {devis.structure && !edition && (
        // Au téléphone, chaque ligne du devis devient une carte (classe `mobile-cards` de globals.css) :
        // six colonnes ne tiennent pas en 360 px, et la case « Valider » doit rester sous le pouce.
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[34rem]">
            <thead className="text-[0.6875rem] text-muted-foreground">
              <tr>{!comparer && <th className="w-8 py-1">Valider</th>}<th className="py-1">Référence / désignation</th><th>Unité</th><th className="text-right">Qté</th><th className="text-right">PU HT</th><th className="text-right">Total HT</th></tr>
            </thead>
            <tbody>
              {devis.lignes.map((l) => {
                const empeche = Boolean(l.refusValidation || l.valideeAilleurs || gele);
                return (
                  <tr key={l.id} className="border-t border-border/50 align-top">
                    {!comparer && <td className="py-1" data-label="Valider">
                      <input
                        type="checkbox" checked={coches.has(l.id)} disabled={!peutValider || (empeche && !coches.has(l.id) ? true : gele)}
                        title={l.valideeAilleurs ? `Déjà validée pour « ${l.valideeAilleurs} »` : l.refusValidation ?? undefined}
                        aria-label={`Valider la ligne ${l.reference}`}
                        className="max-sm:h-5 max-sm:w-5"
                        onChange={(e) => setCoches((cur) => { const n = new Set(cur); if (e.target.checked) n.add(l.id); else n.delete(l.id); return n; })}
                      />
                    </td>}
                    <td className="py-1 pr-2" data-sans-etiquette>
                      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        <span className="font-medium text-foreground">{l.reference}</span>
                        {l.aVerifier && <span className="block text-warning">{l.aVerifier}</span>}
                        {l.valideeAilleurs && <span className="block text-muted-foreground">Validée pour « {l.valideeAilleurs} »</span>}
                        {l.refusValidation && !l.valideeAilleurs && <span className="block text-warning">{l.refusValidation}</span>}
                        {l.bcReference && <span className="block text-muted-foreground">Sur le BC {l.bcReference}</span>}
                      </div>
                    </td>
                    <td className="py-1" data-label="Unité"><span>{l.unit ?? "—"}</span></td>
                    <td className="py-1 text-right tabular-nums" data-label="Qté"><span>{l.quantity ?? "?"}</span></td>
                    <td className="py-1 text-right tabular-nums" data-label="PU HT"><span>{l.unitPrice != null ? dzd(l.unitPrice) : "?"}</span></td>
                    <td className="py-1 text-right tabular-nums" data-label="Total HT"><span>{l.totalHt != null ? dzd(l.totalHt) : "?"}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {edition && (
        <div className="space-y-1.5">
          <div className="overflow-x-auto">
            {/* Au téléphone : une carte par ligne, l'intitulé AU-DESSUS de son champ (pleine largeur). */}
            <table className="w-full text-left min-w-[34rem]">
              <thead className="text-[0.6875rem] text-muted-foreground"><tr><th>Référence / désignation</th><th className="w-20">Unité</th><th className="w-20">Qté</th><th className="w-24">PU HT</th></tr></thead>
              <tbody>
                {rows.map((r, i) => {
                  // UNE LIGNE RETENUE POUR UN AUTRE POSTE (le choix scindé) se corrige depuis lui : ici, elle se lit (07/12/2026).
                  const ailleurs = r.id ? devis.lignes.find((x) => x.id === r.id)?.valideeAilleurs ?? null : null;
                  return (
                    <tr key={`${r.id}-${i}`} className="align-top" title={ailleurs ? `Retenue pour le poste « ${ailleurs} » : elle se corrige depuis lui.` : undefined}>
                      <td className="pr-1" data-label="Référence / désignation"><input className={champ} value={r.reference} disabled={Boolean(ailleurs)} onChange={(e) => modifier(i, "reference", e.target.value)} aria-label={`Référence de la ligne ${i + 1}`} /></td>
                      <td className="pr-1" data-label="Unité"><input className={champ} value={r.unit} disabled={Boolean(ailleurs)} onChange={(e) => modifier(i, "unit", e.target.value)} aria-label={`Unité de la ligne ${i + 1}`} /></td>
                      <td className="pr-1" data-label="Qté"><input className={champ} inputMode="decimal" value={r.quantity} disabled={Boolean(ailleurs)} onChange={(e) => modifier(i, "quantity", e.target.value)} aria-label={`Quantité de la ligne ${i + 1}`} /></td>
                      <td className="" data-label="PU HT"><input className={champ} inputMode="decimal" value={r.unitPrice} disabled={Boolean(ailleurs)} onChange={(e) => modifier(i, "unitPrice", e.target.value)} aria-label={`Prix unitaire HT de la ligne ${i + 1}`} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={ajouter} className="inline-flex min-h-10 w-full items-center justify-center rounded-md border border-dashed border-primary/40 px-3 font-medium text-primary hover:underline sm:min-h-0 sm:w-auto sm:justify-start sm:border-0 sm:px-0 sm:font-normal">+ Ajouter une ligne</button>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="space-y-0.5">TVA imprimée (%)<input className={champ} inputMode="decimal" value={tva} onChange={(e) => setTva(e.target.value)} placeholder="non indiquée" /></label>
            <label className="space-y-0.5">Taxe supplémentaire<input className={champ} value={taxeLibelle} onChange={(e) => setTaxeLibelle(e.target.value)} placeholder="Taxe Pub" /></label>
            <label className="space-y-0.5">Taux de la taxe (%)<input className={champ} inputMode="decimal" value={taxeTaux} onChange={(e) => setTaxeTaux(e.target.value)} /></label>
            <label className="space-y-0.5">Total HT imprimé<input className={champ} inputMode="decimal" value={totalImprime} onChange={(e) => setTotalImprime(e.target.value)} /></label>
          </div>
          <p className="text-muted-foreground">
            {retenuesGardees
              ? "Une quantité ou un prix laissé vide reste à compléter. Une ligne retenue corrigée reste commandée : le montant du poste et le bon de commande suivent les lignes corrigées."
              : "Une quantité ou un prix laissé vide reste à compléter : la ligne ne se valide pas. Une ligne dont le contenu change n'est plus validée."}
          </p>
          {retenuesGardees && devis.lignes.some((l) => l.validee && l.lue !== null) && (
            <label className="flex items-start gap-1.5 py-1 sm:py-0">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} className="mt-0.5 shrink-0 max-sm:h-5 max-sm:w-5" />
              <span>J&apos;ai comparé ces lignes au devis (les lignes retenues viennent de la lecture du fichier : corrigées, elles restent commandées sur mon attestation).</span>
            </label>
          )}
        </div>
      )}

      {devis.structure && !edition && (
        <div className="space-y-1">
          {comparer ? (
            <p className="tabular-nums text-foreground">
              <span className="font-medium">Total HT {dzd(devis.totalDevisHt)}</span>
              {devis.entete.announcedTotal != null && (devis.ecartTotal
                ? null
                : <span className="text-success"> · conforme au total imprimé ✓</span>)}
              {devis.entete.tvaRate !== null && devis.totalDevisHt != null && (
                <span className="text-muted-foreground"> · TVA {devis.entete.tvaRate.toLocaleString("fr-FR")} % · TTC {dzd(Math.round(devis.totalDevisHt * (100 + devis.entete.tvaRate + (devis.entete.extraTaxRate ?? 0))) / 100)}</span>
              )}
            </p>
          ) : (<>
          <p className="tabular-nums text-foreground">
            Total du devis lu : {dzd(devis.totalDevisHt)} HT
            {devis.entete.announcedTotal != null && <> · imprimé : {dzd(devis.entete.announcedTotal)}</>}
            {" · "}validé : {dzd(totalCoche)} HT
          </p>
          {devis.entete.tvaRate === null ? (
            <p className="text-muted-foreground">
              Aucune TVA indiquée sur le devis : les montants sont ceux du papier, sans TVA ajoutée.
            </p>
          ) : (
            // LA TVA RETENUE SE VOIT (audit Ad & Pro, 14/10) : elle s'ajoutera au bon de commande. Jusqu'ici la carte ne
            // montrait que des montants HT — un taux mal lu ne se découvrait qu'à l'aperçu du BC, ou pas du tout.
            <p className="tabular-nums text-muted-foreground">
              TVA retenue : {devis.entete.tvaRate.toLocaleString("fr-FR")} % — validé : {dzd(devis.totalValideTtc)} TTC. Vérifiez qu&apos;elle est bien imprimée sur le devis.
            </p>
          )}
          </>)}
          {devis.ecartTotal && (
            <p className="flex gap-1 text-warning">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> Les lignes lues font {dzd(devis.ecartTotal.calcule)} HT, le devis imprime {dzd(devis.ecartTotal.annonce)} : une ligne manque peut-être, ou un chiffre est faux.
            </p>
          )}
          {gele && devis.refus && <p className="text-destructive">{devis.refus}</p>}
          {(nouvellesLues || toutLues) && !gele && !comparer && peutValider && (
            <label className="flex items-start gap-1.5 py-1 sm:py-0">
              <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} className="mt-0.5 shrink-0 max-sm:h-5 max-sm:w-5" />
              <span>J&apos;ai comparé ces lignes au devis (elles viennent de la lecture du fichier).</span>
            </label>
          )}
        </div>
      )}

      {(peutEditer || peutValider) && (
        <div className="flex flex-wrap items-center gap-2">
          {/* UN SEUL BOUTON PRINCIPAL À LA FOIS (Direction, 06/10) : « Valider » n'existe que s'il reste quelque
              chose à valider — un devis bien lu est déjà validé d'office, et la carte ne propose alors que
              « Générer le BC ». */}
          {!edition && devis.structure && changees && !comparer && peutValider && (
            <Button size="sm" onClick={() => valider()} disabled={occupe || !changees || gele || (nouvellesLues && !compare)}>
              {busy === `val:${devis.pieceId}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />} Valider les lignes cochées
            </Button>
          )}
          {!edition && devis.structure && !gele && !toutDejaValide && toutes.length > 0 && !comparer && peutValider && (
            <Button size="sm" variant={changees ? "outline" : "primary"} onClick={toutValider} disabled={occupe || (toutLues && !compare)}
              title={toutLues && !compare ? "Cochez d'abord « J'ai comparé ces lignes au devis »." : undefined}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Tout valider ({toutes.length})
            </Button>
          )}
          {!peutEditer ? null : edition ? (
            <>
              <Button size="sm" onClick={enregistrer} disabled={occupe || (retenueLueModifiee && !compare)}
                title={retenueLueModifiee && !compare ? "Cochez d'abord « J'ai comparé ces lignes au devis » : une ligne retenue, lue par la plateforme, est corrigée." : undefined}>
                {busy === `edit:${devis.pieceId}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Pencil className="h-3.5 w-3.5" />} Enregistrer les lignes
              </Button>
              <Button size="sm" variant="ghost" onClick={() => { if (enEdition) { onClose(); return; } setEdition(false); setRows(devis.lignes.map(saisieDe)); }}>Annuler</Button>
            </>
          ) : (
            <>
              <button type="button" disabled={porteUnBc} title={porteUnBc ? "Un bon de commande porte déjà ce devis : annulez-le d'abord." : undefined} onClick={() => setEdition(true)} className="inline-flex min-h-9 items-center gap-1 text-primary sm:min-h-0 hover:underline disabled:text-muted-foreground disabled:no-underline">
                <Pencil className="h-3 w-3" /> {devis.structure ? "Corriger les lignes" : "Saisir les lignes"}
              </button>
              {!porteUnBc && !devis.lignes.some((l) => l.validee || l.valideeAilleurs) && (
                <button type="button" onClick={relire} disabled={occupe} className="inline-flex min-h-9 items-center gap-1 text-primary sm:min-h-0 hover:underline disabled:opacity-50">
                  {busy === `lire:${devis.pieceId}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <ScanText className="h-3 w-3" />} {devis.structure ? "Relire le devis" : "Lire le devis"}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
