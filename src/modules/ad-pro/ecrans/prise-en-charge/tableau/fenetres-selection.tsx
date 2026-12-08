"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { Sheet } from "@/components/ui/sheet";
import { useKeyedAction } from "@/components/shared/use-action";
import { cn, formatCurrency } from "@/lib/utils";
import {
  LIBELLE_ETAT_CASE,
  LIBELLE_TYPE_PIECE,
  regrouperSelection,
  type CaseVue,
  type TableauPec,
  type TypePiece,
} from "../../../domaine/prise-en-charge/tableau";
import { demanderDevisPec, demanderPaiementPiecePec, joindrePiecePec, preparerBcPec } from "../../../actions-prise-en-charge-tableau";
import { lireMontant, nomDeLaCase, pluriel } from "./regles";
import { BudgetDuGeste, PHRASE_SANS_BUDGET } from "./budget";

/**
 * LES TROIS FENÊTRES DE LA SÉLECTION (lignes × colonnes) — « Demander un devis » (une demande à l'assistante pour toutes les
 * cases, même de colonnes différentes), « Joindre une pièce » (devis, pro forma, reçu, facture : un montant par case),
 * « Préparer le BC et les paiements » (ce que `regrouperSelection` en ferait, AVANT d'agir : un BC par agence, un paiement
 * direct par pièce, et les cases laissées de côté, avec leur raison).
 */

const CHAMP = "mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-base outline-none focus:border-primary/60 sm:text-sm";
const LIBELLE = "block text-xs font-medium text-muted-foreground";
const fd = (o: Record<string, string>, base = new FormData()) => { for (const [k, v] of Object.entries(o)) base.set(k, v); return base; };

interface FenetreSelection {
  t: TableauPec;
  cases: CaseVue[];
  onFermer: () => void;
  /** Le geste a abouti : la sélection se vide. */
  onFait: () => void;
}

function ListeDesCases({ t, cases, montants = true }: { t: TableauPec; cases: CaseVue[]; montants?: boolean }) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border text-sm">
      {cases.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
          <span className="min-w-0 [overflow-wrap:anywhere]">{nomDeLaCase(t, c)}</span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {montants && c.montantDzd !== null ? formatCurrency(c.montantDzd) : LIBELLE_ETAT_CASE[c.etat]}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function FenetreDevis({ t, cases, onFermer, onFait }: FenetreSelection) {
  const { busy, error, setError, run } = useKeyedAction();
  const [note, setNote] = React.useState("");
  const envoyer = () => run("devis", () => demanderDevisPec(undefined, fd({
    entityType: t.entite.type, entityId: t.entite.id, cases: JSON.stringify(cases.map((c) => c.id)), ...(note.trim() ? { note: note.trim() } : {}),
  })), { succes: "Demande de devis envoyée à l'assistante." }).then((ok) => { if (ok) onFait(); });
  return (
    <Sheet open onClose={onFermer} title="Demander un devis" description={`${pluriel(cases.length, "case")} pour l'assistante`} width="lg"
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onFermer}>Annuler</Button>
          <Button type="button" size="sm" disabled={busy !== null || cases.length === 0} onClick={() => void envoyer()}>
            {busy === "devis" && <Loader2 className="h-4 w-4 animate-spin" />} Envoyer à l&apos;assistante
          </Button>
        </div>
      )}>
      <div className="space-y-3">
        <ListeDesCases t={t} cases={cases} montants={false} />
        <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground">
          Une seule demande pour toutes ces cases, même de colonnes différentes : l&apos;assistante demande un devis commun, puis le rattache aux cases.
        </p>
        <label className={LIBELLE}>
          Note (facultatif)
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={CHAMP} placeholder="Agence à consulter, délai…" />
        </label>
        <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      </div>
    </Sheet>
  );
}

const TYPES: TypePiece[] = ["DEVIS", "PRO_FORMA", "RECU", "FACTURE"];

export function FenetrePiece({ t, cases, onFermer, onFait }: FenetreSelection) {
  const { busy, error, setError, run } = useKeyedAction();
  const formId = React.useId();
  const [montants, setMontants] = React.useState<Record<string, string>>({});
  const lus = cases.map((c) => ({ c, n: lireMontant(montants[c.id] ?? "") }));
  const illisible = lus.find((x) => x.n !== null && Number.isNaN(x.n));
  const total = lus.reduce((s, x) => s + (x.n !== null && !Number.isNaN(x.n) ? x.n : 0), 0);

  const envoyer = (form: FormData) => {
    if (illisible) { setError(`Montant illisible pour « ${nomDeLaCase(t, illisible.c)} » : écrivez un nombre, par exemple 145000 ou 145 000,50.`); return; }
    void run("piece", () => joindrePiecePec(undefined, fd({
      entityType: t.entite.type, entityId: t.entite.id,
      cases: JSON.stringify(lus.map((x) => ({ id: x.c.id, montantDzd: x.n }))),
    }, form)), { succes: `Pièce jointe : elle couvre ${pluriel(cases.length, "case")}.` }).then((ok) => { if (ok) onFait(); });
  };

  return (
    <Sheet open onClose={onFermer} title="Joindre une pièce" description={`Pour ${pluriel(cases.length, "case")} sélectionnée${cases.length > 1 ? "s" : ""}`} width="lg"
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onFermer}>Annuler</Button>
          <Button type="submit" form={formId} size="sm" disabled={busy !== null || cases.length === 0}>
            {busy === "piece" && <Loader2 className="h-4 w-4 animate-spin" />} Joindre la pièce
          </Button>
        </div>
      )}>
      <form id={formId} className="space-y-3" onSubmit={(e) => { e.preventDefault(); envoyer(new FormData(e.currentTarget)); }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LIBELLE}>
            Type
            <select name="type" defaultValue="DEVIS" className={CHAMP}>
              {TYPES.map((ty) => <option key={ty} value={ty}>{LIBELLE_TYPE_PIECE[ty]}</option>)}
            </select>
          </label>
          <label className={LIBELLE}>
            Fournisseur
            <input name="fournisseur" required placeholder="Agence, hôtel, organisateur…" className={CHAMP} />
          </label>
          <label className={LIBELLE}>
            Référence (facultatif)
            <input name="reference" placeholder="N° de la pièce" className={CHAMP} />
          </label>
          <label className={LIBELLE}>
            Fichier
            <input name="fichier" type="file" required accept="application/pdf,image/*" className="mt-1 block w-full min-w-0 text-xs" />
          </label>
        </div>
        <fieldset className="space-y-2">
          <legend className={LIBELLE}>Montant de chaque case (DZD)</legend>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {cases.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{nomDeLaCase(t, c)}</span>
                <input
                  inputMode="decimal" aria-label={`Montant — ${nomDeLaCase(t, c)}`} placeholder="Laisser vide si la pièce ne le dit pas"
                  value={montants[c.id] ?? ""} onChange={(e) => setMontants((m) => ({ ...m, [c.id]: e.target.value }))}
                  className={cn(CHAMP, "mt-0 tabular-nums sm:w-56")}
                />
              </li>
            ))}
          </ul>
          <p className="text-right text-sm font-semibold tabular-nums">Total : {formatCurrency(total)}</p>
        </fieldset>
        <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground">
          Jointe par la Direction Marketing, la pièce est acceptée d&apos;office ; jointe par l&apos;assistante, la Direction Marketing l&apos;accepte.
        </p>
        <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      </form>
    </Sheet>
  );
}

/** Reste ouverte après un geste : le tableau revient du serveur et la fenêtre se recalcule (le BC préparé passe « laissé de
 *  côté : dans un bc »), pour enchaîner avec les paiements directs. */
export function FenetreBcEtPaiements({ t, cases, onFermer }: Omit<FenetreSelection, "onFait">) {
  const { busy, error, setError, run } = useKeyedAction();
  const r = regrouperSelection(t, cases.map((c) => c.id));
  const caseDe = (id: string) => t.cases.find((c) => c.id === id);
  const lignes = (ids: string[]) => ids.map(caseDe).filter((c): c is CaseVue => Boolean(c));

  // LE BUDGET DE CHAQUE BC, DE CHAQUE PAIEMENT (08/12/2026) : celui de la prise en charge (« »), sauf choix de la Direction.
  const [budgets, setBudgets] = React.useState<Record<string, string>>({});
  const budgetDe = (cle: string) => budgets[cle] ?? "";
  const avecBudget = (cle: string): Record<string, string> => (budgetDe(cle) ? { budgetCategoryId: budgetDe(cle) } : {});
  // Sans budget sur la prise en charge, la Direction en choisit un ici pour ce BC, ou d'abord en tête du tableau.
  const sansBudget = Boolean(t.budget && !t.budget.categoryId && t.peut.choisirBudget);

  const preparer = (fournisseur: string, ids: string[]) => run(`bc:${fournisseur}`, () => preparerBcPec(undefined, fd({
    entityType: t.entite.type, entityId: t.entite.id, cases: JSON.stringify(ids), ...avecBudget(`bc:${fournisseur}`),
  })), { succes: `BC préparé pour ${fournisseur}.` });
  const payer = (pieceId: string) => run(`paie:${pieceId}`, () => demanderPaiementPiecePec(undefined, fd({ id: pieceId, ...avecBudget(`paie:${pieceId}`) })), {
    succes: "Paiement demandé : il part au centre de paiement.",
  });

  const rien = r.bc.length === 0 && r.direct.length === 0;
  return (
    <Sheet open onClose={onFermer} title="Préparer le BC et les paiements" description={`${pluriel(cases.length, "case")} sélectionnée${cases.length > 1 ? "s" : ""}`} width="lg"
      footer={<div className="flex justify-end"><Button type="button" variant="outline" size="sm" onClick={onFermer}>Fermer</Button></div>}>
      <div className="space-y-3 text-sm">
        {r.bc.map((g) => (
          <section key={g.fournisseur} className="space-y-2 rounded-lg border border-border p-3">
            <h3 className="font-semibold [overflow-wrap:anywhere]">BC — {g.fournisseur}</h3>
            <ListeDesCases t={t} cases={lignes(g.casesIds)} />
            <BudgetDuGeste t={t} valeur={budgetDe(`bc:${g.fournisseur}`)} libelleAria={`Budget du BC ${g.fournisseur}`}
              onChange={(id) => setBudgets((b) => ({ ...b, [`bc:${g.fournisseur}`]: id }))} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Total du BC <span className="font-semibold tabular-nums">{formatCurrency(g.totalDzd)}</span></span>
              {t.peut.preparerBc && (
                <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation={`Préparer le BC ${g.fournisseur}`}
                  onClick={() => void preparer(g.fournisseur, g.casesIds)}>
                  {busy === `bc:${g.fournisseur}` && <Loader2 className="h-4 w-4 animate-spin" />} Préparer le BC
                </BoutonDecisif>
              )}
            </div>
          </section>
        ))}
        {r.direct.map((g) => {
          const piece = g.pieceId ? t.pieces.find((p) => p.id === g.pieceId) ?? null : null;
          const autres = piece ? piece.casesIds.filter((id) => !g.casesIds.includes(id)).length : 0;
          return (
            <section key={g.pieceId ?? g.casesIds.join(",")} className="space-y-2 rounded-lg border border-border p-3">
              <h3 className="font-semibold [overflow-wrap:anywhere]">
                Paiement direct — {piece ? `${LIBELLE_TYPE_PIECE[piece.type]}${piece.reference ? ` ${piece.reference}` : ""} · ${piece.fournisseur}` : g.fournisseur ?? "sans pièce acceptée"}
              </h3>
              <ListeDesCases t={t} cases={lignes(g.casesIds)} />
              {autres > 0 && <p className="text-xs text-muted-foreground">La pièce couvre aussi {pluriel(autres, "autre case", "autres cases")} : le paiement porte sur toute la pièce.</p>}
              {piece && (
                <BudgetDuGeste t={t} valeur={budgetDe(`paie:${piece.id}`)} libelleAria={`Budget du paiement ${piece.fournisseur}`}
                  onChange={(id) => setBudgets((b) => ({ ...b, [`paie:${piece.id}`]: id }))} />
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>Total <span className="font-semibold tabular-nums">{formatCurrency(g.totalDzd)}</span></span>
                {piece && t.peut.demanderPaiement && piece.peut.demanderPaiement ? (
                  <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation="Demander le paiement de la pièce"
                    onClick={() => void payer(piece.id)}>
                    {busy === `paie:${piece.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Demander le paiement
                  </BoutonDecisif>
                ) : !piece ? (
                  <span className="text-xs text-muted-foreground">Joignez d&apos;abord une pro forma ou un reçu.</span>
                ) : null}
              </div>
            </section>
          );
        })}
        {r.ecartees.length > 0 && (
          <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            Laissées de côté : {r.ecartees.map((e) => { const c = caseDe(e.caseId); return `${c ? nomDeLaCase(t, c) : "une case"} (${e.raison})`; }).join(" · ")}.
          </p>
        )}
        {rien && <p className="text-muted-foreground">Aucune case acceptée et pas encore engagée dans cette sélection.</p>}
        {sansBudget && !rien && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{PHRASE_SANS_BUDGET}</p>}
        <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground">
          Le BC part ensuite comme aujourd&apos;hui : finalisation par l&apos;assistante, visa du DG au-dessus du seuil, signature des Finances. Un paiement direct passe par le centre de paiement.
        </p>
        <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
      </div>
    </Sheet>
  );
}
