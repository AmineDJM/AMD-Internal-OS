import Link from "next/link";
import { redirect } from "next/navigation";
import { requireModule } from "@/lib/session";
import { loadMyFieldDay } from "@/lib/queries/my-field-day";
import { aiguillerVisite, carteDesPraticiens, loadJourneeDuDelegue, type AEpingler } from "@/modules/visite-medicale/api";
import { fusionnerJournee, jourLocal, phraseSansPosition, type TonPoint } from "@/modules/visite-medicale/partage";
import { PageHeader } from "@/components/shared/page-header";
import { CarteEtablissements } from "./carte-etablissements";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata = { title: "Carte — Visite médicale — AMD Internal OS" };

const TON_ETAT: Record<string, TonPoint> = { A_FAIRE: "A_FAIRE", FAITE: "FAITE" };

/**
 * LA CARTE DU DÉLÉGUÉ (lot 7 du plan CRM & délégués, 12/2026) — deux gros boutons, une carte, une liste.
 *
 *   • « Ma journée » : les visites du jour, numérotées dans l'ordre de « Ma journée » (même tri, même serveur) ;
 *   • « Mon panel » : tous ses médecins, épinglés sur leur établissement.
 *
 * Sous la carte, la même chose en liste, avec « Itinéraire » — elle marche aussi quand les fonds de carte ne se
 * chargent pas (réseau faible). Un établissement sans position est compté, avec la raison.
 */
export default async function CarteDelegue(props: { searchParams?: Promise<{ vue?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireModule("MEDICAL");
  const aiguillage = await aiguillerVisite(user);
  if (aiguillage.destination !== "JOURNEE") redirect(aiguillage.chemin);
  const vue = searchParams?.vue === "panel" ? "panel" : "journee";
  const maintenant = new Date();

  let entrees: AEpingler[];
  if (vue === "journee") {
    const edt = await loadJourneeDuDelegue(user, maintenant);
    const journee = fusionnerJournee({ visites: edt.lignes.map((l) => ({ ...l, date: l.date.toISOString() })), rattrapages: [], aujourdhui: jourLocal(maintenant) });
    entrees = journee.aujourdhui
      .filter((l) => !l.jourPasse && l.doctorId)
      .map((l, i) => ({ doctorId: l.doctorId!, numero: i + 1, ligne: `${i + 1}. ${l.doctorName}${l.specialty ? ` — ${l.specialty}` : ""}`, ton: TON_ETAT[l.etat] ?? "NON_TENUE" }));
  } else {
    const day = await loadMyFieldDay(user.id, maintenant);
    entrees = day.panel.map((d) => ({ doctorId: d.id, numero: null, ligne: `${d.name}${d.specialty ? ` — ${d.specialty}` : ""}`, ton: "PANEL" as const }));
  }
  const { points, sansPosition } = await carteDesPraticiens(entrees);
  const manque = phraseSansPosition(sansPosition, vue === "journee" ? "visite" : "medecin");
  const tons = vue === "journee" ? (["A_FAIRE", "FAITE", "NON_TENUE"] as TonPoint[]).filter((t) => points.some((p) => p.ton === t)) : [];

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Carte" description={vue === "journee" ? "Mes visites d'aujourd'hui, dans l'ordre" : "Tous mes médecins"}>
        <Link href="/medical/ma-journee" className="inline-flex h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-medium hover:bg-secondary sm:h-9">
          Retour à Ma journée
        </Link>
      </PageHeader>

      <nav className="grid grid-cols-2 gap-2" aria-label="Que montrer">
        <BoutonVue actif={vue === "journee"} href="/medical/carte">Ma journée</BoutonVue>
        <BoutonVue actif={vue === "panel"} href="/medical/carte?vue=panel">Mon panel</BoutonVue>
      </nav>

      {entrees.length === 0 ? (
        <p className="rounded-lg border bg-card p-4 text-base">
          {vue === "journee" ? "Aucune visite prévue aujourd'hui." : "Votre panel est vide pour l'instant."}
        </p>
      ) : (
        <>
          <CarteEtablissements points={points} tons={tons} />
          {manque && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900" data-testid="carte-sans-position">{manque}</p>}
          {points.length > 0 && (
            <ol className="divide-y rounded-lg border bg-card" aria-label="Établissements sur la carte">
              {points.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{p.titre}</p>
                    {p.lignes.map((l, i) => <p key={i} className="text-sm text-muted-foreground">{l}</p>)}
                  </div>
                  <a href={p.itineraire} target="_blank" rel="noreferrer" className="inline-flex h-11 shrink-0 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
                    Itinéraire
                  </a>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </div>
  );
}

function BoutonVue({ actif, href, children }: { actif: boolean; href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={actif ? "page" : undefined}
      className={cn(
        "inline-flex h-12 items-center justify-center rounded-lg border text-base font-medium",
        actif ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-secondary",
      )}
    >
      {children}
    </Link>
  );
}
