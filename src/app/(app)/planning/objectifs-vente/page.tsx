import Link from "next/link";
import { redirect } from "next/navigation";
import { requireModule } from "@/lib/session";
import { resolveRepScope } from "@/lib/sfe";
import { userCan, hasGlobalView } from "@/lib/rbac";
import { montantDzd } from "@/lib/utils";
import { objectifsDuMois } from "@/lib/force-de-vente/objectifs-vente-donnees";
import { atteinte, cleMois, lireMoisObjectif, moisVoisin, nomDuMois, phraseFraicheurVentes } from "@/lib/force-de-vente/objectifs-vente";
import { PageHeader } from "@/components/shared/page-header";
import { CibleDelegue } from "./ligne-objectif";

export const dynamic = "force-dynamic";
export const metadata = { title: "Objectifs de vente — Force de vente — AMD Internal OS" };

/**
 * LES OBJECTIFS DE VENTE DE L'ÉQUIPE (lot 8 du plan CRM & délégués, 12/2026) — pour un mois : chaque délégué, sa cible
 * en DZD, son réalisé (ventes PCH livrées dans ses établissements, partagées à parts égales entre délégués d'un même
 * établissement) et le pourcentage atteint. La date des dernières ventes importées est toujours dite.
 *
 * Portée de la force de vente : le superviseur voit et fixe pour ses délégués, la Direction pour tous ; un délégué est
 * renvoyé vers « Mes objectifs ».
 */
export default async function ObjectifsVentePage(props: { searchParams?: Promise<{ mois?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireModule("SALES_PLANNING");
  const scope = await resolveRepScope(user);
  if (scope.mode === "self") redirect("/medical/objectifs");
  const periode = lireMoisObjectif(searchParams?.mois, new Date());
  const { lignes, dernierMoisVentes } = await objectifsDuMois(scope.repIds, periode.annee, periode.mois);
  const peutFixer = !scope.lectureSeule && (scope.isSupervisor || userCan(user, "SALES_PLANNING", "UPDATE") || hasGlobalView(user));
  const nom = nomDuMois(periode);
  const totalCible = lignes.reduce((s, l) => s + (l.cible ?? 0), 0);
  const totalRealise = lignes.reduce((s, l) => s + l.realise, 0);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Objectifs de vente" description={`${nom.charAt(0).toUpperCase()}${nom.slice(1)} — en DZD livrés (ventes PCH)`}>
        <Link href="/planning" className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary sm:h-9">
          Retour au pilotage
        </Link>
      </PageHeader>

      <nav className="flex flex-wrap items-center gap-2" aria-label="Choisir le mois">
        <Link href={`/planning/objectifs-vente?mois=${cleMois(moisVoisin(periode, -1))}`} className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary">← Mois précédent</Link>
        <Link href={`/planning/objectifs-vente?mois=${cleMois(moisVoisin(periode, 1))}`} className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary">Mois suivant →</Link>
      </nav>

      <p className="rounded-lg border bg-card p-3 text-sm" data-testid="fraicheur-ventes">{phraseFraicheurVentes(dernierMoisVentes, periode)}</p>

      {lignes.length === 0 ? (
        <p className="rounded-lg border bg-card p-4">Aucun délégué dans votre périmètre.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm" aria-label="Objectifs de vente de l'équipe">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="p-3 font-medium">Délégué</th>
                <th className="p-3 font-medium">Objectif du mois</th>
                <th className="p-3 text-right font-medium">Réalisé</th>
                <th className="p-3 text-right font-medium">Atteint</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lignes.map((l) => {
                const a = atteinte(l.realise, l.cible);
                return (
                  <tr key={l.repId} data-testid="ligne-objectif-vente">
                    <td className="p-3 font-medium">{l.nom}</td>
                    <td className="p-3">
                      {peutFixer
                        ? <CibleDelegue repId={l.repId} nom={l.nom} mois={cleMois(periode)} cible={l.cible} />
                        : l.cible === null ? <span className="text-muted-foreground">Pas d&apos;objectif</span> : montantDzd(l.cible)}
                    </td>
                    <td className="p-3 text-right tabular-nums">{montantDzd(l.realise)}</td>
                    <td className={`p-3 text-right font-medium tabular-nums ${a.atteint ? "text-green-700" : ""}`}>{a.pct === null ? "—" : `${a.pct} %`}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t font-medium">
              <tr>
                <td className="p-3">Équipe</td>
                <td className="p-3 tabular-nums">{montantDzd(totalCible)}</td>
                <td className="p-3 text-right tabular-nums">{montantDzd(totalRealise)}</td>
                <td className="p-3 text-right tabular-nums">{atteinte(totalRealise, totalCible).pct === null ? "—" : `${atteinte(totalRealise, totalCible).pct} %`}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
