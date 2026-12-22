/**
 * OÙ IL Y A DE LA PLACE SUR LA PAGE — la signature ne se pose jamais sur un texte (recette du 01/12/2026) — PUR.
 *
 * Le placement fixe (`placement.ts` : « sous la mention Signature et cachet ») tombait sur le pied d'identité de la
 * société (adresse, RC, NIF) imprimé juste dessous, et la Direction Marketing chevauchait le milieu de la page. Ici, la
 * page est RENDUE (un point = un pixel) : chaque pixel encré est occupé, et un emplacement n'est retenu que si rien n'est
 * imprimé dessous, marge comprise. Une signature déjà posée (celle de la Direction Marketing quand les Finances signent)
 * est de l'encre comme une autre : on ne la recouvre pas.
 *
 * Les EMPLACEMENTS CANDIDATS sont classés par la règle (près de la mention pour la Direction Marketing, en regard pour
 * les Finances) ; Luna choisit parmi eux le plus naturel quand elle est ouverte (`choix-ia.ts`) — elle ne peut choisir
 * qu'une place LIBRE. Sans elle, le premier candidat.
 *
 * Repère « page » : origine en haut à gauche, y vers le bas, en points. Module PUR, testé.
 */

import type { QualitePlacement, Rect } from "./placement";

/** Ce que la page a d'encré : une grille d'un point, `encre[y * l + x]` vrai quand le point est imprimé. */
export interface CarteEncre { l: number; h: number; encre: Uint8Array }

/** Un pixel plus sombre que ce seuil (0–255, luminance) est de l'encre ; une trame très claire (filigrane) ne l'est pas. */
export const SEUIL_ENCRE = 205;
/** Le jour gardé autour d'un emplacement : il ne touche pas le texte voisin. */
export const MARGE_LIBRE = 4;

const MARGE_PAGE = 30;
const HAUTEUR_SCEAU = 46;
const ECART = 20;

/** La carte d'encre d'une page rendue (RVB ou RVBA, octets bruts). */
export function carteDepuisPixels(px: Uint8Array | Uint8ClampedArray, l: number, h: number, composantes: number, pas: number): CarteEncre {
  const encre = new Uint8Array(l * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < l; x++) {
      const i = y * pas + x * composantes;
      const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      if (lum < SEUIL_ENCRE) encre[y * l + x] = 1;
    }
  }
  return { l, h, encre };
}

/** La somme cumulée de l'encre — une question « ce rectangle est-il libre ? » en temps constant. */
export class Integrale {
  private readonly s: Int32Array;
  readonly l: number;
  readonly h: number;
  constructor(c: CarteEncre) {
    this.l = c.l; this.h = c.h;
    const L = c.l + 1;
    this.s = new Int32Array(L * (c.h + 1));
    for (let y = 0; y < c.h; y++) {
      let ligne = 0;
      for (let x = 0; x < c.l; x++) {
        ligne += c.encre[y * c.l + x];
        this.s[(y + 1) * L + x + 1] = this.s[y * L + x + 1] + ligne;
      }
    }
  }
  /** Les points encrés du rectangle (rogné à la page). */
  encre(r: Rect): number {
    const L = this.l + 1;
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(this.l, Math.ceil(r.x + r.w)), y1 = Math.min(this.h, Math.ceil(r.y + r.h));
    if (x1 <= x0 || y1 <= y0) return 0;
    return this.s[y1 * L + x1] - this.s[y0 * L + x1] - this.s[y1 * L + x0] + this.s[y0 * L + x0];
  }
  /** Libre, marge comprise, et tout entier dans la page utile. */
  libre(r: Rect, marge = MARGE_LIBRE): boolean {
    if (r.x < MARGE_PAGE / 2 || r.y < MARGE_PAGE / 2 || r.x + r.w > this.l - MARGE_PAGE / 2 || r.y + r.h > this.h - MARGE_PAGE / 4) return false;
    return this.encre({ x: r.x - marge, y: r.y - marge, w: r.w + 2 * marge, h: r.h + 2 * marge }) === 0;
  }
}

const chevauche = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const recouvrement = (a: Rect, b: Rect): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? (w * h) / Math.min(a.w * a.h, b.w * b.h) : 0;
};

/** Le bloc d'un signataire : sa signature, et son cachet qui la chevauche à droite. `k` : l'échelle (1 = taille pleine). */
export interface Bloc { rect: Rect; k: number }
export const TAILLE_BLOC = { w: 150, h: 80 } as const;
const ECHELLES = [1, 0.85, 0.72] as const;

/** Le cadre de la signature et celui du cachet DANS un bloc — les proportions de `placement.ts`, à l'échelle. */
export function piecesDuBloc(b: Bloc): { signature: Rect; cachet: Rect } {
  const { x, y } = b.rect, k = b.k;
  return {
    signature: { x, y: y + 8 * k, w: 110 * k, h: 55 * k },
    cachet: { x: x + 72 * k, y, w: 72 * k, h: 72 * k },
  };
}

/** Le SCEAU (QR + mention) : sa moitié du pied de page, ou plus haut dans SA moitié si le pied est imprimé (papier en-tête). */
export function placerSceau(I: Integrale, qualite: QualitePlacement, interdits: readonly Rect[] = []): Rect {
  const demi = (I.l - 2 * MARGE_PAGE - ECART) / 2;
  const x = qualite === "DIRECTION_MARKETING" ? MARGE_PAGE : MARGE_PAGE + demi + ECART;
  const bas = I.h - MARGE_PAGE / 2 - HAUTEUR_SCEAU;
  const parDefaut: Rect = { x, y: bas, w: demi, h: HAUTEUR_SCEAU };
  for (const k of [1, 0.85, 0.7]) {
    const w = demi * k, h = HAUTEUR_SCEAU * k;
    for (let y = I.h - MARGE_PAGE / 2 - h; y >= I.h * 0.45; y -= 3) {
      const r = { x, y, w, h };
      if (I.libre(r, 2) && !interdits.some((z) => chevauche(z, r))) return r;
    }
  }
  return parDefaut;
}

export interface Candidat { bloc: Bloc; score: number }

/** Le numéro rendu par Luna (1…n) en indice (0…n-1), ou `null` s'il ne désigne aucun candidat (`choix-ia.ts`). */
export function indiceDuChoix(data: unknown, n: number): number | null {
  const numero = (data as { numero?: unknown } | null | undefined)?.numero;
  return typeof numero === "number" && Number.isInteger(numero) && numero >= 1 && numero <= n ? numero - 1 : null;
}

/**
 * LES EMPLACEMENTS LIBRES DU BLOC D'UN SIGNATAIRE, du plus naturel au moins naturel — au plus `max`, assez différents les uns
 * des autres pour qu'un choix ait un sens. La CIBLE : sous la mention « Signature et cachet » pour la Direction Marketing
 * (c'est son nom que le BC imprime au-dessus), en regard dans l'autre moitié pour les Finances ; sans mention, le bas de
 * la page, à droite pour la Direction Marketing, à gauche pour les Finances. Une taille réduite coûte un peu.
 */
export function candidatsDuBloc(I: Integrale, qualite: QualitePlacement, ancre: Rect | null, interdits: readonly Rect[], max = 5): Candidat[] {
  const plafond = Math.min(...interdits.map((z) => z.y), I.h) - 6;
  const yCible = ancre ? ancre.y + ancre.h + 6 + TAILLE_BLOC.h / 2 : plafond - TAILLE_BLOC.h / 2 - 10;
  const cxAncre = ancre ? ancre.x + ancre.w / 2 : I.l * 0.72;
  // Le signataire unique d'un document RH (20/12/2026) vise la mention elle-même, comme la Direction Marketing.
  const xCible = qualite === "FINANCES" ? I.l - cxAncre : cxAncre;
  const yMin = ancre ? Math.max(MARGE_PAGE, ancre.y - 170) : I.h * 0.4;

  const tous: Candidat[] = [];
  for (const k of ECHELLES) {
    const w = TAILLE_BLOC.w * k, h = TAILLE_BLOC.h * k;
    for (let y = yMin; y + h <= plafond; y += 4) {
      for (let x = MARGE_PAGE; x + w <= I.l - MARGE_PAGE; x += 4) {
        const r = { x, y, w, h };
        if (!I.libre(r) || interdits.some((z) => chevauche(z, r))) continue;
        // LA CIBLE est la RANGÉE de la mention autant que le dessous : à côté de « Signature et cachet » vaut sous elle.
        const d = Math.min(
          Math.hypot(x + w / 2 - xCible, y + h / 2 - yCible),
          ancre ? Math.hypot(x + w / 2 - xCible, y + h / 2 - (ancre.y + ancre.h / 2)) + 10 : Infinity,
        );
        // Le côté compte : la Direction Marketing reste de son côté de la page, les Finances du leur.
        // Seul sur la page (document RH, 20/12/2026), le signataire n'a pas de côté à tenir.
        const cote = qualite !== "RH" && (qualite === "DIRECTION_MARKETING" ? x + w / 2 < I.l / 2 : x + w / 2 > I.l / 2) ? 60 : 0;
        // COUPÉ DE SA MENTION PAR UN TEXTE (le pied d'identité entre les deux) : une signature isolée sous le pied.
        const coupe = ancre && y > ancre.y + ancre.h && I.encre({ x, y: ancre.y + ancre.h + 2, w, h: y - (ancre.y + ancre.h) - 4 }) > 0 ? 160 : 0;
        tous.push({ bloc: { rect: r, k }, score: d + cote + coupe + (1 - k) * 120 });
      }
    }
  }
  tous.sort((a, b) => a.score - b.score);
  const retenus: Candidat[] = [];
  for (const c of tous) {
    if (retenus.every((r) => recouvrement(r.bloc.rect, c.bloc.rect) < 0.35)) retenus.push(c);
    if (retenus.length >= max) break;
  }
  return retenus;
}
