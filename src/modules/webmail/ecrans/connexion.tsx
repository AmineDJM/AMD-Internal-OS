"use client";

import * as React from "react";
import { Mail, Loader2, Lock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { adresseAutorisee, DOMAINES_WEBMAIL, ENTETE_WEBMAIL, CHEMIN_WEBMAIL, MESSAGE_CONNEXION } from "../partage";

/**
 * L'ÉCRAN DE CONNEXION DU WEBMAIL — l'adresse et le mot de passe de la boîte Infomaniak, rien d'autre.
 * Le mot de passe part une fois vers le serveur (HTTPS), qui le vérifie chez Infomaniak ; il ne revient jamais.
 */
export function ConnexionWebmail() {
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [erreur, setErreur] = React.useState<string | null>(null);
  const [envoi, setEnvoi] = React.useState(false);

  async function soumettre(e: React.FormEvent) {
    e.preventDefault();
    setErreur(null);
    const adresse = email.trim().toLowerCase();
    if (!adresse) return setErreur(MESSAGE_CONNEXION["adresse-vide"]);
    if (!adresseAutorisee(adresse)) return setErreur(MESSAGE_CONNEXION["domaine-refuse"]);
    if (!password) return setErreur(MESSAGE_CONNEXION["mot-de-passe-vide"]);
    setEnvoi(true);
    try {
      const r = await fetch("/webmail/api/connexion", {
        method: "POST",
        headers: { "Content-Type": "application/json", [ENTETE_WEBMAIL]: "1" },
        body: JSON.stringify({ email: adresse, password }),
        credentials: "same-origin",
      });
      if (r.ok) {
        setPassword("");
        window.location.assign(CHEMIN_WEBMAIL);
        return;
      }
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      setErreur(data.error ?? "Connexion impossible.");
    } catch {
      setErreur("Connexion impossible : vérifiez votre réseau.");
    } finally {
      setEnvoi(false);
    }
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-muted/30 px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Mail className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold">Webmail</h1>
          <p className="text-sm text-muted-foreground">
            Connectez-vous avec l&apos;adresse et le mot de passe de votre boîte
            {" "}{DOMAINES_WEBMAIL.map((d) => `@${d}`).join(" ou ")}.
          </p>
        </div>
        <form onSubmit={soumettre} className="surface space-y-4 rounded-xl border bg-card p-5 shadow-sm" noValidate>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Adresse e-mail</span>
            <Input
              type="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="prenom.nom@pharmagenedz.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Mot de passe de la boîte</span>
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </label>
          {erreur && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{erreur}</p>
          )}
          <Button type="submit" className="w-full" disabled={envoi}>
            {envoi ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
            {envoi ? "Connexion…" : "Se connecter"}
          </Button>
        </form>
        <p className="text-center text-xs text-muted-foreground">
          Le mot de passe est celui de votre boîte Infomaniak. Aucun nouveau mot de passe n&apos;est créé ici.
        </p>
      </div>
    </main>
  );
}
