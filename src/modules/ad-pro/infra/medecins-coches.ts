import { prisma } from "@/lib/prisma";

/** Les demandes Ad & Pro dont la création coche des médecins de l'annuaire. */
export type DemandeAvecMedecins = "EVENT" | "SPONSORING" | "AD_PRO_OTHER";

/**
 * LES MÉDECINS COCHÉS DANS L'ANNUAIRE DEVIENNENT DES « MÉDECINS CONCERNÉS » (recettes du 21/11 et du 06/12/2026) — le
 * formulaire de création range les noms cochés dans `doctor` (texte) ; la carte « Médecins concernés », le cockpit
 * marketing et la fiche du praticien lisent, eux, les LIENS (`AdProMedecin`). Sans ce pont, un médecin choisi dans
 * l'annuaire n'était « relié » nulle part (« Médecins concernés (0) — Aucun médecin relié à l'annuaire ») : l'événement
 * l'avait depuis le 21/11, le sponsoring et « autre demande » non (recette du 06/12).
 *
 * On AJOUTE les liens manquants (rôle « Autre », à préciser sur la carte) ; on n'en retire aucun — un lien posé à la
 * main ne disparaît pas parce qu'un formulaire ne le coche plus. Les noms écrits hors annuaire ne trouvent pas de
 * fiche et ne relient rien : une fiche de praticien se crée à l'annuaire, pas depuis une demande. Non bloquant : la
 * demande existe déjà, un échec ici se dit au journal et le lien se pose depuis la carte.
 */
export async function relierMedecinsCoches(
  entityType: DemandeAvecMedecins, entityId: string, noms: readonly string[], userId: string,
): Promise<void> {
  const coches = [...new Set(noms.map((n) => n.trim()).filter(Boolean))];
  if (coches.length === 0) return;
  try {
    const fiches = await prisma.medicalDoctor.findMany({ where: { name: { in: coches } }, select: { id: true } });
    if (fiches.length === 0) return;
    await prisma.adProMedecin.createMany({
      data: fiches.map((f) => ({ entityType, entityId, doctorId: f.id, role: "AUTRE", createdById: userId })),
      skipDuplicates: true,
    });
  } catch (e) {
    console.error(`[ad-pro] médecins concernés non reliés à ${entityType} ${entityId} (non bloquant)`, e);
  }
}
