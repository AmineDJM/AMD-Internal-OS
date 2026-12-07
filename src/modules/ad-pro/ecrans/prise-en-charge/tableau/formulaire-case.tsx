"use client";

import * as React from "react";
import {
  CHAMPS_REQUIS,
  champsManquants,
  CLASSES_BILLET,
  nuits,
  REPAS,
  STATUTS_PARTICIPANT,
  TRAJETS_BILLET,
  TRANSPORTS_BILLET,
  TYPES_CHAMBRE,
  TYPES_DEPLACEMENT,
  TYPES_INSCRIPTION,
  TYPES_VISA,
  type ChampsCase,
  type Choix,
  type ColonnePec,
  type DefinitionColonne,
  type ModeRepas,
  type Repas,
  type RepasDeLaCase,
} from "../../../domaine/prise-en-charge/tableau";
import { MODE_REPAS } from "./regles";

/**
 * LE FORMULAIRE D'UNE CASE — TOUT ce que sa nature demande (fenêtres complètes, 07/12/2026), pour la cocher (`cocherCasePec`)
 * ou la compléter (`modifierCasePec`), aux noms du contrat (`ChampsCase`) :
 *   Billetterie : transport, trajet, villes, date et heure souhaitée de l'aller et du retour, classe, préférences ;
 *   Hôtellerie : hôtel souhaité, ville, adresse, arrivée, départ, nuits (calculées), chambre, repas compris ;
 *   Repas : pour chaque repas, non / compris (hôtel) / pris en charge, avec un nombre et des dates ;
 *   Inscription : type (et sa précision), statut, nombre de jours ;
 *   Frais de visa : type (et sa précision), consulat ou centre, date et heure du rendez-vous ;
 *   Déplacement : type, de, vers, date et heure ;  Activités : libellé, date et heure, lieu ;  Autres : libellé, détail, dates.
 * Des notes partout. Les champs exigés (`CHAMPS_REQUIS`) sont marqués d'un astérisque et vérifiés avant l'envoi, en français ;
 * l'action les refuse de même. Une colonne de champs sur un téléphone, deux au-delà. `repasCompris` et `repas` partent en JSON.
 * Les pièces du professionnel (passeport, lettre d'invitation) ne sont pas ici : elles se joignent tout de suite, hors du
 * formulaire (`pieces-professionnel.tsx`).
 */

const CHAMP = "mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-1.5 text-base outline-none focus:border-primary/60 aria-[invalid=true]:border-destructive sm:text-sm";
const LIBELLE = "block text-xs font-medium text-muted-foreground";
const GRILLE = "grid grid-cols-1 gap-3 sm:grid-cols-2";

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

/** Le contexte d'un formulaire : sa colonne (les champs exigés) et le champ manquant à signaler. */
const Contexte = React.createContext<{ colonne: ColonnePec; manquants: readonly string[] }>({ colonne: "AUTRES", manquants: [] });

function useChamp(nom: keyof ChampsCase) {
  const { colonne, manquants } = React.useContext(Contexte);
  const requis = (CHAMPS_REQUIS[colonne] ?? []).some((c) => c.nom === nom);
  return { requis, invalide: manquants.includes(nom) };
}

function Etiquette({ libelle, requis }: { libelle: string; requis: boolean }) {
  return (
    <>
      {libelle}
      {requis && <span className="text-destructive" aria-hidden> *</span>}
    </>
  );
}

function ChampTexte({ nom, libelle, valeur, exemple, large = false }: {
  nom: keyof ChampsCase; libelle: string; valeur: string | null | undefined; exemple?: string; large?: boolean;
}) {
  const { requis, invalide } = useChamp(nom);
  return (
    <label className={`${LIBELLE} ${large ? "sm:col-span-2" : ""}`}>
      <Etiquette libelle={libelle} requis={requis} />
      <input name={nom} defaultValue={valeur ?? ""} placeholder={exemple} aria-required={requis || undefined} aria-invalid={invalide || undefined} className={CHAMP} />
    </label>
  );
}

function ChampDate({ nom, libelle, valeur, onChange }: {
  nom: "dateDebut" | "dateFin"; libelle: string; valeur: string | null | undefined; onChange?: (v: string) => void;
}) {
  const { requis, invalide } = useChamp(nom);
  return (
    <label className={LIBELLE}>
      <Etiquette libelle={libelle} requis={requis} />
      <input type="date" name={nom} defaultValue={valeur ?? ""} onChange={onChange ? (e) => onChange(e.currentTarget.value) : undefined}
        aria-required={requis || undefined} aria-invalid={invalide || undefined} className={CHAMP} />
    </label>
  );
}

function ChampHeure({ nom, libelle, valeur }: { nom: "heureDebut" | "heureFin"; libelle: string; valeur: string | null | undefined }) {
  return (
    <label className={LIBELLE}>
      {libelle}
      <input type="time" name={nom} defaultValue={valeur ?? ""} className={CHAMP} />
    </label>
  );
}

/** Un choix dans une liste ; une valeur d'avant hors de la liste (« Suite ») reste proposée, pour ne pas se perdre. */
function ChampChoix({ nom, libelle, valeur, choix, vide = "À préciser" }: {
  nom: keyof ChampsCase; libelle: string; valeur: string | null | undefined; choix: readonly Choix[]; vide?: string;
}) {
  const { requis, invalide } = useChamp(nom);
  const horsListe = valeur && !choix.some((c) => c.cle === valeur) ? valeur : null;
  return (
    <label className={LIBELLE}>
      <Etiquette libelle={libelle} requis={requis} />
      <select name={nom} defaultValue={valeur ?? ""} aria-required={requis || undefined} aria-invalid={invalide || undefined} className={CHAMP}>
        <option value="">{vide}</option>
        {choix.map((c) => <option key={c.cle} value={c.cle}>{c.libelle}</option>)}
        {horsListe && <option value={horsListe}>{horsListe}</option>}
      </select>
    </label>
  );
}

/** HÔTELLERIE — les nuits se calculent pendant la saisie des dates. */
function ChampsHotel({ c, repasCompris }: { c: ChampsCase | null; repasCompris: readonly Repas[] }) {
  const [arrivee, setArrivee] = React.useState(c?.dateDebut ?? "");
  const [depart, setDepart] = React.useState(c?.dateFin ?? "");
  const n = nuits(arrivee, depart);
  return (
    <div className={GRILLE}>
      <ChampTexte nom="hotel" libelle="Hôtel souhaité" valeur={c?.hotel} exemple="Le même que le groupe" />
      <ChampTexte nom="ville" libelle="Ville" valeur={c?.ville} exemple="Barcelone" />
      <ChampTexte nom="adresse" libelle="Adresse" valeur={c?.adresse} exemple="Rue, quartier" large />
      <ChampDate nom="dateDebut" libelle="Arrivée" valeur={c?.dateDebut} onChange={setArrivee} />
      <ChampDate nom="dateFin" libelle="Départ" valeur={c?.dateFin} onChange={setDepart} />
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Nombre de nuits : <span className="font-semibold text-foreground">{n ?? "—"}</span>
      </p>
      <ChampChoix nom="chambre" libelle="Type de chambre" valeur={c?.chambre} choix={TYPES_CHAMBRE} />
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
  );
}

function ChampsRepas({ repas }: { repas: RepasDeLaCase }) {
  return (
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
  );
}

/** Les champs propres à la colonne (les notes viennent après, pour toutes). */
function ChampsDeLaColonne({ cle, c, repasCompris, repas }: { cle: ColonnePec; c: ChampsCase | null; repasCompris: readonly Repas[]; repas: RepasDeLaCase }) {
  switch (cle) {
    case "BILLETTERIE":
      return (
        <div className={GRILLE}>
          <ChampChoix nom="transport" libelle="Transport" valeur={c?.transport} choix={TRANSPORTS_BILLET} />
          <ChampChoix nom="trajet" libelle="Trajet" valeur={c?.trajet} choix={TRAJETS_BILLET} />
          <ChampTexte nom="villeDepart" libelle="Ville de départ" valeur={c?.villeDepart} exemple="Alger" />
          <ChampTexte nom="villeArrivee" libelle="Ville d'arrivée" valeur={c?.villeArrivee} exemple="Barcelone" />
          <ChampDate nom="dateDebut" libelle="Date aller" valeur={c?.dateDebut} />
          <ChampHeure nom="heureDebut" libelle="Heure souhaitée (aller)" valeur={c?.heureDebut} />
          <ChampDate nom="dateFin" libelle="Date retour" valeur={c?.dateFin} />
          <ChampHeure nom="heureFin" libelle="Heure souhaitée (retour)" valeur={c?.heureFin} />
          <ChampChoix nom="classe" libelle="Classe" valeur={c?.classe} choix={CLASSES_BILLET} />
          <ChampTexte nom="preferences" libelle="Préférences" valeur={c?.preferences} exemple="Hublot, bagage en soute…" />
        </div>
      );
    case "HOTELLERIE":
      return <ChampsHotel c={c} repasCompris={repasCompris} />;
    case "REPAS":
      return <ChampsRepas repas={repas} />;
    case "INSCRIPTION":
      return (
        <div className={GRILLE}>
          <ChampChoix nom="typeInscription" libelle="Type d'inscription" valeur={c?.typeInscription} choix={TYPES_INSCRIPTION} />
          <ChampTexte nom="detail" libelle="Précision" valeur={c?.detail} exemple="Atelier d'échocardiographie, journée du 27/08…" />
          <ChampChoix nom="statutParticipant" libelle="Statut" valeur={c?.statutParticipant} choix={STATUTS_PARTICIPANT} />
          <label className={LIBELLE}>
            Nombre de jours
            <input type="number" name="nombreJours" min={1} max={60} step={1} defaultValue={c?.nombreJours ?? ""} className={CHAMP} />
          </label>
        </div>
      );
    case "VISA":
      return (
        <div className={GRILLE}>
          <ChampChoix nom="typeVisa" libelle="Type de visa" valeur={c?.typeVisa} choix={TYPES_VISA} vide="Choisir…" />
          <ChampTexte nom="detail" libelle="Précision" valeur={c?.detail} exemple="Visa d'affaires, multi-entrées…" />
          <ChampTexte nom="adresse" libelle="Consulat ou centre" valeur={c?.adresse} exemple="VFS Alger" large />
          <ChampDate nom="dateDebut" libelle="Date du rendez-vous" valeur={c?.dateDebut} />
          <ChampHeure nom="heureDebut" libelle="Heure du rendez-vous" valeur={c?.heureDebut} />
        </div>
      );
    case "DEPLACEMENT":
      return (
        <div className={GRILLE}>
          <ChampChoix nom="typeDeplacement" libelle="Type" valeur={c?.typeDeplacement} choix={TYPES_DEPLACEMENT} />
          <span className="hidden sm:block" aria-hidden />
          <ChampTexte nom="villeDepart" libelle="De" valeur={c?.villeDepart} exemple="Aéroport" />
          <ChampTexte nom="villeArrivee" libelle="Vers" valeur={c?.villeArrivee} exemple="Hôtel" />
          <ChampDate nom="dateDebut" libelle="Date" valeur={c?.dateDebut} />
          <ChampHeure nom="heureDebut" libelle="Heure" valeur={c?.heureDebut} />
        </div>
      );
    case "ACTIVITES":
      return (
        <div className={GRILLE}>
          <ChampTexte nom="libelle" libelle="Libellé" valeur={c?.libelle} exemple="Atelier, visite, soirée…" large />
          <ChampDate nom="dateDebut" libelle="Date" valeur={c?.dateDebut} />
          <ChampHeure nom="heureDebut" libelle="Heure" valeur={c?.heureDebut} />
          <ChampTexte nom="adresse" libelle="Lieu" valeur={c?.adresse} exemple="Centre des congrès, salle 3" large />
        </div>
      );
    default:
      return (
        <div className={GRILLE}>
          <ChampTexte nom="libelle" libelle="Libellé" valeur={c?.libelle} exemple="Per diem, assurance, poster…" large />
          <ChampTexte nom="detail" libelle="Détail" valeur={c?.detail} exemple="3 jours × per diem, assurance voyage…" large />
          <ChampDate nom="dateDebut" libelle="Du" valeur={c?.dateDebut} />
          <ChampDate nom="dateFin" libelle="Au" valeur={c?.dateFin} />
        </div>
      );
  }
}

export function FormulaireCase({ id, colonne, champs, repasCompris, repas, onEnvoyer }: {
  /** L'identifiant du `<form>` : le bouton d'envoi vit dans le pied de la fenêtre (`form={id}`). */
  id: string;
  colonne: DefinitionColonne;
  /** Les valeurs de la case à compléter ; null pour une case nouvelle. */
  champs: ChampsCase | null;
  repasCompris: readonly Repas[];
  /** Ce que la colonne Repas affiche déjà (les repas compris dans l'hôtel y sont « Compris (hôtel) »). */
  repas: RepasDeLaCase;
  /** Gardé pour l'appelant (l'international a ses colonnes) ; les champs ne dépendent que de la colonne. */
  internationale?: boolean;
  onEnvoyer: (fd: FormData) => void;
}) {
  const cle = colonne.cle;
  const [manque, setManque] = React.useState<{ phrase: string; champs: string[] } | null>(null);
  const contexte = React.useMemo(() => ({ colonne: cle, manquants: manque?.champs ?? [] }), [cle, manque]);

  const envoyer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const lire = (nom: string) => { const v = fd.get(nom); return typeof v === "string" ? v : null; };
    const phrase = champsManquants(cle, lire, true);
    if (phrase) {
      const champsVides = (CHAMPS_REQUIS[cle] ?? []).filter((c) => !lire(c.nom)?.trim()).map((c) => c.nom);
      setManque({ phrase, champs: champsVides });
      const premier = form.elements.namedItem(champsVides[0] ?? "");
      if (premier instanceof HTMLElement) premier.focus();
      return;
    }
    setManque(null);
    onEnvoyer(preparer(fd, cle));
  };

  return (
    <Contexte.Provider value={contexte}>
      <form id={id} className="space-y-3" noValidate onSubmit={envoyer}>
        {(CHAMPS_REQUIS[cle] ?? []).length > 0 && (
          <p className="text-[11px] text-muted-foreground"><span className="text-destructive" aria-hidden>*</span> champ exigé</p>
        )}
        <ChampsDeLaColonne cle={cle} c={champs} repasCompris={repasCompris} repas={repas} />
        <label className={LIBELLE}>
          Notes
          <textarea name="notes" rows={2} defaultValue={champs?.notes ?? ""} className={CHAMP} />
        </label>
        {manque && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{manque.phrase}</p>}
      </form>
    </Contexte.Provider>
  );
}
