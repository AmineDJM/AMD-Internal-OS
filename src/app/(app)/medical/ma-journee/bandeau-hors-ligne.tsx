"use client";

import * as React from "react";
import { phraseCopieHorsLigne } from "@/modules/visite-medicale/partage";

/**
 * « HORS LIGNE — DONNÉES DU JJ/MM À HH:MM » (lot 5 du plan CRM & délégués, 12/2026).
 *
 * Sans réseau, le service worker sert la dernière copie de « Ma journée » (`public/sw.js`). La page porte l'heure à
 * laquelle le serveur l'a rendue (`renduLe`) : ce bandeau la dit dès que le téléphone n'a plus de réseau, pour que le
 * délégué sache de quand datent sa journée et son panel. Avec du réseau, il ne montre rien.
 */
export function BandeauHorsLigne({ renduLe }: { renduLe: string }) {
  const [horsLigne, setHorsLigne] = React.useState(false);
  React.useEffect(() => {
    const maj = () => setHorsLigne(!navigator.onLine);
    maj();
    window.addEventListener("online", maj);
    window.addEventListener("offline", maj);
    return () => {
      window.removeEventListener("online", maj);
      window.removeEventListener("offline", maj);
    };
  }, []);
  if (!horsLigne) return null;
  return (
    <p role="status" data-testid="bandeau-hors-ligne" className="rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
      <span className="font-medium">{phraseCopieHorsLigne(new Date(renduLe))}</span>. Votre journée et votre panel viennent de cette copie ;
      un compte rendu enregistré maintenant attend dans ce téléphone et part au retour du réseau.
    </p>
  );
}
