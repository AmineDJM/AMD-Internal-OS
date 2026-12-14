"use client";

import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Map as CarteLeaflet } from "leaflet";
import { CENTRE_PAR_DEFAUT, COULEUR_TON, LEGENDE_TON, TUILES_CARTE, ZOOM_PAR_DEFAUT, type PointCarte, type TonPoint } from "@/modules/visite-medicale/partage";
import { cn } from "@/lib/utils";

/**
 * LA CARTE DES ÉTABLISSEMENTS (lot 7 du plan CRM & délégués, 12/2026) — Leaflet sur les fonds OpenStreetMap.
 *
 * La bibliothèque ne vit QUE dans le navigateur : elle est chargée à l'affichage (`import()`), jamais au rendu
 * serveur. Les points arrivent du serveur, déjà rédigés ; les noms sont posés en texte (jamais en HTML).
 * Une épingle = un établissement, coloriée par état, avec le numéro dans la tournée quand il y en a un. Un toucher
 * ouvre la bulle : l'établissement, ses visites ou ses médecins, et « Itinéraire ».
 */
export function CarteEtablissements({ points, tons, className }: { points: PointCarte[]; tons: TonPoint[]; className?: string }) {
  const zone = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let carte: CarteLeaflet | null = null;
    let annule = false;
    void import("leaflet").then((mod) => {
      const L = (mod as unknown as { default?: typeof mod }).default ?? mod;
      if (annule || !zone.current) return;
      carte = L.map(zone.current, { zoomControl: true, attributionControl: true });
      carte.attributionControl.setPrefix(false);
      L.tileLayer(TUILES_CARTE.url, {
        maxZoom: TUILES_CARTE.zoomMax,
        attribution: `<a href="${TUILES_CARTE.lienAttribution}" target="_blank" rel="noreferrer">${TUILES_CARTE.attribution}</a>`,
      }).addTo(carte);
      for (const p of points) {
        const icone = L.divIcon({ className: "", html: epingle(p), iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -16] });
        L.marker([p.lat, p.lng], { icon: icone, title: p.titre, alt: p.titre }).bindPopup(() => bulle(p), { maxWidth: 280 }).addTo(carte);
      }
      if (points.length === 0) carte.setView([CENTRE_PAR_DEFAUT.lat, CENTRE_PAR_DEFAUT.lng], ZOOM_PAR_DEFAUT);
      else if (points.length === 1) carte.setView([points[0]!.lat, points[0]!.lng], 15);
      else carte.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])), { padding: [36, 36], maxZoom: 15 });
    });
    return () => {
      annule = true;
      carte?.remove();
    };
  }, [points]);

  return (
    <div className={cn("space-y-2", className)}>
      {/* `isolate` : les calques de Leaflet (z-index jusqu'à 1000) restent SOUS les menus et les feuilles de l'application. */}
      <div ref={zone} data-testid="carte" role="region" aria-label="Carte" className="isolate h-[60vh] min-h-[320px] w-full overflow-hidden rounded-lg border bg-muted" />
      {tons.length > 1 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label="Légende">
          {tons.map((t) => (
            <li key={t} className="inline-flex items-center gap-1.5">
              <span className="inline-block size-3 rounded-full" style={{ background: COULEUR_TON[t] }} aria-hidden />
              {LEGENDE_TON[t]}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** L'épingle : un rond de couleur, le numéro dedans — aucun texte saisi par quelqu'un n'entre dans ce HTML. */
function epingle(p: PointCarte): string {
  const numero = typeof p.numero === "number" ? String(p.numero) : "";
  return `<div style="display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:9999px;background:${COULEUR_TON[p.ton]};color:#fff;font:600 15px/1 system-ui,sans-serif;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35)">${numero}</div>`;
}

/** La bulle, construite en éléments : les noms y sont du texte, jamais du HTML. */
function bulle(p: PointCarte): HTMLElement {
  const racine = document.createElement("div");
  racine.style.font = "14px/1.4 system-ui, sans-serif";
  const titre = document.createElement("div");
  titre.style.fontWeight = "600";
  titre.style.marginBottom = "4px";
  titre.textContent = p.titre;
  racine.appendChild(titre);
  for (const l of p.lignes) {
    const ligne = document.createElement("div");
    ligne.textContent = l;
    racine.appendChild(ligne);
  }
  const lien = document.createElement("a");
  lien.href = p.itineraire;
  lien.target = "_blank";
  lien.rel = "noreferrer";
  lien.textContent = "Itinéraire";
  lien.style.display = "inline-block";
  lien.style.marginTop = "8px";
  lien.style.fontWeight = "600";
  racine.appendChild(lien);
  return racine;
}
