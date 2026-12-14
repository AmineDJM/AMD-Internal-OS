"use client";

import * as React from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { demanderLienAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

/** Saisie de l'adresse — le message de retour est le même, que le compte existe ou non. */
export function FormulaireMotDePasseOublie() {
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    setError(null);
    setPending(true);
    try {
      const r = await demanderLienAction(email);
      if (r.ok) setMessage(r.message);
      else setError(r.error);
    } catch {
      setError("Impossible de joindre le serveur. Réessayez.");
    } finally {
      setPending(false);
    }
  };

  if (message) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-2 rounded-lg bg-success/10 px-3 py-2.5 text-sm text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          {message}
        </div>
        <Link href="/login" className="block text-center text-sm font-medium text-primary hover:underline">
          Retour à la connexion
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="email">Email professionnel</Label>
        <Input id="email" name="email" type="email" required autoComplete="email" placeholder="prenom@adventum.dz" autoFocus />
      </div>
      {error && (
        <div className="flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}
      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {pending && <Loader2 className="h-4 w-4 animate-spin" />}
        Envoyer la demande
      </Button>
      <Link href="/login" className="block text-center text-sm text-muted-foreground hover:text-foreground hover:underline">
        Retour à la connexion
      </Link>
    </form>
  );
}
