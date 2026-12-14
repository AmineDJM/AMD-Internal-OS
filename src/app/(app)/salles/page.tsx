import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { userCan } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  decalerJour, decouperJournee, dureeMinutes, etatDeLaSalle, heureAlger, heureDeMinutes, instantAlger, jourAlger,
  jourDeSemaineAlger, joursDeLaSemaine, libelleCreneau, libelleDuree, libelleEtat, libelleJour, libelleRegles,
  lireReglesSalle, reservationSallesEnService, type ReglesSalle, type ReservationLue,
} from "@/modules/salles/partage";
import { annulationsDeLaSalle, reservationsDeLaSalle, sallesReservables } from "@/modules/salles/api";
import { GestesReservation, ReserverSalle, type ValeursCreneau } from "./reservation-salle";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA SALLE DE RÉUNION (14/12/2026 ; module « salles », lot T3) — ouverte à TOUS les employés connectés.
 *
 * En tête, l'état MAINTENANT (« Occupée jusqu'à 11:30 », « Libre jusqu'à 14:00 ») ; puis le planning du JOUR (créneaux
 * occupés : qui, objet, début, fin, durée ; créneaux libres, chacun avec « Réserver ») ou de la SEMAINE ; le formulaire
 * de réservation ; les annulations, tracées (qui, quand, pourquoi). Modifier et annuler : l'auteur, ou l'équipe des
 * moyens généraux. Tout est revérifié par le serveur (`modules/salles/actions.ts`).
 * Plusieurs salles : `?salle=<id>` choisit, la première sert par défaut ; une seule salle est déclarée aujourd'hui.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type Params = { salle?: string; jour?: string; vue?: string; debut?: string; fin?: string };

const HEURE_SAISIE = /^\d{2}:\d{2}$/;

export default async function SalleDeReunion(props: { searchParams?: Promise<Params> }) {
  const user = await requireUser();
  if (!reservationSallesEnService()) redirect("/");
  const sp = (await props.searchParams) ?? {};
  const salles = await sallesReservables();
  if (!salles.length) {
    return (
      <div className="space-y-6">
        <PageHeader title="Salle de réunion" description="Réserver la salle et voir quand elle est occupée." />
        <EmptyState title="Aucune salle déclarée" description="L'équipe des moyens généraux déclare les salles réservables." />
      </div>
    );
  }
  const salle = salles.find((s) => s.id === sp.salle) ?? salles.find((s) => s.id === "salle-de-reunion") ?? salles[0]!;
  const regles = lireReglesSalle(process.env);
  const maintenant = new Date();
  const aujourdhui = jourAlger(maintenant);
  const jour = sp.jour && instantAlger(sp.jour) ? sp.jour : aujourdhui;
  const vue = sp.vue === "semaine" ? "semaine" : "jour";
  const semaine = joursDeLaSemaine(jour);
  const [du, au] = vue === "semaine" ? [semaine[0]!, decalerJour(semaine[6]!, 1)] : [jour, decalerJour(jour, 1)];
  const debutPeriode = instantAlger(du)!;
  const finPeriode = instantAlger(au)!;
  const [reservations, annulees, duJourMeme] = await Promise.all([
    reservationsDeLaSalle(salle.id, debutPeriode, finPeriode),
    annulationsDeLaSalle(salle.id, debutPeriode, finPeriode),
    reservationsDeLaSalle(salle.id, instantAlger(aujourdhui)!, instantAlger(decalerJour(aujourdhui, 1))!),
  ]);
  const etat = etatDeLaSalle(duJourMeme, maintenant, regles);
  const peutGerer = userCan(user, "GENERAL_MEANS", "UPDATE");
  const gerable = (r: ReservationLue) => (r.reserveParId === user.id || peutGerer) && r.fin.getTime() > maintenant.getTime();
  const lien = (o: Partial<Params>) => {
    const q = new URLSearchParams();
    const tout = { salle: salle.id, jour, vue, ...o };
    for (const [k, v] of Object.entries(tout)) if (v) q.set(k, v);
    return `/salles?${q.toString()}`;
  };

  // Le formulaire : le créneau choisi (« Réserver » sur un créneau libre), sinon le premier libre du jour affiché.
  const premierLibre = decouperJournee(jour, reservations, regles, maintenant).find((s) => s.genre === "libre");
  const suggestion: ValeursCreneau = sp.debut && sp.fin && HEURE_SAISIE.test(sp.debut) && HEURE_SAISIE.test(sp.fin)
    ? { jour, debut: sp.debut, fin: sp.fin }
    : premierLibre
      ? { jour, debut: heureAlger(premierLibre.debut), fin: heureAlger(new Date(Math.min(premierLibre.fin.getTime(), premierLibre.debut.getTime() + 3_600_000))) }
      : { jour, debut: heureDeMinutes(regles.ouverture), fin: heureDeMinutes(Math.min(regles.ouverture + 60, regles.fermeture)) };
  const heureMin = heureDeMinutes(regles.ouverture);
  const heureMax = heureDeMinutes(regles.fermeture);
  const pas = vue === "semaine" ? 7 : 1;

  return (
    <div className="space-y-5">
      <PageHeader title={salle.libelle} description={`${libelleRegles(regles)}${salle.capacite ? ` ${salle.capacite} places.` : ""}`} />

      <EtatMaintenant etat={etat} maintenant={maintenant} />

      {salles.length > 1 && (
        <nav aria-label="Salles" className="flex flex-wrap gap-2">
          {salles.map((s) => (
            <Link key={s.id} href={lien({ salle: s.id })} className={cn("rounded-full border px-3 py-1.5 text-sm", s.id === salle.id ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-secondary")}>
              {s.libelle}
            </Link>
          ))}
        </nav>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border" role="group" aria-label="Vue">
          <Link href={lien({ vue: "jour" })} aria-current={vue === "jour" ? "page" : undefined} className={cn("px-3 py-2 text-sm", vue === "jour" ? "bg-secondary font-medium" : "hover:bg-secondary")}>Jour</Link>
          <Link href={lien({ vue: "semaine" })} aria-current={vue === "semaine" ? "page" : undefined} className={cn("border-l border-border px-3 py-2 text-sm", vue === "semaine" ? "bg-secondary font-medium" : "hover:bg-secondary")}>Semaine</Link>
        </div>
        <Link href={lien({ jour: decalerJour(jour, -pas) })} className="rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary" aria-label={vue === "semaine" ? "Semaine précédente" : "Jour précédent"}>←</Link>
        <Link href={lien({ jour: aujourdhui })} className="rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary">Aujourd&apos;hui</Link>
        <Link href={lien({ jour: decalerJour(jour, pas) })} className="rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary" aria-label={vue === "semaine" ? "Semaine suivante" : "Jour suivant"}>→</Link>
        <form action="/salles" className="flex items-center gap-2">
          <input type="hidden" name="salle" value={salle.id} />
          <input type="hidden" name="vue" value={vue} />
          <label className="sr-only" htmlFor="aller-au-jour">Aller au jour</label>
          <input id="aller-au-jour" name="jour" type="date" defaultValue={jour} className="h-10 rounded-md border border-border bg-card px-2 text-sm" />
          <button type="submit" className="h-10 rounded-md border border-border px-3 text-sm hover:bg-secondary">Afficher</button>
        </form>
      </div>

      {vue === "jour" ? (
        <Card>
          <CardHeader><CardTitle className="first-letter:uppercase">{libelleJour(jour)}{jour === aujourdhui ? " — aujourd'hui" : ""}</CardTitle></CardHeader>
          <CardContent>
            <Journee jour={jour} reservations={reservations} regles={regles} maintenant={maintenant} gerable={gerable} capacite={salle.capacite} heureMin={heureMin} heureMax={heureMax} lienReserver={(d, f) => `${lien({ debut: d, fin: f })}#reserver`} />
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {semaine.map((j) => (
            <JourDeLaSemaine key={j} jour={j} aujourdhui={aujourdhui} reservations={reservations} regles={regles} maintenant={maintenant} lienJour={lien({ jour: j, vue: "jour" })} />
          ))}
        </div>
      )}

      <Card id="reserver">
        <CardHeader><CardTitle>Réserver {salle.libelle.toLowerCase().startsWith("salle") ? "la salle" : salle.libelle}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">Un créneau déjà réservé est refusé, avec le nom de la personne qui l&apos;occupe. Deux réservations peuvent se suivre (10:00–11:00 puis 11:00–12:00).</p>
          <ReserverSalle key={`${jour}-${suggestion.debut}-${suggestion.fin}`} salleId={salle.id} salleLibelle={salle.libelle} capacite={salle.capacite} valeurs={suggestion} heureMin={heureMin} heureMax={heureMax} />
        </CardContent>
      </Card>

      {annulees.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Annulées {vue === "semaine" ? "cette semaine" : "ce jour"}</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {annulees.map((a) => (
              <div key={a.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-b border-border pb-2 last:border-0 last:pb-0">
                <span className="min-w-0 break-words text-muted-foreground line-through">{libelleCreneau(a)} — {a.objet} ({a.parNom})</span>
                <span className="min-w-0 break-words text-muted-foreground">
                  Annulée{a.annuleParNom ? ` par ${a.annuleParNom}` : ""}{a.annuleLe ? ` le ${libelleJour(jourAlger(a.annuleLe), false)} à ${heureAlger(a.annuleLe)}` : ""}{a.motif ? ` — ${a.motif}` : ""}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** L'ÉTAT MAINTENANT, en gros : ce qu'on veut savoir avant de traverser le couloir. */
function EtatMaintenant({ etat, maintenant }: { etat: ReturnType<typeof etatDeLaSalle>; maintenant: Date }) {
  const ton = etat.genre === "occupee" ? "border-destructive/30 bg-destructive/5 text-destructive" : etat.genre === "libre" ? "border-success/30 bg-success/5 text-success" : "border-border bg-secondary text-muted-foreground";
  return (
    <div role="status" className={cn("rounded-lg border px-4 py-3", ton)}>
      <p className="text-lg font-semibold">{libelleEtat(etat, maintenant)}</p>
      {etat.genre === "occupee" && (
        <p className="break-words text-sm text-foreground">
          {etat.reservation.objet} — réservée par {etat.reservation.parNom} ({heureAlger(etat.reservation.debut)}–{heureAlger(etat.reservation.fin)})
          {etat.jusqua.getTime() > etat.reservation.fin.getTime() ? ", suivie d'autres réservations" : ""}
        </p>
      )}
      {etat.genre === "libre" && <p className="text-sm text-foreground">Encore {libelleDuree(Math.round((etat.jusqua.getTime() - maintenant.getTime()) / 60_000))} de libre.</p>}
    </div>
  );
}

/** UNE JOURNÉE : créneaux occupés (qui, objet, début, fin, durée) et libres (avec « Réserver »). */
function Journee({ jour, reservations, regles, maintenant, gerable, capacite, heureMin, heureMax, lienReserver }: {
  jour: string; reservations: ReservationLue[]; regles: ReglesSalle; maintenant: Date; gerable: (r: ReservationLue) => boolean;
  capacite: number | null; heureMin: string; heureMax: string; lienReserver: (debut: string, fin: string) => string;
}) {
  const segments = decouperJournee(jour, reservations, regles, maintenant);
  const ouvre = regles.joursOuverts.includes(jourDeSemaineAlger(instantAlger(jour, 12 * 60)!));
  if (!segments.length) {
    return <p className="text-sm text-muted-foreground">{ouvre ? "Plus aucun créneau libre ce jour-là." : "La salle ne se réserve pas ce jour-là."}</p>;
  }
  return (
    <ol className="space-y-2">
      {segments.map((s) => s.genre === "occupe" ? (
        <li key={s.reservation.id} className="rounded-lg border border-destructive/25 bg-destructive/5 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="font-semibold tabular-nums">{heureAlger(s.debut)}–{heureAlger(s.fin)} <span className="font-normal text-muted-foreground">· {libelleDuree(dureeMinutes(s))}</span></span>
            <span className="text-xs font-medium uppercase tracking-wide text-destructive">Occupée</span>
          </div>
          <p className="mt-1 break-words text-sm font-medium">{s.reservation.objet}</p>
          <p className="break-words text-sm text-muted-foreground">
            Réservée par {s.reservation.parNom}{s.reservation.participants ? ` · ${s.reservation.participants} participant${s.reservation.participants > 1 ? "s" : ""}` : ""}
          </p>
          {gerable(s.reservation) && s.debut.getTime() > maintenant.getTime() && (
            <div className="mt-2">
              <GestesReservation
                id={s.reservation.id} capacite={capacite} heureMin={heureMin} heureMax={heureMax} libelle={libelleCreneau(s)}
                valeurs={{ jour, debut: heureAlger(s.debut), fin: heureAlger(s.fin), objet: s.reservation.objet, participants: s.reservation.participants }}
              />
            </div>
          )}
          {gerable(s.reservation) && s.debut.getTime() <= maintenant.getTime() && (
            <div className="mt-2">
              <GestesEnCours id={s.reservation.id} capacite={capacite} heureMin={heureMin} heureMax={heureMax} libelle={libelleCreneau(s)} jour={jour} debut={heureAlger(s.debut)} fin={heureAlger(s.fin)} objet={s.reservation.objet} />
            </div>
          )}
        </li>
      ) : (
        <li key={`libre-${s.debut.getTime()}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-success/40 bg-success/5 p-3">
          <span className="tabular-nums"><span className="font-semibold">{heureAlger(s.debut)}–{heureAlger(s.fin)}</span> <span className="text-muted-foreground">· libre {libelleDuree(dureeMinutes(s))}</span></span>
          <Link href={lienReserver(heureAlger(s.debut), heureAlger(new Date(Math.min(s.fin.getTime(), s.debut.getTime() + 3_600_000))))} className="rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium hover:bg-secondary">
            Réserver
          </Link>
        </li>
      ))}
    </ol>
  );
}

/** Une réservation déjà commencée ne se modifie plus : on peut seulement l'annuler (pour libérer la salle). */
function GestesEnCours(p: { id: string; capacite: number | null; heureMin: string; heureMax: string; libelle: string; jour: string; debut: string; fin: string; objet: string }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">En cours : elle ne se déplace plus, mais s&apos;annule pour libérer la salle.</p>
      <GestesReservation id={p.id} capacite={p.capacite} heureMin={p.heureMin} heureMax={p.heureMax} libelle={p.libelle} valeurs={{ jour: p.jour, debut: p.debut, fin: p.fin, objet: p.objet }} annulationSeule />
    </div>
  );
}

/** UN JOUR DE LA SEMAINE, compact : ses réservations et ses plages libres. */
function JourDeLaSemaine({ jour, aujourdhui, reservations, regles, maintenant, lienJour }: {
  jour: string; aujourdhui: string; reservations: ReservationLue[]; regles: ReglesSalle; maintenant: Date; lienJour: string;
}) {
  const ouvre = regles.joursOuverts.includes(jourDeSemaineAlger(instantAlger(jour, 12 * 60)!));
  const duJour = reservations.filter((r) => jourAlger(r.debut) === jour);
  const libres = decouperJournee(jour, reservations, regles, maintenant).filter((s) => s.genre === "libre");
  return (
    <Card className={cn(!ouvre && !duJour.length && "opacity-70", jour === aujourdhui && "border-primary")}>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">
          <Link href={lienJour} className="hover:underline">{libelleJour(jour, false)}</Link>
          {jour === aujourdhui ? <span className="ml-2 text-xs font-normal text-primary">aujourd&apos;hui</span> : null}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {!ouvre && !duJour.length ? <p className="text-muted-foreground">Fermée</p> : null}
        {duJour.map((r) => (
          <div key={r.id} className="rounded-md border border-destructive/25 bg-destructive/5 px-2 py-1.5">
            <p className="font-medium tabular-nums">{heureAlger(r.debut)}–{heureAlger(r.fin)} <span className="font-normal text-muted-foreground">· {libelleDuree(dureeMinutes(r))}</span></p>
            <p className="break-words">{r.objet} <span className="text-muted-foreground">— {r.parNom}</span></p>
          </div>
        ))}
        {ouvre && (
          <p className="break-words text-muted-foreground">
            {libres.length ? `Libre : ${libres.map((s) => `${heureAlger(s.debut)}–${heureAlger(s.fin)}`).join(", ")}` : "Complet (ou passé)."}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
