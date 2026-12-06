"use client";

import * as React from "react";
import { Check, Loader2, PenLine, Stamp } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useAction } from "@/components/shared/use-action";
import { deposerMonVisuel } from "@/lib/actions/bc-signature-actions";

/**
 * Les deux préparatifs, dans l'ordre : signature, cachet. Chacun dit s'il est fait. Plus de code d'application
 * d'authentification (Direction, 06/12/2026) : on signe avec le mot de passe du compte.
 */
export function MaSignature({ vueExacte, signature, cachet }: { vueExacte: boolean; signature: string | null; cachet: string | null }) {
  if (vueExacte) {
    return <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm">Vous visualisez le compte d&apos;une autre personne : sa signature ne se prépare que depuis son propre compte.</p>;
  }
  const faits = [Boolean(signature), Boolean(cachet)].filter(Boolean).length;
  return (
    <div className="space-y-4">
      <p className={faits === 2 ? "rounded-lg bg-success/10 px-3 py-2 text-sm font-medium" : "rounded-lg bg-secondary px-3 py-2 text-sm"}>
        {faits === 2 ? "Tout est prêt : vous pouvez signer et cacheter en ligne." : `${faits} sur 2 prêts.`}
      </p>
      <Visuel nature="SIGNATURE" titre="1. Ma signature" icone={<PenLine className="h-4 w-4" />} depuis={signature}
        aide="Signez sur une feuille blanche, prenez-la en photo (ou scannez-la), puis déposez l'image. Le fond blanc devient transparent." />
      <Visuel nature="CACHET" titre="2. Mon cachet" icone={<Stamp className="h-4 w-4" />} depuis={cachet}
        aide="Apposez le cachet sur une feuille blanche et déposez sa photo ou son scan." />
    </div>
  );
}

function Visuel({ nature, titre, icone, depuis, aide }: { nature: "SIGNATURE" | "CACHET"; titre: string; icone: React.ReactNode; depuis: string | null; aide: string }) {
  const { saving, err, run } = useAction();
  const [version, setVersion] = React.useState(0);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">{icone} {titre} {depuis && <Check className="h-4 w-4 text-success" aria-label="Prêt" />}</CardTitle>
        <CardDescription>{aide}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {depuis && (
          // eslint-disable-next-line @next/next/no-img-element -- l'aperçu privé de son propriétaire, servi sans cache.
          <img src={`/api/signature/visuel?nature=${nature}&v=${version}`} alt={titre} className="h-24 rounded-lg border border-border bg-[repeating-conic-gradient(#eee_0_25%,#fff_0_50%)] bg-[length:16px_16px] object-contain p-2" />
        )}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          fd.set("nature", nature);
          void run(() => deposerMonVisuel(fd), () => setVersion((v) => v + 1), { succes: nature === "CACHET" ? "Cachet enregistré." : "Signature enregistrée." });
        }}>
          <div className="min-w-0 flex-1 space-y-1">
            <Label htmlFor={`visuel-${nature}`}>{depuis ? "Remplacer l'image" : "Image (PNG ou JPEG)"}</Label>
            <Input id={`visuel-${nature}`} name="fichier" type="file" accept="image/png,image/jpeg,image/webp" required />
          </div>
          <Button type="submit" size="sm" disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Enregistrer</Button>
        </form>
        {err && <p className="text-sm text-destructive">{err}</p>}
      </CardContent>
    </Card>
  );
}
