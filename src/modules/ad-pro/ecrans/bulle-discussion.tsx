"use client";

import * as React from "react";
import type { EntityType } from "@prisma/client";
import { MessageCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { marquerDiscussionLue } from "../actions-discussion";

/**
 * LA DISCUSSION EN BULLE FLOTTANTE (Direction, 06/12/2026) — « la discussion d'une demande, comme une bulle de messagerie,
 * avec un point rouge quand il y a un nouveau message ». Un bouton rond en bas à droite ; un clic ouvre le fil dans un
 * panneau flottant, par-dessus la fiche, sans la quitter.
 *
 * Le fil (serveur) arrive en `children` et reste MONTÉ, panneau fermé : un message en cours de saisie n'est pas perdu en
 * refermant. La pastille compte les messages des AUTRES arrivés depuis la dernière ouverture (`nonLus`, lu au serveur) ;
 * ouvrir la bulle la remet à zéro et l'écrit (`marquerDiscussionLue`) — un échec d'écriture ne bloque rien, la pastille
 * reviendrait seulement au prochain affichage.
 */
export function BulleDiscussion({ entityType, entityId, nonLus, total, children }: {
  entityType: EntityType;
  entityId: string;
  /** Messages des autres arrivés depuis la dernière ouverture. */
  nonLus: number;
  /** Messages du fil — dit au lecteur d'écran. */
  total: number;
  children: React.ReactNode;
}) {
  const [ouvert, setOuvert] = React.useState(false);
  const [pastille, setPastille] = React.useState(nonLus);
  // Un nouveau rendu serveur (un message arrivé, la page rafraîchie) apporte un nouveau compte.
  React.useEffect(() => setPastille(ouvert ? 0 : nonLus), [nonLus, ouvert]);

  const marquerLu = React.useCallback(() => {
    const fd = new FormData();
    fd.set("entityType", entityType);
    fd.set("entityId", entityId);
    void marquerDiscussionLue(fd).catch(() => undefined);
  }, [entityType, entityId]);

  const basculer = () => {
    if (ouvert) {
      // Refermer, c'est avoir lu ce qui est arrivé pendant l'ouverture.
      marquerLu();
      setOuvert(false);
      return;
    }
    setOuvert(true);
    setPastille(0);
    marquerLu();
  };

  const libelle = pastille > 0
    ? `Discussion — ${pastille} nouveau${pastille > 1 ? "x" : ""} message${pastille > 1 ? "s" : ""}`
    : `Discussion — ${total} message${total > 1 ? "s" : ""}`;

  return (
    <>
      <div
        role="dialog" aria-label="Discussion de la demande" aria-modal={false}
        className={cn(
          "fixed bottom-20 right-4 z-40 flex max-h-[75vh] w-[min(28rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-2xl",
          !ouvert && "hidden",
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <span className="text-sm font-semibold">Discussion</span>
          <button
            type="button" onClick={basculer} aria-label="Fermer la discussion"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
      <button
        type="button" onClick={basculer} aria-label={libelle} aria-expanded={ouvert} title={libelle}
        className="fixed bottom-4 right-4 z-40 inline-flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {ouvert ? <X className="h-5 w-5" /> : <MessageCircle className="h-5 w-5" />}
        {pastille > 0 && (
          <span
            aria-hidden
            className="absolute -right-0.5 -top-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[0.6875rem] font-semibold leading-none text-white ring-2 ring-background"
          >
            {pastille > 9 ? "9+" : pastille}
          </span>
        )}
      </button>
    </>
  );
}
