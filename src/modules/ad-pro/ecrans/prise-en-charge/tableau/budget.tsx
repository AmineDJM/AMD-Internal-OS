"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Select } from "@/components/ui/input";
import { Retour } from "@/components/ui/retour";
import { useKeyedAction } from "@/components/shared/use-action";
import type { BudgetDuTableau, TableauPec } from "../../../domaine/prise-en-charge/tableau";
import { choisirBudgetPec } from "../../../actions-prise-en-charge-tableau";

/**
 * LE BUDGET DE LA PRISE EN CHARGE (décision 12, 08/12/2026) — « un budget par demande, choisi une fois par la Direction
 * Marketing, modifiable par colonne si besoin ». EN DERNIER, sous le tableau et ses pièces (Direction, 10/12/2026 : « le budget
 * ne doit pas être au début — à la fin, on choisit le budget ») : le menu de la Direction (les seules catégories que la règle
 * accepte pour la demande), l'avis tant qu'aucun n'est choisi ; le budget en lecture pour l'assistante et les lecteurs ; rien
 * pour le délégué (`t.budget` nul). Dans « Préparer le BC et les paiements », chaque BC et chaque paiement dit le sien.
 */

export const PHRASE_SANS_BUDGET = "Choisissez le budget avant de préparer un BC ou de demander un paiement.";
const AUCUNE_CATEGORIE = "Aucune catégorie de budget ne convient à cette prise en charge (nature, exercice, Business Unit) : en ajouter une dans Budget Marketing › Réglages.";

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

/** Les options d'un menu de budget : celles de la règle, et la catégorie choisie même si elle n'y est plus (son chemin se lit). */
function optionsDuMenu(b: BudgetDuTableau): { id: string; libelle: string }[] {
  if (!b.categoryId || b.options.some((o) => o.id === b.categoryId)) return b.options;
  return [{ id: b.categoryId, libelle: b.libelle ?? "Catégorie retirée de son enveloppe" }, ...b.options];
}

export function BudgetDeLaPriseEnCharge({ t }: { t: TableauPec }) {
  const { busy, error, setError, run } = useKeyedAction();
  // Le choix en cours d'enregistrement reste affiché tant que le budget du serveur est celui d'où il part (sinon le menu
  // reviendrait en arrière jusqu'au retour de la page) ; refusé, il s'efface.
  const [attente, setAttente] = React.useState<{ depuis: string | null; id: string } | null>(null);
  const b = t.budget;
  if (!b) return null;
  const valeur = attente && attente.depuis === b.categoryId ? attente.id : b.categoryId ?? "";
  const choisir = async (id: string) => {
    if (!id || id === b.categoryId) return;
    setAttente({ depuis: b.categoryId, id });
    const ok = await run("budget", () => choisirBudgetPec(undefined, fd({ entityType: t.entite.type, entityId: t.entite.id, budgetCategoryId: id })), {
      succes: b.categoryId ? "Budget changé : les prochains BC et paiements y seront imputés." : "Budget choisi : chaque BC et chaque paiement y sera imputé.",
    });
    if (!ok) setAttente(null);
  };
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">Budget de la prise en charge</h3>
        <span className="text-xs text-muted-foreground">
          {t.peut.choisirBudget
            ? "Choisi en dernier, une fois le tableau rempli : chaque BC et chaque paiement y est imputé."
            : "Choisi par la Direction Marketing : chaque BC et chaque paiement y est imputé."}
        </span>
      </div>
      {t.peut.choisirBudget ? (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label="Budget de la prise en charge" value={valeur} disabled={busy !== null} onChange={(e) => void choisir(e.target.value)}
            className="h-9 min-w-0 max-w-full sm:max-w-[26rem]">
            <option value="" disabled>— Choisir le budget —</option>
            {optionsDuMenu(b).map((o) => <option key={o.id} value={o.id}>{o.libelle}</option>)}
          </Select>
          {busy === "budget" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
        </div>
      ) : (
        <p className="text-sm">
          {b.categoryId
            ? <span className="font-medium [overflow-wrap:anywhere]">{b.libelle ?? "Catégorie retirée de son enveloppe"}</span>
            : <span className="text-muted-foreground">Budget pas encore choisi par la Direction Marketing.</span>}
        </p>
      )}
      {!b.categoryId && (
        <p role="status" className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          {t.peut.choisirBudget ? PHRASE_SANS_BUDGET : "Ni BC ni paiement avant que la Direction Marketing ne choisisse le budget de la prise en charge."}
        </p>
      )}
      {t.peut.choisirBudget && b.options.length === 0 && <p className="text-xs text-muted-foreground">{AUCUNE_CATEGORIE}</p>}
      <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
    </div>
  );
}

/**
 * LE BUDGET D'UN BC OU D'UN PAIEMENT, dans « Préparer le BC et les paiements » — celui de la prise en charge par défaut ; la
 * Direction en choisit un autre pour ce BC ou ce paiement si besoin (envoyé en `budgetCategoryId`) ; l'assistante le lit.
 */
export function BudgetDuGeste({ t, valeur, onChange, libelleAria }: {
  t: TableauPec; valeur: string; onChange: (id: string) => void; libelleAria: string;
}) {
  const b = t.budget;
  if (!b) return null;
  if (!t.peut.choisirBudget) {
    return (
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        Budget : {b.categoryId ? <span className="font-medium text-foreground">{b.libelle ?? "catégorie retirée"}</span> : "pas encore choisi par la Direction Marketing"}
      </p>
    );
  }
  return (
    <label className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-medium text-muted-foreground">Budget</span>
      <Select aria-label={libelleAria} value={valeur} onChange={(e) => onChange(e.target.value)} className="h-8 min-w-0 max-w-full text-xs sm:max-w-[22rem]">
        <option value="">{b.categoryId ? `Celui de la prise en charge — ${b.libelle ?? "catégorie retirée"}` : "— À choisir (aucun budget sur la prise en charge) —"}</option>
        {b.options.filter((o) => o.id !== b.categoryId).map((o) => <option key={o.id} value={o.id}>{o.libelle}</option>)}
      </Select>
    </label>
  );
}
