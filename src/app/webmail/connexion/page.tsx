import { redirect } from "next/navigation";
import { sessionDeLaPage, CHEMIN_WEBMAIL } from "@/modules/webmail/api";
import { ConnexionWebmail } from "@/modules/webmail/ecrans/connexion";

export const dynamic = "force-dynamic";

/**
 * Connexion au webmail — page PUBLIQUE par construction (c'est la porte) : elle ne montre rien d'autre que le
 * formulaire. Déjà connecté au webmail ⇒ la boîte.
 */
export default async function WebmailConnexionPage() {
  const session = await sessionDeLaPage();
  if (session) redirect(CHEMIN_WEBMAIL);
  return <ConnexionWebmail />;
}
