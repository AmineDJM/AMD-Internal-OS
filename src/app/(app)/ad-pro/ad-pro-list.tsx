"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { BarreListe, CADRE_TABLEAU, ENTETE_COLLANT, libelleCompte } from "@/components/shared/liste-compacte";
import {
  FILTRES_VIDES, filtrer, trier, triSuivant,
  type ColonneTri, type FiltresListe, type LigneAdPro, type Tri,
} from "./liste";
import { CarteDemande, EnteteTriable, LigneDemande } from "./ligne-demande";

/**
 * LE TABLEAU DES DEMANDES AD & PRO — la recherche, puis le tableau.
 *
 *   • la recherche instantanée (objet, référence, médecin ou bénéficiaire, demandeur) — la seule barre (Super Admin,
 *     25/11/2026 : pas de double emploi avec les onglets de nature du haut de page) ;
 *   • le tri par en-tête de colonne.
 *
 * Ce qui attend la personne connectée remonte en tête et se voit (`trier`). Au téléphone, chaque demande est une
 * carte — pas de défilement de côté. Les règles sont dans `liste.ts` (testé) ; ce fichier dessine.
 */

export function AdProList({ rows, maintenant }: {
  rows: LigneAdPro[];
  /** L'heure du rendu SERVEUR : « depuis 3 j » se lit sur la même minute au serveur et au navigateur. */
  maintenant: number;
}) {
  const [f, setF] = React.useState<FiltresListe>(FILTRES_VIDES);
  const [tri, setTri] = React.useState<Tri | null>(null);
  // La frappe reste fluide sur deux cents lignes : le tableau suit la recherche un battement après.
  const q = React.useDeferredValue(f.q);
  const filtres = React.useMemo(() => ({ ...f, q }), [f, q]);

  const visibles = React.useMemo(() => trier(filtrer(rows, filtres), tri), [rows, filtres, tri]);

  const poser = <K extends keyof FiltresListe>(k: K, v: FiltresListe[K]) => setF((p) => ({ ...p, [k]: v }));
  const trierPar = (col: ColonneTri) => setTri((t) => triSuivant(t, col));
  const effacer = () => { setF(FILTRES_VIDES); setTri(null); };

  return (
    <div className="space-y-2">
      {/* UNE SEULE BARRE (Super Admin, 25/11/2026) : la recherche. La nature se choisit par les onglets du haut de la page —
          plus de pastilles d'état ni de nature en double, plus de filtres de colonne. Le tri par en-tête de colonne reste. */}
      {/* LA RECHERCHE ET LE COMPTE SUR UNE LIGNE (Super Admin, 07/12/2026 : « que le tableau domine ») — la ligne est COMMUNE
          à toutes les listes du pôle (`liste-compacte.tsx`) : les onglets ne dérivent plus de cette page. */}
      <BarreListe
        id="recherche-ad-pro" etiquette="Rechercher une demande"
        valeur={f.q} onValeur={(v) => poser("q", v)}
        placeholder="Objet, médecin, demandeur, référence…"
        compte={libelleCompte(visibles.length, rows.length)}
      />

      {visibles.length === 0 ? (
        <div className="rounded-[var(--radius)] border border-dashed border-border bg-card px-4 py-10 text-center text-sm text-muted-foreground">
          Aucune demande ne correspond à la recherche.{" "}
          <button type="button" onClick={effacer} className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Effacer la recherche
          </button>
        </div>
      ) : (
        <>
          {/* BUREAU — l'en-tête reste visible : le tableau défile dans son cadre, qui prend TOUTE la hauteur restante de l'écran
              (07/12/2026) : la ligne d'outils au-dessus est compacte, environ 6,5 rem avec la marge du bas. */}
          <div className={cn("hidden md:block", CADRE_TABLEAU)}>
            <table className="w-full border-separate border-spacing-0 text-sm">
              <caption className="sr-only">Demandes Ad &amp; Pro — un clic sur un en-tête trie la colonne</caption>
              <thead className={ENTETE_COLLANT}>
                <tr className="text-left text-xs text-muted-foreground">
                  <EnteteTriable col="nature" tri={tri} onTri={trierPar} className="pl-4">Nature</EnteteTriable>
                  <EnteteTriable col="objet" tri={tri} onTri={trierPar}>Objet</EnteteTriable>
                  <EnteteTriable col="demandeur" tri={tri} onTri={trierPar} className="hidden lg:table-cell">Demandeur</EnteteTriable>
                  <EnteteTriable col="montant" tri={tri} onTri={trierPar} align="right">Montant</EnteteTriable>
                  <EnteteTriable col="etat" tri={tri} onTri={trierPar}>État</EnteteTriable>
                  <EnteteTriable col="echeance" tri={tri} onTri={trierPar} className="hidden xl:table-cell">Échéance</EnteteTriable>
                  <th scope="col" className="w-10 border-b border-border px-2 py-2.5"><span className="sr-only">Partager</span></th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((r) => <LigneDemande key={`${r.kind}-${r.id}`} r={r} maintenant={maintenant} />)}
              </tbody>
            </table>
          </div>

          {/* TÉLÉPHONE — une carte par demande, rien ne déborde. */}
          <ul className="space-y-2 md:hidden">
            {visibles.map((r) => <CarteDemande key={`${r.kind}-${r.id}`} r={r} maintenant={maintenant} />)}
          </ul>
        </>
      )}
    </div>
  );
}
