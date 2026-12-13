/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CONFORMITÉ D'UN SUPPORT DU STOCK PROMOTIONNEL (Direction, 13/12/2026 — « le contrôle de
 * conformité de chaque matériel », précisé : « Visa et BAT du support »).
 *
 * La Direction Marketing transmet le BAT du support à l'information médicale ; le pharmacien le
 * déclare CONFORME (avec la référence du visa publicitaire et, s'il y en a une, la fin de validité)
 * ou NON CONFORME (en disant ce qu'il faut corriger — un BAT corrigé relance le contrôle). Un visa
 * dont la validité est passée rend le support « visa expiré » : il se resoumet.
 *
 * Module PUR, sans import : l'écran (navigateur), les actions et les lectures lisent les MÊMES
 * fonctions — un badge que l'action contredirait n'est pas un badge.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Ce qui est écrit en base (`PromoStockItem.conformiteStatut`) ; `null` = jamais soumis. */
export type StatutConformiteStocke = "EN_CONTROLE" | "CONFORME" | "NON_CONFORME";

/** Ce qu'on lit, la date du jour comprise. */
export type EtatConformite = "NON_SOUMIS" | "EN_CONTROLE" | "CONFORME" | "NON_CONFORME" | "EXPIREE";

export const ETAT_CONFORMITE_LABEL: Record<EtatConformite, string> = {
  NON_SOUMIS: "BAT non transmis",
  EN_CONTROLE: "BAT en contrôle",
  CONFORME: "Conforme",
  NON_CONFORME: "Non conforme",
  EXPIREE: "Visa expiré",
};

/** La couleur du badge, dans le vocabulaire des badges de l'application. */
export const ETAT_CONFORMITE_TON: Record<EtatConformite, "neutre" | "attente" | "ok" | "alerte"> = {
  NON_SOUMIS: "neutre",
  EN_CONTROLE: "attente",
  CONFORME: "ok",
  NON_CONFORME: "alerte",
  EXPIREE: "alerte",
};

export function lireStatutConformiteSupport(v: string | null | undefined): StatutConformiteStocke | null {
  return v === "EN_CONTROLE" || v === "CONFORME" || v === "NON_CONFORME" ? v : null;
}

/** Le jour (UTC+1, Alger) d'une date — un visa valable « jusqu'au 31 » l'est toute la journée du 31. */
function jourAlger(d: Date): string {
  return new Date(d.getTime() + 3_600_000).toISOString().slice(0, 10);
}

/** L'état d'un support à une date : un « conforme » dont le visa a expiré se lit « visa expiré ». */
export function etatConformite(
  c: { statut: string | null | undefined; valableJusquau: Date | string | null | undefined },
  maintenant: Date,
): EtatConformite {
  const statut = lireStatutConformiteSupport(c.statut);
  if (statut === null) return "NON_SOUMIS";
  if (statut !== "CONFORME") return statut;
  if (c.valableJusquau == null) return "CONFORME";
  const fin = typeof c.valableJusquau === "string" ? new Date(c.valableJusquau) : c.valableJusquau;
  if (Number.isNaN(fin.getTime())) return "CONFORME";
  return jourAlger(fin) < jourAlger(maintenant) ? "EXPIREE" : "CONFORME";
}

/**
 * QUELS SUPPORTS ATTENDENT UN VISA — ceux qui parlent d'un médicament (un ou plusieurs produits) et
 * les supports numériques (e-detailing, vidéos). Des stylos ou des blocs sans produit n'en appellent
 * pas : ils peuvent être soumis, mais l'écran ne signale pas leur absence de BAT.
 */
export function conformiteAttendue(s: { famille: string; nbProduits: number }): boolean {
  return s.nbProduits > 0 || s.famille === "NUMERIQUE";
}

/** Peut-on transmettre un (nouveau) BAT ? Pas pendant un contrôle, ni sur un visa encore valable. */
export function peutTransmettreBat(etat: EtatConformite): boolean {
  return etat === "NON_SOUMIS" || etat === "NON_CONFORME" || etat === "EXPIREE";
}

export const REFUS_CONFORMITE = {
  transmettre: "Le BAT d'un support se transmet par la Direction Marketing.",
  decider: "La conformité d'un support se décide par l'information médicale.",
  enControle: "Un BAT de ce support est déjà en contrôle chez l'information médicale.",
  dejaConforme: "Ce support est déjà déclaré conforme, et son visa est valable.",
  sansFichier: "Joignez le BAT (PDF ou image).",
  rienAControler: "Aucun BAT de ce support n'attend de contrôle.",
  visa: "Indiquez la référence du visa publicitaire.",
  motif: "Dites ce qu'il faut corriger : la Direction Marketing fera reprendre le BAT d'après vous.",
  date: "La date de fin de validité n'est pas lisible.",
  decision: "Décision inconnue.",
} as const;

/**
 * LA DÉCISION, VALIDÉE AVANT TOUTE ÉCRITURE — conforme : visa exigé, fin de validité facultative
 * (AAAA-MM-JJ, gardée à midi UTC pour qu'aucun fuseau ne la décale d'un jour) ; non conforme : motif
 * exigé, visa et date ignorés.
 */
export function validerDecisionConformite(e: { decision: string; visa: string; valableJusquau: string; note: string }):
  | { ok: true; statut: "CONFORME" | "NON_CONFORME"; visa: string | null; valableJusquau: Date | null; note: string | null }
  | { ok: false; erreur: string } {
  const visa = e.visa.trim();
  const note = e.note.trim();
  if (e.decision === "NON_CONFORME") {
    if (!note) return { ok: false, erreur: REFUS_CONFORMITE.motif };
    return { ok: true, statut: "NON_CONFORME", visa: null, valableJusquau: null, note };
  }
  if (e.decision !== "CONFORME") return { ok: false, erreur: REFUS_CONFORMITE.decision };
  if (!visa) return { ok: false, erreur: REFUS_CONFORMITE.visa };
  let fin: Date | null = null;
  const brut = e.valableJusquau.trim();
  if (brut) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(brut)) return { ok: false, erreur: REFUS_CONFORMITE.date };
    fin = new Date(`${brut}T12:00:00Z`);
    if (Number.isNaN(fin.getTime()) || fin.toISOString().slice(0, 10) !== brut) return { ok: false, erreur: REFUS_CONFORMITE.date };
  }
  return { ok: true, statut: "CONFORME", visa: visa.slice(0, 120), valableJusquau: fin, note: note || null };
}

/**
 * LE BLOCAGE DU MATÉRIEL NON CONFORME (Direction, 13/12/2026, lot 4) — un support déclaré non conforme,
 * ou dont le visa a expiré, ne sort plus vers un médecin ni vers une autre personne : ni dotation, ni
 * transfert, ni remise en visite, ni réservation pour un événement. Il peut toujours REVENIR au magasin,
 * être déclaré perdu ou recompté — sans quoi un délégué resterait avec du matériel qu'il ne peut ni
 * remettre ni rendre. « Jamais soumis » et « en contrôle » ne bloquent pas : le stock d'avant ce
 * contrôle continue de circuler pendant que la Direction Marketing transmet ses BAT.
 */
export function refusSortieConformite(etat: EtatConformite): string | null {
  if (etat === "NON_CONFORME") return "Ce support est déclaré non conforme par l'information médicale : il ne sort plus (ni dotation, ni transfert, ni remise) tant qu'un BAT corrigé n'est pas déclaré conforme. Il peut revenir au magasin.";
  if (etat === "EXPIREE") return "Le visa publicitaire de ce support a expiré : il ne sort plus (ni dotation, ni transfert, ni remise) tant que le visa n'est pas renouvelé. Il peut revenir au magasin.";
  return null;
}
