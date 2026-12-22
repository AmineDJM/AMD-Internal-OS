import { prisma } from "@/lib/prisma";
import { anyRoleFilter, getAccess, userCan, type SessionUser } from "@/lib/rbac";
import { entitePermisePourFiche } from "@/lib/company";
import { champPersonnalise, civiliteDe, MOTIF_CIVILITE, type Civilite } from "../attestation-travail/modele";
import { PHRASE_AUCUN_SIGNATAIRE_RH } from "../../domaine/signature-rh";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * QUI SIGNE LES DOCUMENTS RH (Direction, 20/12/2026) — serveur.
 *
 * Le droit « Signer les documents RH » est la case « Modifier » du module `HR_SIGNATURE`, que le Super Admin coche
 * personne par personne (Administration › Accès) ; aucun rôle ne l'a par défaut, le Super Admin l'a toujours. L'accès se
 * relit par `getAccess` (blocage, rôle secondaire, accès personnalisé) : en recalculer une seconde règle ici divergerait
 * au premier réglage (§118.5).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const estSuperAdmin = (u: { role: string; secondaryRole?: string | null }): boolean => u.role === "SUPER_ADMIN" || u.secondaryRole === "SUPER_ADMIN";
export { estSuperAdmin as estSuperAdminRh };

/** La personne peut-elle signer des documents RH ? Le droit, ou le Super Admin. */
export function peutSignerDocumentsRh(user: SessionUser): boolean {
  return estSuperAdmin(user) || userCan(user, "HR_SIGNATURE", "UPDATE");
}

export interface SignataireRhOption {
  userId: string;
  nom: string;
  /** La fonction de sa fiche RH (« agissant en qualité de »), modifiable dans le formulaire. */
  fonction: string;
  civilite: Civilite | "";
  /** Désigné par la console (le droit coché) ; `false` : Super Admin, qui peut toujours signer. */
  designe: boolean;
  /** Sa fiche RH est dans la société du salarié (`signataireRhPropose` : la seule désignée de la société est proposée d'office). */
  deLaSociete: boolean;
}

/**
 * LES SIGNATAIRES POSSIBLES d'un document RH de cette société — les comptes ACTIFS qui tiennent le droit (et voient la
 * société), puis les Super Admin actifs. Le formulaire de génération ne propose qu'eux : le nom imprimé est celui de la
 * personne qui signera.
 */
export async function signatairesRhPossibles(companyId: string | null): Promise<SignataireRhOption[]> {
  const select = { id: true, name: true, role: true, secondaryRole: true, employee: { select: { position: true, custom: true, companyId: true, departmentRef: { select: { companyId: true } } } } } as const;
  const [parConsole, superAdmins] = await Promise.all([
    prisma.userAccess.findMany({ where: { module: "HR_SIGNATURE", canUpdate: true, user: { isActive: true } }, select: { user: { select } } }),
    prisma.user.findMany({ where: { isActive: true, ...anyRoleFilter(["SUPER_ADMIN"]) }, select, orderBy: { name: "asc" } }),
  ]);
  const options: SignataireRhOption[] = [];
  const vus = new Set<string>();
  const option = (u: (typeof superAdmins)[number], designe: boolean): SignataireRhOption => ({
    userId: u.id, nom: u.name, fonction: u.employee?.position ?? "",
    civilite: civiliteDe(champPersonnalise(u.employee?.custom, MOTIF_CIVILITE)) ?? "", designe,
    deLaSociete: companyId !== null && (u.employee?.companyId ?? u.employee?.departmentRef?.companyId ?? null) === companyId,
  });
  for (const { user: u } of parConsole) {
    if (vus.has(u.id) || !u.name.trim()) continue;
    const acteur: SessionUser = { id: u.id, role: u.role, secondaryRole: u.secondaryRole, access: await getAccess(u.id, u.role) };
    if (!userCan(acteur, "HR_SIGNATURE", "UPDATE")) continue;
    if (!(await entitePermisePourFiche(u.id, companyId))) continue;
    vus.add(u.id);
    options.push(option(u, !estSuperAdmin(u)));
  }
  for (const u of superAdmins) {
    if (vus.has(u.id) || !u.name.trim()) continue;
    vus.add(u.id);
    options.push(option(u, false));
  }
  return options.sort((a, b) => Number(b.designe) - Number(a.designe) || a.nom.localeCompare(b.nom, "fr"));
}

/** Le signataire que le formulaire a choisi — refusé s'il n'est pas (ou plus) parmi les signataires possibles. */
export async function signataireRhChoisi(companyId: string | null, signataireId: string | null | undefined): Promise<{ ok: true; signataire: SignataireRhOption } | { ok: false; error: string }> {
  const possibles = await signatairesRhPossibles(companyId);
  if (possibles.length === 0) return { ok: false, error: PHRASE_AUCUN_SIGNATAIRE_RH };
  if (!signataireId) return { ok: false, error: "Choisissez le signataire dans la liste : c'est lui qui signera et cachettera le document en ligne." };
  const s = possibles.find((p) => p.userId === signataireId);
  if (!s) return { ok: false, error: "Ce signataire ne tient pas (ou plus) le droit « Signer les documents RH » : choisissez-en un dans la liste." };
  return { ok: true, signataire: s };
}

/** La société de la fiche du salarié d'une demande (celle dont les signataires sont proposés). */
export async function societeDeLaDemandeRh(requestId: string): Promise<string | null> {
  const d = await prisma.hrDocumentRequest.findUnique({
    where: { id: requestId }, select: { employee: { select: { companyId: true, departmentRef: { select: { companyId: true } } } } },
  });
  return d?.employee.companyId ?? d?.employee.departmentRef?.companyId ?? null;
}
