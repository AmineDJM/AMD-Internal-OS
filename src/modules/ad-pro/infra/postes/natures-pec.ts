import type { AdProItemKind } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { avertissementDoubleReservation, type AdProParent, type TracesDossierDetaille } from "../../domaine/postes";
import { clePersonne, type PersonneDeLaListe } from "../../domaine/fiches-saisie";
import { separerNom } from "../../domaine/voyageurs";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES POSTES D'UNE PRISE EN CHARGE (Direction, 06/12/2026) — ce que le serveur lit pour eux.
 *
 *   • LA LISTE DES PROFESSIONNELS de la prise en charge, sans ceux qu'une décision a écartés (refusés par la Direction
 *     Marketing, retirés) : « Tous les professionnels » la reprend, une fiche par personne, dans le formulaire d'un poste
 *     « Billetterie » ou « Hôtellerie ». Les noms se lisent comme les suggestions de saisie d'une fiche
 *     (`nomsDeLaDemande`) : le praticien de l'annuaire par son nom, le profil libre par son prénom et son nom ;
 *   • LES TRACES DE L'ANCIEN DOSSIER DÉTAILLÉ (le circuit `CarePanel` : devis, BC de prise en charge, chiffrage ouvert,
 *     postes de groupe, prestations chiffrées) : un billet ou une chambre que ce dossier commande déjà se réserverait deux
 *     fois par un nouveau poste. L'ajout le DIT (`alerteDoubleReservation`) au lieu de le laisser passer en silence.
 *
 * La page de la prise en charge détecte aussi ce dossier détaillé (son écran) : les deux lectures portent sur les MÊMES
 * traces, et sont à réunir.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Le rattachement d'une ligne de prise en charge à sa demande — `null` hors prise en charge. */
function rattachement(parent: AdProParent, parentId: string): { congressNationalId: string } | { congressInternationalId: string } | null {
  if (parent === "CONGRESS_NATIONAL") return { congressNationalId: parentId };
  if (parent === "CONGRESS_INTERNATIONAL") return { congressInternationalId: parentId };
  return null;
}

/** Une ligne de la liste → la personne de la fiche ; `null` sans aucun nom. */
function personneDeLaLigne(
  l: { doctorId: string | null; firstName: string | null; lastName: string | null }, nomDuPraticien: ReadonlyMap<string, string>,
): PersonneDeLaListe | null {
  const praticien = l.doctorId ? nomDuPraticien.get(l.doctorId)?.trim() : undefined;
  if (praticien) return separerNom(praticien);
  const prenom = (l.firstName ?? "").trim();
  const nom = (l.lastName ?? "").trim();
  if (nom) return { prenom, nom };
  return prenom ? separerNom(prenom) : null;
}

/**
 * LES PROFESSIONNELS D'UNE PRISE EN CHARGE, dans l'ordre de la liste — ni les refusés (`REJECTED`), ni les retirés
 * (`WITHDRAWN`) ; proposés et accordés y sont. Un nom n'y figure qu'une fois. Vide hors prise en charge.
 */
export async function professionnelsDeLaPriseEnCharge(parent: AdProParent, parentId: string): Promise<PersonneDeLaListe[]> {
  const ou = rattachement(parent, parentId);
  if (!ou) return [];
  const lignes = await prisma.careBeneficiary.findMany({
    where: { ...ou, status: { notIn: ["REJECTED", "WITHDRAWN"] } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { doctorId: true, firstName: true, lastName: true },
  });
  const ids = [...new Set(lignes.map((l) => l.doctorId).filter((x): x is string => Boolean(x)))];
  const praticiens = ids.length ? await prisma.medicalDoctor.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nomDuPraticien = new Map(praticiens.map((d) => [d.id, d.name]));
  const vus = new Set<string>();
  const out: PersonneDeLaListe[] = [];
  for (const l of lignes) {
    const p = personneDeLaLigne(l, nomDuPraticien);
    if (!p || vus.has(clePersonne(p))) continue;
    vus.add(clePersonne(p));
    out.push(p);
  }
  return out;
}

/** CE QUE L'ANCIEN DOSSIER DÉTAILLÉ PORTE ENCORE — `null` hors prise en charge. */
export async function tracesDuDossierDetaille(parent: AdProParent, parentId: string): Promise<TracesDossierDetaille | null> {
  const ou = rattachement(parent, parentId);
  if (!ou) return null;
  const [devis, bc, chiffrages, postesDeGroupe, prestationsChiffrees] = await Promise.all([
    prisma.careQuote.count({ where: ou }),
    prisma.carePecBc.count({ where: ou }),
    prisma.careChiffrage.count({ where: { ...ou, etat: { in: ["A_PRENDRE", "EN_COURS"] } } }),
    prisma.careGroupPoste.count({ where: ou }),
    // Une prestation (case SERVICE) n'est une trace que CHIFFRÉE : montant saisi, prix validé ou ligne de BC — les cases
    // vides qu'un professionnel accordé reçoit d'office ne commandent rien.
    prisma.careCell.count({
      where: {
        kind: "SERVICE", beneficiary: ou,
        OR: [{ amount: { not: null } }, { amountDzd: { not: null } }, { montantValideDzd: { not: null } }, { lignesBc: { some: {} } }],
      },
    }),
  ]);
  return { devis, bc, chiffrageOuvert: chiffrages > 0, postesDeGroupe, prestationsChiffrees };
}

/**
 * L'AVERTISSEMENT D'UN AJOUT — un poste « Billetterie » ou « Hôtellerie » ajouté sur une prise en charge dont l'ancien
 * dossier détaillé est encore actif. Rien à dire : `{}`. Le poste est déjà créé quand on l'appelle : une lecture qui échoue
 * ne fait pas échouer l'ajout, elle se tait (et se journalise).
 */
export async function alerteDoubleReservation(parent: AdProParent, parentId: string, kind: AdProItemKind): Promise<{ avertissement?: string }> {
  if (kind !== "TICKETING" && kind !== "ACCOMMODATION") return {};
  try {
    const avertissement = avertissementDoubleReservation(kind, await tracesDuDossierDetaille(parent, parentId));
    return avertissement ? { avertissement } : {};
  } catch (err) {
    console.error("[ad-pro] traces du dossier détaillé illisibles (non bloquant)", err);
    return {};
  }
}
