import { Download } from "lucide-react";
import { requireModule } from "@/lib/session";
import { PageHeader } from "@/components/shared/page-header";
import { ModuleTabs } from "@/components/shared/module-tabs";
import { Input, Label, Select } from "@/components/ui/input";
import { visibleTabs } from "@/lib/nav-tabs";
import { STOCK_PROMO_TABS } from "@/lib/labels";
import { CHEMIN_FICHE_STOCK_PROMO } from "@/lib/chemins/stock-promo";
import { LIBELLE_COLONNE, SENS_COLONNE, type ColonneBilan } from "@/lib/promo/bilan";
import { chargerFicheStock, PARAM_MAGASIN } from "@/lib/queries/promo-fiche";

export const dynamic = "force-dynamic";

const nombre = (n: number) => n.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

/** Une valeur de colonne lue comme une personne la dit : une sortie en positif, une correction signée. */
function cellule(c: ColonneBilan, v: number | undefined): string {
  if (v == null || v === 0) return "—";
  if (SENS_COLONNE[c] === "sortie") return nombre(-v);
  if (SENS_COLONNE[c] === "correction") return v > 0 ? `+${nombre(v)}` : nombre(v);
  return nombre(v);
}

/**
 * LES ENTRÉES ET LES SORTIES D'UN DÉTENTEUR (Direction, 13/12/2026 : « Chaque délégué a son matériel
 * promotionnel, avec les entrées, les sorties […] »). Le résumé du registre sur une période, article
 * par article — la fiche se choisit et se filtre par l'adresse (`?personne=…&du=…&au=…`), donc se
 * partage et se met en favori ; l'export Excel lit le MÊME chargeur.
 *
 * Gardée par le module du stock ; la portée est celle de l'écran du stock (`chargerFicheStock`).
 */
export default async function FicheStockPage(props: { searchParams?: Promise<{ personne?: string; du?: string; au?: string }> }) {
  const sp = (await props.searchParams) ?? {};
  const user = await requireModule("PROMO_STOCK");
  const [r, tabs] = await Promise.all([
    chargerFicheStock(user, { detenteur: sp.personne ?? null, du: sp.du ?? null, au: sp.au ?? null }),
    visibleTabs(user, STOCK_PROMO_TABS),
  ]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Entrées et sorties"
        description="Ce que chacun a reçu, remis, transféré, rendu ou perdu sur une période, article par article — résumé du registre, au mouvement près."
      />
      <ModuleTabs tabs={tabs} />
      {!r.ok ? (
        <p role="alert" className="surface px-4 py-3 text-sm text-destructive">{r.erreur}</p>
      ) : (
        <Fiche fiche={r.fiche} />
      )}
    </div>
  );
}

function Fiche({ fiche: f }: { fiche: Extract<Awaited<ReturnType<typeof chargerFicheStock>>, { ok: true }>["fiche"] }) {
  const personneParam = f.detenteurId === null ? PARAM_MAGASIN : f.detenteurId;
  const exportHref = `/api/stock-promotionnel/fiche/export?${new URLSearchParams({ personne: personneParam, du: f.periode.duIso, au: f.periode.auIso })}`;
  return (
    <div className="space-y-4">
      {/* UN FORMULAIRE GET : la fiche choisie vit dans l'adresse — rien à garder côté navigateur. */}
      <form method="get" action={CHEMIN_FICHE_STOCK_PROMO} className="surface grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto] lg:items-end">
        <div className="space-y-1">
          <Label htmlFor="personne">Détenteur</Label>
          <Select id="personne" name="personne" defaultValue={personneParam}>
            {f.voitLeMagasin && <option value={PARAM_MAGASIN}>Magasin central</option>}
            {f.personnes.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="du">Du</Label>
          <Input id="du" name="du" type="date" defaultValue={f.periode.duIso} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="au">Au</Label>
          <Input id="au" name="au" type="date" defaultValue={f.periode.auIso} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="inline-flex h-10 items-center rounded-[var(--radius)] bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">Afficher</button>
          <a href={exportHref} className="inline-flex h-10 items-center gap-1.5 rounded-[var(--radius)] border border-border px-4 text-sm font-medium hover:bg-secondary">
            <Download className="h-4 w-4" aria-hidden /> Excel
          </a>
        </div>
      </form>

      {f.periode.corrigee && (
        <p className="text-sm text-muted-foreground">Une date n&apos;était pas lisible (ou le début suivait la fin) : la fiche montre la période par défaut.</p>
      )}

      <section className="surface">
        <header className="border-b border-border px-4 py-3">
          <h2 className="font-semibold">{f.nomDetenteur}</h2>
          <p className="text-xs text-muted-foreground">
            Du {new Date(`${f.periode.duIso}T12:00:00`).toLocaleDateString("fr-FR")} au {new Date(`${f.periode.auIso}T12:00:00`).toLocaleDateString("fr-FR")} — solde au début + entrées − sorties ± corrections = solde à la fin.
          </p>
        </header>
        {f.lignes.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">Aucun matériel en main ni aucun mouvement sur cette période.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-secondary/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Article</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Solde au début</th>
                  {f.colonnes.map((c) => (
                    <th key={c} scope="col" className="px-3 py-2 text-right font-medium">
                      {LIBELLE_COLONNE[c]}
                      <span className="block font-normal">{SENS_COLONNE[c] === "entree" ? "entrée" : SENS_COLONNE[c] === "sortie" ? "sortie" : "±"}</span>
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2 text-right font-medium">Solde à la fin</th>
                </tr>
              </thead>
              <tbody>
                {f.lignes.map((l) => (
                  <tr key={l.itemId} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <span className="font-medium text-foreground">{l.libelle}</span>
                      <span className="block text-xs text-muted-foreground">{l.reference}{l.reference ? " · " : ""}{l.unite}</span>
                    </th>
                    <td className="px-3 py-2 text-right tabular-nums">{nombre(l.soldeDebut)}</td>
                    {f.colonnes.map((c) => <td key={c} className="px-3 py-2 text-right tabular-nums">{cellule(c, l.colonnes[c])}</td>)}
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{nombre(l.soldeFin)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border font-semibold">
                  <th scope="row" className="px-3 py-2 text-left">Total</th>
                  <td className="px-3 py-2 text-right tabular-nums">{nombre(f.totaux.soldeDebut)}</td>
                  {f.colonnes.map((c) => <td key={c} className="px-3 py-2 text-right tabular-nums">{cellule(c, f.totaux.colonnes[c])}</td>)}
                  <td className="px-3 py-2 text-right tabular-nums">{nombre(f.totaux.soldeFin)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
