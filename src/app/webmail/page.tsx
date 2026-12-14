import { redirect } from "next/navigation";
import { sessionDeLaPage, CHEMIN_CONNEXION_WEBMAIL } from "@/modules/webmail/api";
import { BoiteWebmail } from "@/modules/webmail/ecrans/boite";

export const dynamic = "force-dynamic";

/** La boîte — seulement avec une session du WEBMAIL (la session de la plateforme n'y donne pas accès). */
export default async function WebmailPage() {
  const session = await sessionDeLaPage();
  if (!session) redirect(CHEMIN_CONNEXION_WEBMAIL);
  return <BoiteWebmail adresse={session.email} nom={session.displayName ?? ""} />;
}
