"use client";

import * as React from "react";
import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet } from "@/components/ui/sheet";

/**
 * « INFORMATION SUR L'ÉVÉNEMENT » — la carte « La demande » d'une prise en charge quitte le corps de la fiche pour le menu
 * « ⋯ » (Direction, 13/12/2026) : type, lieu, dates, professionnels, origine, demandeur, référent, validation, notes et
 * budget de la demande s'ouvrent dans un panneau. Le contenu arrive tout fait du serveur, avec ses conditions (le délégué
 * n'y voit toujours aucun montant) ; ce bouton ne fait que l'ouvrir. Monté dans « ⋯ », le panneau vit dans le menu : un
 * clic dedans ne le referme pas (`MenuDossier`).
 */
export function BoutonInformationEvenement({ evenement, children }: {
  /** Le nom de l'événement, rappelé sous le titre du panneau (au téléphone, il couvre l'en-tête). */
  evenement: string;
  children: React.ReactNode;
}) {
  const [ouvert, setOuvert] = React.useState(false);
  const fermer = React.useCallback(() => setOuvert(false), []);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOuvert(true)}>
        <Info className="h-4 w-4" /> Information sur l&apos;événement
      </Button>
      <Sheet open={ouvert} onClose={fermer} title="Information sur l'événement" description={evenement} width="lg">
        <div className="space-y-4">{children}</div>
      </Sheet>
    </>
  );
}
