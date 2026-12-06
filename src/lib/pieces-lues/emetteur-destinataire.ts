import { cleSociete } from "@/lib/quality/model";
import { plier } from "@/lib/utils";
import { normaliserNif, normaliserRc } from "@/lib/pieces-lues/fournisseur";
import { decouperValeur } from "@/lib/annuaires/identifiants-tiers";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * QUI ÉMET LE DEVIS, À QUI IL EST ADRESSÉ (lot B1, décision 0049). Pur.
 *
 * Mesuré le 02/11 : sur le devis INSIGNE, le bon de commande composé imprimait « Fournisseur :
 * ADVENTUM PHARMA ». Deux causes, toutes deux du papier mal lu :
 *   1. le BLOC CLIENT d'un devis (« Client : / ADVENTUM PHARMA / NIF : 0016… / RC : … ») porte
 *      des étiquettes NIF et RC — et la lecture des étiquettes, qui n'écartait que la ligne
 *      commençant par « Client », prenait le NIF et le RC du CLIENT pour ceux de l'émetteur ;
 *   2. le nom du fournisseur venait du modèle, qui l'avait pris au même endroit.
 *
 * La règle : le FOURNISSEUR est l'ÉMETTEUR — l'en-tête (logo, raison sociale), le pied de page qui
 * répète « NOM — RC … — NIF … — NIS … — AI … », le nom du fichier (« Devis … INSIGNE.pdf »).
 * Le CLIENT est une société du GROUPE (Adventum Pharma, Pharmagène, AMD Life Sciences) — jamais
 * l'inverse : une société du groupe n'est JAMAIS le fournisseur retenu, par son nom, son NIF ou son RC.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export interface SocieteDuGroupe {
  id: string;
  /** Nom d'usage, libellé court, dénomination légale. */
  noms: readonly (string | null | undefined)[];
  nifs: readonly (string | null | undefined)[];
  rcs: readonly (string | null | undefined)[];
}

export interface EmetteurLu {
  nom: string | null;
  nif: string | null;
  rc: string | null;
  nis: string | null;
  ai: string | null;
  /** D'où vient le nom — « pied de page », « en-tête », « nom du fichier »… */
  source: string | null;
}

export interface DestinataireLu {
  societeId: string;
  par: "NIF" | "RC" | "NOM";
}

export interface ResultatEmetteurDestinataire {
  emetteur: EmetteurLu;
  /** La société du groupe destinataire — `null` : aucune lue, `ambigu` : plusieurs. */
  destinataire: DestinataireLu | null;
  destinatairesPossibles: string[];
  /** Les lignes du texte qui appartiennent au bloc du client (indices 0-based) — jamais lues comme émetteur. */
  zoneClient: Set<number>;
}

const RE_TETE_CLIENT = /^(client|destinataire|doit|facture\s+a|factur[eé]\s+a|adress[eé]\s+a|a\s+l'?attention\s+de|livre\s+a|adresse\s+de\s+livraison|bill\s+to|customer|ste\s+cliente)\b/;
/** Ce qui ferme le bloc client : une autre rubrique. */
const RE_FIN_CLIENT = /^(objet|n[°o]|designation|date|devis|reference|ref\b|conditions|validite|page)\b/;

/** Les lignes du BLOC CLIENT : l'intitulé, puis jusqu'à six lignes, jusqu'à une ligne vide ou une autre rubrique. */
export function zoneDuClient(lignes: readonly string[]): Set<number> {
  const zone = new Set<number>();
  for (let i = 0; i < lignes.length; i++) {
    const p = plier(lignes[i].trim()).replace(/\s*\|\s*/g, " ");
    if (!RE_TETE_CLIENT.test(p)) continue;
    zone.add(i);
    for (let j = i + 1, n = 0; j < lignes.length && n < 6; j++) {
      const q = plier(lignes[j].trim());
      if (!q) { if (n > 0) break; continue; }
      if (RE_FIN_CLIENT.test(q)) break;
      zone.add(j);
      n++;
    }
  }
  return zone;
}

const MOTS_FICHIER = new Set([
  "devis", "proforma", "pro", "forma", "facture", "offre", "bon", "commande", "bc", "pdf", "scan", "scanne", "materiel", "promotionnel",
  "promo", "de", "du", "des", "la", "le", "les", "pour", "et", "n", "no", "num", "final", "v1", "v2", "copie", "signe", "doc", "document",
  "congres", "objets", "objet", "image", "photo", "img", "def", "definitif",
]);

/** Le nom de l'émetteur tel que le NOM DU FICHIER le porte (« Devis matériel promotionnel INSIGNE.pdf » → « INSIGNE »). */
export function nomDuFichier(nomFichier: string): string | null {
  const base = nomFichier.replace(/\.[a-z0-9]{2,5}$/i, "");
  const mots = base.split(/[\s_\-.]+/).filter(Boolean);
  // Les mots en CAPITALES qui ne sont ni des mots du métier ni des numéros : le nom de la société.
  // Un mot qui porte un chiffre (« S1 », « V2 », « 2026 ») est une étiquette de rangement, pas un nom.
  const capitales = mots.filter((m) => /^[A-Z][A-Z0-9&']{1,}$/.test(m) && !MOTS_FICHIER.has(plier(m)) && !/\d/.test(m));
  return capitales.length ? capitales.join(" ") : null;
}

/** La clé de comparaison d'un nom de société : sans forme juridique, sans accents, sans ponctuation. */
const cle = (s: string | null | undefined) => cleSociete(s ?? "");

/**
 * Le nom désigne-t-il une société du groupe ? Égalité de clé (« Adventum » = libellé court « Adventum »), ou inclusion
 * MOT À MOT d'un nom d'au moins deux mots (« ADVENTUM PHARMA SPA » contient « adventum pharma »). Un libellé court
 * d'un seul mot n'englobe jamais un autre nom : « AMD » ne fait pas d'« AMD Conseil » une société du groupe.
 */
export function estDuGroupe(nom: string | null | undefined, groupe: readonly SocieteDuGroupe[]): SocieteDuGroupe | null {
  const k = cle(nom);
  if (!k || k.length < 3) return null;
  const mots = (x: string) => x.split(" ").length;
  for (const s of groupe) {
    for (const n of s.noms) {
      const g = cle(n);
      if (!g || g.length < 3) continue;
      if (k === g) return s;
      if (mots(g) >= 2 && ` ${k} `.includes(` ${g} `)) return s;
      if (mots(k) >= 2 && ` ${g} `.includes(` ${k} `)) return s;
    }
  }
  return null;
}

/**
 * UNE FICHE DE L'ANNUAIRE QUI EST UNE SOCIÉTÉ DU GROUPE (un client enregistré comme contact) : même clé de nom,
 * ou un NIF du groupe — jamais par simple inclusion de nom (un fournisseur peut porter un nom qui en contient un autre).
 */
export function ficheDuGroupe(c: { nom: string; nif?: string | null }, groupe: readonly SocieteDuGroupe[]): boolean {
  const k = cle(c.nom);
  const nif = normaliserNif(c.nif);
  return groupe.some((s) => s.noms.some((n) => !!k && cle(n) === k) || (!!nif && s.nifs.some((x) => normaliserNif(x) === nif)));
}

/** Le pied de page d'un émetteur algérien : « NOM — RC … — NIF … » (ou « NOM | RC … »), le nom avant le premier séparateur. */
function nomDuPied(ligne: string): string | null {
  const p = plier(ligne);
  if (!/\b(r\.?\s?c|nif|n\.?i\.?f)\b/.test(p)) return null;
  const m = /^\s*([^—–|,:;]{2,60}?)\s*(?:[—–|,;]|\s-\s)/.exec(ligne);
  if (!m) return null;
  const nom = m[1].trim();
  if (/^(r\.?\s?c|nif|nis|ai|n[°o]|tel|adresse|capital|siege|sarl au capital)/i.test(plier(nom))) return null;
  return /[a-z]/i.test(nom) ? nom : null;
}

/** Une ligne d'en-tête qui peut être une raison sociale : des lettres, courte, pas une rubrique. */
function nomDEnTete(ligne: string): string | null {
  // « SARL IMPRIMERIE DU SAHEL — Devis » : le nom s'arrête au premier tiret long ou à la première barre.
  const t = ligne.split(/\s[—–]\s|\|/)[0].trim();
  if (t.length < 2 || t.length > 60) return null;
  const p = plier(t);
  if (RE_PAS_UN_NOM.test(p)) return null;
  if (/\d{3,}/.test(t) || /@/.test(t)) return null;
  // Une raison sociale d'en-tête s'imprime en capitales (ou porte une forme juridique).
  const lettres = t.replace(/[^A-Za-zÀ-ÿ]/g, "");
  if (lettres.length < 2) return null;
  const capitales = lettres.replace(/[^A-ZÀ-Ý]/g, "").length / lettres.length;
  return capitales >= 0.8 || /\b(sarl|spa|eurl|snc|ets|etablissements?)\b/.test(p) ? t : null;
}

/**
 * UNE LIGNE QUI N'IMPRIME QUE LA FORME JURIDIQUE (« SARL », « S.P.A. ») n'est jamais un nom à elle seule (recette du
 * 06/12/2026, R7) : « Imprimerie Tassili Graphic » puis « SARL » sur la ligne suivante faisait du fournisseur « SARL » —
 * reconnu par personne, et qu'un dépôt Ad & Pro aurait créé dans l'annuaire sous ce nom.
 */
const RE_FORME_SEULE = /^(s\.?\s?a\.?\s?r\.?\s?l|s\.?\s?p\.?\s?a|e\.?\s?u\.?\s?r\.?\s?l|s\.?\s?n\.?\s?c|s\.?\s?a\.?\s?s\.?\s?u?|s\.?\s?a|e\.?\s?t\.?\s?s|epe|epic)\.?$/;
export const formeJuridiqueSeule = (ligne: string): boolean => RE_FORME_SEULE.test(plier(ligne.trim()));

/** Ce qu'une ligne d'en-tête imprime et qui n'est jamais un nom : le titre de la pièce, une rubrique, un identifiant. */
const RE_PAS_UN_NOM = /^(devis|facture|pro\s*-?\s*forma|bon de commande|date|page|tel|fax|email|e-mail|adresse|objet|client|n[°o]|ref|www\.|http|rc\b|nif\b|nis\b|ai\b|capital|validite|designation|libelle|quantite|qte\b|total)/;
/** Les petits mots qu'un nom de société laisse en minuscules (« Association Oranaise de Cardiologie »). */
const MOTS_DE_LIAISON = new Set(["de", "du", "des", "d", "l", "la", "le", "les", "et", "&", "en", "a", "au", "aux", "pour", "sur"]);

/**
 * LA PREMIÈRE LIGNE DE LA PAGE, EN CASSE DE TITRE (recette du parcours agence, 18/11/2026) — « Horizon Com & Stands »,
 * « El Bahia Congrès » : un en-tête d'agence ne s'imprime pas toujours en capitales ni avec sa forme juridique, et le nom
 * retombait sur celui du fichier (« S1 »). Seule la PREMIÈRE ligne non vide compte, chaque mot plein y prend une
 * majuscule ; un nom coupé en fin de ligne sur un mot de liaison (« … Oranaise de ») se recolle à la ligne suivante.
 */
function nomDePremiereLigne(lignes: readonly string[], zoneClient: ReadonlySet<number>): string | null {
  const premiere = lignes.findIndex((l) => l.trim() !== "");
  // La page s'ouvre sur le bloc du client : sa première ligne n'est pas l'émetteur, et celle d'après non plus.
  if (premiere < 0 || zoneClient.has(premiere)) return null;
  const nonVides = lignes.slice(premiere).map((l) => l.trim()).filter(Boolean);
  const enTitre = (t: string): boolean => {
    if (t.length < 2 || t.length > 60 || RE_PAS_UN_NOM.test(plier(t)) || /\d{3,}|@|:/.test(t)) return false;
    const mots = t.split(/\s+/).map((m) => m.replace(/^[«"'(]+|[»"'),.]+$/g, "")).filter(Boolean);
    if (mots.length < 1 || mots.length > 7) return false;
    const pleins = mots.filter((m) => !MOTS_DE_LIAISON.has(plier(m).replace(/'$/, "")));
    return pleins.length > 0 && pleins.every((m) => /^[A-ZÀ-Ý0-9]/.test(m));
  };
  let t = (nonVides[0] ?? "").split(/\s[—–]\s|\|/)[0].trim();
  if (!enTitre(t)) return null;
  const dernier = plier(t.split(/\s+/).pop() ?? "").replace(/'$/, "");
  if (MOTS_DE_LIAISON.has(dernier) && nonVides[1] && enTitre(nonVides[1]) && `${t} ${nonVides[1]}`.length <= 60) t = `${t} ${nonVides[1]}`;
  return t;
}

export function emetteurEtDestinataire(args: {
  texte: string;
  nomFichier: string;
  groupe: readonly SocieteDuGroupe[];
  /** Le nom que le modèle a lu comme fournisseur — retenu seulement s'il n'est pas du groupe et qu'aucune lecture du papier ne nomme mieux. */
  nomModele?: string | null;
  /** La raison sociale étiquetée (« Raison sociale : … ») lue hors du bloc client. */
  nomEtiquete?: string | null;
}): ResultatEmetteurDestinataire {
  const lignes = args.texte.split(/\r?\n/);
  const zone = zoneDuClient(lignes);
  const nifsGroupe = new Set(args.groupe.flatMap((s) => s.nifs.map(normaliserNif)).filter((x): x is string => !!x));
  const rcsGroupe = new Set(args.groupe.flatMap((s) => s.rcs.map(normaliserRc)).filter((x): x is string => !!x));

  // ── LE DESTINATAIRE : la société du groupe que le papier nomme (bloc client d'abord), par NIF, RC ou nom.
  const trouves = new Map<string, DestinataireLu["par"]>();
  const ordre = [...zone, ...lignes.keys()];
  const vues = new Set<number>();
  for (const i of ordre) {
    if (vues.has(i)) continue;
    vues.add(i);
    const l = lignes[i];
    for (const s of args.groupe) {
      if (trouves.has(s.id)) continue;
      const chiffres = l.replace(/\D/g, "");
      if (s.nifs.some((n) => { const k = normaliserNif(n); return k && chiffres.includes(k); })) { trouves.set(s.id, "NIF"); continue; }
      const rcLigne = l.toUpperCase().replace(/[^0-9A-Z]/g, "");
      if (s.rcs.some((r) => { const k = normaliserRc(r); return k && k.length >= 8 && rcLigne.includes(k); })) { trouves.set(s.id, "RC"); continue; }
      const k = ` ${cle(l)} `;
      if (s.noms.some((n) => { const g = cle(n); return g.length >= 4 && k.includes(` ${g} `); })) trouves.set(s.id, "NOM");
    }
  }
  // Dans le bloc client, la société nommée l'emporte ; ailleurs (une mention « logo Adventum » dans une désignation), elle compte moins.
  const dansZone = [...trouves.keys()].filter((id) => {
    const s = args.groupe.find((g) => g.id === id)!;
    return [...zone].some((i) => estDuGroupe(lignes[i], [s]) !== null || s.nifs.some((n) => { const k = normaliserNif(n); return k && lignes[i].replace(/\D/g, "").includes(k); }));
  });
  const possibles = dansZone.length ? dansZone : [...trouves.keys()];
  // Un identifiant l'emporte sur un nom : le NIF, puis le RC, puis le nom seul.
  const parForce = (["NIF", "RC", "NOM"] as const).map((par) => possibles.filter((id) => trouves.get(id) === par)).find((xs) => xs.length > 0) ?? [];
  const destinataire = parForce.length === 1 ? { societeId: parForce[0], par: trouves.get(parForce[0])! } : null;

  // ── L'ÉMETTEUR : ses identifiants hors bloc client et hors groupe ; son nom par la source la plus sûre.
  const horsZone = lignes.map((l, i) => (zone.has(i) ? "" : l));
  const idents = (re: RegExp, norm: (s: string) => string | null, exclus: Set<string>, garderImprime = false) => {
    for (const l of horsZone) {
      const m = re.exec(plier(l));
      if (!m) continue;
      // La valeur s'arrête à la mention suivante : « RC 16/00-TEST-4471 · NIF 0016TEST44710 » imprimait tout dans le RC du
      // bon de commande (recette 01/12/2026).
      const brut = decouperValeur(l.slice(m.index + m[0].length)).valeur.split(/[—–|;]|\s-\s/)[0];
      const imprime = brut.replace(/^[\s:]+/, "").replace(/\s+/g, " ").trim();
      const v = norm(imprime);
      // Comparé normalisé, rendu TEL QU'IMPRIMÉ (« 16/00-0987654 B 12 ») — le BC le recopie.
      if (v && !exclus.has(v)) return garderImprime ? imprime.slice(0, 40) : v;
    }
    return null;
  };
  const nif = idents(/\b(?:n[°o.]?\s*)?(?:n\.?\s?i\.?\s?f\.?)\s*:?/, (s) => normaliserNif((/^[\d\s.-]+/.exec(s)?.[0] ?? "").trim()), nifsGroupe);
  const rc = idents(/\b(?:n[°o.]?\s*)?(?:r\.?\s?c\.?|registre\s+(?:du\s+)?commerce)\b\s*(?:n[°o]?)?\s*:?/, (s) => normaliserRc(s.slice(0, 30)), rcsGroupe, true);
  const brutIdent = (re: RegExp) => {
    for (const l of horsZone) {
      const m = re.exec(plier(l));
      // « NIS 0016… · AI 16… » : sans coupe, les chiffres des deux faisaient un seul NIS.
      if (m) { const v = decouperValeur(l.slice(m.index + m[0].length)).valeur.split(/[—–|;]|\s-\s/)[0].replace(/\D/g, ""); if (v.length >= 8) return v; }
    }
    return null;
  };
  const nis = brutIdent(/\bn\.?\s?i\.?\s?s\.?\b\s*:?/);
  const ai = brutIdent(/\b(?:a\.?\s?i\.?|art(?:icle)?\.?\s*(?:d'?\s*)?imp(?:osition)?\.?)\b\s*:?/);

  // La forme juridique imprimée seule sur sa ligne complète le nom de la ligne d'au-dessus (hors bloc client) :
  // « Imprimerie Tassili Graphic » + « SARL » = « Imprimerie Tassili Graphic SARL ». Sans nom au-dessus, elle ne nomme rien.
  const enTete = (i: number): string | null => {
    const l = horsZone[i];
    if (!formeJuridiqueSeule(l)) return nomDEnTete(l);
    let j = i - 1;
    while (j >= 0 && !lignes[j].trim()) j--;
    return j >= 0 && !zone.has(j) ? nomDEnTete(`${lignes[j].trim()} ${l.trim()}`) : null;
  };
  const candidats: { nom: string | null; source: string }[] = [
    { nom: args.nomEtiquete ?? null, source: "raison sociale imprimée" },
    ...horsZone.map((l) => ({ nom: nomDuPied(l), source: "pied de page" })),
    ...horsZone.slice(0, 15).map((_, i) => ({ nom: enTete(i), source: "en-tête" })),
    { nom: nomDePremiereLigne(lignes, zone), source: "en-tête" },
    { nom: args.nomModele ?? null, source: "lecture du devis" },
    { nom: nomDuFichier(args.nomFichier), source: "nom du fichier" },
  ];
  const fichier = cle(nomDuFichier(args.nomFichier));
  // Un nom dont il ne reste rien sans ses formes juridiques (« SARL », « Pharma Group ») ne désigne personne : écarté.
  const retenu = candidats.find((c) => c.nom && c.nom.trim() && cle(c.nom) && !estDuGroupe(c.nom, args.groupe) && !RE_TETE_CLIENT.test(plier(c.nom.trim())));
  // Le nom du fichier CONFIRME : si l'en-tête porte une ligne qui contient le nom du fichier, c'est elle.
  const confirme = fichier ? candidats.find((c) => c.source !== "nom du fichier" && c.nom && ` ${cle(c.nom)} `.includes(` ${fichier} `) && !estDuGroupe(c.nom, args.groupe)) : null;
  const trouve = confirme ?? retenu ?? null;
  // LE NOM COMPLET QUE LE MODÈLE A LU (recette 06/12/2026, R6) : le papier coupe la raison sociale au premier tiret (« SAFC -
  // Société … » lu « SAFC », « Association Cirteenne – … » lu « Association Cirteenne ») et passe devant la lecture du modèle,
  // à qui l'on demande la raison sociale entière. Quand le nom du modèle COMMENCE par celui du papier et le prolonge, c'est lui
  // le nom : le papier l'a confirmé, le modèle l'a lu en entier. Un nom du modèle qui ne prolonge pas le papier ne l'emporte pas.
  const modele = args.nomModele?.trim() ?? "";
  const prolonge = Boolean(trouve?.nom && modele && !estDuGroupe(modele, args.groupe)
    && cle(modele).length > cle(trouve.nom).length && ` ${cle(modele)} `.startsWith(` ${cle(trouve.nom)} `));
  const choisi = prolonge ? { nom: modele, source: "lecture du devis" } : trouve;
  return {
    emetteur: { nom: choisi?.nom?.trim() ?? null, nif, rc, nis, ai, source: choisi?.source ?? null },
    destinataire,
    destinatairesPossibles: possibles,
    zoneClient: zone,
  };
}
