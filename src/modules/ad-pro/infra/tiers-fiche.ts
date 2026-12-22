import { prisma } from "@/lib/prisma";
import { separerIdentifiants } from "@/lib/annuaires/identifiants-tiers";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE FOURNISSEUR D'UN BC, TIRÉ DE SA FICHE D'ANNUAIRE — une seule recopie, pour les postes (`tiersDuDevis`) et les
 * prises en charge (recette du 20/12/2026, PN9 : « le BC doit porter l'adresse, le RC, le NIF de l'agence choisie dans
 * l'annuaire, pas son seul nom »).
 *
 * La fiche donne au bloc fournisseur du BC son nom, son adresse (rue, puis ville et wilaya), son RC, son NIF, son RIB,
 * son téléphone et son e-mail ; chaque identifiant reprend sa place (`separerIdentifiants` — un RC saisi « RC … · NIF … »
 * d'un seul tenant se range en deux champs). Le brouillon du BC d'une prise en charge part de ce bloc ; ses corrections
 * le recouvrent ensuite.
 *
 * Pas de cloisonnement ici : l'appelant a déjà vérifié la fiche quand il l'a retenue (le devis du poste, la pièce du
 * tableau — `resolveParties` au dépôt). Une fiche effacée depuis rend `null` : le BC garde alors le nom de la pièce.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
/** Le bloc fournisseur tel que la fabrique le lit (`PartieCommerciale`) : nom, adresse, identifiants, coordonnées. */
export interface TiersDeFiche {
  nom: string; adresse?: string | null; rc?: string | null; nif?: string | null; nis?: string | null; ai?: string | null;
  rib?: string | null; telephone?: string | null; email?: string | null;
}

export async function tiersDeLaFiche(contactId: string): Promise<TiersDeFiche | null> {
  const f = await prisma.companyContact.findUnique({
    where: { id: contactId },
    select: { name: true, address: true, city: true, wilaya: true, rc: true, nif: true, rib: true, phone: true, email: true },
  });
  if (!f) return null;
  const adresse = [f.address, [f.city, f.wilaya].filter(Boolean).join(", ")].filter((x) => x && x.trim()).join("\n") || null;
  return separerIdentifiants({ nom: f.name, adresse, rc: f.rc, nif: f.nif, rib: f.rib, telephone: f.phone, email: f.email });
}

/**
 * LE BLOC FOURNISSEUR DU BC D'UNE PRISE EN CHARGE (20/12/2026) — la fiche de la pièce acceptée quand elle en a une, sinon
 * le nom porté par la pièce. `annuaire` dit d'où il vient (l'aperçu du brouillon le montre).
 */
export async function tiersDuFournisseurPec(f: { fournisseurId: string | null; fournisseur: string }): Promise<{ tiers: TiersDeFiche; annuaire: boolean }> {
  const fiche = f.fournisseurId ? await tiersDeLaFiche(f.fournisseurId) : null;
  return fiche ? { tiers: fiche, annuaire: true } : { tiers: { nom: f.fournisseur }, annuaire: false };
}
