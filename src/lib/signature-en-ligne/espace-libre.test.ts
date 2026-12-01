import { describe, expect, it } from "vitest";
import { candidatsDuBloc, indiceDuChoix, Integrale, piecesDuBloc, placerSceau, type CarteEncre } from "./espace-libre";

/** Une page A4 (595 × 842 points) blanche, avec des rectangles encrés. */
function page(encres: { x: number; y: number; w: number; h: number }[]): CarteEncre {
  const l = 595, h = 842, encre = new Uint8Array(l * h);
  for (const r of encres) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) encre[y * l + x] = 1;
  return { l, h, encre };
}
const chevauche = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("les places libres d'une page — où signer sans recouvrir", () => {
  const mention = { x: 340, y: 630, w: 100, h: 12 };
  const pied = { x: 60, y: 668, w: 475, h: 20 };
  const I = new Integrale(page([{ x: 60, y: 500, w: 470, h: 14 }, { x: 340, y: 560, w: 130, h: 42 }, mention, pied]));

  it("l'intégrale compte l'encre d'un rectangle, et un rectangle qui la touche n'est pas libre", () => {
    expect(I.encre(pied)).toBe(475 * 20);
    expect(I.libre({ x: 100, y: 700, w: 100, h: 40 })).toBe(true);
    expect(I.libre({ x: 100, y: 660, w: 100, h: 40 })).toBe(false);
    expect(I.libre({ x: 100, y: 690, w: 100, h: 40 })).toBe(false); // la marge de jour touche le pied
  });

  it("aucun candidat ne recouvre un texte ni les sceaux réservés ; les candidats sont distincts", () => {
    for (const q of ["DIRECTION_MARKETING", "FINANCES"] as const) {
      const sceaux = [placerSceau(I, "DIRECTION_MARKETING"), placerSceau(I, "FINANCES")];
      const c = candidatsDuBloc(I, q, mention, sceaux);
      expect(c.length).toBeGreaterThan(1);
      for (const x of c) {
        expect(I.encre(x.bloc.rect)).toBe(0);
        for (const s of sceaux) expect(chevauche(x.bloc.rect, s)).toBe(false);
        const p = piecesDuBloc(x.bloc);
        expect(I.encre(p.signature) + I.encre(p.cachet)).toBe(0);
      }
    }
  });

  it("la Direction Marketing signe À CÔTÉ de sa mention, jamais isolée sous le pied ; les Finances dans la moitié gauche", () => {
    const dm = candidatsDuBloc(I, "DIRECTION_MARKETING", mention, [])[0].bloc.rect;
    const fi = candidatsDuBloc(I, "FINANCES", mention, [])[0].bloc.rect;
    expect(dm.y + dm.h).toBeLessThanOrEqual(pied.y);
    expect(dm.y + dm.h).toBeGreaterThan(mention.y);
    expect(fi.x + fi.w / 2).toBeLessThan(595 / 2);
  });

  it("quand la place existe à droite de la mention, la Direction Marketing la prend", () => {
    // Le nom imprimé au-dessus, la mention, et 100 points libres avant le pied : sous la mention, à sa droite.
    const piedBas = { x: 60, y: 742, w: 475, h: 20 };
    const large = new Integrale(page([{ x: 300, y: 560, w: 130, h: 42 }, { x: 300, y: 630, w: 100, h: 12 }, piedBas]));
    const dm = candidatsDuBloc(large, "DIRECTION_MARKETING", { x: 300, y: 630, w: 100, h: 12 }, [])[0].bloc.rect;
    expect(dm.x + dm.w / 2).toBeGreaterThan(595 / 2);
    expect(dm.y).toBeGreaterThanOrEqual(630);
    expect(dm.y + dm.h).toBeLessThanOrEqual(piedBas.y);
  });

  it("le sceau prend sa moitié du pied ; imprimé (papier en-tête), il remonte dans SA moitié", () => {
    const blanc = new Integrale(page([]));
    const dm = placerSceau(blanc, "DIRECTION_MARKETING"), fi = placerSceau(blanc, "FINANCES");
    expect(dm.x).toBeLessThan(fi.x);
    expect(chevauche(dm, fi)).toBe(false);
    const entete = new Integrale(page([{ x: 0, y: 770, w: 595, h: 72 }]));
    const haut = placerSceau(entete, "FINANCES");
    expect(haut.y + haut.h).toBeLessThanOrEqual(770);
    expect(entete.encre(haut)).toBe(0);
  });

  it("sans aucune place, il n'y a pas de candidat (le gabarit fixe reprend)", () => {
    expect(candidatsDuBloc(new Integrale(page([{ x: 0, y: 0, w: 595, h: 842 }])), "FINANCES", null, [])).toEqual([]);
  });
});

describe("la réponse de Luna", () => {
  it("un numéro de 1 à n devient un indice ; tout le reste n'est pas un choix", () => {
    expect(indiceDuChoix({ numero: 1 }, 3)).toBe(0);
    expect(indiceDuChoix({ numero: 3 }, 3)).toBe(2);
    for (const r of [{ numero: 0 }, { numero: 4 }, { numero: 1.5 }, { numero: "2" }, null, {}]) expect(indiceDuChoix(r, 3)).toBeNull();
  });
});
