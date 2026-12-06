/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE REGISTRE DES AVANTAGES AUX PROFESSIONNELS DE SANTÉ (Super Admin seul, 24/11/2026) — les règles, pures.
 *
 * Une ligne par professionnel de l'annuaire qui additionne, par année et par société, tout ce que le groupe lui a accordé :
 * prises en charge (billets, hôtels, inscriptions, autres postes), sponsoring, événements, matériel promotionnel remis,
 * autres avantages Ad & Pro. Deux montants par avantage, jamais mélangés :
 *   • PAYÉ : acheté (ligne de BC achetée) ou réglé (ordre de dépense payé) — l'argent réellement sorti ;
 *   • ENGAGÉ : ce qui est accordé (validé, dans un BC, devis accepté), payé compris. « Engagé non payé » = engagé − payé.
 * Les parts et la concentration se lisent sur le PAYÉ.
 *
 * Le rattachement se fait par l'IDENTIFIANT d'annuaire (deux homonymes restent deux lignes) ; ce qui ne porte qu'un nom libre
 * tombe dans la ligne « non rattachés », avec son nom — jamais perdu. Un avantage dont le montant n'est pas attribuable à
 * une personne (une demande qui nomme plusieurs professionnels sans dire la part de chacun) compte dans le nombre, pas
 * dans les sommes.
 *
 * Les POSTES d'une prise en charge (Direction, 06/12/2026 — billetterie, hôtellerie, dîner… un poste par nature, comme le
 * sponsoring) se répartissent entre les personnes par `attribuerPostePec` : fiches nominatives, sinon liste acceptée, sinon
 * non-rattachés sur la demande.
 *
 * Module PUR (aucune base, aucun Node) : lu par la requête serveur comme par le tableau du navigateur.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import type { AdProItemKind } from "@prisma/client";
import { nomComplet } from "./voyageurs";

export const NATURES_AVANTAGE = [
  "PEC_BILLET", "PEC_HOTEL", "PEC_INSCRIPTION", "PEC_AUTRE", "SPONSORING", "EVENEMENT", "MATERIEL_PROMO", "AUTRE_AD_PRO",
] as const;
export type NatureAvantage = (typeof NATURES_AVANTAGE)[number];

export const LIBELLE_NATURE_AVANTAGE: Record<NatureAvantage, string> = {
  PEC_BILLET: "Prise en charge — billet",
  PEC_HOTEL: "Prise en charge — hôtel",
  PEC_INSCRIPTION: "Prise en charge — inscription",
  PEC_AUTRE: "Prise en charge — autre poste",
  SPONSORING: "Sponsoring",
  EVENEMENT: "Événement",
  MATERIEL_PROMO: "Matériel promotionnel",
  AUTRE_AD_PRO: "Autre avantage Ad & Pro",
};

export function estNatureAvantage(v: unknown): v is NatureAvantage {
  return typeof v === "string" && (NATURES_AVANTAGE as readonly string[]).includes(v);
}

/** Un avantage accordé — une ligne de la chronologie d'un professionnel. Les dates sont en ISO (sérialisables). */
export interface Avantage {
  /** Unique et stable : `pec:<case>`, `poste:<poste>:<part>`, `lien:<lien>`, `spo:<demande>`, `promo:<mouvement>`. */
  id: string;
  /** La fiche d'annuaire (après fusion) ; `null` = un nom libre seulement. */
  doctorId: string | null;
  /** Le nom saisi quand aucune fiche n'est désignée. */
  nomLibre: string | null;
  date: string;
  nature: NatureAvantage;
  /** « Congrès SFC 2026 — Billet Alger → Paris ». */
  objet: string;
  /** Accordé, payé compris (DZD). `null` = non attribuable à cette personne. */
  engageDzd: number | null;
  /** Payé (DZD), ≤ engagé. `null` quand l'engagé l'est. */
  payeDzd: number | null;
  societeId: string | null;
  demandeur: string | null;
  /** « SPO-2026-004 », « BC n°2 »… */
  reference: string | null;
  /** La demande Ad & Pro / la prise en charge / le rapport de visite. */
  href: string | null;
  /** Ce qu'il faut savoir d'un montant non attribuable. */
  note?: string | null;
}

/** Ce que l'annuaire dit d'un professionnel. */
export interface ProfessionnelAvantages {
  doctorId: string;
  nom: string;
  specialite: string | null;
  etablissement: string | null;
  wilaya: string | null;
  lettre: string | null;
}

export interface FiltresAvantages {
  annee: number | null;
  societeId: string | null;
  nature: NatureAvantage | null;
  specialite: string | null;
  wilaya: string | null;
}

export const FILTRES_AVANTAGES_VIDES: FiltresAvantages = { annee: null, societeId: null, nature: null, specialite: null, wilaya: null };

/** La clé de la ligne « non rattachés » (tout ce qui ne porte qu'un nom libre). */
export const CLE_NON_RATTACHES = "non-rattaches";
export const LIBELLE_NON_RATTACHES = "Non rattachés à l'annuaire";

const centimes = (n: number) => Math.round(n * 100);
const dzd = (c: number) => c / 100;

/** L'année d'un avantage, à l'heure d'Alger (UTC+1, sans heure d'été) : le 31/12 à 23 h 30 reste dans son année. */
export function anneeDeLAvantage(dateIso: string): number {
  return new Date(Date.parse(dateIso) + 3_600_000).getUTCFullYear();
}

/** Ce qui reste à payer sur un avantage : engagé − payé, jamais négatif. */
export function resteAPayer(a: Pick<Avantage, "engageDzd" | "payeDzd">): number {
  if (a.engageDzd == null) return 0;
  return dzd(Math.max(0, centimes(a.engageDzd) - centimes(a.payeDzd ?? 0)));
}

/** La ligne du registre d'un avantage : sa fiche, sinon les non-rattachés. */
export const cleDuProfessionnel = (a: Pick<Avantage, "doctorId">): string => a.doctorId ?? CLE_NON_RATTACHES;

/**
 * LES FILTRES : année, société, nature sur l'avantage ; spécialité et wilaya sur le professionnel (un nom libre n'en a pas :
 * il sort dès que l'un des deux est posé).
 */
export function filtrerAvantages(avantages: readonly Avantage[], f: FiltresAvantages, pros: ReadonlyMap<string, ProfessionnelAvantages>): Avantage[] {
  return avantages.filter((a) => {
    if (f.annee != null && anneeDeLAvantage(a.date) !== f.annee) return false;
    if (f.societeId && a.societeId !== f.societeId) return false;
    if (f.nature && a.nature !== f.nature) return false;
    if (f.specialite || f.wilaya) {
      const p = a.doctorId ? pros.get(a.doctorId) : undefined;
      if (!p) return false;
      if (f.specialite && p.specialite !== f.specialite) return false;
      if (f.wilaya && p.wilaya !== f.wilaya) return false;
    }
    return true;
  });
}

/** Une ligne du registre — un professionnel (ou les non-rattachés). */
export interface LigneRegistreAvantages {
  cle: string;
  doctorId: string | null;
  nom: string;
  specialite: string | null;
  etablissement: string | null;
  wilaya: string | null;
  lettre: string | null;
  nombre: number;
  payeDzd: number;
  resteDzd: number;
  /** Part du payé total (0–1) ; `null` quand rien n'est payé. */
  part: number | null;
  dernierLe: string | null;
  dernierObjet: string | null;
  /** Les avantages comptés sans montant (non attribuables). */
  sansMontant: number;
  /** Les noms libres de la ligne « non rattachés » (sans doublon). */
  noms: string[];
}

export interface RegistreAvantages {
  lignes: LigneRegistreAvantages[];
  nombre: number;
  payeDzd: number;
  resteDzd: number;
}

/** Les lignes du registre, du plus payé au moins payé (puis l'engagé non payé, puis le nom). Les non-rattachés en dernier. */
export function agregerRegistre(avantages: readonly Avantage[], pros: ReadonlyMap<string, ProfessionnelAvantages>): RegistreAvantages {
  const acc = new Map<string, { a: Avantage[]; paye: number; reste: number }>();
  let totalPaye = 0;
  let totalReste = 0;
  for (const a of avantages) {
    const k = cleDuProfessionnel(a);
    const l = acc.get(k) ?? acc.set(k, { a: [], paye: 0, reste: 0 }).get(k)!;
    l.a.push(a);
    const p = centimes(a.payeDzd ?? 0);
    const r = centimes(resteAPayer(a));
    l.paye += p;
    l.reste += r;
    totalPaye += p;
    totalReste += r;
  }
  const lignes: LigneRegistreAvantages[] = [];
  for (const [cle, l] of acc) {
    const dernier = [...l.a].sort((x, y) => y.date.localeCompare(x.date))[0]!;
    const p = cle === CLE_NON_RATTACHES ? null : pros.get(cle) ?? null;
    lignes.push({
      cle,
      doctorId: cle === CLE_NON_RATTACHES ? null : cle,
      nom: cle === CLE_NON_RATTACHES ? LIBELLE_NON_RATTACHES : p?.nom ?? "Fiche introuvable",
      specialite: p?.specialite ?? null,
      etablissement: p?.etablissement ?? null,
      wilaya: p?.wilaya ?? null,
      lettre: p?.lettre ?? null,
      nombre: l.a.length,
      payeDzd: dzd(l.paye),
      resteDzd: dzd(l.reste),
      part: totalPaye > 0 ? l.paye / totalPaye : null,
      dernierLe: dernier.date,
      dernierObjet: dernier.objet,
      sansMontant: l.a.filter((a) => a.engageDzd == null).length,
      noms: cle === CLE_NON_RATTACHES ? [...new Set(l.a.map((a) => a.nomLibre?.trim()).filter((n): n is string => Boolean(n)))].sort((x, y) => x.localeCompare(y, "fr")) : [],
    });
  }
  lignes.sort((x, y) =>
    Number(x.cle === CLE_NON_RATTACHES) - Number(y.cle === CLE_NON_RATTACHES)
    || y.payeDzd - x.payeDzd || y.resteDzd - x.resteDzd || x.nom.localeCompare(y.nom, "fr"));
  return { lignes, nombre: avantages.length, payeDzd: dzd(totalPaye), resteDzd: dzd(totalReste) };
}

export interface TrancheConcentration { professionnels: number; payeDzd: number; part: number | null }

export interface ConcentrationAvantages {
  /** Professionnels de l'annuaire qui ont reçu au moins un avantage (hors non-rattachés). */
  beneficiaires: number;
  top10: TrancheConcentration;
  /** Les 20 % de bénéficiaires les mieux servis (arrondi au supérieur). */
  top20pct: TrancheConcentration;
}

/**
 * LA CONCENTRATION : la part du payé total qui va aux 10 premiers bénéficiaires, et aux 20 % premiers. Les non-rattachés
 * comptent au total (l'argent est sorti) mais pas au classement (ce n'est pas une personne).
 */
export function concentrationDesAvantages(reg: RegistreAvantages): ConcentrationAvantages {
  const classes = reg.lignes.filter((l) => l.cle !== CLE_NON_RATTACHES).sort((x, y) => y.payeDzd - x.payeDzd);
  const total = centimes(reg.payeDzd);
  const tranche = (n: number): TrancheConcentration => {
    const c = classes.slice(0, n).reduce((s, l) => s + centimes(l.payeDzd), 0);
    return { professionnels: Math.min(n, classes.length), payeDzd: dzd(c), part: total > 0 ? c / total : null };
  };
  return { beneficiaires: classes.length, top10: tranche(10), top20pct: tranche(Math.ceil(classes.length * 0.2)) };
}

export interface TotalAvantages { nombre: number; payeDzd: number; resteDzd: number }

export interface FicheAvantages {
  chronologie: Avantage[];
  parAnnee: (TotalAvantages & { annee: number })[];
  parNature: (TotalAvantages & { nature: NatureAvantage; libelle: string })[];
  total: TotalAvantages;
}

function cumuler(avantages: readonly Avantage[]): TotalAvantages {
  let p = 0;
  let r = 0;
  for (const a of avantages) { p += centimes(a.payeDzd ?? 0); r += centimes(resteAPayer(a)); }
  return { nombre: avantages.length, payeDzd: dzd(p), resteDzd: dzd(r) };
}

/** LA FICHE D'UN PROFESSIONNEL : sa chronologie (la plus récente d'abord), ses totaux par année et par nature. */
export function ficheDuProfessionnel(avantages: readonly Avantage[]): FicheAvantages {
  const chronologie = [...avantages].sort((x, y) => y.date.localeCompare(x.date) || x.objet.localeCompare(y.objet, "fr"));
  const annees = [...new Set(chronologie.map((a) => anneeDeLAvantage(a.date)))].sort((x, y) => y - x);
  const natures = NATURES_AVANTAGE.filter((n) => chronologie.some((a) => a.nature === n));
  return {
    chronologie,
    parAnnee: annees.map((annee) => ({ annee, ...cumuler(chronologie.filter((a) => anneeDeLAvantage(a.date) === annee)) })),
    parNature: natures.map((nature) => ({ nature, libelle: LIBELLE_NATURE_AVANTAGE[nature], ...cumuler(chronologie.filter((a) => a.nature === nature)) })),
    total: cumuler(chronologie),
  };
}

/**
 * LES FICHES FUSIONNÉES : une fiche absorbée pointe sa survivante (chaîne suivie, boucle coupée). Ce qui reste rattaché à
 * l'absorbée (prises en charge, remises de matériel — leurs registres ne se réécrivent pas) remonte ainsi à la survivante.
 */
export function resoudreFusions(fusions: readonly { absorbeeId: string; gardeId: string }[]): (doctorId: string) => string {
  const vers = new Map(fusions.map((f) => [f.absorbeeId, f.gardeId]));
  return (id) => {
    let cur = id;
    const vus = new Set<string>([cur]);
    for (let next = vers.get(cur); next && !vus.has(next); next = vers.get(cur)) { vus.add(next); cur = next; }
    return cur;
  };
}

/**
 * LA PART PAYÉE D'UN MONTANT ATTRIBUÉ : la demande a accordé `accorde` et réglé `paye` ; ce qui revient à une personne
 * (`attribue`) est payé dans la même proportion — jamais au-delà de ce qui lui est attribué.
 */
export function partPayee(attribue: number, accorde: number, paye: number): number {
  if (accorde <= 0 || paye <= 0 || attribue <= 0) return 0;
  return dzd(Math.min(centimes(attribue), Math.round(centimes(attribue) * Math.min(1, paye / accorde))));
}

// ───────────────────── LES POSTES D'UNE PRISE EN CHARGE (Direction, 06/12/2026) ─────────────────────

/**
 * LES POSTES QUI NE SONT PAS UN AVANTAGE À UNE PERSONNE : la présence de la société au congrès — stand, symposium, salle,
 * traiteur (« un traiteur est un fournisseur de l'événement, un dîner est une prise en charge »), imprimerie, matériel
 * promotionnel ou du stock — et l'appui versé à l'association organisatrice. Tout autre poste d'une prise en charge
 * (billetterie, hôtellerie, déplacement, dîner, inscription, frais de visa, per diem — saisis « Prestation » ou « Autre » —,
 * consulting…) est un avantage aux professionnels. Une liste d'EXCLUSIONS : une nature nouvelle compte d'office — un avantage
 * à requalifier vaut mieux qu'un avantage absent d'un registre réglementaire.
 */
export const NATURES_POSTE_HORS_AVANTAGE = [
  "STAND", "SYMPOSIUM", "VENUE", "CATERING", "PRINTING", "PROMO_MATERIAL", "STOCK_MATERIAL", "ASSOCIATION_SUPPORT",
] as const satisfies readonly AdProItemKind[];

export function posteEstUnAvantage(kind: string): boolean {
  return !(NATURES_POSTE_HORS_AVANTAGE as readonly string[]).includes(kind);
}

/** La nature d'un poste de prise en charge au registre — lue de sa nature de poste, jamais devinée de son libellé. */
export function natureDuPostePec(kind: string): NatureAvantage {
  return kind === "TICKETING" ? "PEC_BILLET" : kind === "ACCOMMODATION" ? "PEC_HOTEL" : "PEC_AUTRE";
}

/** Le nom d'une part qu'aucune personne ne porte : elle va aux « non rattachés », sur sa demande. */
export const NOM_NON_DESIGNE = "Personne non désignée";

/** Une personne de la LISTE d'une prise en charge (`CareBeneficiary`), telle que le registre la reconnaît. */
export interface PersonneDeLaListe {
  /** Le bénéficiaire. */
  id: string;
  /** Sa fiche d'annuaire ; `null` = un profil libre. */
  doctorId: string | null;
  /** Le nom d'un profil libre, tel qu'il ira aux « non rattachés ». */
  nom: string;
  /** Les noms sous lesquels une fiche la désigne : celui saisi sur la liste, ceux de sa fiche d'annuaire. */
  noms: readonly string[];
  /** Ses Personnes du référentiel : la sienne, celle de son praticien. */
  personneIds: readonly string[];
  /** La décision de la Direction Marketing, personne par personne (`CareBeneficiary.status`). */
  statut: string;
}

/** Une fiche NOMINATIVE d'un poste : un voyageur (billetterie) ou une fiche hôtellerie. */
export interface FicheNominative { id: string; nom: string; prenom: string | null; personneId: string | null }

/** La part d'un poste qui revient à une personne (ou aux non-rattachés). */
export interface PartDePoste {
  /** Unique dans le poste : la fiche d'annuaire, `liste:<bénéficiaire>` (profil libre), `fiche:<clé du nom>`, ou `demande`. */
  cle: string;
  doctorId: string | null;
  nomLibre: string | null;
  engageDzd: number;
  payeDzd: number;
  /** FICHE : une fiche nominative la désigne ; LISTE : part égale des acceptés ; DEMANDE : personne n'est désigné. */
  mode: "FICHE" | "LISTE" | "DEMANDE";
  note: string | null;
}

/** `n` parts égales d'un montant EN CENTIMES ; le reste va à la première : leur somme est le montant, au centime. */
function partsEgalesCentimes(total: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => (i === 0 ? total - base * (n - 1) : base));
}

/** Un montant (DZD) en `n` parts égales au centime, le reste à la première : la somme des parts est le montant exact. */
export function partsEgales(montantDzd: number, n: number): number[] {
  return partsEgalesCentimes(Math.max(0, centimes(montantDzd)), n).map(dzd);
}

/**
 * Le PAYÉ réparti comme l'engagé (centimes) : parts égales, le reste à la première, jamais au-delà de la part engagée de
 * chacun — ce qui déborde passe à la suivante. Le payé ne dépassant pas l'engagé, la somme des parts est le payé exact.
 */
function repartirLePaye(paye: number, plafonds: readonly number[]): number[] {
  const out: number[] = [];
  let report = 0;
  partsEgalesCentimes(paye, plafonds.length).forEach((v, i) => {
    const voulu = v + report;
    const pris = Math.min(voulu, plafonds[i]!);
    out.push(pris);
    report = voulu - pris;
  });
  for (let i = 0; report > 0 && i < out.length; i++) {
    const place = Math.min(report, plafonds[i]! - out[i]!);
    out[i] = out[i]! + place;
    report -= place;
  }
  return out;
}

const acceptee = (b: PersonneDeLaListe) => b.statut === "APPROVED";
const ecartee = (b: PersonneDeLaListe) => b.statut === "REJECTED" || b.statut === "WITHDRAWN";
/** Une personne réelle : sa fiche d'annuaire (deux lignes d'un même praticien n'en font qu'une), sinon sa ligne. */
const identite = (b: PersonneDeLaListe) => b.doctorId ?? `liste:${b.id}`;

/**
 * À QUI REVIENT UN POSTE DE PRISE EN CHARGE (Direction, 06/12/2026 — les prises en charge passent aux postes du sponsoring).
 * Son montant — l'accordé, payé compris, au moins ce qui est réglé ; le payé dans la même proportion — va :
 *   1. aux personnes que ses FICHES NOMINATIVES désignent (voyageurs, fiches hôtellerie), une part égale par fiche. Une fiche
 *      désigne une personne de la LISTE de la demande par sa Personne du référentiel (la sienne ou celle de son praticien),
 *      sinon par son nom — comparé aux seuls noms de la liste, jamais à l'annuaire (deux « Dr Benali » y existent, §118.85) ;
 *      deux personnes de la liste sous ce nom : aucune des deux. Une personne écartée que la fiche nomme reçoit sa part (la
 *      fiche le dit, la note aussi) ; une fiche que personne ne porte garde son nom, aux « non rattachés » ;
 *   2. sinon, à parts égales, aux professionnels de la liste que la Direction Marketing a ACCEPTÉS ;
 *   3. sinon, aux « non rattachés », sur la demande (`NOM_NON_DESIGNE`) — jamais perdu.
 * Les parts égales tombent au centime : le reste va à la première (fiche ou personne, dans l'ordre de la demande).
 * `cleDuNom` : la clé orthographique d'un nom de personne, celle du référentiel — fournie par l'appelant (ce module n'importe
 * aucun autre module : le navigateur le lit).
 */
export function attribuerPostePec(
  poste: { accordeDzd: number; payeDzd: number; fiches: readonly FicheNominative[] },
  liste: readonly PersonneDeLaListe[],
  cleDuNom: (nom: string) => string,
): PartDePoste[] {
  const paye = Math.max(0, centimes(poste.payeDzd));
  const engage = Math.max(paye, centimes(poste.accordeDzd));
  if (engage <= 0) return [];

  // ── 1. LES FICHES NOMINATIVES ──
  const n = poste.fiches.length;
  if (n > 0) {
    const parPersonne = new Map<string, PersonneDeLaListe[]>();
    const parNom = new Map<string, PersonneDeLaListe[]>();
    const ajouter = (m: Map<string, PersonneDeLaListe[]>, k: string, b: PersonneDeLaListe) => { if (k) m.set(k, [...(m.get(k) ?? []), b]); };
    for (const b of liste) {
      for (const id of new Set(b.personneIds)) ajouter(parPersonne, id, b);
      for (const k of new Set(b.noms.map(cleDuNom))) ajouter(parNom, k, b);
    }
    /** La personne désignée si elle est UNE ; l'acceptée d'abord quand un même praticien figure deux fois. */
    const designee = (xs: PersonneDeLaListe[] | undefined): PersonneDeLaListe | "homonymes" | null => {
      if (!xs?.length) return null;
      if (new Set(xs.map(identite)).size > 1) return "homonymes";
      return xs.find(acceptee) ?? xs[0]!;
    };
    const e = partsEgalesCentimes(engage, n);
    const p = repartirLePaye(paye, e);
    const groupes = new Map<string, { part: Pick<PartDePoste, "cle" | "doctorId" | "nomLibre">; e: number; p: number; fiches: number; notes: string[] }>();
    poste.fiches.forEach((f, i) => {
      const nom = nomComplet({ prenom: f.prenom, nom: f.nom.trim() }).trim();
      const cle = cleDuNom(nom);
      const parId = f.personneId ? designee(parPersonne.get(f.personneId)) : null;
      const trouvee = parId && parId !== "homonymes" ? parId : designee(cle ? parNom.get(cle) : undefined);
      let part: Pick<PartDePoste, "cle" | "doctorId" | "nomLibre">;
      let note: string | null = null;
      if (trouvee && trouvee !== "homonymes") {
        part = { cle: identite(trouvee), doctorId: trouvee.doctorId, nomLibre: trouvee.doctorId ? null : trouvee.nom };
        if (ecartee(trouvee)) note = "Personne écartée de la liste par la Direction Marketing — la fiche du poste la nomme";
      } else {
        part = { cle: `fiche:${cle || f.id}`, doctorId: null, nomLibre: nom || NOM_NON_DESIGNE };
        note = trouvee === "homonymes" ? "Plusieurs personnes de la liste portent ce nom : la part reste au nom de la fiche"
          : "Aucune personne de la liste de la demande ne porte ce nom";
      }
      const g = groupes.get(part.cle) ?? groupes.set(part.cle, { part, e: 0, p: 0, fiches: 0, notes: [] }).get(part.cle)!;
      g.e += e[i]!;
      g.p += p[i]!;
      g.fiches += 1;
      if (note && !g.notes.includes(note)) g.notes.push(note);
    });
    // Une part nulle (un poste de quelques centimes entre plus de personnes) n'est l'avantage de personne.
    return [...groupes.values()].filter((g) => g.e > 0).map((g) => {
      const s = g.fiches > 1 ? "s" : "";
      const notes = [...(n > 1 ? [`Part égale : ${g.fiches} fiche${s} nominative${s} sur ${n}`] : []), ...g.notes];
      return { ...g.part, engageDzd: dzd(g.e), payeDzd: dzd(g.p), mode: "FICHE" as const, note: notes.length ? notes.join(" · ") : null };
    });
  }

  // ── 2. LA LISTE ACCEPTÉE (un praticien inscrit deux fois n'a qu'une part) ──
  const acceptes: PersonneDeLaListe[] = [];
  for (const b of liste) if (acceptee(b) && !acceptes.some((a) => identite(a) === identite(b))) acceptes.push(b);
  if (acceptes.length > 0) {
    const e = partsEgalesCentimes(engage, acceptes.length);
    const p = repartirLePaye(paye, e);
    const note = acceptes.length > 1
      ? `Part égale : poste sans fiche nominative, réparti entre les ${acceptes.length} professionnels acceptés`
      : "Poste sans fiche nominative : au seul professionnel accepté";
    return acceptes.flatMap((b, i) => (e[i]! > 0 ? [{
      cle: identite(b), doctorId: b.doctorId, nomLibre: b.doctorId ? null : b.nom, engageDzd: dzd(e[i]!), payeDzd: dzd(p[i]!), mode: "LISTE" as const, note,
    }] : []));
  }

  // ── 3. PERSONNE N'EST DÉSIGNÉ : les non-rattachés, sur la demande ──
  return [{
    cle: "demande", doctorId: null, nomLibre: NOM_NON_DESIGNE, engageDzd: dzd(engage), payeDzd: dzd(paye), mode: "DEMANDE",
    note: "Ni fiche nominative ni professionnel accepté sur la liste : à rattacher sur la demande",
  }];
}

/** La valeur d'un filtre « toutes les années ». */
export const TOUTES_ANNEES = "toutes";

/**
 * LES FILTRES DE L'ADRESSE (`?annee=2026&societe=…&nature=…&specialite=…&wilaya=…`). Sans année, celle en cours : le
 * registre se lit « par année » ; `toutes` les cumule. Une valeur illisible est ignorée, jamais devinée.
 */
export function lireFiltresAvantages(p: (cle: string) => string | null, anneeCourante: number): FiltresAvantages {
  const brut = p("annee");
  const annee = brut === TOUTES_ANNEES ? null : brut && /^\d{4}$/.test(brut) ? Number(brut) : anneeCourante;
  const nature = p("nature");
  return {
    annee,
    societeId: p("societe") || null,
    nature: estNatureAvantage(nature) ? nature : null,
    specialite: p("specialite") || null,
    wilaya: p("wilaya") || null,
  };
}

/** L'adresse du registre pour ces filtres (et, s'il y en a un, la fiche ouverte). */
export function adresseRegistre(chemin: string, f: FiltresAvantages, pro?: string | null): string {
  const q = new URLSearchParams();
  q.set("annee", f.annee == null ? TOUTES_ANNEES : String(f.annee));
  if (f.societeId) q.set("societe", f.societeId);
  if (f.nature) q.set("nature", f.nature);
  if (f.specialite) q.set("specialite", f.specialite);
  if (f.wilaya) q.set("wilaya", f.wilaya);
  if (pro) q.set("pro", pro);
  return `${chemin}?${q.toString()}`;
}
