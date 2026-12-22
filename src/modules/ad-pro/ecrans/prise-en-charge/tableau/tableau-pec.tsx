"use client";

import * as React from "react";
import { Loader2, Trash2, UserPlus } from "lucide-react";
import type { CareBeneficiaryStatus } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { useSaisir } from "@/components/ui/dialogue";
import { useKeyedAction } from "@/components/shared/use-action";
import type { BadgeTone } from "@/lib/labels";
import { cn, formatCurrency } from "@/lib/utils";
import type { CaseVue, ColonnePec, LigneVue, TableauPec } from "../../../domaine/prise-en-charge/tableau";
import { etapesDuTableau } from "../../../domaine/prise-en-charge/prochaine-etape";
import { validerCasesPec } from "../../../actions-prise-en-charge-tableau";
import { addCareBeneficiary, decideCareBeneficiary, removeCareBeneficiary } from "../../../actions-prise-en-charge";
import { AddBeneficiaryForm, type EntreeAnnuaire } from "../ajout-professionnel";
import { PanneauAchatBc, type AchatOuvert } from "../achat-en-panneau";
import { BudgetDeLaPriseEnCharge } from "./budget";
import { Cellule } from "./cellule";
import { FenetreCase } from "./fenetre-case";
import { FenetreBcEtPaiements, FenetreDevis, FenetrePiece } from "./fenetres-selection";
import { BrouillonsBcPec } from "./apercu-bc-pec";
import { PiecesDuTableau } from "./pieces";
import { LaSuiteDuTableau } from "./prochaine-etape";
import {
  caseHotel, casesCroisees, casesDeLaCellule, ETIQUETTE_VOIE, lignesAffichees, ligneSelectionnable, pluriel, sansMontants,
  selectionPermise, STYLE_VOIE,
} from "./regles";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « PRISE EN CHARGE DES PROFESSIONNELS » — LE TABLEAU D'UNE PRISE EN CHARGE (Direction, 07/12/2026 ; maquette validée).
 *
 * Une ligne par professionnel, une colonne par nature, « Pour le groupe » en dernier ; sous le dernier professionnel, la ligne
 * « Ajouter un professionnel » en ajoute un, et le budget se choisit EN DERNIER, sous les pièces (Direction, 10/12/2026 : « une
 * case pour ajouter une ligne, pas en haut à droite » ; « à la fin, on choisit le budget »). La Direction Marketing accepte ou
 * refuse chaque professionnel, valide d'un clic les cases cochées, sélectionne des cases (lignes × colonnes) pour demander
 * un devis, joindre une pièce, préparer le BC et les paiements ; sous le tableau, les pièces — un clic éclaire leurs cases.
 * Pas de légende sous le tableau (Direction, 13/12/2026 : « ça surcharge l'écran ») : chaque case écrit son état en toutes
 * lettres, et une pastille de repas (Pdj · Déj · Dîner) dit son mode au survol.
 * LA SUITE (Direction, 13/12/2026 : « rien ne m'indique la prochaine étape ») : sous le titre, qui doit quoi — compté, nommé,
 * « À vous » d'abord ; chaque case le dit dans sa fenêtre (`prochaine-etape.ts`).
 * Le délégué demandeur coche et complète les cases, sans montant, fournisseur ni pièce. Chaque geste est une action du
 * contrat (`domaine/prise-en-charge/tableau.ts`) ; ses droits sont les `peut` du serveur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const VALIDATION: Record<CareBeneficiaryStatus, { libelle: string; ton: BadgeTone }> = {
  PROPOSED: { libelle: "À décider", ton: "warning" },
  APPROVED: { libelle: "Acceptée", ton: "success" },
  REJECTED: { libelle: "Refusée", ton: "danger" },
  WITHDRAWN: { libelle: "Retirée", ton: "neutral" },
};

const TH = "border-b border-border bg-secondary px-2 py-2 text-left align-bottom text-xs font-medium";
const TD = "border-b border-border px-2 py-2 align-top";
const TF = "bg-secondary px-2 py-2 text-xs font-semibold whitespace-nowrap tabular-nums";
/** La première colonne reste à l'écran quand le tableau défile de côté. */
const COLLE = "sticky left-0 shadow-[1px_0_0_hsl(var(--border))]";

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/** Un lien vers un poste d'avant le tableau : l'adresse change, le panneau des postes l'entend, le repli s'ouvre (`OuvrirSurAncre`). */
function allerAuPoste(ancre: string) {
  window.history.replaceState(null, "", `#${ancre}`);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  document.getElementById(ancre)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

type Fenetre = { beneficiaireId: string; colonne: ColonnePec; caseId: string | null };

export function TableauPriseEnCharge({ tableau: t, directory, achats = [] }: {
  tableau: TableauPec;
  /** L'annuaire des praticiens (`careDirectoryOptions`) pour « Ajouter un professionnel ». */
  directory: EntreeAnnuaire[];
  /** Les achats de BC que la personne qui regarde fait depuis la fiche — la fenêtre d'une case les ouvre en panneau. */
  achats?: readonly AchatOuvert[];
}) {
  const { busy, error, setError, run } = useKeyedAction();
  const saisir = useSaisir();
  const delegue = sansMontants(t);
  const montants = !delegue;
  const totaux = delegue ? null : t.totaux;
  const selection = selectionPermise(t);
  const lignes = lignesAffichees(t);
  const pros = t.lignes.filter((l) => !l.estGroupe);

  const [fenetre, setFenetre] = React.useState<Fenetre | null>(null);
  const [geste, setGeste] = React.useState<"devis" | "piece" | "bc" | null>(null);
  const [ajout, setAjout] = React.useState(false);
  const [selL, setSelL] = React.useState<ReadonlySet<string>>(() => new Set());
  const [selC, setSelC] = React.useState<ReadonlySet<ColonnePec>>(() => new Set());
  const [eclairee, setEclairee] = React.useState<string | null>(null);
  const fermer = React.useCallback(() => setFenetre(null), []);

  // ── LA SÉLECTION : les cases qui croisent une ligne cochée (acceptée, ou le groupe) et une colonne cochée. ──
  const lignesChoisies = new Set([...selL].filter((id) => lignes.some((l) => l.beneficiaireId === id && ligneSelectionnable(l))));
  const choisies = selection ? casesCroisees(t, lignesChoisies, selC) : [];
  const basculer = <T,>(set: ReadonlySet<T>, v: T): ReadonlySet<T> => { const n = new Set(set); if (n.has(v)) n.delete(v); else n.add(v); return n; };
  const toutDeselectionner = () => { setSelL(new Set()); setSelC(new Set()); };
  const phraseSelection = (() => {
    if (choisies.length > 0) {
      const noms = t.lignes.filter((l) => lignesChoisies.has(l.beneficiaireId)).map((l) => l.nom);
      const cols = t.colonnes.filter((c) => selC.has(c.cle)).map((c) => c.court);
      return `${pluriel(choisies.length, "case")} : ${cols.join(", ")} de ${noms.join(", ")}`;
    }
    if (lignesChoisies.size > 0 && selC.size > 0) return "Aucune case cochée à la croisée de ces lignes et colonnes.";
    return lignesChoisies.size > 0 ? "Cochez aussi une ou plusieurs colonnes." : "Cochez aussi une ou plusieurs lignes.";
  })();

  // ── LA PIÈCE (ou le BC) ÉCLAIRÉE : ses cases ressortent, les autres pâlissent. ──
  const eclairees = (() => {
    if (!eclairee) return null;
    const i = eclairee.indexOf(":");
    const type = eclairee.slice(0, i);
    const id = eclairee.slice(i + 1);
    const ids = type === "piece" ? t.pieces.find((p) => p.id === id)?.casesIds : t.bcs.find((b) => b.id === id)?.casesIds;
    return ids ? new Set(ids) : null;
  })();

  // ── LES GESTES DE LA LIGNE ET DU TABLEAU ──
  const accepter = (l: LigneVue) => run(`dec:${l.beneficiaireId}`, () => decideCareBeneficiary(undefined, fd({ id: l.beneficiaireId, decision: "APPROVED" })), {
    succes: `${l.nom} : prise en charge acceptée.`,
  });
  const refuser = async (l: LigneVue) => {
    const motif = await saisir({
      titre: `Refuser la prise en charge de ${l.nom} ?`,
      message: "Sa ligne reste dans le tableau, barrée ; la décision se reprend à tout moment.",
      confirmer: "Refuser",
      saisie: { libelle: "Motif (facultatif)", obligatoire: false },
    });
    if (motif === null) return;
    await run(`dec:${l.beneficiaireId}`, () => decideCareBeneficiary(undefined, fd({ id: l.beneficiaireId, decision: "REJECTED", ...(motif ? { note: motif } : {}) })), {
      succes: `${l.nom} : prise en charge refusée.`,
    });
  };
  const retirer = (l: LigneVue) => run(`ret:${l.beneficiaireId}`, () => removeCareBeneficiary(undefined, fd({ id: l.beneficiaireId })), {
    confirmer: { titre: `Retirer ${l.nom} de la prise en charge ?`, message: "Sa ligne quitte le tableau, avec ses cases.", confirmer: "Retirer" },
    succes: `${l.nom} retiré de la prise en charge.`,
  });
  const valider = () => run("valider", () => validerCasesPec(undefined, fd({ entityType: t.entite.type, entityId: t.entite.id })), {
    succes: `${pluriel(t.aValider, "case validée", "cases validées")} : l'assistante en est prévenue.`,
  });

  const ouvrir = (l: LigneVue, colonne: ColonnePec, cases: CaseVue[]) => {
    // Les repas compris dans l'hôtel, sur une ligne qu'on ne coche pas : la fenêtre de l'hôtel, où ils se lisent.
    if (cases.length === 0 && colonne === "REPAS" && !l.peut.cocher) {
      const h = caseHotel(t, l.beneficiaireId);
      if (h) { setFenetre({ beneficiaireId: l.beneficiaireId, colonne: "HOTELLERIE", caseId: h.id }); return; }
    }
    setFenetre({ beneficiaireId: l.beneficiaireId, colonne, caseId: cases[0]?.id ?? null });
  };

  const compte = (s: CareBeneficiaryStatus) => pros.filter((l) => l.statut === s).length;
  const resume = [
    pluriel(pros.length, "professionnel"),
    compte("APPROVED") ? pluriel(compte("APPROVED"), "accepté") : null,
    compte("PROPOSED") ? `${compte("PROPOSED")} à décider` : null,
    compte("REJECTED") ? pluriel(compte("REJECTED"), "refusé") : null,
  ].filter(Boolean).join(" · ");
  const consigne = delegue
    ? "Cochez ce que chaque professionnel reçoit ; la Direction Marketing décide des montants."
    : selection
      ? "Cliquez une case pour ses détails. Cochez des lignes et des colonnes : leurs cases croisées sont sélectionnées."
      : "Une ligne par professionnel, une colonne par nature : cliquez une case pour ses détails.";
  const scope = t.entite.type === "CONGRESS_NATIONAL" ? "NATIONAL" : "INTERNATIONAL";
  const etapes = React.useMemo(() => etapesDuTableau(t), [t]);
  // L'achat d'un BC demandé depuis la fenêtre d'une case : la fenêtre se referme, le panneau s'ouvre ici.
  const [achatOuvert, setAchatOuvert] = React.useState<string | null>(null);
  const achatCourant = achats.find((a) => a.vue.bcId === achatOuvert) ?? null;
  const acheter = React.useCallback((bcId: string) => { setFenetre(null); setAchatOuvert(bcId); }, []);

  const fenetreOuverte = (() => {
    if (!fenetre) return null;
    const l = lignes.find((x) => x.beneficiaireId === fenetre.beneficiaireId);
    const col = t.colonnes.find((c) => c.cle === fenetre.colonne);
    if (!l || !col) return null;
    return (
      <FenetreCase
        key={`${l.beneficiaireId}:${col.cle}`}
        t={t} ligne={l} colonne={col} cases={casesDeLaCellule(t, l.beneficiaireId, col.cle)} caseInitiale={fenetre.caseId}
        hotel={caseHotel(t, l.beneficiaireId)} achats={achats} onAcheter={acheter} onFermer={fermer}
      />
    );
  })();

  /** UNE LIGNE DU TABLEAU — un professionnel, ou le groupe. */
  const rendreLigne = (l: LigneVue) => {
    const ecartee = l.statut === "REJECTED" || l.statut === "WITHDRAWN";
    const fond = l.estGroupe ? "bg-secondary" : "bg-card";
    const proposee = !l.estGroupe && l.statut === "PROPOSED";
    return (
      <tr key={l.beneficiaireId} className={cn(l.estGroupe && "text-muted-foreground")}>
        <th scope="row" className={cn(TD, COLLE, fond, "z-10 min-w-[12rem] max-w-[16rem] text-left font-normal")}>
          <span className="flex items-start gap-2">
            {selection && ligneSelectionnable(l) && (
              <input type="checkbox" checked={selL.has(l.beneficiaireId)} onChange={() => setSelL((s) => basculer(s, l.beneficiaireId))}
                aria-label={`Sélectionner ${l.nom}`} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
            )}
            <span className="min-w-0">
              <span className={cn("block font-medium text-foreground [overflow-wrap:anywhere]", ecartee && "text-muted-foreground line-through")}>{l.nom}</span>
              {l.qualite && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{l.qualite}</span>}
            </span>
          </span>
        </th>
        <td className={cn(TD, fond)}>
          {l.estGroupe
            ? <Badge tone="neutral" dot={false}>sans objet</Badge>
            : <Badge tone={VALIDATION[l.statut].ton} dot={false}>{VALIDATION[l.statut].libelle}</Badge>}
          {ecartee && l.motif && <span className="mt-1 block max-w-[12rem] text-xs text-muted-foreground [overflow-wrap:anywhere]">Motif : {l.motif}</span>}
          {(l.peut.accepter || l.peut.refuser || l.peut.retirer) && (
            <span className="mt-1.5 flex flex-wrap gap-1">
              {l.peut.accepter && (
                <BoutonDecisif type="button" size="sm" variant={proposee ? "primary" : "ghost"} disabled={busy !== null}
                  confirmation={`Accepter ${l.nom}`} onClick={() => void accepter(l)}>
                  {busy === `dec:${l.beneficiaireId}` && <Loader2 className="h-4 w-4 animate-spin" />} Accepter
                </BoutonDecisif>
              )}
              {l.peut.refuser && (
                <Button type="button" size="sm" variant={proposee ? "outline" : "ghost"} disabled={busy !== null} onClick={() => void refuser(l)}>
                  Refuser
                </Button>
              )}
              {l.peut.retirer && (
                <Button type="button" size="sm" variant="ghost" disabled={busy !== null} aria-label={`Retirer ${l.nom} de la prise en charge`} onClick={() => void retirer(l)}>
                  {busy === `ret:${l.beneficiaireId}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                </Button>
              )}
            </span>
          )}
        </td>
        {t.colonnes.map((col) => {
          const cases = casesDeLaCellule(t, l.beneficiaireId, col.cle);
          const touchee = eclairees ? cases.some((c) => eclairees.has(c.id)) : false;
          return (
            <td key={col.cle} className={cn(TD, fond)}>
              <Cellule
                colonne={col} ligne={l} cases={cases} hotel={caseHotel(t, l.beneficiaireId)} montants={montants}
                visuel={{ choisie: cases.length > 0 && lignesChoisies.has(l.beneficiaireId) && selC.has(col.cle), eclairee: touchee, attenuee: eclairees !== null && !touchee }}
                postes={l.estGroupe ? t.postesHistoriques.filter((p) => p.colonne === col.cle) : []}
                onOuvrir={() => ouvrir(l, col.cle, cases)} onPoste={allerAuPoste}
              />
            </td>
          );
        })}
        {totaux && (
          <td className={cn(TD, fond, "whitespace-nowrap text-right font-semibold tabular-nums text-foreground")}>
            {l.estGroupe ? <span className="text-xs font-normal text-muted-foreground">hors avantages</span> : l.totalDzd !== null ? formatCurrency(l.totalDzd) : "—"}
          </td>
        )}
      </tr>
    );
  };

  /**
   * LA LIGNE « AJOUTER UN PROFESSIONNEL » (Direction, 10/12/2026 : « une case pour ajouter une ligne d'un professionnel, pas en
   * haut à droite ») — sous le dernier professionnel, avant le groupe : là où la ligne du nouveau venu apparaîtra. Ouverte, elle
   * porte le formulaire d'ajout, qui reste à l'écran quand le tableau défile de côté : collé à gauche, jamais plus large que la
   * partie VISIBLE du cadre (`100cqw` — le cadre est un conteneur ; `100vw` débordait sur téléphone et sous le menu latéral).
   */
  const nbColonnes = 2 + t.colonnes.length + (totaux ? 1 : 0);
  const ligneAjout = t.peut.ajouterProfessionnel && (ajout ? (
    <tr>
      <td colSpan={nbColonnes} className={cn(TD, "bg-card p-0")}>
        <div className="sticky left-0 w-full max-w-[min(40rem,100cqw)] space-y-2 p-3">
          <p className="text-sm font-semibold">Ajouter un professionnel</p>
          <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
          <AddBeneficiaryForm
            scope={scope} requestId={t.entite.id} directory={directory} busy={busy === "ajout"}
            onCancel={() => { setAjout(false); setError(null); }}
            onSubmit={(f) => void run("ajout", () => addCareBeneficiary(undefined, f), {
              // Ajouté par la Direction Marketing (ou le Super Admin) : accepté d'office (08/12/2026).
              succes: t.regard === "DIRECTION" ? "Professionnel ajouté et accepté." : "Professionnel ajouté — la Direction Marketing l'accepte ou le refuse.",
            })
              .then((ok) => { if (ok) setAjout(false); })}
          />
        </div>
      </td>
    </tr>
  ) : (
    <tr>
      <td className={cn(TD, COLLE, "z-10 min-w-[12rem] max-w-[16rem] bg-card")}>
        <button type="button" disabled={busy !== null} onClick={() => setAjout(true)}
          className="inline-flex min-h-9 w-full items-center gap-1.5 rounded-md border border-dashed border-primary/40 px-2.5 py-1.5 text-left text-sm font-medium text-primary transition hover:border-primary hover:bg-primary/5 disabled:opacity-50">
          <UserPlus className="h-4 w-4 shrink-0" /> Ajouter un professionnel
        </button>
      </td>
      <td colSpan={nbColonnes - 1} className={cn(TD, "bg-card")} />
    </tr>
  ));

  return (
    <section id="tableau-pec" aria-labelledby="tableau-pec-titre" className="min-w-0 scroll-mt-20 space-y-3 rounded-[var(--radius)] border border-border bg-card px-4 py-4 shadow-sm sm:px-5">
      {/* L'adresse d'avant (« #professionnels », après la création d'une prise en charge) mène ici. */}
      <span id="professionnels" className="block scroll-mt-20" aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 id="tableau-pec-titre" className="text-base font-semibold">Prise en charge des professionnels</h2>
          <p className="text-xs text-muted-foreground">{resume}</p>
          <p className="text-xs text-muted-foreground">{consigne}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {t.peut.validerCases && t.aValider > 0 && (
            <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation={`Valider les cases cochées (${t.aValider})`} onClick={() => void valider()}>
              {busy === "valider" && <Loader2 className="h-4 w-4 animate-spin" />} Valider les cases cochées ({t.aValider})
            </BoutonDecisif>
          )}
        </div>
      </div>
      <LaSuiteDuTableau t={t} etapes={etapes.values()} />

      {/* Formulaire d'ajout ouvert : l'erreur se lit à côté de lui, dans sa ligne du tableau. */}
      {!ajout && <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>}

      {pros.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {!t.peut.ajouterProfessionnel
            ? "Aucun professionnel pour l'instant."
            : t.regard === "DIRECTION"
              ? "Aucun professionnel pour l'instant — ajoutez ceux que la prise en charge concerne par la ligne « Ajouter un professionnel » du tableau : ajoutés par la Direction Marketing, ils sont acceptés d'office."
              : "Aucun professionnel pour l'instant — ajoutez ceux que la prise en charge concerne par la ligne « Ajouter un professionnel » du tableau : la Direction Marketing accepte ou refuse chacun."}
        </p>
      )}

      {/* LE TABLEAU défile de côté DANS son cadre sur un petit écran ; la colonne « Professionnel » reste à l'écran. Le cadre est un
          conteneur (`container-type`) : le formulaire d'ajout ouvert se règle sur sa largeur visible. */}
      <div className="max-w-full overflow-x-auto rounded-lg border border-border [container-type:inline-size]">
        <table className="w-full min-w-max border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              <th scope="col" className={cn(TH, COLLE, "z-20 min-w-[12rem]")}>Professionnel</th>
              <th scope="col" className={cn(TH, "min-w-[8rem]")}>Validation</th>
              {t.colonnes.map((col) => (
                <th key={col.cle} scope="col" title={`${col.libelle} — ${col.aide}`} className={cn(TH, "min-w-[7.75rem]")}>
                  <span className="flex flex-col gap-1">
                    <span className="flex items-center gap-1.5">
                      {selection && (
                        <input type="checkbox" checked={selC.has(col.cle)} onChange={() => setSelC((s) => basculer(s, col.cle))}
                          aria-label={`Sélectionner la colonne ${col.libelle}`} className="h-4 w-4 shrink-0 accent-primary" />
                      )}
                      <span className="font-semibold text-foreground">{col.court}</span>
                    </span>
                    <span className={cn("w-max rounded px-1.5 py-px text-[10px] font-bold uppercase tracking-wide", STYLE_VOIE[col.voie])}>{ETIQUETTE_VOIE[col.voie]}</span>
                  </span>
                </th>
              ))}
              {totaux && <th scope="col" className={cn(TH, "text-right")}>Total</th>}
            </tr>
          </thead>
          <tbody>
            {lignes.filter((l) => !l.estGroupe).map(rendreLigne)}
            {ligneAjout}
            {lignes.filter((l) => l.estGroupe).map(rendreLigne)}
          </tbody>
          {totaux && (
            <tfoot>
              <tr>
                <th scope="row" className={cn(TF, COLLE, "z-10 text-left")}>Total accepté</th>
                <td className={TF} />
                {t.colonnes.map((col) => {
                  const v = totaux.parColonne[col.cle];
                  return <td key={col.cle} className={TF}>{v ? formatCurrency(v) : "—"}</td>;
                })}
                <td className={cn(TF, "text-right")}>{formatCurrency(totaux.total)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* LA BARRE DE LA SÉLECTION — collée en bas de l'écran tant que la carte est visible. */}
      {selection && (selL.size > 0 || selC.size > 0) && (
        <div role="region" aria-label="Cases sélectionnées" className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-lg bg-foreground px-3 py-2 pr-16 text-sm text-background shadow-lg">
          <span className="min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">{phraseSelection}</span>
          <Button type="button" size="sm" variant="secondary" onClick={toutDeselectionner}>Tout désélectionner</Button>
          {t.peut.demanderDevis && <Button type="button" size="sm" variant="secondary" disabled={choisies.length === 0} onClick={() => setGeste("devis")}>Demander un devis</Button>}
          {t.peut.joindrePiece && <Button type="button" size="sm" variant="secondary" disabled={choisies.length === 0} onClick={() => setGeste("piece")}>Joindre une pièce</Button>}
          {(t.peut.preparerBc || t.peut.demanderPaiement) && (
            <Button type="button" size="sm" disabled={choisies.length === 0} onClick={() => setGeste("bc")}>Préparer le BC et les paiements</Button>
          )}
        </div>
      )}

      {/* LES BROUILLONS DE BC EN ATTENTE DE CONFIRMATION (recette du 20/12/2026, PN12) — la Direction Marketing seulement. */}
      {t.peut.preparerBc && (
        <BrouillonsBcPec entityType={t.entite.type} entityId={t.entite.id}
          cle={[...new Set(t.cases.map((c) => c.brouillonBc?.id).filter(Boolean))].sort().join(",")} />
      )}

      {/* LES PIÈCES — jamais pour le délégué demandeur. */}
      {!delegue && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-sm font-semibold">Pièces de la prise en charge</h3>
            <span className="text-xs text-muted-foreground">Cliquez une pièce : ses cases s&apos;éclairent dans le tableau.</span>
          </div>
          <PiecesDuTableau t={t} eclairee={eclairee} onEclairer={setEclairee} />
        </div>
      )}

      {/* LE BUDGET — EN DERNIER (Direction, 10/12/2026 : « à la fin, on choisit le budget ») : choisi par la Direction une fois le
          tableau rempli, lu par les autres, jamais montré au délégué (`t.budget` nul). */}
      {t.budget && (
        <div className="border-t border-border pt-3">
          <BudgetDeLaPriseEnCharge t={t} />
        </div>
      )}

      {fenetreOuverte}
      {achatCourant && <PanneauAchatBc achat={achatCourant} open onClose={() => setAchatOuvert(null)} />}
      {geste === "devis" && <FenetreDevis t={t} cases={choisies} onFermer={() => setGeste(null)} onFait={() => { setGeste(null); toutDeselectionner(); }} />}
      {geste === "piece" && <FenetrePiece t={t} cases={choisies} onFermer={() => setGeste(null)} onFait={() => { setGeste(null); toutDeselectionner(); }} />}
      {geste === "bc" && <FenetreBcEtPaiements t={t} cases={choisies} onFermer={() => setGeste(null)} />}
    </section>
  );
}
