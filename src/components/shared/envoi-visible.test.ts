import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * ═══════════════════════════════════════════════════════════
 * LE BOUTON D'UN `RecordForm` TOURNE DÈS LE CLIC (recette 01/12/2026).
 *
 * Une mise à jour d'état posée DANS l'action d'un `<form action={…}>` est faite en TRANSITION : React 19
 * la retient jusqu'à la fin de l'action. `setSubmitting(true)` y était : le bouton ne tournait jamais
 * pendant l'envoi, restait cliquable (le verrou avalait le second clic en silence), et le chronomètre de
 * 45 s ne partait pas. Sur une facture LUE avant d'être écrite (douze secondes, FAC-NB-2027-0042), la
 * fenêtre semblait figée : on a cru à un échec, et rechargé.
 *
 * Ce banc lit le CODE du formulaire, commentaires retirés : l'état d'envoi se pose dans `onSubmit`, jamais
 * dans l'action ; et le bouton lit `occupe`, qui compte aussi l'attente que React tient (`isPending`).
 * ═══════════════════════════════════════════════════════════
 */

const SRC = readFileSync(join(process.cwd(), "src/components/shared/create-record-button.tsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

/** Le corps de la fonction passée à un attribut du `<form>` (`onSubmit={() => { … }}`), `null` s'il n'y est pas. */
function corps(attribut: string): string | null {
  const m = new RegExp(`(?<![\\w.])${attribut}=\\{\\([^)]*\\) => \\{([\\s\\S]*?)\\n\\s*\\}\\}`).exec(SRC);
  return m ? m[1]! : null;
}

describe("`RecordForm` — l'envoi se voit dès le clic (recette 01/12/2026)", () => {
  it("l'action du formulaire ne pose AUCUN état React : il serait retenu jusqu'à la fin de l'envoi", () => {
    const action = corps("action");
    expect(action, "l'action du <form> de RecordForm").not.toBeNull();
    expect(action).toContain("formAction(fd)");
    expect(action!.match(/\bset[A-Z]\w*\(/g) ?? []).toEqual([]);
  });

  it("l'état d'envoi se pose dans `onSubmit`, qui passe avant l'action, hors transition", () => {
    const onSubmit = corps("onSubmit");
    expect(onSubmit, "le onSubmit du <form> de RecordForm").not.toBeNull();
    expect(onSubmit).toContain("setSubmitting(true)");
  });

  it("le bouton lit `occupe`, qui compte aussi l'attente tenue par React (`isPending` de `useActionState`)", () => {
    const enAttente = /const \[state, formAction, (\w+)\] = useActionState/.exec(SRC)?.[1];
    expect(enAttente, "le troisième retour de useActionState").toBeTruthy();
    expect(SRC).toMatch(new RegExp(`const occupe = \\(submitting \\|\\| ${enAttente}\\) && !timedOut;`));
    expect(SRC).toContain('<Button type="submit" disabled={occupe}>');
  });
});
