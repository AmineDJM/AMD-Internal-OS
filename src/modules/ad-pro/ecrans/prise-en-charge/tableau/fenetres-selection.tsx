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
import { lirePiecePecAvantDepot } from "../../../actions-prise-en-charge-lecture";
import { ecartAuTotal, repartirLecture, type CaseARepartir, type RepartitionLecture } from "../../../domaine/prise-en-charge/repartition-lecture";
import { ChampAnnuaire } from "@/components/directory/champ-annuaire";
import { BandeauLecture, MarqueIa } from "../../postes/depot-devis";
import { lireMontant, nomDeLaCase, pluriel } from "./regles";
import { BudgetDuGeste, PHRASE_SANS_BUDGET } from "./budget";
import { ApercuBrouillonBcPec } from "./apercu-bc-pec";

/**
 * LES TROIS FENÊTRES DE LA SÉLECTION (lignes × colonnes) — « Demander un devis » (une demande à l'assistante pour toutes les
 * cases, même de colonnes différentes), « Joindre une pièce » (devis, pro forma, reçu, facture : un montant par case — lue par
 * l'IA et répartie par nom et nature, le fournisseur pris dans l'annuaire, 20/12/2026),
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

/**
 * JOINDRE UNE PIÈCE — le fournisseur vient de l'ANNUAIRE, et la pièce se LIT (recette du 20/12/2026, PN9).
 *
 *   • Le fournisseur : le champ annuaire (chercher, « Ajouter à l'annuaire ») ; la fiche retenue part avec la pièce
 *     (`fournisseurId`, revérifiée au serveur) — le BC en tirera l'adresse, le RC, le NIF, le RIB.
 *   • Le fichier choisi est lu par l'IA (`lirePiecePecAvantDepot`, rien n'est écrit) : la référence, l'émetteur, le total
 *     imprimé, et le montant de chaque case — réparti par NOM du professionnel et NATURE (`repartirLecture`), jamais par
 *     l'ordre. Une case ambiguë reste vide et dit pourquoi ; un total qui ne tombe pas juste s'annonce. Chaque montant
 *     reste à vérifier et se corrige avant « Joindre la pièce ».
 */
export function FenetrePiece({ t, cases, onFermer, onFait }: FenetreSelection) {
  const { busy, error, setError, run } = useKeyedAction();
  const formId = React.useId();
  const [montants, setMontants] = React.useState<Record<string, string>>({});
  // Ce que la lecture a rempli, tant que la personne ne l'a pas changé — et ce qu'elle dit de chaque case.
  const [parIa, setParIa] = React.useState<Set<string>>(new Set());
  const [raisons, setRaisons] = React.useState<Record<string, string>>({});
  const [lecture, setLecture] = React.useState<{ etat: React.ComponentProps<typeof BandeauLecture>["etat"]; phrase: string } | null>(null);
  const [totalImprime, setTotalImprime] = React.useState<number | null>(null);
  const [nonAttribuees, setNonAttribuees] = React.useState<RepartitionLecture["nonAttribuees"]>([]);
  const [fournisseurLu, setFournisseurLu] = React.useState<{ nom: string; version: number } | null>(null);
  const [referenceLue, setReferenceLue] = React.useState(false);
  const reference = React.useRef<HTMLInputElement>(null);
  const numeroLecture = React.useRef(0);
  // L'état courant, lu au retour (asynchrone) de la lecture — pas celui figé au moment du choix du fichier.
  const parIaRef = React.useRef(parIa);
  parIaRef.current = parIa;
  const referenceLueRef = React.useRef(referenceLue);
  referenceLueRef.current = referenceLue;

  const lus = cases.map((c) => ({ c, n: lireMontant(montants[c.id] ?? "") }));
  const illisible = lus.find((x) => x.n !== null && Number.isNaN(x.n));
  const total = lus.reduce((s, x) => s + (x.n !== null && !Number.isNaN(x.n) ? x.n : 0), 0);
  const ecart = lecture?.etat === "lu" ? ecartAuTotal(total, totalImprime) : null;

  const lire = async (f: File) => {
    const n = ++numeroLecture.current;
    setLecture({ etat: "lecture", phrase: "L'IA lit la pièce…" });
    let r: Awaited<ReturnType<typeof lirePiecePecAvantDepot>>;
    try {
      const avecFichier = new FormData();
      avecFichier.set("fichier", f);
      r = await lirePiecePecAvantDepot(fd({ entityType: t.entite.type, entityId: t.entite.id }, avecFichier));
    } catch {
      r = { ok: false, raison: "La lecture a échoué : remplissez les champs depuis le papier." };
    }
    if (n !== numeroLecture.current) return; // un autre fichier a été choisi entre-temps
    if (!r.ok) { setLecture({ etat: "echec", phrase: r.raison }); return; }
    const aRepartir: CaseARepartir[] = cases.map((c) => {
      const ligne = t.lignes.find((l) => l.beneficiaireId === c.beneficiaireId);
      return { id: c.id, personne: ligne && !ligne.estGroupe ? ligne.nom : null, kind: c.kind };
    });
    const rep = repartirLecture(r.lignes, aRepartir, r.montant);
    // Une case que la lecture laisse vide garde ce que la personne y a tapé ; seul un montant d'une lecture précédente
    // s'efface (recette du 20/12/2026).
    const precedentes = parIaRef.current;
    setMontants((m) => {
      const suite = { ...m };
      for (const c of cases) {
        const v = rep.montants[c.id];
        suite[c.id] = v != null ? String(v) : precedentes.has(c.id) ? "" : (m[c.id] ?? "");
      }
      return suite;
    });
    setParIa(new Set(cases.filter((c) => rep.montants[c.id] != null).map((c) => c.id)));
    setRaisons(rep.raisons);
    setNonAttribuees(rep.nonAttribuees);
    setTotalImprime(r.montant);
    if (r.fournisseur) setFournisseurLu((v) => ({ nom: r.fournisseur as string, version: (v?.version ?? 0) + 1 }));
    if (r.reference && reference.current && (!reference.current.value.trim() || referenceLueRef.current)) { reference.current.value = r.reference; setReferenceLue(true); }
    setLecture({ etat: "lu", phrase: r.phrase });
  };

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
          <Button type="submit" form={formId} size="sm" disabled={busy !== null || cases.length === 0 || lecture?.etat === "lecture"}>
            {busy === "piece" && <Loader2 className="h-4 w-4 animate-spin" />} Joindre la pièce
          </Button>
        </div>
      )}>
      <form id={formId} className="space-y-3" onSubmit={(e) => { e.preventDefault(); envoyer(new FormData(e.currentTarget)); }}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LIBELLE}>
            Fichier <span className="font-normal">— l&apos;IA le lit</span>
            <input name="fichier" type="file" required accept="application/pdf,image/*" className="mt-1 block w-full min-w-0 text-xs"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void lire(f); else { numeroLecture.current += 1; setLecture(null); } }} />
          </label>
          <label className={LIBELLE}>
            Type
            <select name="type" defaultValue="DEVIS" className={CHAMP}>
              {TYPES.map((ty) => <option key={ty} value={ty}>{LIBELLE_TYPE_PIECE[ty]}</option>)}
            </select>
          </label>
          <div className={LIBELLE}>
            Fournisseur
            <ChampAnnuaire name="fournisseur" nameId="fournisseurId" required lu={fournisseurLu} className="mt-1" placeholder="Chercher l'agence, l'hôtel, l'organisateur dans l'annuaire" />
          </div>
          <label className={LIBELLE}>
            Référence (facultatif){referenceLue && <MarqueIa />}
            <input ref={reference} name="reference" placeholder="N° de la pièce" className={CHAMP} onChange={() => setReferenceLue(false)} />
          </label>
        </div>
        {lecture && <div className="text-xs"><BandeauLecture etat={lecture.etat} phrase={lecture.phrase} /></div>}
        <fieldset className="space-y-2">
          <legend className={LIBELLE}>Montant de chaque case (DZD)</legend>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {cases.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 px-3 py-2">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{nomDeLaCase(t, c)}{parIa.has(c.id) && <MarqueIa />}</span>
                  <input
                    inputMode="decimal" aria-label={`Montant — ${nomDeLaCase(t, c)}`} placeholder="Laisser vide si la pièce ne le dit pas"
                    value={montants[c.id] ?? ""}
                    onChange={(e) => {
                      setMontants((m) => ({ ...m, [c.id]: e.target.value }));
                      setParIa((s) => { if (!s.has(c.id)) return s; const n = new Set(s); n.delete(c.id); return n; });
                    }}
                    className={cn(CHAMP, "mt-0 tabular-nums sm:w-56")}
                  />
                </div>
                {lecture?.etat === "lu" && raisons[c.id] && <p className="text-[11px] text-muted-foreground">{raisons[c.id]}</p>}
              </li>
            ))}
          </ul>
          <p className="text-right text-sm font-semibold tabular-nums">
            Total : {formatCurrency(total)}{lecture?.etat === "lu" && totalImprime != null && <span className="font-normal text-muted-foreground"> · imprimé {formatCurrency(totalImprime)}</span>}
          </p>
          {ecart && <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{ecart}</p>}
          {lecture?.etat === "lu" && nonAttribuees.length > 0 && (
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              Lignes lues non réparties : {nonAttribuees.map((l) => `« ${l.designation} »${l.montant != null ? ` (${formatCurrency(l.montant)})` : ""} — ${l.raison}`).join(" · ")}.
            </p>
          )}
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

  // LE BROUILLON S'OUVRE AUSSITÔT (recette du 20/12/2026, PN12) : « Préparer le BC » ne numérote plus — il retient les cases
  // dans un brouillon, relu et confirmé ici même.
  const [brouillon, setBrouillon] = React.useState<string | null>(null);
  const preparer = async (cle: string, fournisseur: string, ids: string[]) => {
    let id: string | null = null;
    const ok = await run(`bc:${cle}`, async () => {
      const r = await preparerBcPec(undefined, fd({ entityType: t.entite.type, entityId: t.entite.id, cases: JSON.stringify(ids), ...avecBudget(`bc:${cle}`) }));
      id = r.ok ? r.id ?? null : null;
      return r;
    }, { succes: `Brouillon de BC préparé pour ${fournisseur} : relisez-le, puis confirmez-le.` });
    if (ok && id) setBrouillon(id);
  };
  const payer = (pieceId: string) => run(`paie:${pieceId}`, () => demanderPaiementPiecePec(undefined, fd({ id: pieceId, ...avecBudget(`paie:${pieceId}`) })), {
    succes: "Paiement demandé : il part au centre de paiement.",
  });

  const rien = r.bc.length === 0 && r.direct.length === 0;
  if (brouillon) return <ApercuBrouillonBcPec brouillonId={brouillon} onClose={onFermer} />;
  return (
    <Sheet open onClose={onFermer} title="Préparer le BC et les paiements" description={`${pluriel(cases.length, "case")} sélectionnée${cases.length > 1 ? "s" : ""}`} width="lg"
      footer={<div className="flex justify-end"><Button type="button" variant="outline" size="sm" onClick={onFermer}>Fermer</Button></div>}>
      <div className="space-y-3 text-sm">
        {r.bc.map((g) => (
          <section key={g.cle} className="space-y-2 rounded-lg border border-border p-3">
            <h3 className="font-semibold [overflow-wrap:anywhere]">BC — {g.fournisseur}</h3>
            <ListeDesCases t={t} cases={lignes(g.casesIds)} />
            <BudgetDuGeste t={t} valeur={budgetDe(`bc:${g.cle}`)} libelleAria={`Budget du BC ${g.fournisseur}`}
              onChange={(id) => setBudgets((b) => ({ ...b, [`bc:${g.cle}`]: id }))} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>Total du BC <span className="font-semibold tabular-nums">{formatCurrency(g.totalDzd)}</span></span>
              {t.peut.preparerBc && (
                <BoutonDecisif type="button" size="sm" disabled={busy !== null} confirmation={`Préparer le brouillon du BC ${g.fournisseur}`}
                  onClick={() => void preparer(g.cle, g.fournisseur, g.casesIds)}>
                  {busy === `bc:${g.cle}` && <Loader2 className="h-4 w-4 animate-spin" />} Préparer le BC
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
