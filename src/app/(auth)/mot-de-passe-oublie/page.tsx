import { FormulaireMotDePasseOublie } from "./formulaire";

export const metadata = { title: "Mot de passe oublié — AMD Internal OS" };

/**
 * PAGE PUBLIQUE « mot de passe oublié » : la personne saisit son adresse. Selon la configuration, elle reçoit un lien
 * par e-mail ou sa demande part chez le Super Admin (`src/lib/reinitialisation-mot-de-passe.ts`) — l'écran ne le dit
 * pas, pour ne rien révéler de l'existence du compte.
 */
export default function MotDePasseOubliePage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-1.5 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-lg font-bold text-primary-foreground">
            A
          </div>
          <h1 className="text-xl font-semibold tracking-tight">Mot de passe oublié</h1>
          <p className="text-sm text-muted-foreground">
            Saisissez l&apos;adresse e-mail de votre compte. Vous recevrez un lien pour choisir un nouveau mot de passe, ou votre administrateur vous contactera.
          </p>
        </div>
        <FormulaireMotDePasseOublie />
      </div>
    </div>
  );
}
