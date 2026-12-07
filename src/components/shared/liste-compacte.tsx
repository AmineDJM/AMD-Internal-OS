"use client";

import * as React from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * LES LISTES D'AD & PRO — UNE SEULE MISE EN PAGE (Super Admin, 07/12/2026 : « que le tableau domine, réduis le reste »).
 *
 * « Toutes les demandes » et chacun des onglets du pôle (Sponsoring, prises en charge, Événements, Matériel promo,
 * Consulting, Autres demandes) lisent ces pièces, et elles seules : la ligne d'outils (la recherche, les commandes
 * propres à la page, le compte à droite) et le cadre du tableau, qui prend toute la hauteur restante de l'écran et
 * défile en lui-même sous un en-tête collant. Recopiées écran par écran, elles avaient dérivé : l'onglet Sponsoring
 * gardait l'ancienne mise en page quand la liste commune avait changé.
 */

/** Police ≥ 16 px au téléphone : iOS ne zoome pas sur le champ. */
const champ = "h-10 w-full rounded-lg border border-input bg-background px-3 text-base outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:text-sm";

/**
 * LE CADRE DU TABLEAU — il prend TOUTE la hauteur restante de l'écran au bureau, et le tableau défile dedans : l'en-tête de
 * la page et la ligne d'outils au-dessus tiennent environ 6,75 rem avec leurs marges. Au téléphone, il garde la hauteur de
 * son contenu et ne défile que de côté : rien ne déborde de la page.
 */
export const CADRE_TABLEAU =
  "overflow-auto rounded-[var(--radius)] border border-border bg-card shadow-sm md:max-h-[calc(100dvh-var(--app-chrome-top)-var(--app-main-pt)-6.75rem)] md:min-h-[20rem]";

/** L'en-tête du tableau reste visible pendant que les lignes défilent dans le cadre. */
export const ENTETE_COLLANT = "sticky top-0 z-10 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80";

export const NOM_DEMANDES = ["demande", "demandes"] as const;

/** « 39 demandes » ; « 4 sur 39 demandes » quand la recherche en écarte. */
export function libelleCompte(visibles: number, total: number, nom: readonly [string, string] = NOM_DEMANDES): string {
  const mot = total > 1 ? nom[1] : nom[0];
  return visibles === total ? `${total} ${mot}` : `${visibles} sur ${total} ${mot}`;
}

/**
 * LA LIGNE D'OUTILS — la recherche, les commandes propres à la page (filtres, Export…), puis le compte, à droite.
 * « / » amène à la recherche, sauf quand on est déjà en train d'écrire.
 */
export function BarreListe({ id, valeur, onValeur, placeholder, etiquette, outils, compte }: {
  id: string;
  valeur: string;
  onValeur: (v: string) => void;
  placeholder: string;
  /** Le nom du champ pour les lecteurs d'écran. */
  etiquette: string;
  /** Les commandes propres à la page, entre la recherche et le compte. */
  outils?: React.ReactNode;
  compte: string;
}) {
  const recherche = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (cible && (cible.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(cible.tagName))) return;
      e.preventDefault();
      recherche.current?.focus();
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, []);

  return (
    <div className="flex items-center gap-3">
      <div className="relative min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{etiquette}</label>
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={recherche} id={id} type="search" autoComplete="off"
          value={valeur} onChange={(e) => onValeur(e.target.value)}
          placeholder={placeholder}
          className={cn(champ, "pl-9 pr-9 [&::-webkit-search-cancel-button]:hidden")}
        />
        {valeur && (
          <button
            type="button" onClick={() => { onValeur(""); recherche.current?.focus(); }}
            aria-label="Effacer la recherche"
            className="absolute right-1.5 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        )}
      </div>

      {outils}

      <p aria-live="polite" className="shrink-0 px-1 text-xs text-muted-foreground">{compte}</p>
    </div>
  );
}
