"use client";

import * as React from "react";
import { ExternalLink, Loader2, Upload } from "lucide-react";
import { Retour } from "@/components/ui/retour";
import { useKeyedAction } from "@/components/shared/use-action";
import { cn } from "@/lib/utils";
import {
  LIBELLE_ETAT_PIECE_PROFESSIONNEL,
  phrasePieceJointe,
  type EtatPieceProfessionnel,
  type LigneVue,
  type PieceProfessionnel,
  type PieceProfessionnelVue,
} from "../../../domaine/prise-en-charge/tableau";
import { joindrePieceProfessionnelPec } from "../../../actions-prise-en-charge-tableau";

/**
 * LES PIÈCES DU PROFESSIONNEL DANS LA FENÊTRE D'UNE CASE (fenêtres complètes, 07/12/2026) — le passeport du billet, le
 * passeport et la lettre d'invitation du visa. Ce sont les pièces de SA ligne (cases PIÈCE), les mêmes que la fiche voyageur
 * lit : un passeport déjà reçu se montre et sert tel quel. « Joindre » (ou « Remplacer ») dépose le fichier tout de suite
 * (`joindrePieceProfessionnelPec`), sans attendre l'enregistrement de la case. La ligne du groupe n'a pas de pièces.
 */

const TON: Record<EtatPieceProfessionnel, string> = {
  A_JOINDRE: "bg-warning/10 text-warning",
  RECUE: "bg-success/10 text-success",
  VALIDEE: "bg-success/15 text-success",
  SANS_OBJET: "bg-secondary text-muted-foreground",
};

export function PiecesDuProfessionnel({ ligne, cles }: { ligne: LigneVue; cles: readonly PieceProfessionnel[] }) {
  const { busy, error, setError, run } = useKeyedAction();
  const pieces = ligne.estGroupe ? [] : (ligne.pieces ?? []).filter((p) => cles.includes(p.cle));
  if (pieces.length === 0) return null;

  const joindre = (p: PieceProfessionnelVue, liste: FileList | null) => {
    const fichiers = liste ? Array.from(liste) : [];
    if (fichiers.length === 0) return;
    const f = new FormData();
    f.set("beneficiaireId", ligne.beneficiaireId);
    f.set("piece", p.cle);
    if (p.fichiers.length > 0) f.set("remplacer", "1");
    for (const x of fichiers) f.append("fichier", x);
    void run(`piece-${p.cle}`, () => joindrePieceProfessionnelPec(undefined, f), { succes: phrasePieceJointe(p.cle, p.fichiers.length > 0) });
  };

  return (
    <section aria-label="Pièces du professionnel" className="space-y-2 rounded-lg border border-border p-3">
      <p className="text-xs font-semibold">Pièces de {ligne.nom}</p>
      <ul className="space-y-2">
        {pieces.map((p) => (
          <li key={p.cle} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
            <span className="font-medium">{p.libelle}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", TON[p.etat])}>{LIBELLE_ETAT_PIECE_PROFESSIONNEL[p.etat]}</span>
            {p.fichiers.map((f) => (
              <a key={f.documentId} href={f.url} target="_blank" rel="noreferrer"
                className="inline-flex min-w-0 items-center gap-1 text-xs text-primary hover:underline [overflow-wrap:anywhere]">
                {f.nom} <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
              </a>
            ))}
            {p.peut.joindre && (
              <label className={cn(
                "ml-auto inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--radius)] border border-border px-3 text-xs font-medium hover:bg-secondary sm:h-8",
                busy !== null && "pointer-events-none opacity-60",
              )}>
                {busy === `piece-${p.cle}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Upload className="h-3.5 w-3.5" aria-hidden />}
                {p.fichiers.length > 0 ? "Remplacer" : "Joindre"}
                <input
                  type="file" accept="application/pdf,image/*" multiple className="sr-only" disabled={busy !== null}
                  aria-label={`${p.fichiers.length > 0 ? "Remplacer" : "Joindre"} : ${p.libelle} de ${ligne.nom}`}
                  onChange={(e) => { joindre(p, e.currentTarget.files); e.currentTarget.value = ""; }}
                />
              </label>
            )}
          </li>
        ))}
      </ul>
      <Retour ton="erreur" onFermer={() => setError(null)}>{error}</Retour>
    </section>
  );
}
