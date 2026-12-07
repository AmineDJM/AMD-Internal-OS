"use client";

import * as React from "react";

/**
 * UNE ADRESSE QUI VISE UN ÉLÉMENT REPLIÉ L'OUVRE (07/12/2026) — les postes d'avant le tableau vivent dans « Plus
 * d'informations », section repliée « Postes d'avant le tableau » : deux `<details>` fermés. Un lien vers un poste (`#poste-…`
 * : la ligne du groupe, la carte « À vous », une notification) ouvre chaque repli qui le cache, puis y mène. Ne fait rien
 * quand la cible n'est pas cachée dans un repli.
 */
export function OuvrirSurAncre() {
  React.useEffect(() => {
    const ouvrir = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!id) return;
      const cible = document.getElementById(id);
      if (!cible) return;
      let ouverts = 0;
      if (cible instanceof HTMLDetailsElement && !cible.open) { cible.open = true; ouverts++; }
      for (let d = cible.parentElement?.closest("details"); d; d = d.parentElement?.closest("details")) {
        if (!d.open) { d.open = true; ouverts++; }
      }
      if (ouverts > 0) requestAnimationFrame(() => cible.scrollIntoView({ behavior: "smooth", block: "start" }));
    };
    ouvrir();
    window.addEventListener("hashchange", ouvrir);
    return () => window.removeEventListener("hashchange", ouvrir);
  }, []);
  return null;
}
