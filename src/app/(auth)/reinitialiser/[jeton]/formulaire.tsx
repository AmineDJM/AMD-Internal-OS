"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { reinitialiserAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

/** Nouveau mot de passe + confirmation — vérifiés et posés côté serveur (lien à usage unique). */
export function FormulaireNouveauMotDePasse({ jeton }: { jeton: string }) {
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [done, setDone] = React.useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const pwd = String(data.get("password") ?? "");
    const confirm = String(data.get("confirm") ?? "");
    if (pwd.length < 8) { setError("Mot de passe trop court (min. 8 caractères)."); return; }
    if (pwd !== confirm) { setError("Les deux mots de passe ne correspondent pas."); return; }
    setError(null);
    setPending(true);
    try {
      const r = await reinitialiserAction(jeton, pwd, confirm);
      if (r.ok) setDone(true);
      else setError(r.error);
    } catch {
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setPending(false);
    }
  };

  if (done) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-lg bg-success/10 px-3 py-2.5 text-sm text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          Mot de passe enregistré. Vos autres sessions ont été fermées : connectez-vous avec le nouveau mot de passe.
        </div>
        <Link
          href="/login"
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-primary px-5 text-sm font-medium text-primary-foreground shadow-sm transition-colors duration-150 hover:bg-primary/90"
        >
          Se connecter
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="password">Nouveau mot de passe</Label>
        <Input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" autoFocus />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm">Confirmer le mot de passe</Label>
        <Input id="confirm" name="confirm" type="password" required minLength={8} autoComplete="new-password" />
      </div>
      {error && (
        <div className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending && <Loader2 className="h-4 w-4 animate-spin" />}
        Enregistrer le mot de passe
      </Button>
    </form>
  );
}
