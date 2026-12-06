/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * EN LIGNE OU EN PRÉSENTIEL ? LE LIEN DÉCIDE (recette 06/12) — pur, sans import.
 *
 * Une réunion se rejoint par son LIEN (Meet, Teams, Zoom…) : la fiche n'a plus de salle intégrée
 * (`meet-join.tsx`). Une réunion SANS lien utilisable ne se tient donc pas « en ligne » : elle se
 * tient en présentiel. Le défaut mesuré : le formulaire partait sur « En ligne (lien) », et une
 * réunion créée sans lien s'enregistrait en visio (`inPerson = false`, `meetLink = null`) — chaque
 * écran la traitait comme telle : « En ligne (vidéo) » sur sa fiche, « Rejoindre la visio » dans
 * l'agenda, une salle Jitsi sur sa page publique.
 *
 *   • À L'ÉCRITURE (`formatAEnregistrer`, appelé par les actions serveur) : « Présentiel » déclaré
 *     écarte tout lien ; sinon le lien normalisé fait une réunion en ligne, et son absence une
 *     réunion en présentiel. Jugé côté serveur : un formulaire se forge, et Adam crée des réunions.
 *   • À LA LECTURE (`estEnPresentiel`) : les lignes écrites avant ce correctif (`inPerson = false`
 *     sans lien) se LISENT en présentiel, sans migration — rien ne filtre en base sur `inPerson`,
 *     et le prochain enregistrement de la fiche les remet d'aplomb.
 *
 * Un APPEL (`kind = CALL`, lancé depuis une conversation) reste en ligne : sa salle existe même si
 * son lien a été effacé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Ce qu'il faut d'une réunion pour dire son format. */
export interface FormatReunion {
  inPerson: boolean;
  meetLink: string | null;
  kind?: string | null;
}

/** La réunion se tient-elle en présentiel ? Sans lien utilisable, oui — sauf un appel, toujours en ligne. */
export function estEnPresentiel(m: FormatReunion): boolean {
  if (m.kind === "CALL") return false;
  return m.inPerson || !m.meetLink?.trim();
}

/**
 * Le format À ENREGISTRER. `lien` est le lien déjà NORMALISÉ (`null` s'il est vide ou illisible) ;
 * `presentiel` est le choix déclaré par l'écran (faux quand l'appelant ne déclare rien : le lien décide).
 */
export function formatAEnregistrer(e: { presentiel: boolean; lien: string | null; kind?: string | null }): { inPerson: boolean; meetLink: string | null } {
  const meetLink = e.presentiel ? null : e.lien;
  return { inPerson: estEnPresentiel({ inPerson: e.presentiel, meetLink, kind: e.kind }), meetLink };
}

/** Ce que les formulaires disent sous le champ du lien — la même phrase à la création et à la modification. */
export const SANS_LIEN_EN_PRESENTIEL = "Sans lien, la réunion est enregistrée en présentiel.";
