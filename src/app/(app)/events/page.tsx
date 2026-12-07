import Link from "next/link";
import { userCan } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { getEvents, getAdProCreateData, requireModuleOuAgences } from "@/modules/ad-pro/api";
import { EmptyState } from "@/components/shared/empty-state";
import { StatusBadge } from "@/components/shared/status-badge";
import { TableauCompact, type ColonneCompacte, type LigneCompacte } from "@/components/shared/tableau-compact";
import { Badge } from "@/components/ui/badge";
import { EVENT_TYPE, EVENT_FORMAT, EVENT_STATUS } from "@/lib/labels";
import { formatDate } from "@/lib/utils";
import { CreateEventButton } from "./event-form";
import { EnTeteAdPro } from "../ad-pro/en-tete-ad-pro";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const user = await requireModuleOuAgences("EVENTS");
  const canCreate = userCan(user, "EVENTS", "CREATE");
  // LES RÉFÉRENTIELS DU FORMULAIRE — le MÊME chargeur que le panneau commun d'Ad & Pro, appelé
  // avec la seule nature de cet écran. Recopier ici les quatre requêtes (annuaire, produits au
  // traitement terminé, spécialités, gammes) ferait un second chargeur qui prendrait du retard
  // au premier référentiel ajouté (§118.5) — et ce sont exactement les menus que la Direction
  // vient de rendre obligatoires : sans eux, chacun retombe sur sa saisie libre.
  //
  // Chargés SEULEMENT si la personne peut créer : la lecture coûte quatre requêtes, et un écran
  // en lecture seule n'ouvre aucun formulaire.
  const [events, responsibles, adPro] = await Promise.all([
    getEvents(user.id),
    canCreate ? prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }) : Promise.resolve([]),
    canCreate ? getAdProCreateData(user.id, ["EVENT"]) : Promise.resolve(null),
  ]);

  // LA MISE EN PAGE DE « TOUTES LES DEMANDES » (Super Admin, 07/12/2026 : « que le tableau domine ») — l'en-tête commun du
  // pôle, puis le tableau : les cartes, trois par rangée sous des tuiles-compteurs, laissaient voir six événements par écran.
  // Chaque carte est devenue une ligne, et dit les mêmes choses : le nom, la nature, la date, les inscrits, l'état.
  const colonnes: ColonneCompacte[] = [
    { cle: "evenement", entete: "Événement", triable: true },
    { cle: "date", entete: "Date", triable: true },
    { cle: "inscrits", entete: "Inscrits", align: "right", triable: true },
    { cle: "statut", entete: "Statut", triable: true },
  ];
  const lignes: LigneCompacte[] = events.map((e) => {
    const nature = `${EVENT_TYPE[e.type]} · ${EVENT_FORMAT[e.format]}${e.city ? ` · ${e.city}` : ""}`;
    return {
      id: e.id,
      href: `/events/${e.id}`,
      valeurs: {
        evenement: `${e.name} — ${nature}`,
        date: e.startDate,
        inscrits: e.registrations,
        statut: EVENT_STATUS[e.status]?.label ?? e.status,
      },
      cellules: {
        evenement: (
          <div className="min-w-0">
            <Link href={`/events/${e.id}`} className="break-words font-medium hover:underline">{e.name}</Link>
            <p className="text-xs text-muted-foreground">{nature}</p>
          </div>
        ),
        date: <span className="whitespace-nowrap text-muted-foreground">{e.startDate ? formatDate(e.startDate) : "Date à définir"}</span>,
        inscrits: (
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <Badge tone="info" dot={false}>{e.registrations} inscrit{e.registrations > 1 ? "s" : ""}</Badge>
            {e.present > 0 && <Badge tone="success" dot={false}>{e.present} présent{e.present > 1 ? "s" : ""}</Badge>}
          </div>
        ),
        statut: <StatusBadge map={EVENT_STATUS} value={e.status} />,
      },
    };
  });

  return (
    <div className="space-y-2">
      <EnTeteAdPro
        user={user}
        action={canCreate && (
          <CreateEventButton
            responsibles={responsibles}
            referentiels={adPro ? {
              doctors: adPro.doctors, products: adPro.products,
              specialties: adPro.specialties, specialtiesHeritees: adPro.specialtiesHeritees,
              businessUnits: adPro.businessUnits, businessUnitDeduite: adPro.businessUnitDeduite,
            } : undefined}
          />
        )}
      />

      {events.length === 0 ? (
        <EmptyState icon="Ticket" title="Aucun événement" description={canCreate ? "Déclarez un événement externe (staff, webinaire, congrès, journée) auquel l'équipe participe." : "Les événements apparaîtront ici."} />
      ) : (
        <TableauCompact
          colonnes={colonnes} lignes={lignes}
          fichier="evenements"
          recherche="Rechercher un événement, une ville, un état…"
          vide="Aucun événement ne correspond à la recherche"
          nom={["événement", "événements"]}
        />
      )}
    </div>
  );
}
