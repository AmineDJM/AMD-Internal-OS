import * as React from "react";
import { History, Landmark, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { SessionUser } from "@/lib/rbac";
import { blocHistoriqueDe } from "@/lib/budget-marketing/integration-serveur";
import { ecrituresRapprochees } from "@/lib/budget-marketing/rapprochement-serveur";
import { BADGE_HISTORIQUE, formatCentimes, type TypeDemandeIntegree } from "@/lib/budget-marketing/integration-2026";
import { PiecesHistorique, RelierEcriture } from "./pieces-historique";

const dzd = (n: number) => `${formatCentimes(Math.round(n * 100)) || "0"} DZD`;
const jour = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");

/**
 * LE BLOC « HISTORIQUE 2026 » D'UNE DEMANDE AD & PRO (intégration des dépenses réelles, maquette validée).
 *
 * Posé SOUS « La demande » (recette 07/12/2026 : en tête, avant la barre, il cachait le circuit) — la barre et ses
 * « Détails du circuit », « À vous », « La demande », puis ce bloc, puis les postes ; sur une fiche sans ce gabarit, sous sa
 * carte principale (sponsoring, congrès, événement, matériel promotionnel, information médicale, et la fiche d'intégration
 * d'une formation, où il est seul). Il ne rend RIEN pour une demande qu'aucun lot actif ne porte. Pour une demande créée
 * par le lot : le badge, « Demandé par : Direction Marketing », et le rappel qu'aucun circuit ne s'applique ; pour toutes :
 * les postes payés (montant, date, imputation, ligne du fichier), l'écriture de trésorerie reliée (lecture seule) et son
 * écart, les pièces attendues / manquantes avec le dépôt multi-fichiers, à tout moment.
 */
export async function BlocHistorique({ user, type, id }: { user: SessionUser; type: TypeDemandeIntegree; id: string }): Promise<React.ReactElement | null> {
  const bloc = await blocHistoriqueDe(user, type, id);
  if (!bloc) return null;
  // Les écritures que le Rapprochement a rattachées à cette demande : sa preuve de paiement, en lecture seule.
  const rapprochees = await ecrituresRapprochees(bloc.demandeRowId);
  return (
    // LE CADRE ET LE TITRE DES CARTES DE LA FICHE (recette 07/12/2026) : le bloc se range SOUS « La demande », au dessin de
    // « La demande » et de « Postes » — le libellé du badge en devient le titre ; le contenu ne change pas.
    <section id="historique-2026" aria-labelledby="historique-2026-titre" className="scroll-mt-20 space-y-3 rounded-[var(--radius)] border border-border bg-card px-4 py-4 text-sm shadow-sm sm:px-5">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 id="historique-2026-titre" className="flex items-center gap-2 text-base font-semibold">
          <History className="h-4 w-4 shrink-0 text-purple-700 dark:text-purple-300" aria-hidden />
          {bloc.badge ? BADGE_HISTORIQUE : "Complétée par l'intégration 2026"}
        </h2>
        <span className="text-xs text-muted-foreground">Fichier « Dépenses AP », ligne{bloc.lignes.length > 1 ? "s" : ""} {bloc.lignes.map((l) => `L${l}`).join(" + ")}</span>
        <span className="ml-auto text-base font-semibold tabular-nums">{dzd(bloc.montant)}</span>
      </header>
      {bloc.demandeurAffiche && <p><span className="text-muted-foreground">Demandé par :</span> <strong>{bloc.demandeurAffiche}</strong></p>}
      {bloc.badge && (
        <p className="text-xs text-muted-foreground">
          Déjà réalisée et payée : cette demande ne repasse par aucun circuit — ni validation, ni bon de commande à générer, ni centre de paiement,
          ni ordre de dépense. Elle garde tout le reste : postes, pièces, imputation, discussion{bloc.fichesVoyageurs ? ", fiches voyageurs" : ""}.
        </p>
      )}

      <div>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Postes payés</h3>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {bloc.postes.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-1.5">
              <span className="min-w-0 flex-1">{p.libelle}{p.repris && <span className="text-xs text-muted-foreground"> (poste existant, complété)</span>}</span>
              <span className="text-xs text-muted-foreground">{p.imputation ?? "—"} · payé le {jour(p.payeLe)}{p.ligne ? ` · L${p.ligne}` : ""}</span>
              <Badge tone="success">payé</Badge>
              <span className="tabular-nums">{dzd(p.montant)}</span>
            </li>
          ))}
        </ul>
      </div>

      {bloc.ecriture && (
        <p className="flex flex-wrap items-center gap-1 text-xs">
          <Landmark className="h-3.5 w-3.5 text-muted-foreground" />
          Écriture de trésorerie reliée (lecture seule) : <strong>{bloc.ecriture.reference}</strong>, {dzd(bloc.ecriture.montant)} le {jour(bloc.ecriture.date)}.
          {bloc.ecriture.ecart !== 0 && <span className="text-warning"> Écart affiché : {dzd(Math.abs(bloc.ecriture.ecart))} — le budget retient {dzd(bloc.montant)}, comme décidé.</span>}
        </p>
      )}

      {rapprochees.length > 0 && (
        <div className="flex flex-wrap items-start gap-1 text-xs">
          <Landmark className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" />
          <span>
            Rattachée{rapprochees.length > 1 ? "s" : ""} par le Rapprochement (preuve de paiement, lecture seule) :{" "}
            {rapprochees.map((r, i) => <span key={r.reference}>{i > 0 && " ; "}<strong>{r.reference}</strong> {dzd(r.montant)} le {jour(r.date)}</span>)}.
          </span>
        </div>
      )}

      {bloc.peutJoindre && <RelierEcriture demandeRowId={bloc.demandeRowId} actuelle={bloc.ecriture?.reference ?? null} />}

      {bloc.fichesVoyageurs && (
        <p className="flex items-center gap-1 text-xs text-muted-foreground"><Users className="h-3.5 w-3.5" /> Les fiches voyageurs s&apos;ajoutent à tout moment, dans la section des professionnels pris en charge.</p>
      )}

      <PiecesHistorique
        demandeRowId={bloc.demandeRowId} pieces={bloc.pieces} manquantes={bloc.manquantes}
        rattachables={bloc.rattachables} peutJoindre={bloc.peutJoindre}
      />
    </section>
  );
}
