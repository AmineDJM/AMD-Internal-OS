import { postesTousRegles, type PostePourLaBarre } from "../barre-etapes";
import { etatRegle, LIBELLE_ETAT_CASE, type EtatCase, type TableauPec } from "./tableau";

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
 * LE TABLEAU (07/12/2026) range ses cases, ses pièces et ses BC dans les tables du circuit d'avant : `dossierDetaille` le
 * prend pour un dossier commencé, et l'envoi aux Finances qu'il exigeait n'a plus de bouton (son panneau n'est plus monté).
 * Quand le tableau répond, la prise en charge se juge donc sur LUI (Direction, 14/12/2026, recette PI30 / PN21) : plus rien
 * n'attend — chaque case payée ou refusée, chaque poste d'avant le tableau réglé (`refusRealisationDuTableau`).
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

/** Trois noms, puis le compte des autres : « « A », « B », « C » et 2 autres ». */
function nommer(noms: readonly string[]): string {
  const plus = noms.length > 3 ? ` et ${noms.length - 3} autre${noms.length - 3 > 1 ? "s" : ""}` : "";
  return `${noms.slice(0, 3).join(", ")}${plus}`;
}

/** Sans poste, en postes : rien n'a été pris en charge. */
export const REFUS_SANS_POSTE = "Aucun poste sur cette prise en charge : ajoutez ce qu'elle couvre (billetterie, hôtellerie, inscription…) avant de la marquer réalisée.";

/** La règle des postes : chacun réglé — payé ou refusé ; aucun, `siAucun`. */
function refusDesPostes(postes: readonly PosteARegler[], siAucun: string): string | null {
  if (postes.length === 0) return siAucun;
  if (postesTousRegles(postes)) return null;
  const restent = postes.filter((p) => !regle(p)).map((p) => `« ${p.label} »`);
  return `Tous les postes ne sont pas réglés — ${nommer(restent)} : une prise en charge se marque réalisée quand chaque poste est payé ou refusé.`;
}

/** Une case du tableau telle que « Marquer réalisée » la lit : son état, et de quoi la nommer — son libellé, sa ligne. */
export interface CaseARegler {
  libelle: string;
  etat: EtatCase;
  /** Le professionnel de sa ligne, ou « Pour le groupe ». */
  ligne: string;
}

/** Les cases du tableau, nommées par leur ligne — le délégué lit aussi les noms et les états (jamais un montant). */
export function casesARegler(t: {
  cases: readonly Pick<TableauPec["cases"][number], "beneficiaireId" | "libelle" | "etat">[];
  lignes: readonly Pick<TableauPec["lignes"][number], "beneficiaireId" | "nom">[];
}): CaseARegler[] {
  const nomDe = new Map(t.lignes.map((l) => [l.beneficiaireId, l.nom]));
  return t.cases.map((c) => ({ libelle: c.libelle, etat: c.etat, ligne: nomDe.get(c.beneficiaireId) ?? "" }));
}

/** Sans case ni poste, avec le tableau : rien n'est coché — c'est dans le tableau qu'on le coche (la fiche n'ajoute plus de poste). */
export const REFUS_TABLEAU_VIDE = "Rien n'est coché dans le tableau : cochez ce que la prise en charge couvre (billetterie, hôtellerie, inscription…) avant de la marquer réalisée.";

const etatEnMinuscule = (e: EtatCase) => LIBELLE_ETAT_CASE[e].charAt(0).toLocaleLowerCase("fr") + LIBELLE_ETAT_CASE[e].slice(1);

/**
 * « MARQUER RÉALISÉE » SUR LE TABLEAU (Direction, 14/12/2026) — `null` : plus rien n'attend. Chaque case payée ou refusée
 * (`etatRegle`, la règle de « La suite ») — un BC ne se paie que sur la facture finale de l'agence : ses cases payées l'ont
 * jointe —, et chaque poste d'avant le tableau réglé. Sans case, la demande se juge sur ses postes d'avant le tableau, à leur
 * règle ; sans case ni poste, rien n'est coché. Le refus NOMME ce qui attend : la case, sa ligne, son état.
 */
export function refusRealisationDuTableau(cases: readonly CaseARegler[], postes: readonly PosteARegler[]): string | null {
  if (cases.length === 0) return refusDesPostes(postes, REFUS_TABLEAU_VIDE);
  const restent = [
    ...cases.filter((c) => !etatRegle(c.etat)).map((c) => `« ${c.libelle} » (${[c.ligne, etatEnMinuscule(c.etat)].filter(Boolean).join(", ")})`),
    ...postes.filter((p) => !regle(p)).map((p) => `le poste « ${p.label} »`),
  ];
  if (restent.length === 0) return null;
  const quand = postes.length > 0
    ? "chaque case du tableau et chaque poste d'avant le tableau sont payés ou refusés"
    : "chaque case du tableau est payée ou refusée";
  return `Tout n'est pas réglé — ${nommer(restent)} : une prise en charge se marque réalisée quand ${quand}.`;
}

/** Ce que la trace d'audit ajoute à « marquée réalisée » quand rien n'est parti aux Finances : ce qui a été jugé réglé. */
export function motifDeRealisation(f: { cases: number; postes: number }): string {
  if (f.cases === 0) return " — tous ses postes réglés";
  return f.postes > 0 ? " — chaque case du tableau et chaque poste payés ou refusés" : " — chaque case du tableau payée ou refusée";
}

/**
 * CE QUI REFUSE « MARQUER RÉALISÉE » — `null` : rien ne s'y oppose (le droit et l'état de la demande se jugent à part).
 *
 *   • un envoi aux Finances déjà tracé suffit, quel que soit le circuit (les demandes d'avant gardent leur règle) ;
 *   • le tableau répond (`tableau`, ses cases — vide compris) : il décide seul (`refusRealisationDuTableau`) ;
 *   • sans lui, un dossier détaillé encore actif : il faut cet envoi, comme avant ;
 *   • en postes : chaque poste réglé — payé ou refusé ; aucun poste, rien n'a été pris en charge.
 * La même fonction dit au serveur s'il refuse, et à l'écran s'il propose le geste (§118.83).
 */
export function refusRealisationPec(f: {
  envoyeeAuxFinances: boolean;
  dossierDetaille: boolean;
  postes: readonly PosteARegler[];
  /** Les cases du tableau quand sa lecture répond (`casesARegler`) ; absent ou `null` : la fiche d'avant, à sa règle. */
  tableau?: readonly CaseARegler[] | null;
}): string | null {
  if (f.envoyeeAuxFinances) return null;
  if (f.tableau) return refusRealisationDuTableau(f.tableau, f.postes);
  if (f.dossierDetaille) return REFUS_REALISEE_SANS_ENVOI;
  return refusDesPostes(f.postes, REFUS_SANS_POSTE);
}

/**
 * « MARQUER RÉALISÉE » SUR LA FICHE (recette du 20/12/2026, PN21) — ce que « À vous » dit à la personne qui regarde.
 *
 *   • `null` : rien à dire — elle ne peut pas marquer (`peutMarquer` : ni le demandeur, ni la Direction Marketing), la
 *     demande n'est pas validée, ou le dossier d'avant garde son geste dans son panneau (sans tableau, dossier actif) ;
 *   • `{ peut: true, phrase }` : le bouton, et ce qui est réglé ;
 *   • `{ peut: false, motif }` : le geste lui revient mais l'action le refuserait — le MOTIF, celui du serveur
 *     (`refusRealisationPec`), en ligne grisée, sans bouton. Avant, la fiche ne disait rien : la Direction Marketing
 *     cherchait le bouton sans savoir ce qui attendait.
 * Aucune règle de date : la phrase ne parle plus d'« une fois l'événement passé » — l'action ne l'a jamais exigé.
 */
export type RealisationSurLaFiche = { peut: true; phrase: string } | { peut: false; motif: string } | null;

export function realisationSurLaFiche(f: {
  /** La lecture du tableau répond. */
  tableau: boolean;
  dossierActif: boolean;
  requestStatus: string;
  peutMarquer: boolean;
  envoyeeAuxFinances: boolean;
  postes: readonly PosteARegler[];
  cases: readonly CaseARegler[] | null;
}): RealisationSurLaFiche {
  if (!(f.tableau || !f.dossierActif) || f.requestStatus !== "APPROVED" || !f.peutMarquer) return null;
  const motif = refusRealisationPec({ envoyeeAuxFinances: f.envoyeeAuxFinances, dossierDetaille: f.dossierActif, postes: f.postes, tableau: f.cases });
  if (motif) return { peut: false, motif };
  return {
    peut: true,
    phrase: f.envoyeeAuxFinances
      ? "Le dossier est parti aux Finances : la prise en charge peut se clore."
      : f.cases?.length
        ? "Chaque case du tableau est payée ou refusée : la prise en charge peut se clore."
        : "Tous les postes sont réglés (payés ou refusés) : la prise en charge peut se clore.",
  };
}
