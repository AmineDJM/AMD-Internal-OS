import type { UserRole } from "@prisma/client";
import type { SessionUser } from "@/lib/rbac";
import { anyRoleFilter } from "@/lib/rbac";
import { prisma } from "@/lib/prisma";
import { getSfeConfig } from "@/lib/sfe";
import { ROLES_QUI_TRANCHENT, porteLeRoleQuiTranche } from "@/lib/personnes/referents-gamme";
import { BusinessUnitsManager } from "./bu-manager";
import type { Etape } from "./etapes";
import { EnteteBu } from "./entete";
import { DOSSIERS_PROPOSABLES_BU } from "@/modules/visite-medicale/api";
import { chargerOrganigramme, lectureBuParOrganigramme } from "@/lib/org/coherence-donnees";

/**
 * LE MONTAGE DE LA FORCE DE VENTE — module « Business Units » (Direction, 08/10 ; avant : « ⋯ › Réglages » de la Force
 * de vente) : une carte par BU, quatre étapes (la BU et son superviseur, spécialités et produits, KAM, secteurs). L'onglet
 * « Secteurs » (`/business-units/secteurs`) ouvre toutes les BU sur leurs secteurs ; `?bu=` en déplie une.
 *
 * Composant SERVEUR partagé par les deux pages (un fichier `page.tsx` n'exporte que sa page) : la page vérifie le droit
 * (`peutConfigurerBu`) AVANT de le rendre.
 *
 * Avant, il fallait quatre allers-retours entre « Catalogue » (la BU, ses produits) et
 * « Équipes & KAM » (une ÉQUIPE, son superviseur, ses membres) — deux objets pour une seule
 * réalité, et personne ne savait lequel faisait autorité. La BU est désormais l'unité : on la
 * crée, on lui donne un superviseur, un terrain, ses KAM et ses produits, ici.
 *
 * Les produits viennent des DOSSIERS REGULATORY : les saisir au clavier créait un second
 * référentiel qui divergeait du premier au premier changement de nom, et interdisait de remonter
 * du terrain au dossier.
 */
export async function MontageBu({ user, etape, bu }: { user: SessionUser; etape: Etape | null; bu: string | null }) {
  const [bus, companies, supervisors, allUsers, kamUsers, profiles, products, dossiers, config, secteurs, etablissements, referents, marketing, specialites] = await Promise.all([
    prisma.businessUnit.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true, name: true, code: true, color: true, companyId: true, headId: true,
        supervisorId: true, channel: true, isActive: true,
        // LE SOUS-DÉPARTEMENT de la gamme : c'est lui qui dit si son budget est ouvert.
        departmentId: true,
        // LES SPÉCIALITÉS QU'ELLE VISE (§118.183), avec leur nom lu dans le référentiel.
        specialites: { select: { specialtyId: true, principale: true, specialty: { select: { name: true } } } },
      },
    }),
    prisma.company.findMany({ where: { isActive: true }, select: { id: true, name: true, shortName: true }, orderBy: { sortOrder: "asc" } }),
    // Superviseurs candidats : National Sales / Direction / Manager promo médicale.
    prisma.user.findMany({ where: { isActive: true, ...anyRoleFilter(["NATIONAL_SALES", "DIRECTION", "MEDICAL_PROMOTION_MANAGER"]) }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    // KAM candidats : délégués médicaux + National Sales.
    prisma.user.findMany({ where: { isActive: true, ...anyRoleFilter(["MEDICAL_DELEGATE", "NATIONAL_SALES"]) }, select: { id: true, name: true, role: true, region: true }, orderBy: { name: "asc" } }),
    prisma.salesRepProfile.findMany(),
    prisma.promoProduct.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true, name: true, code: true, channel: true, businessUnitId: true, managerId: true, isActive: true,
        regulatoryProduct: { select: { id: true, reference: true, dci: true } },
      },
    }),
    // LES DOSSIERS RÉGLEMENTAIRES, source des produits promus. Bornés aux dossiers vivants :
    // un dossier verrouillé n'a pas à entrer au catalogue promotionnel.
    prisma.regulatoryProduct.findMany({
      where: DOSSIERS_PROPOSABLES_BU,
      select: { id: true, reference: true, dci: true, brandName: true },
      orderBy: [{ dci: "asc" }],
      take: 400,
    }),
    getSfeConfig(),
    // LES TERRITOIRES PROPRES DES KAM de toutes les BU (04/10/2026), avec ce qu'ils couvrent de
    // chaque établissement. Chargés en une requête et groupés à l'affichage, comme les KAM et les
    // produits : une requête par BU dépliée ferait N allers-retours pour un écran qu'on ouvre pour
    // tout voir. Les secteurs PARTAGÉS d'avant (repId nul) ne s'affichent plus : la migration
    // `20270106093000_territoire_kam` en a repris la couverture dans les territoires.
    prisma.salesSector.findMany({
      where: { repId: { not: null }, isActive: true },
      orderBy: [{ name: "asc" }],
      select: {
        id: true, name: true, businessUnitId: true, repId: true, wilayaPivot: true,
        institutions: { select: { institutionId: true, tousLesServices: true, services: { select: { serviceId: true } } } },
      },
    }),
    // LE RÉFÉRENTIEL DES ÉTABLISSEMENTS, à cocher, avec leurs SERVICES (§118.172). Les ACTIFS, ET
    // ceux qu'un secteur couvre déjà même désactivés : la version d'avant ne chargeait que les
    // actifs en affirmant que « ceux déjà dans un secteur restent affichés » — ils ne l'étaient
    // pas, la ligne disait « établissement retiré », et enregistrer le secteur les en retirait.
    prisma.medicalInstitution.findMany({
      where: { OR: [{ isActive: true }, { sectors: { some: {} } }] },
      select: {
        id: true, name: true, wilaya: true, type: true, isActive: true,
        services: { select: { id: true, name: true }, orderBy: { name: "asc" } },
      },
      orderBy: [{ name: "asc" }],
    }),
    // LES RÉFÉRENTS DIRECTION MARKETING de toutes les gammes, en une requête et groupés à
    // l'affichage — comme les KAM, les secteurs et les produits.
    //
    // ON CHARGE LE RÔLE AVEC LA PERSONNE : une désignation ne garantit pas que le rôle est
    // TOUJOURS là. Quelqu'un peut avoir changé de poste depuis, et la ligne doit alors le DIRE
    // (« prévenu, sans pouvoir trancher ») plutôt que laisser attendre un arbitrage que cette
    // personne ne peut plus rendre. Le rôle se relit à chaque affichage, jamais au moment de la
    // désignation (§118.136 : une désignation n'est pas une permission qui survit à son motif).
    prisma.businessUnitMarketingReferent.findMany({
      select: {
        id: true, businessUnitId: true, userId: true,
        user: { select: { name: true, role: true, secondaryRole: true, isActive: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    // LES PERSONNES DÉSIGNABLES : celles qui portent DÉJÀ le rôle. Un menu qui proposerait
    // n'importe qui ferait fabriquer, depuis un écran de configuration commerciale, une attente
    // sans pouvoir — et l'action serveur refuserait après le clic, au pire moment.
    prisma.user.findMany({
      where: { isActive: true, ...anyRoleFilter([...ROLES_QUI_TRANCHENT] as UserRole[]) },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    // LE RÉFÉRENTIEL DES SPÉCIALITÉS, à cocher (§118.183) — une liste de noms, pas une donnée cloisonnée.
    prisma.medicalSpecialty.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const profileByRep = new Map(profiles.map((p) => [p.repId, p]));
  // L'ORGANIGRAMME, SEULE SOURCE (Direction, 10/2026) : le département de chaque BU, le superviseur qu'il propose (son
  // responsable) et les KAM dont le superviseur choisi n'est pas dans la ligne hiérarchique.
  const organigramme = await chargerOrganigramme();
  const lectureOrg = lectureBuParOrganigramme(organigramme);

  return (
    <div className="space-y-5">
      <EnteteBu user={user} />
      <BusinessUnitsManager
        etapeInitiale={etape}
        buInitiale={bu}
        businessUnits={bus.map(({ specialites: liens, ...b }) => ({
          ...b, channel: String(b.channel),
          // La principale d'abord, puis l'ordre alphabétique : c'est l'ordre de la carte et de son en-tête.
          specialites: liens
            .map((l) => ({ id: l.specialtyId, name: l.specialty.name, principale: l.principale }))
            .sort((x, y) => Number(y.principale) - Number(x.principale) || x.name.localeCompare(y.name, "fr")),
        }))}
        specialitesReferentiel={specialites}
        departements={organigramme.departements.map((d) => ({ id: d.id, name: d.name }))}
        organigramme={lectureOrg}
        companies={companies.map((c) => ({ id: c.id, name: c.shortName || c.name }))}
        supervisors={supervisors}
        referents={referents
          // Un compte DÉSACTIVÉ n'est plus prévenu de rien : l'afficher ferait croire la gamme
          // couverte par quelqu'un qui ne se connecte plus.
          .filter((r) => r.user.isActive)
          .map((r) => ({
            id: r.id, businessUnitId: r.businessUnitId, userId: r.userId, name: r.user.name,
            // LE RÔLE SE LIT SUR LA LIGNE, pas par recoupement avec la liste des désignables :
            // deux lectures de « qui peut trancher » finiraient par diverger, et le symptôme
            // serait un badge qui contredit le refus de l'action (§118.5).
            porteLeRole: porteLeRoleQuiTranche(r.user),
          }))}
        referentsEligibles={marketing}
        users={allUsers}
        config={{ daysPerMonth: config.capacity.daysPerMonth, visitsPerDay: config.capacity.visitsPerDay, fieldPct: config.capacity.fieldPct }}
        kams={kamUsers.map((u) => {
          const p = profileByRep.get(u.id);
          return {
            repId: u.id, name: u.name, role: u.role,
            businessUnitId: p?.businessUnitId ?? null,
            region: p?.region ?? u.region ?? null,
            capDaysPerMonth: p?.capDaysPerMonth ?? null,
            capVisitsPerDay: p?.capVisitsPerDay ?? null,
            capFieldPct: p?.capFieldPct ?? null,
            fteBudget: p ? Number(p.fteBudget) : 1,
            seniority: p?.seniority ?? null,
            isActive: p?.isActive ?? true,
            hasProfile: Boolean(p),
          };
        })}
        products={products.map((p) => ({
          id: p.id, name: p.name, code: p.code, channel: String(p.channel),
          businessUnitId: p.businessUnitId, managerId: p.managerId, isActive: p.isActive,
          dossier: p.regulatoryProduct ? `${p.regulatoryProduct.reference} — ${p.regulatoryProduct.dci}` : null,
        }))}
        dossiers={dossiers.map((d) => ({
          id: d.id,
          label: `${d.reference} — ${d.brandName ? `${d.brandName} (${d.dci})` : d.dci}`,
        }))}
        territoires={secteurs.flatMap((x) => (x.repId ? [{
          id: x.id, name: x.name, businessUnitId: x.businessUnitId, repId: x.repId, wilayaPivot: x.wilayaPivot,
          liens: x.institutions.map((i) => ({
            institutionId: i.institutionId, tousLesServices: i.tousLesServices, serviceIds: i.services.map((sv) => sv.serviceId),
          })),
        }] : []))}
        etablissements={etablissements.map((e) => ({
          id: e.id, name: e.name, wilaya: e.wilaya, type: String(e.type), isActive: e.isActive, services: e.services,
        }))}
      />
    </div>
  );
}
