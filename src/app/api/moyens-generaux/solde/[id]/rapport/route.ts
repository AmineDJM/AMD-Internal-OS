import { getCurrentUser } from "@/lib/session";
import { exporterRapportSolde } from "@/lib/exports/rapport-solde";
import { reponseExport } from "@/lib/exports/reponse";
import { refusExport } from "@/lib/exports/types";

export const dynamic = "force-dynamic";

/**
 * LE RAPPORT RÉCAPITULATIF D'UNE CAISSE SOLDÉE (Super Admin, 07/12/2026) — la porte et la composition sont dans
 * `exporterRapportSolde`, partagée avec l'Assistant IA (K7). Ouvert dans l'onglet (`inline`).
 */
export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const user = await getCurrentUser();
  if (!user) return reponseExport(refusExport(401, "Non authentifié."));
  return reponseExport(await exporterRapportSolde(user, { solde: id }), "inline");
}
