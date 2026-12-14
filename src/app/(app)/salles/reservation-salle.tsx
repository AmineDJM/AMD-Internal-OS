"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Retour } from "@/components/ui/retour";
import { useSaisir } from "@/components/ui/dialogue";
import { useAction } from "@/components/shared/use-action";
import { annulerReservationMoyenGeneral, modifierReservationSalle, reserverMoyenGeneral } from "@/modules/salles/actions";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * RÉSERVER, MODIFIER, ANNULER LA SALLE (14/12/2026) — les gestes de l'écran `/salles`. Le navigateur ne fait que
 * SAISIR : le serveur relit tout (règles du créneau, chevauchement sous verrou, droits) et dit pourquoi il refuse —
 * le refus d'un chevauchement nomme le créneau pris et la personne qui l'a réservé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface ValeursCreneau { jour: string; debut: string; fin: string; objet?: string; participants?: number | null }

interface PropsChamps {
  valeurs: ValeursCreneau;
  capacite: number | null;
  heureMin: string;
  heureMax: string;
  /** Préfixe des identifiants (deux formulaires sur la même page). */
  prefixe: string;
}

/** Les champs d'un créneau : date, heures, objet, participants. Rendus en colonne sur téléphone. */
function ChampsCreneau({ valeurs, capacite, heureMin, heureMax, prefixe }: PropsChamps) {
  const id = (n: string) => `${prefixe}-${n}`;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="space-y-1 text-sm" htmlFor={id("jour")}>
        <span className="font-medium">Date</span>
        <Input id={id("jour")} name="jour" type="date" required defaultValue={valeurs.jour} className="h-10" />
      </label>
      <label className="space-y-1 text-sm" htmlFor={id("debut")}>
        <span className="font-medium">Début</span>
        <Input id={id("debut")} name="heureDebut" type="time" required step={300} min={heureMin} max={heureMax} defaultValue={valeurs.debut} className="h-10" />
      </label>
      <label className="space-y-1 text-sm" htmlFor={id("fin")}>
        <span className="font-medium">Fin</span>
        <Input id={id("fin")} name="heureFin" type="time" required step={300} min={heureMin} max={heureMax} defaultValue={valeurs.fin} className="h-10" />
      </label>
      <label className="space-y-1 text-sm sm:col-span-2" htmlFor={id("objet")}>
        <span className="font-medium">Objet</span>
        <Input id={id("objet")} name="objet" required maxLength={200} placeholder="Comité de direction, point équipe…" defaultValue={valeurs.objet ?? ""} className="h-10" />
      </label>
      <label className="space-y-1 text-sm" htmlFor={id("participants")}>
        <span className="font-medium">Participants <span className="font-normal text-muted-foreground">(facultatif)</span></span>
        <Input
          id={id("participants")} name="participants" type="number" inputMode="numeric" min={1} max={capacite ?? undefined}
          placeholder={capacite ? `${capacite} places` : "Nombre"} defaultValue={valeurs.participants ?? ""} className="h-10"
        />
      </label>
    </div>
  );
}

/** Le formulaire relu en données d'action : le créneau en « AAAA-MM-JJTHH:MM » + « HH:MM » (heure d'Algérie). */
function versDonnees(form: HTMLFormElement, extra: Record<string, string>): FormData {
  const lu = new FormData(form);
  const fd = new FormData();
  const jour = String(lu.get("jour") ?? "");
  fd.set("debut", `${jour}T${String(lu.get("heureDebut") ?? "")}`);
  fd.set("fin", String(lu.get("heureFin") ?? ""));
  fd.set("objet", String(lu.get("objet") ?? ""));
  const participants = String(lu.get("participants") ?? "").trim();
  if (participants) fd.set("participants", participants);
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
}

/** RÉSERVER — le formulaire de la page, prérempli par le créneau libre choisi. */
export function ReserverSalle({ salleId, salleLibelle, capacite, valeurs, heureMin, heureMax }: {
  salleId: string; salleLibelle: string; capacite: number | null; valeurs: ValeursCreneau; heureMin: string; heureMax: string;
}) {
  const { run, saving, err } = useAction();
  const formRef = React.useRef<HTMLFormElement>(null);
  const envoyer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = versDonnees(e.currentTarget, { moyenId: salleId });
    void run(() => reserverMoyenGeneral(undefined, fd), () => formRef.current?.reset(), { succes: `${salleLibelle} réservée : la confirmation vous est envoyée en notification.` });
  };
  return (
    <form ref={formRef} onSubmit={envoyer} className="space-y-3">
      <ChampsCreneau valeurs={valeurs} capacite={capacite} heureMin={heureMin} heureMax={heureMax} prefixe="reserver" />
      {err && <Retour ton="erreur">{err}</Retour>}
      <Button type="submit" disabled={saving} className="w-full sm:w-auto">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Réserver
      </Button>
    </form>
  );
}

/** MODIFIER ou ANNULER une réservation — montré à son auteur et à l'équipe des moyens généraux seulement. */
export function GestesReservation({ id, capacite, valeurs, heureMin, heureMax, libelle, annulationSeule = false }: {
  id: string; capacite: number | null; valeurs: ValeursCreneau; heureMin: string; heureMax: string;
  /** Une réservation commencée : seule l'annulation reste (le serveur refuse de la déplacer). */
  annulationSeule?: boolean;
  /** « jeudi 17 décembre, 10:00–11:00 » : dit dans la question d'annulation. */
  libelle: string;
}) {
  const { run, saving, err } = useAction();
  const saisir = useSaisir();
  const [edition, setEdition] = React.useState(false);
  const annuler = async () => {
    const motif = await saisir({
      titre: `Annuler la réservation du ${libelle} ?`,
      message: "Le créneau redevient libre pour tous. L'annulation reste à l'historique.",
      confirmer: "Annuler la réservation", annuler: "Garder", ton: "danger",
      saisie: { libelle: "Motif (facultatif)", obligatoire: false, multiligne: false },
    });
    if (motif === null) return;
    const fd = new FormData();
    fd.set("id", id);
    if (motif.trim()) fd.set("motif", motif.trim());
    void run(() => annulerReservationMoyenGeneral(fd), undefined, { succes: "Réservation annulée : le créneau est libre." });
  };
  const enregistrer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = versDonnees(e.currentTarget, { id });
    void run(() => modifierReservationSalle(undefined, fd), () => setEdition(false), { succes: "Réservation modifiée." });
  };
  return (
    <div className="space-y-2">
      {edition ? (
        <form onSubmit={enregistrer} className="space-y-3 rounded-lg border border-border bg-card p-3">
          <ChampsCreneau valeurs={valeurs} capacite={capacite} heureMin={heureMin} heureMax={heureMax} prefixe={`modifier-${id}`} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Enregistrer</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEdition(false)} disabled={saving}>Fermer</Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!annulationSeule && <Button type="button" size="sm" variant="outline" onClick={() => setEdition(true)} disabled={saving}>Modifier</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={() => void annuler()} disabled={saving} className="text-destructive">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Annuler la réservation
          </Button>
        </div>
      )}
      {err && <Retour ton="erreur">{err}</Retour>}
    </div>
  );
}
