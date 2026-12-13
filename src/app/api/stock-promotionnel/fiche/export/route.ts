import { getCurrentUser } from "@/lib/session";
import { exporterFicheStock } from "@/lib/exports/fiche-stock";
import { reponseExport } from "@/lib/exports/reponse";
import { refusExport } from "@/lib/exports/types";

/** EXPORTER LA FICHE D'UN DÉTENTEUR DU STOCK PROMOTIONNEL — la logique et la portée sont dans `exporterFicheStock`. */
export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return reponseExport(refusExport(401, "Non authentifié."));
  const sp = new URL(req.url).searchParams;
  return reponseExport(await exporterFicheStock(user, { detenteur: sp.get("personne"), du: sp.get("du"), au: sp.get("au") }));
}
