/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « RC … · NIF … · NIS … · AI … » SUR UNE MÊME LIGNE — CHAQUE IDENTIFIANT À SA PLACE (recette 01/12/2026).
 *
 * Le devis d'El Djazair Print imprimait sous sa raison sociale « RC 16/00-TEST-4471 · NIF 0016TEST44710 ». La valeur
 * d'une étiquette courait jusqu'au bout de la ligne : le RC lu était « 16/00-TEST-4471 · NIF 0016TEST44710 », le NIF
 * restait vide — et le bon de commande 062/DG/2026, prérempli depuis le devis retenu, l'imprimait tel quel. Les fiches
 * de l'annuaire créées depuis ces devis gardent la même valeur.
 *
 * La règle : la valeur d'un identifiant s'arrête à la mention suivante — un séparateur d'en-tête (« · », « • », « | »,
 * « ; ») ou l'étiquette d'un autre identifiant ou d'une coordonnée (NIF, NIS, RC, AI, RIB, Tél, Fax, E-mail…). Ce qui
 * suit se relit pour SON champ. Rien n'est deviné : une valeur que son champ ne reconnaît pas (un NIF qui n'a pas ses
 * 15 à 20 chiffres) n'est pas reprise.
 *
 * Module PUR, sans import, au SOCLE des annuaires : les identifiants sont ceux d'une fiche de tiers (RC, NIF, NIS, AI,
 * RIB), et leurs lecteurs n'ont pas le droit de s'importer — la lecture du papier (`pieces-lues/emetteur*`), la copie
 * d'une fiche ou d'une identité lue vers un bon de commande (Ad & Pro, matériel promotionnel, secrétariat, Luna).
 * Écrite chez l'un d'eux, elle aurait des copies chez les autres.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type ChampIdentifiant = "rc" | "nif" | "nis" | "ai" | "rib";

/** Le texte plié — minuscules sans accents — À LA MÊME LONGUEUR que le texte (NFC) : les positions se reportent. */
const plie = (s: string): string => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Une forme courte (« rc », « ai ») en minuscules est un mot du texte, pas une étiquette : seule « RC » / « R.C » en est une. */
const formeCourteEnMinuscules = (brut: string): boolean => {
  const lettres = brut.replace(/[^A-Za-z]/g, "");
  return lettres.length === 2 && lettres !== lettres.toUpperCase();
};

/** Les étiquettes reconnues au milieu d'une ligne (sur le texte plié). `champ` nul : une coordonnée, qui ne fait que clore. */
const ETIQUETTES: { champ: ChampIdentifiant | null; re: RegExp; court: boolean }[] = [
  { champ: "nif", re: /(?<![a-z0-9])(?:n\.?\s?i\.?\s?f\.?|(?:numero\s+d'\s?)?identifi\w*\s+fiscal\w*)(?![a-z0-9])/g, court: false },
  { champ: "nis", re: /(?<![a-z0-9])(?:n\.?\s?i\.?\s?s\.?|(?:numero\s+d'\s?)?identifi\w*\s+statisti\w*)(?![a-z0-9])/g, court: false },
  { champ: "rc", re: /(?<![a-z0-9])(?:r\.?\s?c\.?|registre\s+(?:du\s+|de\s+)?commerce)(?![a-z0-9])/g, court: true },
  { champ: "ai", re: /(?<![a-z0-9])(?:a\.?\s?i\.?|art(?:icle)?\.?\s*(?:d'\s?)?imp(?:osition)?\.?)(?![a-z0-9])/g, court: true },
  { champ: "rib", re: /(?<![a-z0-9])(?:r\.?\s?i\.?\s?[bp]\.?)(?![a-z0-9])/g, court: false },
  { champ: null, re: /(?<![a-z0-9])(?:tel(?:ephone)?|fax|e-?mail|mob(?:ile)?|gsm|capital|site\s+web)(?![a-z0-9])/g, court: false },
];

interface Marque { champ: ChampIdentifiant | null; debut: number; fin: number }

/** Les étiquettes d'un texte, dans l'ordre — la première définition l'emporte quand deux se chevauchent. */
function marquesDe(texte: string): Marque[] {
  const p = plie(texte);
  const marques: Marque[] = [];
  for (const def of ETIQUETTES) {
    for (const m of p.matchAll(def.re)) {
      const debut = m.index ?? 0;
      const fin = debut + m[0].length;
      if (def.court && formeCourteEnMinuscules(texte.slice(debut, fin))) continue;
      if (marques.some((x) => debut < x.fin && x.debut < fin)) continue;
      marques.push({ champ: def.champ, debut, fin });
    }
  }
  return marques.sort((a, b) => a.debut - b.debut);
}

/** Un séparateur d'en-tête — ou une adresse e-mail, un site : jamais une partie d'un identifiant. */
const RE_SEPARATEUR = /[·•|;]|\S+@\S|(?<![A-Za-z0-9])(?:www\.|https?:)/i;
/** Ce qui traîne en fin de valeur une fois la mention suivante coupée : ponctuation, tiret, « N° » de l'étiquette suivante. */
const RE_TRAINE = /(?:[\s,:;·•|–—-]|(?<![A-Za-z0-9])n\s*[°º]|(?<![A-Za-z0-9])no\.?)+$/i;

/**
 * LA VALEUR D'UN IDENTIFIANT, ARRÊTÉE À LA MENTION SUIVANTE — `valeur` : ce qui lui appartient ; `suite` : la suite de la
 * ligne à partir de la mention suivante (étiquette comprise), vide s'il n'y en a pas. `separateursSeuls` : ne coupe qu'aux
 * séparateurs — un téléphone imprimé « Tél/Fax : 021 … » garde son numéro derrière l'étiquette « Fax ».
 */
export function decouperValeur(texte: string, o: { separateursSeuls?: boolean } = {}): { valeur: string; suite: string } {
  const t = texte.normalize("NFC");
  const sep = RE_SEPARATEUR.exec(t);
  const etiquette = o.separateursSeuls ? undefined : marquesDe(t).find((m) => m.debut > 0 && /\S/.test(t.slice(0, m.debut)));
  const coupe = Math.min(sep?.index ?? t.length, etiquette?.debut ?? t.length);
  const suite = t.slice(coupe).replace(/^[\s·•|;,]+/, "");
  return { valeur: t.slice(0, coupe).replace(RE_TRAINE, "").trim(), suite };
}

/** Les identifiants imprimés dans un texte (« RC … · NIF … · NIS … »), tels qu'imprimés — le premier de chaque champ. */
export function identifiantsDuTexte(texte: string): Partial<Record<ChampIdentifiant, string>> {
  const t = texte.normalize("NFC");
  const out: Partial<Record<ChampIdentifiant, string>> = {};
  for (const m of marquesDe(t)) {
    if (!m.champ || out[m.champ] !== undefined) continue;
    const v = decouperValeur(t.slice(m.fin).replace(/^\s*(?:n\s*[°º]|no\.?(?![A-Za-z0-9]))?\s*[:.=-]?\s*/i, "")).valeur;
    if (v) out[m.champ] = v;
  }
  return out;
}

const chiffres = (s: string): string => s.replace(/\D/g, "");
/** Ce que chaque champ reconnaît pour sien — les règles de la lecture (`normaliserNif`, `normaliserRc`, NIS et AI lus). */
const RECONNU: Record<ChampIdentifiant, (v: string) => boolean> = {
  nif: (v) => !/[^\d\s.-]/.test(v) && chiffres(v).length >= 15 && chiffres(v).length <= 20,
  nis: (v) => !/[^\d\s.-]/.test(v) && chiffres(v).length >= 8,
  ai: (v) => !/[^\d\s.-]/.test(v) && chiffres(v).length >= 8,
  rib: (v) => !/[^\d\s.-]/.test(v) && chiffres(v).length >= 20,
  rc: (v) => chiffres(v).length >= 5,
};

export type IdentifiantsTiers = { [K in ChampIdentifiant]?: string | null };

/**
 * LES IDENTIFIANTS D'UN TIERS, CHACUN À SA PLACE — pour la copie vers un bon de commande d'une identité lue ou d'une fiche
 * de l'annuaire qui garde encore « 16/00-TEST-4471 · NIF 0016TEST44710 » dans son RC. Chaque champ est coupé à la mention
 * suivante ; ce qui débordait va au champ qu'il nomme quand celui-ci est vide ET qu'il le reconnaît — en chiffres pour un
 * NIF, un NIS, un AI ou un RIB, comme la lecture les rend. Un tiers propre ressort inchangé ; les autres champs ne sont
 * jamais touchés.
 */
export function separerIdentifiants<T extends IdentifiantsTiers>(tiers: T): T {
  const out: IdentifiantsTiers = { ...tiers };
  const debords: Partial<Record<ChampIdentifiant, string>>[] = [];
  for (const champ of ["rc", "nif", "nis", "ai", "rib"] as const) {
    const v = tiers[champ];
    if (typeof v !== "string" || !v.trim()) continue;
    const { valeur, suite } = decouperValeur(v);
    if (!suite) continue;
    out[champ] = valeur || null;
    debords.push(identifiantsDuTexte(suite));
  }
  for (const d of debords) {
    for (const [champ, v] of Object.entries(d) as [ChampIdentifiant, string][]) {
      if (!out[champ]?.trim() && RECONNU[champ](v)) out[champ] = champ === "rc" ? v : chiffres(v);
    }
  }
  return out as T;
}
