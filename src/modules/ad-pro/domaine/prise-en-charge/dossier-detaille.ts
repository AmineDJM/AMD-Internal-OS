import { postesTousRegles, type PostePourLaBarre } from "../barre-etapes";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE DOSSIER DÉTAILLÉ D'UNE PRISE EN CHARGE — LE CIRCUIT D'AVANT, ENCORE EN COURS (Direction, 06/12/2026).
 *
 * « L'interface des prises en charge nationale et internationale doit être revue, simplifiée et doit ressembler davantage
 * aux sponsorings » : une prise en charge NOUVELLE se décrit par ses POSTES par nature — billetterie, hôtellerie, déplacement,
 * repas, inscription au congrès, frais de visa, per diem… —, chacun validé par la Direction Marketing, comme au sponsoring.
 * Celles qui ont déjà COMMENCÉ dans le circuit d'avant — la grille par professionnel (v1) ou le circuit d'achat par BC
 * numérotés (24/11/2026) — s'y terminent : leur écran reste, sous les postes, dans « Dossier détaillé (circuit d'avant) ».
 * Aucune donnée n'est convertie.
 *
 * Une prise en charge a COMMENCÉ dans le circuit d'avant dès qu'elle porte l'un de ces faits :
 *   • un devis (`CareQuote`) ;
 *   • un BC numéroté (`CarePecBc`) ;
 *   • une demande de chiffrage OUVERTE chez l'assistante (`CareChiffrage` à prendre ou en cours) ;
 *   • un poste de groupe (`CareGroupPoste`) ;
 *   • une prestation d'un professionnel (`CareCell` SERVICE) qui a un montant, un prix, un devis, un ordre ou une ligne de BC.
 * Une fiche de professionnel qui ne porte rien de tout cela — son nom, ses pièces à fournir, un billet encore sans prix —
 * n'engage rien : la demande passe aux postes.
 *
 * « MARQUER RÉALISÉE » suit le même partage : le dossier d'avant se marque réalisé après son envoi aux Finances (inchangé) ;
 * une prise en charge en postes, quand TOUS ses postes sont réglés — payés ou refusés (`postesTousRegles`, la règle de la
 * barre d'étapes). Un envoi aux Finances déjà tracé suffit toujours.
 *
 * Fonctions PURES — testées (`dossier-detaille.test.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une prestation (`CareCell` SERVICE) d'un professionnel, telle que le circuit d'avant l'a laissée. */
export interface PrestationDuDossier {
  /** Le montant saisi, dans sa devise. */
  amount: number | null;
  /** Son équivalent au budget (DZD). */
  amountDzd: number | null;
  /** Le montant validé par la Direction Marketing (circuit d'achat). */
  montantValideDzd: number | null;
  /** Le chiffrage de l'assistante. */
  chiffreLe: Date | string | null;
  /** Le devis qui la couvre. */
  quoteId: string | null;
  /** L'ordre de dépense né de son devis accepté. */
  expenseOrderId: string | null;
  /** Ses lignes de BC numéroté (`CarePecBcLigne`), quel que soit leur état. */
  lignesBc: number;
}

export interface FaitsDossierDetaille {
  devis: number;
  bcs: number;
  /** Les demandes de chiffrage à prendre ou en cours (une terminée a laissé ses prix sur les prestations). */
  chiffragesOuverts: number;
  postesDeGroupe: number;
  /** Les prestations des professionnels — les pièces à fournir (DOCUMENT) n'engagent rien et n'y entrent pas. */
  prestations: readonly PrestationDuDossier[];
}

/** Une prestation ENGAGÉE dans le circuit d'avant : un montant, un prix, un devis, un ordre ou une ligne de BC. */
function prestationEngagee(p: PrestationDuDossier): boolean {
  return p.amount != null || p.amountDzd != null || p.montantValideDzd != null || p.chiffreLe != null
    || p.quoteId != null || p.expenseOrderId != null || p.lignesBc > 0;
}

/** La prise en charge a-t-elle commencé dans le circuit d'avant ? Alors son dossier détaillé reste à l'écran. */
export function dossierDetaille(f: FaitsDossierDetaille): boolean {
  return f.devis > 0 || f.bcs > 0 || f.chiffragesOuverts > 0 || f.postesDeGroupe > 0 || f.prestations.some(prestationEngagee);
}

const compte = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/**
 * CE QUI LE FAIT, dit en tête de la section (« 2 devis · 1 BC numéroté · 3 prestations chiffrées ») — la Direction Marketing
 * comprend pourquoi CETTE prise en charge garde son écran d'avant. Vide : pas de dossier détaillé.
 */
export function resumeDuDossierDetaille(f: FaitsDossierDetaille): string {
  const prestations = f.prestations.filter(prestationEngagee).length;
  return [
    f.devis > 0 ? compte(f.devis, "devis", "devis") : null,
    f.bcs > 0 ? compte(f.bcs, "BC numéroté", "BC numérotés") : null,
    f.chiffragesOuverts > 0 ? "un chiffrage en cours chez l'assistante" : null,
    f.postesDeGroupe > 0 ? compte(f.postesDeGroupe, "poste de groupe", "postes de groupe") : null,
    prestations > 0 ? compte(prestations, "prestation chiffrée", "prestations chiffrées") : null,
  ].filter((x): x is string => x !== null).join(" · ");
}

/** Le refus d'avant, inchangé pour le dossier détaillé : il se marque réalisé après son envoi aux Finances. */
export const REFUS_REALISEE_SANS_ENVOI = "Transmettez d'abord le dossier aux Finances : une prise en charge se marque réalisée après cet envoi.";

/** Les postes tels que « Marquer réalisée » les lit : la règle de la barre (`postesTousRegles`), et leur libellé pour le dire. */
export type PosteARegler = PostePourLaBarre & { label: string };

/** Le poste n'attend plus rien — la même lecture que `postesTousRegles`, poste par poste, pour NOMMER ce qui reste. */
const regle = (p: PosteARegler) => postesTousRegles([p]);

/**
 * CE QUI REFUSE « MARQUER RÉALISÉE » — `null` : rien ne s'y oppose (le droit et l'état de la demande se jugent à part).
 *
 *   • un envoi aux Finances déjà tracé suffit, quel que soit le circuit (les demandes d'avant gardent leur règle) ;
 *   • un dossier détaillé encore actif : il faut cet envoi, comme avant ;
 *   • en postes : chaque poste réglé — payé ou refusé ; aucun poste, rien n'a été pris en charge.
 * La même fonction dit au serveur s'il refuse, et à l'écran s'il propose le geste (§118.83).
 */
export function refusRealisationPec(f: { envoyeeAuxFinances: boolean; dossierDetaille: boolean; postes: readonly PosteARegler[] }): string | null {
  if (f.envoyeeAuxFinances) return null;
  if (f.dossierDetaille) return REFUS_REALISEE_SANS_ENVOI;
  if (f.postes.length === 0) {
    return "Aucun poste sur cette prise en charge : ajoutez ce qu'elle couvre (billetterie, hôtellerie, inscription…) avant de la marquer réalisée.";
  }
  if (postesTousRegles(f.postes)) return null;
  const restent = f.postes.filter((p) => !regle(p));
  const noms = restent.slice(0, 3).map((p) => `« ${p.label} »`).join(", ");
  const plus = restent.length > 3 ? ` et ${restent.length - 3} autre${restent.length - 3 > 1 ? "s" : ""}` : "";
  return `Tous les postes ne sont pas réglés — ${noms}${plus} : une prise en charge se marque réalisée quand chaque poste est payé ou refusé.`;
}
