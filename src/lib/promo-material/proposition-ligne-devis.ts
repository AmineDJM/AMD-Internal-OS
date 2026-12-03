/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * PROPOSER L'ACTION ET L'ARTICLE D'UNE LIGNE DE DEVIS LUE (Direction, 07/10 — « Luna doit être plus smart »).
 *
 * Une ligne lue sur le scan arrive avec sa désignation, sa quantité, son unité. L'assistante devait
 * ensuite choisir, ligne à ligne, l'ACTION (conception, impression…) et l'ARTICLE DEMANDÉ qu'elle chiffre.
 * Ce module PROPOSE les deux, par règles simples — une proposition reste modifiable à l'écran :
 *
 *   • l'ACTION : d'abord le verbe imprimé (« Impression de… », « Conception… », « Livraison »), le
 *     premier qui apparaît ; sans verbe, ce que l'article rapproché DEMANDE l'emporte sur la nature de
 *     l'objet (« Sac kraft brandé » chiffre la FABRICATION demandée, pas un « achat » de sac) ; sinon la
 *     nature de l'objet (dépliant → impression, présentoir → fabrication, stylo → achat) ; sinon rien ;
 *   • l'ARTICLE : la référence catalogue citée, puis les mots partagés avec le nom de l'article (et ce
 *     qu'il promeut), puis ses précisions (commentaire, description d'un article hors catalogue), une
 *     quantité égale à la quantité demandée, l'action imprimée qu'UN SEUL article demande, la même
 *     nature d'objet ; un seul article demandé sur le dossier rattache toute ligne. Un ex æquo ne
 *     choisit pas : la ligne reste « en plus ».
 *
 * Module PUR, sans import de valeur : l'éditeur (composant client) le lit.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import type { PromoAction } from "@/lib/promo-material/actions-fournisseur";
import type { ArticleDemandeLu } from "@/lib/promo-material/achats";

export type ArticlePourRapprochement = Pick<ArticleDemandeLu, "id" | "reference" | "nom" | "quantite" | "actions"> & {
  produits?: { nom: string }[];
  promus?: string[];
  /** « A4 recto-verso, quadri, papier couché 135 g » — ce que la ligne de devis répète souvent mot pour mot. */
  commentaire?: string | null;
  /** La description d'un article saisi hors catalogue (« Sac kraft poignées torsadées, 32x25x11 cm »). */
  horsCatalogue?: { description: string | null };
};

export interface LignePourProposition {
  designation: string;
  quantite: number | null;
  unite?: string | null;
}

export interface PropositionLigne {
  action: PromoAction | null;
  /** L'identifiant de l'article demandé ; `null` : « en plus (non demandé) ». */
  articleId: string | null;
}

/** Minuscules, sans accents, ponctuation en espaces. */
export function normaliser(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Les VERBES de prestation — le premier imprimé l'emporte (« Conception et impression » → conception). */
const VERBES: readonly [PromoAction, RegExp][] = [
  ["CONCEPTION", /\b(conception|concevoir|creation|creations|maquettes?|design|graphisme|graphique|infographie|mise en page|bat|declinaisons?|adaptation|redaction|illustrations?|retouches?)\b/],
  ["IMPRESSION", /\b(impressions?|imprime|imprimes|imprimer|tirages?|reimpression|offset|quadri|quadrichromie|serigraphie|reproduction)\b/],
  ["FABRICATION", /\b(fabrication|fabrique|confection|menuiserie|decoupe)\b/],
  ["LIVRAISON", /\b(livraison|livraisons|transport|expedition|acheminement|frais de port|port)\b/],
  ["INSTALLATION", /\b(installation|montage|pose|demontage|mise en place|amenagement)\b/],
  ["LOCATION", /\b(location|loue|louer|locations)\b/],
  ["ACHAT", /\b(achat|fourniture|acquisition)\b/],
];

/** La NATURE de l'objet, quand aucun verbe n'est imprimé. */
const OBJETS: readonly [PromoAction, RegExp][] = [
  ["IMPRESSION", /\b(depliants?|flyers?|brochures?|affiches?|fiches?|cartes? de visite|cartes?|catalogues?|plaquettes?|leaflets?|autocollants?|stickers?|etiquettes?|baches?|calendriers?|blocs? notes?|ordonnanciers?|posters?|enveloppes?|chemises?|papier|couche|recto|verso|\d+ ?g|a[3456]|banderoles?|invitations?)\b/],
  ["FABRICATION", /\b(presentoirs?|plv|stands?|displays?|totems?|comptoirs?|kakemonos?|roll ?ups?|x ?banners?|caissons?|panneaux?|vitrines?|enseignes?|cubes?|structures?)\b/],
  ["ACHAT", /\b(stylos?|mugs?|tasses?|cles? usb|sacs?|sacoches?|casquettes?|t ?shirts?|polos?|porte ?cles?|parapluies?|tapis de souris|power ?banks?|gourdes?|goodies|agendas?|blouses?|trousses?|cartables?|montres?|horloges?)\b/],
];

/**
 * Les actions qui produisent l'OBJET lui-même — celles qu'une désignation sans verbe (« Sac kraft, poignées
 * torsadées ») décrit. Conception, livraison, installation sont des prestations : un objet nommé ne les dit pas.
 */
const ACTIONS_D_OBJET: ReadonlySet<PromoAction> = new Set<PromoAction>(["IMPRESSION", "FABRICATION", "ACHAT", "LOCATION"]);

type Trouvee = { action: PromoAction; index: number };

const premierePosition = (texte: string, motifs: readonly [PromoAction, RegExp][]): Trouvee | null => {
  let meilleure: Trouvee | null = null;
  for (const [action, re] of motifs) {
    const m = re.exec(texte);
    if (m && (meilleure === null || m.index < meilleure.index)) meilleure = { action, index: m.index };
  }
  return meilleure;
};

/** L'action que la désignation dit — verbe imprimé d'abord, nature de l'objet ensuite ; `null` si rien ne la dit. */
export function devinerAction(designation: string): PromoAction | null {
  const t = normaliser(designation);
  if (!t) return null;
  return premierePosition(t, VERBES)?.action ?? premierePosition(t, OBJETS)?.action ?? null;
}

/** Des mots qui ne disent rien d'un article. */
const VIDES = new Set([
  "les", "des", "une", "pour", "avec", "sans", "sur", "par", "aux", "dans", "format", "type", "modele", "produit", "produits",
  "unite", "unites", "piece", "pieces", "lot", "ref", "reference", "selon", "compris", "inclus", "couleur", "couleurs", "face", "faces",
  "societe", "general", "gamme", "autre", "laboratoire", "adventum", "pharma",
]);

/** Le radical grossier d'un mot : pluriel retiré. */
const radical = (m: string): string => (m.length > 3 ? m.replace(/[sx]$/, "") : m);

/** Les mots qui disent l'objet. Un FORMAT (« A4 ») compte malgré ses deux lettres : c'est souvent tout ce que la ligne répète. */
function mots(s: string): Set<string> {
  return new Set(normaliser(s).split(" ").filter((m) => (m.length >= 3 || /^a\d$/.test(m)) && !VIDES.has(m) && !/^\d+$/.test(m)).map(radical));
}

/** Un verbe de prestation (« impression ») n'est pas une précision de l'objet : il ne rapproche pas une ligne d'un article. */
const estVerbe = (m: string): boolean => VERBES.some(([, re]) => re.test(m));

const memeQuantite = (a: number | null, b: number | null): boolean => a !== null && b !== null && Math.abs(a - b) < 0.0005;

/** La nature de l'article demandé : par son nom, sinon par sa description d'article hors catalogue. */
const natureDeLArticle = (a: ArticlePourRapprochement): PromoAction | null =>
  premierePosition(normaliser(a.nom), OBJETS)?.action ?? premierePosition(normaliser(a.horsCatalogue?.description ?? ""), OBJETS)?.action ?? null;

/**
 * L'ARTICLE DEMANDÉ que la ligne chiffre, s'il se reconnaît — `null` sinon (« en plus »). Un ex æquo
 * entre deux articles ne tranche pas.
 *
 * RECETTE 01/12/2026 (MP-2026-013) : « Conception graphique brochure A4 (maquette + BAT) », chiffrée 1 forfait
 * pour une « Fiche conseils » de 5 000 pièces, ne partageait ni mot du nom ni quantité : elle tombait « en plus »
 * sur les trois devis. Or seule la fiche demandait une CONCEPTION, et son commentaire disait « A4 » : l'action
 * imprimée qu'un seul article demande, et les précisions de l'article, rapprochent désormais la ligne.
 */
export function rapprocherArticle(ligne: LignePourProposition, articles: readonly ArticlePourRapprochement[], action: PromoAction | null = null): string | null {
  if (articles.length === 0) return null;
  if (articles.length === 1) return articles[0].id;
  const designation = normaliser(ligne.designation);
  const motsLigne = mots(ligne.designation);
  const verbe = premierePosition(designation, VERBES)?.action ?? null;
  const nature = premierePosition(designation, OBJETS)?.action ?? null;
  const demandantLeVerbe = verbe ? articles.filter((a) => a.actions.includes(verbe)) : [];
  const scores = articles.map((a) => {
    let score = 0;
    const ref = normaliser(a.reference);
    if (ref && designation.includes(ref)) score += 10;
    const motsNom = mots([a.nom, ...(a.promus ?? []), ...(a.produits ?? []).map((p) => p.nom)].join(" "));
    const precisions = mots([a.horsCatalogue?.description ?? "", a.commentaire ?? ""].join(" "));
    for (const m of motsLigne) {
      if (motsNom.has(m)) score += 2;
      else if (precisions.has(m) && !estVerbe(m)) score += 1;
    }
    if (memeQuantite(ligne.quantite, a.quantite)) score += 1.5;
    const natureArticle = natureDeLArticle(a);
    // La même nature d'objet départage (une brochure va à la fiche, pas au sac) ; elle ne suffit pas, seule, à rapprocher.
    if (nature && natureArticle === nature) score += 0.5;
    // L'action IMPRIMÉE qu'UN SEUL article demande le désigne — sauf si la ligne nomme un objet d'une autre nature. Elle ne
    // compte pas deux fois : un mot du nom d'un autre article (« Conception affiche A3 » → l'affiche demandée) pèse plus.
    const autreNature = nature !== null && natureArticle !== null && natureArticle !== nature;
    if (demandantLeVerbe.length === 1 && demandantLeVerbe[0] === a && !autreNature) score += 1.5;
    else if (score > 0 && action && a.actions.includes(action)) score += 0.5;
    return { id: a.id, score };
  }).sort((x, y) => y.score - x.score);
  const [premier, second] = scores;
  if (premier.score < 1.5) return null;
  if (second && second.score === premier.score) return null;
  return premier.id;
}

/**
 * L'ACTION RETENUE pour une ligne, une fois son article rapproché.
 *
 * RECETTE 01/12/2026 (MP-2026-013) : « Sac kraft brandé Adventum, poignées torsadées » ne porte aucun verbe ; la
 * nature de l'objet (un sac → achat) l'emportait sur ce que l'article demandait (une FABRICATION, sac sur mesure).
 * Quand la ligne nomme le MÊME objet que l'article (un mot de son nom, et la même nature : un sac pour des sacs), c'est
 * l'article qui dit comment l'obtenir : la seule façon qu'il demande (fabrication, impression, achat, location). Un autre
 * objet — des stylos rattachés parce que le dossier n'a qu'un article — garde sa nature.
 */
function actionRetenue(designation: string, verbe: Trouvee | null, nature: Trouvee | null, article: ArticlePourRapprochement | undefined): PromoAction | null {
  const demandees = article?.actions ?? [];
  const objets = demandees.filter((a) => ACTIONS_D_OBJET.has(a));
  const objetDemande = objets.length === 1 ? objets[0] : null;
  const nomArticle = article ? mots(article.nom) : new Set<string>();
  const memeObjet = nature !== null && article !== undefined && natureDeLArticle(article) === nature.action
    && [...mots(designation)].some((m) => nomArticle.has(m));
  if (verbe) {
    // « Sac kraft, impression du logo 2 couleurs » : l'objet nommé AVANT le verbe, qui dit son marquage — pas
    // l'impression d'un support. L'article qui demande une autre façon d'obtenir cet objet l'emporte.
    if (nature && memeObjet && nature.index < verbe.index && ACTIONS_D_OBJET.has(verbe.action) && !demandees.includes(verbe.action) && objetDemande) return objetDemande;
    return verbe.action;
  }
  // Rien d'imprimé ne dit l'action : celle que l'article rapproché demande, si elle est UNIQUE.
  if (!nature) return demandees.length === 1 ? demandees[0] : null;
  if (memeObjet && !demandees.includes(nature.action) && objetDemande) return objetDemande;
  return nature.action;
}

/** ACTION ET ARTICLE PROPOSÉS pour une ligne lue. */
export function proposerLigne(ligne: LignePourProposition, articles: readonly ArticlePourRapprochement[]): PropositionLigne {
  const t = normaliser(ligne.designation);
  const verbe = t ? premierePosition(t, VERBES) : null;
  const nature = t ? premierePosition(t, OBJETS) : null;
  const articleId = rapprocherArticle(ligne, articles, verbe?.action ?? nature?.action ?? null);
  const article = articleId ? articles.find((a) => a.id === articleId) : undefined;
  return { action: actionRetenue(ligne.designation, verbe, nature, article), articleId };
}
