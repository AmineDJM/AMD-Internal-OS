/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA DEMANDE EN UNE LIGNE — « référence — nom », le nom dit UNE fois (recette 01/12/2026).
 *
 * Une prise en charge (nationale, internationale) ou un événement n'a pas de référence à lui : son nom en tient lieu
 * (`PARENTS[…].load` rend `ref: r.name`). La carte d'un BAT écrivait donc « RECETTE 01/12 — Journées … 2027 — RECETTE
 * 01/12 — Journées … 2027 ». Un sponsoring (SPO-…) ou une demande « autre » (AUT-…) gardent leur référence devant leur nom.
 *
 * Module PUR, sans import : lu par la file des BAT (`infra/requetes/conformite.ts`), testé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

const VIDE = "—";

/** Le texte tel qu'on l'écrit, ou `null` s'il ne dit rien (vide, ou le « — » des lectures manquées). */
function lu(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t && t !== VIDE ? t : null;
}

const plie = (s: string) => s.toLocaleLowerCase("fr");

/**
 * « SPO-2026-041 — Congrès — CHU Mustapha » ; le nom seul quand la référence le redit (ou qu'il la contient déjà) ; « — »
 * quand on ne sait rien.
 */
export function demandeEnUneLigne(ref: string | null | undefined, nom: string | null | undefined): string {
  const r = lu(ref);
  const n = lu(nom);
  if (!r || !n) return n ?? r ?? VIDE;
  if (plie(n).includes(plie(r))) return n;
  if (plie(r).includes(plie(n))) return r;
  return `${r} — ${n}`;
}
