import { redirect } from "next/navigation";
import { requireModule } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { aiguillerVisite } from "@/modules/visite-medicale/api";
import { loadMyFieldDay } from "@/lib/queries/my-field-day";
import { loadJourneeDuDelegue } from "@/modules/visite-medicale/api";
import { chargerBilanKpi } from "@/lib/kpi/service";
import { ligneDeChiffres } from "@/modules/visite-medicale/partage";
import { PageHeader } from "@/components/shared/page-header";
import { ModuleTabs } from "@/components/shared/module-tabs";
import { EmptyState } from "@/components/shared/empty-state";
import { Tuile } from "@/components/shared/tuile";
import { BilanKpiVue } from "@/components/kpi/bilan-kpi";
import { visibleTabs } from "@/lib/nav-tabs";
import { montantDzd } from "@/lib/utils";
import { objectifsDuMois } from "@/lib/force-de-vente/objectifs-vente-donnees";
import { atteinte, phraseFraicheurVentes } from "@/lib/force-de-vente/objectifs-vente";
import { MEDICAL_TABS } from "@/lib/labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mes objectifs — Visite médicale — AMD Internal OS" };

/**
 * « MES OBJECTIFS » (interface du délégué, maquette VALIDÉE le 24/11/2026) — sans jargon, deux sources qui existent déjà :
 *   • le compteur du MOIS que le superviseur suit (le plan validé, `ligneDeChiffres` — le même que le pilotage) et la
 *     couverture du panel ;
 *   • ses KPI, calculés en continu par la plateforme (`chargerBilanKpi`, l'écran de « Mon bilan ») : chaque carte dit
 *     ce qu'elle compte et d'où vient la cible.
 */
export default async function MesObjectifsPage(props: { searchParams?: Promise<{ periode?: string }> }) {
  const searchParams = await props.searchParams;
  const user = await requireModule("MEDICAL");
  const aiguillage = await aiguillerVisite(user);
  if (aiguillage.destination !== "JOURNEE") redirect(aiguillage.chemin);

  const maintenant = new Date();
  const voitKpi = userCan(user, "KPI", "VIEW");
  const [day, edt, bilan, tabs, ventes] = await Promise.all([
    loadMyFieldDay(user.id, maintenant),
    loadJourneeDuDelegue(user, maintenant),
    voitKpi ? chargerBilanKpi(user, user.id, searchParams?.periode ?? null) : Promise.resolve(null),
    visibleTabs(user, MEDICAL_TABS),
    objectifsDuMois([user.id], maintenant.getFullYear(), maintenant.getMonth() + 1),
  ]);
  const mois = ligneDeChiffres(edt.avancementDuMois, day.progress);
  // LOT 8 (12/2026) : l'objectif de vente du mois, fixé par le superviseur, et le réalisé des ventes PCH importées.
  const vente = ventes.lignes[0] ?? null;
  const atteinteVente = vente ? atteinte(vente.realise, vente.cible) : null;
  const fraicheur = phraseFraicheurVentes(ventes.dernierMoisVentes, { annee: maintenant.getFullYear(), mois: maintenant.getMonth() + 1 });
  const nomDuMois = maintenant.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Mes objectifs" description={bilan ? bilan.periode.libelle : nomDuMois.charAt(0).toUpperCase() + nomDuMois.slice(1)} />
      <ModuleTabs tabs={tabs} />

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Tuile
          label={mois.sur !== null ? "Visites du plan ce mois" : "Visites ce mois"}
          valeur={mois.sur !== null ? `${mois.fait} / ${mois.sur}` : mois.fait}
          ton={mois.sur !== null && mois.pct >= 90 ? "ok" : "defaut"}
          contexte={mois.sousTexte.filter((t) => !t.includes("% du panel")).join(" · ") || undefined}
        />
        <Tuile
          label="Médecins du panel vus ce mois"
          valeur={`${day.progress.covered} / ${day.progress.panelSize}`}
          ton={day.progress.coveragePct >= 80 ? "ok" : "alerte"}
          contexte={`${day.progress.coveragePct} % du panel`}
        />
        {vente && (
          <Tuile
            label="Mes ventes ce mois"
            valeur={vente.cible !== null && vente.cible > 0 ? `${montantDzd(vente.realise)} / ${montantDzd(vente.cible)}` : montantDzd(vente.realise)}
            ton={atteinteVente?.atteint ? "ok" : "defaut"}
            contexte={[atteinteVente?.pct != null ? `${atteinteVente.pct} % de l'objectif` : "Pas encore d'objectif ce mois : votre superviseur le fixe", fraicheur].join(" · ")}
          />
        )}
      </div>

      {!voitKpi ? null : !bilan || bilan.kpis.length === 0 ? (
        <EmptyState icon="Target" title="Aucun KPI ne vous est encore affecté" description="Votre superviseur ou le modèle de votre rôle les définit." />
      ) : (
        <BilanKpiVue userId={user.id} bilanInitial={bilan} />
      )}
    </div>
  );
}
