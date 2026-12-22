import * as React from "react";
import type { GesteAVous } from "../fiche";
import type { RealisationSurLaFiche } from "../../domaine/prise-en-charge/dossier-detaille";
import { BoutonMarquerRealisee } from "./marquer-realisee";

/**
 * « MARQUER RÉALISÉE » DANS « À VOUS » (recette du 20/12/2026, PN21) — la lecture pure (`realisationSurLaFiche`) mise en
 * geste. Accepté : le bouton. Refusé alors que le geste revient à la personne qui regarde : une entrée GRISÉE, sans bouton,
 * qui dit pourquoi — le motif même que le serveur rendrait (« Tout n'est pas réglé — « Billet » (…, paiement demandé) … »).
 */
export function gesteRealisee(r: RealisationSurLaFiche, cible: { scope: "NATIONAL" | "INTERNATIONAL"; requestId: string }): GesteAVous | null {
  if (!r) return null;
  if (r.peut) {
    return { cle: "realisee", titre: "marquer la prise en charge réalisée", phrase: r.phrase, contenu: <BoutonMarquerRealisee scope={cible.scope} requestId={cible.requestId} /> };
  }
  return {
    cle: "realisee", titre: "marquer la prise en charge réalisée — pas encore",
    phrase: null,
    contenu: <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]" data-motif-realisee>{r.motif}</p>,
  };
}
