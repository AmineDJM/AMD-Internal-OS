import Link from "next/link";
import { redirect } from "next/navigation";
import { requireModule } from "@/lib/session";
import { resolveRepScope } from "@/lib/sfe";
import { chargerCarteEquipe } from "@/modules/visite-medicale/api";
import { jourLocal, lireJourCarte, phraseSansPosition, type TonPoint } from "@/modules/visite-medicale/partage";
import { PageHeader } from "@/components/shared/page-header";
import { CarteEtablissements } from "../../medical/carte/carte-etablissements";

export const dynamic = "force-dynamic";
export const metadata = { title: "Carte de l'équipe — AMD Internal OS" };

const TONS: TonPoint[] = ["A_FAIRE", "FAITE", "NON_TENUE"];

/**
 * LA CARTE DE L'ÉQUIPE (lot 7 du plan CRM & délégués, 12/2026) — décision du Super Admin du 14/12/2026 : les
 * ÉTABLISSEMENTS visités par l'équipe sur une journée, épinglés sur leurs coordonnées validées et coloriés par état.
 * Jamais la position d'un délégué : la bulle dit la distance du pointage, comme le rapport (lot 6).
 *
 * La portée est celle de la force de vente : un superviseur voit ses délégués, la Direction tous ; un délégué, qui
 * n'a pas d'équipe, est renvoyé vers sa propre carte.
 */
export default async function CarteEquipe(props: { searchParams?: Promise<{ jour?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireModule("SALES_PLANNING");
  const scope = await resolveRepScope(user);
  if (scope.mode === "self") redirect("/medical/carte");
  const maintenant = new Date();
  const jour = lireJourCarte(searchParams?.jour, maintenant);
  const { points, sansPosition, total, tronque } = await chargerCarteEquipe(scope, jour);
  const decale = (n: number) => jourLocal(new Date(jour.getFullYear(), jour.getMonth(), jour.getDate() + n));
  const estAujourdhui = jourLocal(jour) === jourLocal(maintenant);
  const lisible = jour.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const manque = phraseSansPosition(sansPosition, "visite");

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader title="Carte de l'équipe" description={lisible.charAt(0).toUpperCase() + lisible.slice(1)}>
        <Link href="/planning" className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary sm:h-9">
          Retour au pilotage
        </Link>
      </PageHeader>

      <nav className="flex flex-wrap items-center gap-2" aria-label="Choisir le jour">
        <Link href={`/planning/carte?jour=${decale(-1)}`} className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary">← Jour précédent</Link>
        {!estAujourdhui && <Link href="/planning/carte" className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary">Aujourd&apos;hui</Link>}
        <Link href={`/planning/carte?jour=${decale(1)}`} className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary">Jour suivant →</Link>
        <span className="text-sm text-muted-foreground" data-testid="carte-equipe-total">
          {total === 0 ? "Aucune visite ce jour-là" : `${total} visite${total > 1 ? "s" : ""} · ${points.length} établissement${points.length > 1 ? "s" : ""} sur la carte`}
        </span>
      </nav>

      <CarteEtablissements points={points} tons={TONS.filter((t) => points.some((p) => p.ton === t))} />
      {manque && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="carte-sans-position">{manque}</p>}
      {tronque && <p className="text-sm text-muted-foreground">La carte montre les 600 premières visites de la journée.</p>}

      {points.length > 0 && (
        <ul className="divide-y rounded-lg border bg-card" aria-label="Établissements visités">
          {points.map((p) => (
            <li key={p.id} className="p-3">
              <p className="font-medium">{p.titre}</p>
              {p.lignes.map((l, i) => <p key={i} className="text-sm text-muted-foreground">{l}</p>)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
