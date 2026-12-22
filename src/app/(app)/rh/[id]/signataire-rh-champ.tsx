"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Input, Label, Select } from "@/components/ui/input";
import { lireSignatairesRh } from "@/modules/rh/actions-signature-rh";
import { PHRASE_AUCUN_SIGNATAIRE_RH, signataireRhPropose } from "@/modules/rh/partage";
import { sansBloquer } from "@/lib/journal";

type Signataire = Extract<Awaited<ReturnType<typeof lireSignatairesRh>>, { ok: true }>["signataires"][number];

/**
 * LE SIGNATAIRE D'UN DOCUMENT RH GÉNÉRÉ (Direction, 20/12/2026) — choisi parmi ceux qui tiennent le droit « Signer les
 * documents RH » (puis le Super Admin) : c'est lui qui signera et cachettera en ligne, et son nom est imprimé tel quel. Le
 * champ envoie `signataireId` (le compte), `signataire` (le nom, en lecture seule) et `signataireFonction` (modifiable).
 */
export function SignataireRhChamp({ requestId, fonctionParDefaut = "" }: { requestId: string; fonctionParDefaut?: string }) {
  const [liste, setListe] = React.useState<Signataire[] | null>(null);
  const [erreur, setErreur] = React.useState<string | null>(null);
  const [choisi, setChoisi] = React.useState("");
  const [fonction, setFonction] = React.useState(fonctionParDefaut);

  React.useEffect(() => {
    let vivant = true;
    const fd = new FormData();
    fd.set("requestId", requestId);
    void lireSignatairesRh(fd)
      .catch(sansBloquer("signataire-rh-champ.lireSignatairesRh", { ok: false as const, error: "La liste des signataires n'a pas pu être lue." }))
      .then((r) => {
        if (!vivant) return;
        if (!r.ok) { setErreur(r.error); setListe([]); return; }
        setListe(r.signataires);
        const propose = signataireRhPropose(r.signataires);
        if (propose) { setChoisi(propose.userId); setFonction(propose.fonction || fonctionParDefaut); }
      });
    return () => { vivant = false; };
  }, [requestId, fonctionParDefaut]);

  if (!liste) {
    return <p className="flex items-center gap-2 text-xs text-muted-foreground sm:col-span-2"><Loader2 className="h-3 w-3 animate-spin" /> Les signataires RH…</p>;
  }
  const s = liste.find((x) => x.userId === choisi) ?? null;
  return (
    <>
      {erreur && <p className="text-xs text-destructive sm:col-span-2 [overflow-wrap:anywhere]">{erreur}</p>}
      {!erreur && !liste.some((x) => x.designe) && (
        <p className="text-xs text-warning sm:col-span-2 [overflow-wrap:anywhere]">{PHRASE_AUCUN_SIGNATAIRE_RH} En attendant, seul le Super Admin peut signer.</p>
      )}
      <div className="space-y-1">
        <Label htmlFor={`sig-rh-${requestId}`}>Signataire — il signera et cachettera en ligne</Label>
        <Select
          id={`sig-rh-${requestId}`} name="signataireId" value={choisi} required
          onChange={(e) => { setChoisi(e.target.value); const x = liste.find((y) => y.userId === e.target.value); if (x) setFonction(x.fonction || fonction); }}
        >
          <option value="">— Sélectionner le signataire —</option>
          {liste.map((x) => <option key={x.userId} value={x.userId}>{x.nom}{x.fonction ? ` — ${x.fonction}` : ""}{x.designe ? "" : " (Super Admin)"}</option>)}
        </Select>
        <input type="hidden" name="signataire" value={s?.nom ?? ""} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`sig-rh-fn-${requestId}`}>Fonction du signataire</Label>
        <Input id={`sig-rh-fn-${requestId}`} name="signataireFonction" value={fonction} onChange={(e) => setFonction(e.target.value)} />
      </div>
    </>
  );
}
