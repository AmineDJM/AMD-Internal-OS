"use client";

import * as React from "react";
import {
  REPAS,
  type ChampsCase,
  type ColonnePec,
  type DefinitionColonne,
  type ModeRepas,
  type Repas,
  type RepasDeLaCase,
} from "../../../domaine/prise-en-charge/tableau";
import { MODE_REPAS } from "./regles";

/**
 * LE FORMULAIRE D'UNE CASE — ses champs selon sa nature (`ChampsCase`), pour la cocher (`cocherCasePec`) ou la compléter
 * (`modifierCasePec`). Billetterie : transport, trajet, villes, dates ; Hôtellerie : hôtel, ville, dates, chambre, et les
 * repas compris ; Repas : pour chaque repas, non / compris (hôtel) / pris en charge, avec un nombre et des dates ; le
 * reste : un libellé, des dates, des notes. Le formulaire rend un `FormData` aux noms du contrat : `repasCompris` et
 * `repas` partent en JSON.
 */

const CHAMP = "mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-base outline-none focus:border-primary/60 sm:text-sm";
const LIBELLE = "block text-xs font-medium text-muted-foreground";

const EXEMPLE: Partial<Record<ColonnePec, string>> = {
  INSCRIPTION: "Inscription complète, 4 jours",
  VISA: "Visa Schengen court séjour",
  DEPLACEMENT: "Taxi aéroport → hôtel",
  ACTIVITES: "Atelier, visite, soirée…",
  AUTRES: "Per diem, assurance, poster…",
};

/** Les repas cochés « compris » d'un formulaire d'hôtel, et le détail des repas d'un formulaire Repas, en JSON. */
function preparer(fd: FormData, colonne: ColonnePec): FormData {
  if (colonne === "HOTELLERIE") {
    const compris: Repas[] = REPAS.filter((r) => fd.get(`compris-${r.cle}`) === "on").map((r) => r.cle);
    for (const r of REPAS) fd.delete(`compris-${r.cle}`);
    fd.set("repasCompris", JSON.stringify(compris));
  }
  if (colonne === "REPAS") {
    const repas = {} as RepasDeLaCase;
    for (const r of REPAS) {
      const mode = (String(fd.get(`mode-${r.cle}`) ?? "NON") as ModeRepas) || "NON";
      const nombre = Number(fd.get(`nombre-${r.cle}`) || "");
      const dates = String(fd.get(`dates-${r.cle}`) ?? "").trim();
      repas[r.cle] = { mode, nombre: Number.isInteger(nombre) && nombre > 0 ? nombre : null, dates: dates || null };
      for (const k of ["mode", "nombre", "dates"]) fd.delete(`${k}-${r.cle}`);
    }
    fd.set("repas", JSON.stringify(repas));
  }
  return fd;
}

function ChampTexte({ nom, libelle, valeur, exemple, requis = false, liste }: {
  nom: keyof ChampsCase; libelle: string; valeur: string | null | undefined; exemple?: string; requis?: boolean; liste?: string;
}) {
  return (
    <label className={LIBELLE}>
      {libelle}
      <input name={nom} defaultValue={valeur ?? ""} placeholder={exemple} required={requis} list={liste} className={CHAMP} />
    </label>
  );
}

function ChampDate({ nom, libelle, valeur }: { nom: "dateDebut" | "dateFin"; libelle: string; valeur: string | null | undefined }) {
  return (
    <label className={LIBELLE}>
      {libelle}
      <input type="date" name={nom} defaultValue={valeur ?? ""} className={CHAMP} />
    </label>
  );
}

export function FormulaireCase({ id, colonne, champs, repasCompris, repas, internationale, onEnvoyer }: {
  /** L'identifiant du `<form>` : le bouton d'envoi vit dans le pied de la fenêtre (`form={id}`). */
  id: string;
  colonne: DefinitionColonne;
  /** Les valeurs de la case à compléter ; null pour une case nouvelle. */
  champs: ChampsCase | null;
  repasCompris: readonly Repas[];
  /** Ce que la colonne Repas affiche déjà (les repas compris dans l'hôtel y sont « Compris (hôtel) »). */
  repas: RepasDeLaCase;
  internationale: boolean;
  onEnvoyer: (fd: FormData) => void;
}) {
  const c = champs;
  const cle = colonne.cle;
  return (
    <form
      id={id}
      className="space-y-3"
      onSubmit={(e) => { e.preventDefault(); onEnvoyer(preparer(new FormData(e.currentTarget), cle)); }}
    >
      {cle === "BILLETTERIE" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChampTexte nom="transport" libelle="Transport" valeur={c?.transport} exemple="Avion, train, bus…" liste="pec-transports" />
          <ChampTexte nom="trajet" libelle="Trajet" valeur={c?.trajet} exemple="Aller-retour" liste="pec-trajets" />
          <ChampTexte nom="villeDepart" libelle="Ville de départ" valeur={c?.villeDepart} exemple="Alger" />
          <ChampTexte nom="villeArrivee" libelle="Ville d'arrivée" valeur={c?.villeArrivee} exemple="Barcelone" />
          <ChampDate nom="dateDebut" libelle="Aller" valeur={c?.dateDebut} />
          <ChampDate nom="dateFin" libelle="Retour" valeur={c?.dateFin} />
          <datalist id="pec-transports"><option value="Avion" /><option value="Train" /><option value="Bus" /><option value="Bateau" /></datalist>
          <datalist id="pec-trajets"><option value="Aller-retour" /><option value="Aller simple" /></datalist>
          {internationale && (
            <p className="rounded-lg bg-secondary px-3 py-2 text-xs text-muted-foreground sm:col-span-2">
              Passeport : sa copie se joint aux pièces de la demande, dans « Plus d&apos;informations ».
            </p>
          )}
        </div>
      )}

      {cle === "HOTELLERIE" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChampTexte nom="hotel" libelle="Hôtel" valeur={c?.hotel} exemple="Le même que le groupe" />
          <ChampTexte nom="ville" libelle="Ville" valeur={c?.ville} />
          <ChampDate nom="dateDebut" libelle="Arrivée" valeur={c?.dateDebut} />
          <ChampDate nom="dateFin" libelle="Départ" valeur={c?.dateFin} />
          <ChampTexte nom="chambre" libelle="Chambre" valeur={c?.chambre} exemple="Single" liste="pec-chambres" />
          <datalist id="pec-chambres"><option value="Single" /><option value="Double" /><option value="Twin" /><option value="Suite" /></datalist>
          <fieldset className="sm:col-span-2">
            <legend className={LIBELLE}>Repas compris</legend>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {REPAS.map((r) => (
                <label key={r.cle} className="inline-flex min-h-9 items-center gap-2 sm:min-h-0">
                  <input type="checkbox" name={`compris-${r.cle}`} defaultChecked={repasCompris.includes(r.cle)} className="h-4 w-4 accent-primary" />
                  {r.libelle.toLowerCase()}
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">Cochés ici, ils passent avec l&apos;hôtel, dans son BC, et s&apos;affichent dans la colonne Repas.</p>
          </fieldset>
        </div>
      )}

      {cle === "REPAS" && (
        <div className="space-y-3">
          {REPAS.map((r) => {
            const d = repas[r.cle];
            return (
              <fieldset key={r.cle} className="rounded-lg border border-border p-2.5">
                <legend className="px-1 text-xs font-semibold">{r.libelle}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {(["NON", "HOTEL", "PRIS_EN_CHARGE"] as const).map((m) => (
                    <label key={m} className="inline-flex min-h-9 items-center gap-1.5 sm:min-h-0">
                      <input type="radio" name={`mode-${r.cle}`} value={m} defaultChecked={d.mode === m} className="h-4 w-4 accent-primary" />
                      {MODE_REPAS[m].choix}
                    </label>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-[6rem_1fr] gap-2">
                  <label className={LIBELLE}>
                    Nombre
                    <input type="number" min={0} step={1} name={`nombre-${r.cle}`} defaultValue={d.nombre ?? ""} className={CHAMP} />
                  </label>
                  <label className={LIBELLE}>
                    Dates
                    <input name={`dates-${r.cle}`} defaultValue={d.dates ?? ""} placeholder="27, 28 et 29/08" className={CHAMP} />
                  </label>
                </div>
              </fieldset>
            );
          })}
          <p className="text-[11px] text-muted-foreground">« Compris (hôtel) » se coche aussi dans la case Hôtellerie : le repas passe alors avec l&apos;hôtel, dans son BC.</p>
        </div>
      )}

      {cle !== "BILLETTERIE" && cle !== "HOTELLERIE" && cle !== "REPAS" && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <ChampTexte nom="libelle" libelle="Libellé" valeur={c?.libelle} exemple={EXEMPLE[cle]} requis={colonne.plusieursParPersonne} />
          </div>
          <ChampDate nom="dateDebut" libelle="Du" valeur={c?.dateDebut} />
          <ChampDate nom="dateFin" libelle="Au" valeur={c?.dateFin} />
        </div>
      )}

      <label className={LIBELLE}>
        Notes
        <textarea name="notes" rows={2} defaultValue={c?.notes ?? ""} className={CHAMP} />
      </label>
    </form>
  );
}
