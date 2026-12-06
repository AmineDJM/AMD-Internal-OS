"use client";

import * as React from "react";
import { Loader2, Trash2, UserPlus } from "lucide-react";
import type { CareBeneficiaryStatus } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Retour } from "@/components/ui/retour";
import { useSaisir } from "@/components/ui/dialogue";
import { useKeyedAction } from "@/components/shared/use-action";
import type { BadgeTone } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { addCareBeneficiary, decideCareBeneficiary, removeCareBeneficiary } from "../../actions-prise-en-charge";
import type { PuceCouverture } from "../../domaine/prise-en-charge/couverture";
import { AddBeneficiaryForm, type EntreeAnnuaire } from "./ajout-professionnel";

/** Une ligne de la liste : qui, ce que la prise en charge couvre pour lui, et la décision de la Direction Marketing. */
export interface ProfessionnelVue {
  id: string;
  nom: string;
  sousTitre: string | null;
  /** Fiche de l'annuaire (sinon : profil libre). */
  annuaire: boolean;
  /** La décision, personne par personne (`CareBeneficiary.status`) : REJECTED = refusé, WITHDRAWN = retiré. */
  statut: CareBeneficiaryStatus;
  /** Le motif de la décision, s'il a été dit. */
  noteDecision: string | null;
  puces: PuceCouverture[];
  /** Se retire de la liste : ni accepté, ni engagé (ordre de dépense, ligne de BC) — la règle de `removeCareBeneficiary`. */
  retirable: boolean;
}

const LIBELLE: Record<CareBeneficiaryStatus, string> = { PROPOSED: "à décider", APPROVED: "accepté", REJECTED: "refusé", WITHDRAWN: "retiré" };
const TON: Record<CareBeneficiaryStatus, BadgeTone> = { PROPOSED: "warning", APPROVED: "success", REJECTED: "danger", WITHDRAWN: "neutral" };

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const ecarte = (s: CareBeneficiaryStatus) => s === "REJECTED" || s === "WITHDRAWN";

/** Une puce : verte quand le poste est accordé ; orange sur un professionnel écarté (un poste le nomme encore). */
function Puce({ p, alerte = false }: { p: PuceCouverture; alerte?: boolean }) {
  return (
    <Badge tone={alerte ? "warning" : p.accorde ? "success" : "neutral"} dot={false}
      title={`${p.origines.join(" · ")} — ${p.accorde ? "accordé" : "à valider"}`}>
      {p.libelle}
    </Badge>
  );
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES PROFESSIONNELS D'UNE PRISE EN CHARGE (Direction, 06/12/2026) — une liste compacte, une ligne par personne.
 *
 * Les postes disent CE QUI est pris en charge (billetterie, hôtellerie, inscription…) ; cette liste dit POUR QUI. Chaque
 * ligne porte ce que les postes couvrent pour la personne (`couvertureDesProfessionnels`) et la décision de la Direction
 * Marketing, qui ACCEPTE ou REFUSE chaque professionnel, en plus de valider chaque poste (`decideCareBeneficiary` : ses
 * droits, sa trace d'audit). Un refusé reste dans la liste, barré, avec son motif ; un poste qui le nomme encore se voit.
 * Ajouter (`addCareBeneficiary`) : depuis l'annuaire, en créant le profil, ou en profil libre — le formulaire d'avant.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
export function Professionnels({ scope, requestId, professionnels, groupe, horsListe, directory, peutAjouter, peutRetirer, peutDecider }: {
  scope: "NATIONAL" | "INTERNATIONAL";
  requestId: string;
  professionnels: ProfessionnelVue[];
  /** Les postes qui ne nomment personne : ils couvrent le groupe. */
  groupe: PuceCouverture[];
  /** Les personnes que les fiches des postes nomment, absentes de la liste. */
  horsListe: { nom: string; puces: PuceCouverture[] }[];
  directory: EntreeAnnuaire[];
  peutAjouter: boolean;
  peutRetirer: boolean;
  /** Accepter, refuser : la règle de `decideCareBeneficiary` (vue globale ou validation du module). */
  peutDecider: boolean;
}) {
  const { busy, error, setError, run } = useKeyedAction();
  const saisir = useSaisir();
  const [ajout, setAjout] = React.useState(false);

  const decider = (p: ProfessionnelVue, decision: "APPROVED") =>
    run(`dec:${p.id}`, () => decideCareBeneficiary(undefined, fd({ id: p.id, decision })), { succes: `${p.nom} : prise en charge acceptée.` });
  const refuser = async (p: ProfessionnelVue) => {
    const motif = await saisir({
      titre: `Refuser la prise en charge de ${p.nom} ?`,
      message: "Il reste dans la liste, barré ; la décision se reprend à tout moment.",
      confirmer: "Refuser",
      saisie: { libelle: "Motif (facultatif)", obligatoire: false },
    });
    if (motif === null) return;
    await run(`dec:${p.id}`, () => decideCareBeneficiary(undefined, fd({ id: p.id, decision: "REJECTED", ...(motif ? { note: motif } : {}) })), { succes: `${p.nom} : prise en charge refusée.` });
  };
  const retirer = (p: ProfessionnelVue) => run(`ret:${p.id}`, () => removeCareBeneficiary(undefined, fd({ id: p.id })), {
    confirmer: { titre: `Retirer ${p.nom} de la prise en charge ?`, message: "Sa ligne quitte la liste ; les fiches des postes qui le nomment restent.", confirmer: "Retirer" },
    succes: `${p.nom} retiré de la prise en charge.`,
  });

  const compte = (s: CareBeneficiaryStatus) => professionnels.filter((p) => p.statut === s).length;
  const resume = [
    compte("APPROVED") ? `${compte("APPROVED")} accepté${compte("APPROVED") > 1 ? "s" : ""}` : null,
    compte("PROPOSED") ? `${compte("PROPOSED")} à décider` : null,
    compte("REJECTED") ? `${compte("REJECTED")} refusé${compte("REJECTED") > 1 ? "s" : ""}` : null,
    compte("WITHDRAWN") ? `${compte("WITHDRAWN")} retiré${compte("WITHDRAWN") > 1 ? "s" : ""}` : null,
  ].filter(Boolean).join(" · ");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id="pec-professionnels" className="text-base font-semibold">Professionnels · {professionnels.length}</h2>
          {resume && <p className="text-xs text-muted-foreground">{resume}</p>}
        </div>
        {peutAjouter && !ajout && (
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setAjout(true)}>
            <UserPlus className="h-4 w-4" /> Ajouter un professionnel
          </Button>
        )}
      </div>

      <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>

      {ajout && peutAjouter && (
        <div className="rounded-lg border border-border p-3">
          <AddBeneficiaryForm
            scope={scope} requestId={requestId} directory={directory} busy={busy === "ajout"}
            onCancel={() => setAjout(false)}
            onSubmit={(f) => void run("ajout", () => addCareBeneficiary(undefined, f), { succes: "Professionnel ajouté — la Direction Marketing l'accepte ou le refuse." })
              .then((ok) => { if (ok) setAjout(false); })}
          />
        </div>
      )}

      {groupe.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>Pour le groupe (le poste ne nomme personne) :</span>
          {groupe.map((p) => <Puce key={`${p.cle}:${p.libelle}`} p={p} />)}
        </div>
      )}

      {professionnels.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aucun professionnel pour l&apos;instant — ajoutez ceux que la prise en charge concerne : la Direction Marketing accepte ou refuse chacun.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {professionnels.map((p) => {
            const horsJeu = ecarte(p.statut);
            return (
              <li key={p.id} className={cn("flex flex-col gap-2 px-3 py-2.5 text-sm sm:flex-row sm:items-center", horsJeu && "bg-secondary/30")}>
                <div className="min-w-0 sm:w-60 sm:shrink-0">
                  <span className={cn("block font-medium [overflow-wrap:anywhere]", horsJeu && "text-muted-foreground line-through")}>{p.nom}</span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    {[p.sousTitre, p.annuaire ? null : "profil libre"].filter(Boolean).join(" · ") || " "}
                  </span>
                  {horsJeu && p.noteDecision && <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">Motif : {p.noteDecision}</span>}
                </div>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
                  {p.puces.length === 0
                    ? <span className="text-xs text-muted-foreground">{horsJeu ? "—" : "aucun poste ne le nomme encore"}</span>
                    : p.puces.map((x) => <Puce key={`${x.cle}:${x.libelle}`} p={x} alerte={horsJeu} />)}
                  {horsJeu && p.puces.length > 0 && <span className="text-xs text-warning">encore sur un poste</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <Badge tone={TON[p.statut]} dot={false}>{LIBELLE[p.statut]}</Badge>
                  {peutDecider && (p.statut === "PROPOSED" || p.statut === "REJECTED") && (
                    <BoutonDecisif type="button" size="sm" variant={p.statut === "PROPOSED" ? "primary" : "ghost"} disabled={busy !== null}
                      confirmation={`Accepter ${p.nom}`} onClick={() => void decider(p, "APPROVED")}>
                      {busy === `dec:${p.id}` && <Loader2 className="h-4 w-4 animate-spin" />} Accepter
                    </BoutonDecisif>
                  )}
                  {peutDecider && (p.statut === "PROPOSED" || p.statut === "APPROVED") && (
                    <Button type="button" size="sm" variant={p.statut === "PROPOSED" ? "outline" : "ghost"} disabled={busy !== null} onClick={() => void refuser(p)}>
                      Refuser
                    </Button>
                  )}
                  {peutRetirer && p.retirable && (
                    <Button type="button" size="sm" variant="ghost" disabled={busy !== null} aria-label={`Retirer ${p.nom} de la prise en charge`} onClick={() => void retirer(p)}>
                      {busy === `ret:${p.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {horsListe.length > 0 && (
        <p className="text-xs text-warning [overflow-wrap:anywhere]">
          Sur les fiches des postes, hors de cette liste : {horsListe.map((h) => `${h.nom} (${h.puces.map((x) => x.libelle).join(", ")})`).join(" · ")}.
        </p>
      )}
    </div>
  );
}
