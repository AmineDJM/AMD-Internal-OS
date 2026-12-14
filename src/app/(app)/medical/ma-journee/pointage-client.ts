"use client";

import * as React from "react";
import { DELAI_POSITION_MS } from "@/modules/visite-medicale/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE POINTAGE, CÔTÉ TÉLÉPHONE (lot 6 du plan CRM & délégués, décisions du 14/12/2026).
 *
 * Les délégués ne sont pas tous à l'aise avec la technique : AUCUNE étape de plus pour eux. La position se cherche en
 * silence dès que la feuille de visite s'ouvre (si la notice a été acceptée) ; à « Enregistrer la visite », on prend ce
 * qu'on a — au plus 3 secondes d'attente de plus —, et le rapport part avec ou sans position. Un refus, un échec, un
 * téléphone sans GPS : rien n'est dit au délégué, la visite est « sans position » pour le superviseur.
 *
 * L'accord (la notice lue) se garde dans le téléphone ; c'est aussi au clic « D'accord » que le téléphone pose SA
 * question (autoriser la position) — jamais au moment d'enregistrer une visite.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const CLE_ACCORD = "amd-pointage-accord";
const ATTENTE_A_L_ENVOI_MS = 3_000;

export type ChampsPosition = { positionLat: string; positionLng: string; positionPrecision: string; positionLe: string };

export function accordPointage(): boolean {
  try {
    return typeof navigator !== "undefined" && "geolocation" in navigator && Boolean(localStorage.getItem(CLE_ACCORD));
  } catch {
    return false;
  }
}

function chercherPosition(delaiMs: number): Promise<ChampsPosition | null> {
  return new Promise((resolve) => {
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({
          positionLat: String(p.coords.latitude),
          positionLng: String(p.coords.longitude),
          positionPrecision: String(Math.round(p.coords.accuracy)),
          positionLe: new Date(p.timestamp || Date.now()).toISOString(),
        }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: delaiMs, maximumAge: 60_000 },
      );
    } catch {
      resolve(null);
    }
  });
}

/** « D'accord » : l'accord se garde, et le téléphone demande l'autorisation tout de suite (pas pendant une visite). */
export function donnerAccordPointage(): void {
  try {
    localStorage.setItem(CLE_ACCORD, new Date().toISOString());
  } catch {
    // stockage indisponible : la notice reviendra, rien d'autre ne change
  }
  if ("geolocation" in navigator) void chercherPosition(DELAI_POSITION_MS);
}

/** La position du rapport : cherchée dès l'ouverture de la feuille, prise à l'envoi (au plus 3 s d'attente de plus). */
export function usePositionDuRapport(): { prendre: () => Promise<ChampsPosition | null> } {
  const enCours = React.useRef<Promise<ChampsPosition | null> | null>(null);
  React.useEffect(() => {
    if (accordPointage()) enCours.current = chercherPosition(DELAI_POSITION_MS);
  }, []);
  const prendre = React.useCallback(async () => {
    if (!accordPointage()) return null;
    const recherche = enCours.current ?? chercherPosition(DELAI_POSITION_MS);
    const limite = new Promise<null>((resolve) => setTimeout(() => resolve(null), ATTENTE_A_L_ENVOI_MS));
    return Promise.race([recherche, limite]);
  }, []);
  return { prendre };
}
