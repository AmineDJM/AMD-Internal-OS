import { userCan, type SessionUser } from "@/lib/rbac";
import { getPendingValidations } from "@/lib/queries/validations";
import { formatCurrency } from "@/lib/utils";
import { libelleNatureValidation } from "@/lib/labels";
import { CLE_DECISION_INFO_MED, estDecisionInfoMed } from "@/lib/medical-info/decideur";
import type { ActionItem } from "./action-center";

/**
 * 2. VALIDATIONS À FAIRE — SEULEMENT celles où c'est MON tour (sorti du centre d'actions, recette du 20/12/2026). Une étape
 * séquentielle en attente du validateur précédent n'est pas du travail à faire : la lister gonflait la file d'items sur
 * lesquels aucun geste n'est possible. Elle reste visible sur l'écran /validations, section « Qui vous reviendront » —
 * rien n'est perdu, c'est trié.
 *
 * LA DÉCISION D'INFORMATION MÉDICALE (recette du 20/12/2026, PN20b) : la lecture du pharmacien, ou ses bons de versement,
 * qu'il fait trancher au Directeur des Opérations (`estDecisionInfoMed`). « Aujourd'hui » la rangeait parmi « 1 validation à
 * faire » — Yacine ne la reconnaissait pas. Sa ligne prend une clé à elle (`im-decision-…`, lue par `natureDe`) et le
 * module « Information médicale » ; même objet, même lien (la validation, en focus), même genre `validation` : le compteur
 * des validations ne bouge pas.
 */
export async function lignesDesValidations(user: SessionUser): Promise<ActionItem[]> {
  if (!userCan(user, "VALIDATIONS", "VIEW")) return [];
  const pending = await getPendingValidations(user.id);
  const out: ActionItem[] = [];
  for (const v of pending) {
    if (!v.actionable) continue;
    const infoMed = estDecisionInfoMed(v);
    out.push({
      key: infoMed ? `${CLE_DECISION_INFO_MED}${v.stepId}` : `val-${v.stepId}`, objet: `VALIDATION_REQUEST:${v.requestId}`, title: v.title,
      // En intérim, la ligne dit pour QUI l'on tranche : signer « pour soi » une étape adressée à
      // l'absent, sans le savoir, ferait porter la décision au mauvais nom dans la tête de chacun.
      subtitle: [v.pourLeCompteDe ? `Intérim pour ${v.pourLeCompteDe}` : null, v.amount !== null ? formatCurrency(v.amount) : libelleNatureValidation(v.objectType)].filter(Boolean).join(" · "),
      // LE LIEN MÈNE DANS LA VALIDATION, pas sur l'écran du module. Arriver sur une liste
      // pour y rechercher la ligne qu'on vient de cliquer est un pas de trop — et c'est
      // celui qu'on ne fait pas : on repart, et la validation attend un jour de plus.
      module: infoMed ? "Information médicale" : "Validations", href: `/validations?focus=${v.stepId}#val-${v.stepId}`, kind: "validation", priority: v.priority,
      // À SON TOUR depuis : le dépôt, la décision du rang précédent, ou la resoumission (07-05).
      deadline: v.deadline, depuis: v.depuis, owner: v.requester, montant: v.amount,
      statusLabel: infoMed ? "À trancher" : "À valider",
      statusTone: "warning",
      actions: [
        { libelle: "Approuver", phrase: `Approuve la validation ${v.reference}`, ton: "primaire" as const },
        { libelle: "Refuser", phrase: `Refuse la validation ${v.reference}`, ton: "danger" as const },
      ],
    });
  }
  return out;
}
