"use client";

import * as React from "react";
import { FileSignature, Loader2 } from "lucide-react";
import { BoutonDecisif } from "@/components/ui/bouton-decisif";
import { Input, Label } from "@/components/ui/input";
import { Retour } from "@/components/ui/retour";
import { useRafraichir } from "@/components/shared/use-rafraichir";
import { actionFailureMessage } from "@/lib/action-outcome";
import { signerDocumentRh } from "@/modules/rh/actions-signature-rh";

/**
 * « SIGNER ET CACHETER » UN DOCUMENT RH (Direction, 20/12/2026) — le geste de la personne désignée (ou du Super Admin, en
 * suppléance) sur la fiche de la demande : relire le PDF, cocher « J'ai relu ce document », redonner son mot de passe, puis
 * le second clic. Sa signature et son cachet s'incrustent ; le salarié reçoit alors le document.
 */
export function SignerDocumentRh({ requestId, documentId, suppleanceDe }: {
  requestId: string;
  documentId: string;
  /** Le Super Admin qui signe à la place de la personne désignée : son nom, pour le dire avant le clic. */
  suppleanceDe: string | null;
}) {
  const { enCours, rafraichir } = useRafraichir();
  const [lu, setLu] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [retour, setRetour] = React.useState<{ ok: boolean; texte: string } | null>(null);

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("requestId", requestId);
        fd.set("lu", lu ? "oui" : "");
        setBusy(true); setRetour(null);
        let r: Awaited<ReturnType<typeof signerDocumentRh>>;
        try {
          r = await signerDocumentRh(fd);
        } catch {
          setRetour({ ok: false, texte: actionFailureMessage("THROWN") });
          return;
        } finally {
          setBusy(false);
        }
        setRetour({ ok: r.ok, texte: r.ok ? (r.message ?? "Document signé et remis.") : (r.error ?? "Le document n'a pas été signé.") });
        if (r.ok) rafraichir();
      }}
    >
      <a href={`/api/rh/document/${documentId}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <FileSignature className="h-4 w-4" /> Relire le PDF à signer
      </a>
      {suppleanceDe && (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Vous signerez en suppléance de {suppleanceDe} : votre nom, votre signature et votre cachet, avec la mention « Super Admin, en suppléance ».
        </p>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 h-4 w-4" checked={lu} onChange={(e) => setLu(e.target.checked)} />
        <span>J&apos;ai relu ce document</span>
      </label>
      <div className="max-w-xs space-y-1">
        <Label htmlFor={`mdp-signature-rh-${requestId}`}>Votre mot de passe</Label>
        <Input id={`mdp-signature-rh-${requestId}`} name="motDePasse" type="password" autoComplete="current-password" required />
      </div>
      <BoutonDecisif size="sm" className="w-full sm:w-auto" disabled={busy || enCours || !lu}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSignature className="h-4 w-4" />} Signer et cacheter
      </BoutonDecisif>
      {retour && <Retour ton={retour.ok ? "succes" : "erreur"}>{retour.texte}</Retour>}
    </form>
  );
}
