import type { CareServiceKind } from "@prisma/client";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA PIÈCE LUE PAR L'IA, RÉPARTIE SUR LES CASES CHOISIES (recette du 20/12/2026, PN9) — pure, navigateur compris.
 *
 * « Joindre une pièce » sur quatre cases (deux billets, deux hôtels) obligeait à recopier quatre montants du devis
 * d'El Bahia Voyages. L'IA lit la pièce ; cette règle dit QUELLE ligne va dans QUELLE case :
 *
 *   • PAR LE NOM DU PROFESSIONNEL ET PAR LA NATURE de la ligne (billet, hôtel, inscription, repas, visa, déplacement,
 *     activité) — JAMAIS par l'ordre : la 1re ligne du devis n'est pas la 1re case cochée.
 *   • Un nom se reconnaît mot à mot, sans accents ni casse, titres retirés (« Dr », « Pr »…) : « Dr Amina KACI-TEST »
 *     nomme Amina KACI. Lu en partie, seulement par un mot distinctif (« Ben », « Aït » ou « Ali » ne suffisent pas) — et dit. Une ligne qui ne nomme personne ne va qu'à une case « Pour le groupe » de sa nature.
 *   • Une ligne d'hôtel qui cite le petit-déjeuner reste une ligne d'hôtel (les repas compris s'y cochent).
 *   • AMBIGU, ON NE DEVINE PAS : deux professionnels nommés à égalité, deux cases possibles pour une même ligne (deux
 *     activités du même médecin), une nature non reconnue, un montant illisible — la case reste VIDE et la raison est
 *     dite ; la ligne non attribuée aussi.
 *   • Deux lignes pour la même case (l'aller, puis le retour) s'additionnent, et c'est dit.
 *   • Le total réparti se compare au total IMPRIMÉ : s'ils ne tombent pas juste, l'écran avertit (`ecartAuTotal`).
 *
 * La personne voit chaque montant proposé et le corrige avant de joindre ; le serveur garde son dernier mot (« Le montant
 * de la pièce est nul… »).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Une ligne lue sur la pièce : sa désignation imprimée, son montant (HT tel qu'imprimé, ou quantité × prix). */
export interface LigneLuePec {
  designation: string;
  montant: number | null;
}

/** Une case choisie, telle que la règle la lit. `personne` : son professionnel — `null` pour la ligne « Pour le groupe ». */
export interface CaseARepartir {
  id: string;
  personne: string | null;
  kind: CareServiceKind;
}

export interface RepartitionLecture {
  /** Le montant proposé à chaque case — `null` : la case reste à saisir (sa raison est dans `raisons`). */
  montants: Record<string, number | null>;
  /** Ce qui est dit sous la case : pourquoi elle est vide, ou que deux lignes s'y additionnent. */
  raisons: Record<string, string>;
  /** Les lignes lues qui ne sont allées dans aucune case, avec leur raison. */
  nonAttribuees: { designation: string; montant: number | null; raison: string }[];
  /** La somme des montants proposés. */
  totalReparti: number;
  /** L'avertissement quand le total réparti ne fait pas le total imprimé (`null` : juste, ou rien d'imprimé). */
  ecart: string | null;
}

/** Plier un texte : minuscules, sans accents, des mots. */
const plier = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const motsDe = (s: string): string[] => plier(s).split(/[^a-z0-9]+/).filter(Boolean);

const TITRES = new Set(["dr", "pr", "docteur", "professeur", "prof", "mme", "mlle", "madame", "mademoiselle", "monsieur", "mr", "m"]);
const motsDuNom = (nom: string): string[] => [...new Set(motsDe(nom).filter((m) => m.length >= 2 && !TITRES.has(m)))];

/** Les mots qui disent la nature d'une ligne — sur le texte plié. */
const NATURES: { kind: CareServiceKind; re: RegExp }[] = [
  { kind: "TICKET", re: /\b(billets?|avion|vols?|aerien(ne)?s?|train|a\/r|aller[- ]retour|e-?tickets?|tickets?)\b/ },
  { kind: "HOTEL", re: /\b(hotels?|nuits?|nuitees?|chambres?|hebergements?|single|double|sejours?)\b/ },
  { kind: "CATERING", re: /\b(repas|dejeuners?|diners?|restauration|gala|buffet|pauses?[- ]cafe|cocktails?)\b/ },
  { kind: "REGISTRATION", re: /\b(inscriptions?|droits? d'inscription|registration|frais de participation)\b/ },
  { kind: "VISA_FEE", re: /\b(visas?|consulat|vfs)\b/ },
  { kind: "TRANSPORT", re: /\b(transferts?|taxis?|navettes?|location de vehicule|transport|vtc)\b/ },
  { kind: "ACTIVITY", re: /\b(ateliers?|visites?|soirees?|activites?|excursions?)\b/ },
  { kind: "OTHER", re: /\b(per ?diem|assurances?|posters?)\b/ },
];

/** Les natures d'une ligne. L'hôtel l'emporte sur le repas : « single, petit-déjeuner » est une nuitée, repas compris. */
export function naturesDeLaLigne(designation: string): Set<CareServiceKind> {
  const t = plier(designation);
  const out = new Set<CareServiceKind>();
  for (const n of NATURES) if (n.re.test(t)) out.add(n.kind);
  if (out.has("HOTEL")) out.delete("CATERING");
  return out;
}

/** Les natures que la case accepte : les « autres postes » rangent aussi le matériel promotionnel. */
const naturesDeLaCase = (kind: CareServiceKind): CareServiceKind[] => (kind === "PROMO_MATERIAL" ? ["PROMO_MATERIAL", "OTHER"] : [kind]);

type Personne = { nom: string; mots: string[] };

/**
 * LES MOTS QUI NE NOMMENT PERSONNE À EUX SEULS (recette du 20/12/2026) — particules et préfixes de noms (« Ben », « Aït »,
 * « Ould », « El »…) : « hôtel Ben Aknoun » est un lieu, pas Mohamed BEN SALAH. Un nom lu EN PARTIE ne se reconnaît que par
 * un mot de 4 lettres au moins qui n'en est pas un — et la case le dit (« nom lu en partie »).
 */
const PARTICULES = new Set(["ben", "bin", "ibn", "bent", "bint", "ait", "ath", "ou", "ould", "el", "al", "bou", "abd", "abdel", "abou", "sidi", "lalla", "de", "du", "des", "la", "le"]);
const motDistinctif = (m: string): boolean => m.length >= 4 && !PARTICULES.has(m);

/**
 * Le professionnel qu'une ligne nomme, parmi ceux des cases choisies : tous les mots de son nom présents. Plusieurs à
 * égalité (même nombre de mots) : ambigu. Aucun complet : le seul dont le plus de mots DISTINCTIFS (4 lettres au moins, hors
 * particules) y sont — et c'est dit (`partiel`).
 */
function personneNommee(designation: string, personnes: readonly Personne[]): { nom: string; partiel?: string[] } | { ambigu: string[] } | null {
  const mots = new Set(motsDe(designation));
  const complets = personnes.filter((p) => p.mots.length > 0 && p.mots.every((m) => mots.has(m)));
  if (complets.length > 0) {
    const max = Math.max(...complets.map((p) => p.mots.length));
    const meilleurs = complets.filter((p) => p.mots.length === max);
    return meilleurs.length === 1 ? { nom: meilleurs[0]!.nom } : { ambigu: meilleurs.map((p) => p.nom) };
  }
  const scores = personnes.map((p) => ({ p, lus: p.mots.filter((m) => motDistinctif(m) && mots.has(m)) })).filter((x) => x.lus.length > 0);
  if (scores.length === 0) return null;
  const max = Math.max(...scores.map((x) => x.lus.length));
  const meilleurs = scores.filter((x) => x.lus.length === max);
  return meilleurs.length === 1 ? { nom: meilleurs[0]!.p.nom, partiel: meilleurs[0]!.lus } : { ambigu: meilleurs.map((x) => x.p.nom) };
}

const LIBELLE_NATURE: Record<CareServiceKind, string> = {
  TICKET: "billet", HOTEL: "hôtel", CATERING: "repas", REGISTRATION: "inscription", VISA_FEE: "visa", TRANSPORT: "déplacement",
  ACTIVITY: "activité", OTHER: "autre poste", PROMO_MATERIAL: "matériel promotionnel",
};

const arrondi = (n: number): number => Math.round(n * 100) / 100;
const lisible = (n: number): string => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} DZD`;

/** L'écart entre ce qui est saisi (ou réparti) et le total imprimé — à un dinar près ; `null` sans total imprimé. */
export function ecartAuTotal(saisi: number, imprime: number | null): string | null {
  if (imprime == null || !Number.isFinite(imprime)) return null;
  if (Math.abs(arrondi(saisi) - arrondi(imprime)) < 1) return null;
  return `Les montants des cases font ${lisible(arrondi(saisi))}, la pièce imprime ${lisible(arrondi(imprime))} : vérifiez chaque case contre le papier.`;
}

/** RÉPARTIR LES LIGNES LUES SUR LES CASES CHOISIES — par nom et nature, jamais par l'ordre. */
export function repartirLecture(lignes: readonly LigneLuePec[], cases: readonly CaseARepartir[], totalImprime: number | null = null): RepartitionLecture {
  const personnes: Personne[] = [...new Set(cases.map((c) => c.personne).filter((p): p is string => Boolean(p && p.trim())))]
    .map((nom) => ({ nom, mots: motsDuNom(nom) }));
  const sommes = new Map<string, { montant: number; lignes: number }>();
  const illisibles = new Set<string>();
  const ambigues = new Map<string, string>();
  const partiels = new Map<string, string[]>();
  const nonAttribuees: RepartitionLecture["nonAttribuees"] = [];

  for (const l of lignes) {
    const designation = l.designation.trim();
    if (!designation) continue;
    const natures = naturesDeLaLigne(designation);
    const nommee = personneNommee(designation, personnes);
    if (nommee && "ambigu" in nommee) {
      nonAttribuees.push({ designation, montant: l.montant, raison: `elle nomme à égalité ${nommee.ambigu.join(" et ")}` });
      continue;
    }
    if (natures.size === 0) {
      nonAttribuees.push({ designation, montant: l.montant, raison: "sa nature (billet, hôtel, inscription…) n'a pas été reconnue" });
      continue;
    }
    const candidates = cases.filter((c) => (nommee ? c.personne === nommee.nom : c.personne === null)
      && naturesDeLaCase(c.kind).some((k) => natures.has(k)));
    if (candidates.length === 0) {
      nonAttribuees.push({
        designation, montant: l.montant,
        raison: nommee
          ? `aucune case ${[...natures].map((k) => LIBELLE_NATURE[k]).join(" ou ")} de ${nommee.nom} n'est choisie`
          : "elle ne nomme aucun des professionnels choisis",
      });
      continue;
    }
    if (candidates.length > 1) {
      for (const c of candidates) ambigues.set(c.id, "plusieurs cases possibles pour la même ligne lue — saisissez son montant");
      nonAttribuees.push({ designation, montant: l.montant, raison: `${candidates.length} cases choisies lui correspondent` });
      continue;
    }
    const c = candidates[0]!;
    if (l.montant == null || !Number.isFinite(l.montant) || l.montant < 0) {
      illisibles.add(c.id);
      nonAttribuees.push({ designation, montant: null, raison: "son montant n'a pas pu être lu" });
      continue;
    }
    if (nommee && nommee.partiel) partiels.set(c.id, [...new Set([...(partiels.get(c.id) ?? []), ...nommee.partiel])]);
    const s = sommes.get(c.id) ?? { montant: 0, lignes: 0 };
    sommes.set(c.id, { montant: arrondi(s.montant + l.montant), lignes: s.lignes + 1 });
  }

  const montants: Record<string, number | null> = {};
  const raisons: Record<string, string> = {};
  for (const c of cases) {
    const amb = ambigues.get(c.id);
    const s = sommes.get(c.id);
    if (amb) { montants[c.id] = null; raisons[c.id] = amb; continue; }
    if (illisibles.has(c.id)) { montants[c.id] = null; raisons[c.id] = "montant illisible sur la pièce — saisissez-le"; continue; }
    if (!s) { montants[c.id] = null; raisons[c.id] = "aucune ligne lue ne la nomme — saisissez son montant, ou laissez vide"; continue; }
    montants[c.id] = s.montant;
    const dits = [
      s.lignes > 1 ? `${s.lignes} lignes lues additionnées` : null,
      partiels.has(c.id) ? `nom lu en partie (« ${partiels.get(c.id)!.join(" ")} ») — vérifiez que la ligne est bien la sienne` : null,
    ].filter(Boolean);
    if (dits.length) raisons[c.id] = dits.join(" ; ");
  }
  const totalReparti = arrondi(Object.values(montants).reduce<number>((t, m) => t + (m ?? 0), 0));
  return { montants, raisons, nonAttribuees, totalReparti, ecart: ecartAuTotal(totalReparti, totalImprime) };
}
