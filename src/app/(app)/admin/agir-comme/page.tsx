import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getUtilisateurReel } from "@/lib/session";
import { auteursDeRecette, gestesAgirComme, purgesARetablir } from "@/lib/effets/agir-comme-liste";
import { demandesNeesDeLaRecette } from "@/lib/actions/internes/demandes-de-recette";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { BackLink } from "@/components/shared/back-link";
import { ListeAgirComme } from "./liste-agir-comme";
import { DefaireRecette } from "./defaire-recette";
import { DemandesDeRecette } from "./demandes-de-recette";
import { PurgerLaRecette } from "./purger-la-recette";
import { NettoyerLIndex } from "./nettoyer-l-index";

export const dynamic = "force-dynamic";

/**
 * « AGIR COMME — VOS GESTES » (Direction, 16/11/2026) — ce que le Super Admin a fait dans la peau d'une personne, geste par
 * geste, et le bouton qui l'annule (ou tout ce qui a été fait pour une personne). Super Admin RÉEL seulement, hors de toute vue.
 * « Défaire la recette » (06/12/2026) : un bouton par Super Admin qui a encore des gestes de recette à défaire — les vôtres,
 * ceux d'un autre Super Admin sur choix explicite, ou tous ensemble. Juste après, les demandes Ad & Pro NÉES de la recette
 * qui sont encore là (leurs branches portent un fait que la suppression ordinaire refuse) : « Supprimer (recette) ».
 */
export default async function AgirCommePage() {
  const u = await getUtilisateurReel();
  if (!u) redirect("/login");
  if (u.role !== "SUPER_ADMIN") redirect("/mon-espace");
  const gestes = await gestesAgirComme();
  const lireLaRecette = !u.visualise && gestes.length > 0;
  const [recette, demandes, tranches] = await Promise.all([
    lireLaRecette ? auteursDeRecette() : null,
    lireLaRecette ? demandesNeesDeLaRecette() : [],
    u.visualise ? 0 : purgesARetablir(),
  ]);
  return (
    <div className="space-y-5">
      <BackLink href="/admin">
        <ArrowLeft className="h-4 w-4" /> Retour à l’administration
      </BackLink>
      <PageHeader
        title="Agir comme — vos gestes"
        description="Tout ce qui a été fait avec « Agir comme cet utilisateur », du plus récent au plus ancien. Annuler remet la base comme avant le geste ; une notification déjà poussée sur un téléphone, elle, ne se reprend pas."
      />
      {u.visualise && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          Une vue est encore ouverte : quittez-la (bouton « Quitter » en haut à droite) avant d’annuler.
        </p>
      )}
      {recette && recette.auteurs.length > 0 && <DefaireRecette moiId={u.id} auteurs={recette.auteurs} ensemble={recette.ensemble} />}
      {demandes.length > 0 && <DemandesDeRecette demandes={demandes} />}
      {(lireLaRecette || tranches > 0) && <PurgerLaRecette tranches={tranches} />}
      {(lireLaRecette || tranches > 0) && <NettoyerLIndex />}
      {gestes.length === 0 ? (
        <EmptyState title="Aucun geste en « Agir comme »" description="Ouvrez la fiche d’un utilisateur dans l’administration et cliquez « Agir comme cet utilisateur » : chaque geste fait dans sa peau apparaîtra ici." />
      ) : (
        <ListeAgirComme gestes={gestes} />
      )}
    </div>
  );
}
