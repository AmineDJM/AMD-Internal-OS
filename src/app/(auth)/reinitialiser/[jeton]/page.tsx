import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { etatDuJeton, MESSAGES_JETON } from "@/lib/reinitialisation-mot-de-passe";
import { FormulaireNouveauMotDePasse } from "./formulaire";

export const dynamic = "force-dynamic";
// Le jeton est dans l'adresse : aucun lien sortant ne doit l'emporter dans son en-tête « Referer ».
export const metadata = { title: "Choisir un nouveau mot de passe — AMD Internal OS", referrer: "no-referrer" as const };

/**
 * PAGE PUBLIQUE « choisir un nouveau mot de passe », ouverte depuis le lien de l'e-mail. Le jeton à usage unique est
 * la seule autorisation ; aucune session requise.
 */
export default async function ReinitialiserPage(props: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await props.params;
  const etat = await etatDuJeton(jeton);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1.5 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
            A
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Choisir un nouveau mot de passe</h1>
          {etat.valide ? (
            <p className="text-sm text-muted-foreground">
              Compte <span className="font-medium">{etat.email}</span> — 8 caractères au minimum.
            </p>
          ) : null}
        </div>
        {etat.valide ? (
          <FormulaireNouveauMotDePasse jeton={jeton} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {MESSAGES_JETON[etat.motif]}
            </div>
            <Link href="/mot-de-passe-oublie" className="block text-center text-sm font-medium text-primary hover:underline">
              Refaire une demande
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
