import * as XLSX from "xlsx";
import type { CurrentUser } from "@/lib/session";
import { recordAudit } from "@/lib/audit";
import { COLONNES_BILAN, LIBELLE_COLONNE, SENS_COLONNE } from "@/lib/promo/bilan";
import { chargerFicheStock } from "@/lib/queries/promo-fiche";
import { exporte, MIME_XLSX, nomDeFichierSur, refusExport, type ResultatExport } from "./types";

/**
 * L'EXPORT DE LA FICHE D'UN DÉTENTEUR (Direction, 13/12/2026) — le classeur de ce que montre l'écran
 * `/stock-promotionnel/fiche` : même chargeur, donc même portée (`chargerFicheStock` refuse une fiche
 * hors périmètre), mêmes intitulés. Toutes les colonnes y sont, vides comprises : un classeur qui
 * change de colonnes d'un mois à l'autre ne se compare pas.
 *
 * Les SORTIES s'écrivent en positif sous leur intitulé (« Remis aux médecins : 12 ») ; le registre
 * les porte négatives, mais un tableau où « −12 remis » se lit « 12 rendus » serait un piège.
 */
export async function exporterFicheStock(user: CurrentUser, o: { detenteur?: string | null; du?: string | null; au?: string | null }): Promise<ResultatExport> {
  const r = await chargerFicheStock(user, o);
  if (!r.ok) return refusExport(403, r.erreur);
  const f = r.fiche;
  const valeur = (c: (typeof COLONNES_BILAN)[number], v: number | undefined) => (v == null ? 0 : SENS_COLONNE[c] === "sortie" ? -v : v);
  const ligne = (l: { reference: string; libelle: string; unite: string; soldeDebut: number; soldeFin: number; colonnes: Partial<Record<(typeof COLONNES_BILAN)[number], number>> }) => {
    const o: Record<string, string | number> = { "Référence": l.reference, "Article": l.libelle, "Unité": l.unite, "Solde au début": l.soldeDebut };
    for (const c of COLONNES_BILAN) o[LIBELLE_COLONNE[c]] = valeur(c, l.colonnes[c]);
    o["Solde à la fin"] = l.soldeFin;
    return o;
  };
  const lignes = f.lignes.map(ligne);
  lignes.push(ligne({ reference: "", libelle: "TOTAL", unite: "", ...f.totaux }));

  const wb = XLSX.utils.book_new();
  const entete = [
    [`Fiche du stock promotionnel — ${f.nomDetenteur}`],
    [`Du ${f.periode.duIso} au ${f.periode.auIso}. Entrées et sorties en quantités positives ; corrections signées.`],
    [],
  ];
  const ws = XLSX.utils.aoa_to_sheet(entete);
  XLSX.utils.sheet_add_json(ws, lignes, { origin: "A4" });
  ws["!cols"] = Object.keys(lignes[0] ?? {}).map((k) => ({ wch: Math.max(12, Math.min(40, k.length + 2)) }));
  XLSX.utils.book_append_sheet(wb, ws, "Fiche");
  const octets = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  await recordAudit({
    actorId: user.id, action: "EXPORT", module: "Stock promotionnel",
    summary: `Export de la fiche du stock — ${f.nomDetenteur}, du ${f.periode.duIso} au ${f.periode.auIso} (${f.lignes.length} article(s))`,
  });
  const nom = nomDeFichierSur(`Fiche stock promotionnel - ${f.nomDetenteur} - ${f.periode.duIso} au ${f.periode.auIso}`, "fiche-stock");
  return exporte(octets, `${nom}.xlsx`, MIME_XLSX, `la fiche du stock de ${f.nomDetenteur} — ${f.lignes.length} article(s)`);
}
