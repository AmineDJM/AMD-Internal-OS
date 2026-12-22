/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA REMISE DE CAISSE D'AVANCE PASSE PAR LE CENTRE DE PAIEMENT, PUIS PAR LES FINANCES (§118.176).
 *
 * « La caisse qui est donnée mensuellement aux moyens généraux […] doit dorénavant aussi passer
 * par le centre de paiement et attendre la validation » — la Direction, 01/10/2026.
 *
 * ── LE CIRCUIT (Super Admin, 24/11/2026) ────────────────────────────────────────────────────
 *
 * « Quand on remet une somme : c'est envoyé au centre de paiement ; s'il refuse, ça affiche Refusé ;
 * s'il accepte, ça va aux Finances (Banque & paiements) ; les Finances mettent payé ou non payé ;
 * quand les Finances marquent payé, ET que le caissier confirme la réception, c'est à ce moment-là
 * que la somme compte dans la caisse. »
 *
 *   remise → EN_ATTENTE (centre) → REFUSEE, ou A_VERSER (Finances) → VERSEE (payée, à confirmer)
 *          → confirmée par le caissier (`RECEIVED`) : alors seulement elle compte dans le solde.
 *
 * ── LA VOIE DIRECTE (Finances, 22/12/2026) — elle remplace le centre et le bon de remise, pour la caisse seule ───────
 *
 * « Pas de bon de remise : saisie par les Finances, la remise va directement à la détentrice. » La remise (et la
 * rallonge) ne passe plus par le centre de paiement et n'attend plus de bon : son ordre naît payable. Saisie par quelqu'un
 * qui tient « Payer » (Banque & paiements), elle est VERSÉE dans le même geste ; sinon elle arrive dans « Paiements à faire »
 * des Finances (`A_VERSER`). Le bon reste joignable, jamais exigé. Versée, la remise mensuelle compte toujours à la
 * confirmation du caissier — ce geste ne change pas. Une remise née avant la règle « sans bon » (`AWAITING_PROOF`) se lit
 * désormais `A_VERSER` : la règle nouvelle s'y applique (« Verser maintenant » pour les Finances, ou leur file).
 *
 *   remise → VERSEE (payée, à confirmer) aussitôt, ou A_VERSER (Finances) → VERSEE → confirmée (`RECEIVED`).
 *
 * Les états du centre (EN_ATTENTE, REFUSEE) ne restent que pour les remises d'avant la voie directe, déjà parties au centre.
 *
 * La règle du 28/10/2026 — l'autorisation du centre créditait la caisse aussitôt, sans Finances ni
 * confirmation — est retirée : l'argent ne compte qu'une fois sorti de la banque ET reçu en main.
 * Confirmer avoir reçu une somme que personne n'a encore payée, c'est attester un fait qui n'a pas
 * eu lieu (§118.15).
 *
 * ── UNE REMISE QUI ATTEND N'EST PAS DANS LE FOND ────────────────────────────────────────────
 *
 * « Remis (non soldé) » compte ce qui a été REMIS. Une somme demandée au centre ne l'a pas été :
 * la compter ferait annoncer « 20 000 DZD remis, à confirmer » à une détentrice qui n'a rien vu
 * venir — et qu'on relancerait pour une confirmation impossible. Elle est montrée À PART, avec ce
 * qu'elle attend, et elle ne se solde pas avec le fond : la solder ferait payer par les Finances une
 * remise déjà close, que personne ne pourrait plus recevoir.
 *
 * ── LA RALLONGE COMPTE DÈS SON ACCORD (Direction, 06/12/2026) ───────────────────────────────
 *
 * « En caisse » monte du montant accordé dès que la rallonge est accordée. Le centre de paiement et les
 * Finances suivent toujours, pour le dossier — bon de remise, autorisation, paiement —, mais ne retiennent
 * plus le solde. LES REMISES MENSUELLES GARDENT LA RÈGLE DU 24/11 ci-dessus.
 *
 * Une rallonge accordée est donc DANS LE FOND, en main, quel que soit l'état de son argent (sans bon, au
 * centre, à payer, versée), et sans confirmation de réception — elle ne se confirme pas (`refusConfirmationRemise`),
 * une confirmation d'avant cette décision ne la compte pas une seconde fois, et le paiement des Finances n'y
 * ajoute rien. Elle n'en sort que REFUSÉE par le
 * centre ou ANNULÉE : sa somme quitte alors le solde, les dépenses déjà faites dessus restent comptées.
 * Comptée, elle se solde avec le fond — elle y est (`attendHorsDuFond`). Tant que son argent n'est pas versé,
 * une dépense va de préférence sur une autre remise en main (`remiseImputable`) : refusée, la rallonge
 * emporterait ce qui y est imputé.
 *
 * Elle se reconnaît à son ORDRE, rédigé « Rallonge de caisse d'avance » (`estUneRallonge`, `remettre.ts`) :
 * c'est ce qui est en base — une rallonge accordée avant cette décision compte à la lecture, sans migration.
 *
 * ── L'HISTORIQUE RESTE LISIBLE ──────────────────────────────────────────────────────────────
 *
 * Une remise d'AVANT la règle n'a pas d'ordre : elle est versée, et se confirme comme avant. Une
 * remise déjà créditée sous la règle du 28/10 est `RECEIVED` : elle reste dans le fond, telle quelle.
 *
 * Module PUR — testé, sans base de données.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

import { PETTY_CASH_STATUS_LABEL, type PettyCashStatus } from "@/lib/petty-cash";

/** Où en est une remise, côté argent. */
export type EtatRemise = "EN_ATTENTE" | "A_VERSER" | "VERSEE" | "REFUSEE" | "ANNULEE";

export interface RemiseBrute {
  /** La remise porte-t-elle un ordre de dépense ? Non = remise d'avant la règle. */
  aUnOrdre: boolean;
  /** L'ordre, quand il existe encore. */
  ordre: { status: string; centralStatus: string } | null;
  /** L'écriture de la remise — posée au versement. */
  transactionId: string | null;
}

/**
 * L'ÉTAT D'UNE REMISE.
 *
 * Une écriture posée vaut versement, quoi que dise l'ordre : c'est le livre qui fait foi sur
 * l'argent sorti. Un ordre réglé dont le crochet n'a pas encore posé l'écriture est versé aussi —
 * le croire « à verser » ferait relancer les Finances pour un paiement qu'elles ont fait.
 */
export function etatRemise(r: RemiseBrute): EtatRemise {
  if (!r.aUnOrdre) return "VERSEE";
  if (r.transactionId) return "VERSEE";
  const o = r.ordre;
  // Un ordre disparu sans écriture n'a rien versé.
  if (!o) return "ANNULEE";
  if (o.status === "PAID") return "VERSEE";
  if (o.status === "CANCELLED") return "ANNULEE";
  if (o.centralStatus === "REFUSED") return "REFUSEE";
  // NOT_REQUIRED : la voie directe (22/12/2026) ; AWAITING_PROOF : née sans bon avant elle — à payer aussi, sans bon.
  if (o.centralStatus === "APPROVED" || o.centralStatus === "NOT_REQUIRED" || o.centralStatus === "AWAITING_PROOF") return "A_VERSER";
  return "EN_ATTENTE";
}

type Libelle = { label: string; tone: "warning" | "success" | "neutral" | "danger" };

export const ETAT_REMISE_LABEL: Record<EtatRemise, Libelle> = {
  EN_ATTENTE: { label: "En attente du centre de paiement", tone: "warning" },
  A_VERSER: { label: "À payer par les Finances", tone: "warning" },
  VERSEE: { label: "Versée", tone: "success" },
  REFUSEE: { label: "Refusé", tone: "danger" },
  ANNULEE: { label: "Annulée", tone: "neutral" },
};

/**
 * La remise attend-elle encore l'argent ? Elle n'est alors ni dans le fond, ni à solder — pour une remise
 * mensuelle : une rallonge comptée, elle, est dans le fond (`attendHorsDuFond`).
 */
export function remiseEnAttente(etat: EtatRemise): boolean {
  return etat === "EN_ATTENTE" || etat === "A_VERSER";
}

/**
 * LA RALLONGE ACCORDÉE COMPTE-T-ELLE DANS LE FOND ? (Direction, 06/12/2026) — oui, quel que soit l'état de son
 * argent, sauf refusée par le centre de paiement ou annulée.
 */
export function rallongeComptee(etat: EtatRemise): boolean {
  return etat !== "REFUSEE" && etat !== "ANNULEE";
}

/**
 * LA REMISE ATTEND-ELLE SON ARGENT EN DEHORS DU FOND ? — ni dans le fond, ni à solder, ni à confirmer. La remise
 * mensuelle en circuit, jamais une rallonge : comptée depuis son accord, elle se solde avec le fond ; seul son
 * dossier attend.
 */
export function attendHorsDuFond(etat: EtatRemise, rallonge: boolean): boolean {
  return !rallonge && remiseEnAttente(etat);
}

/**
 * UNE DÉPENSE PEUT-ELLE S'INSCRIRE SUR CETTE REMISE ? Pas, de préférence, sur une rallonge dont l'argent n'est pas
 * encore versé : le centre peut encore la refuser, et elle sortirait du fond avec ce qui y est imputé. Le fond la
 * compte en main ; la dépense va sur une autre remise en main quand il y en a une (`continuousCash`, `fundHandle`).
 */
export function remiseImputable(etat: EtatRemise, rallonge: boolean): boolean {
  return !rallonge || etat === "VERSEE";
}

/** Payée par les Finances, pas encore confirmée par le caissier : hors du solde, en attente de son geste. */
export const LIBELLE_A_CONFIRMER = "Versée — à confirmer par le caissier";

/** Ce que le DOSSIER d'une rallonge comptée attend encore — l'argent, lui, est dans la caisse depuis l'accord. */
const DOSSIER_RALLONGE: Partial<Record<EtatRemise, string>> = {
  EN_ATTENTE: "en attente du centre de paiement",
  A_VERSER: "à payer par les Finances",
};

/**
 * LE LIBELLÉ D'UNE REMISE, argent ET réception confondus — une seule lecture pour le bandeau et
 * l'historique. Versée mais non confirmée, elle ne se dit pas « versée » tout court : la somme n'est
 * pas encore dans la caisse, et c'est le caissier qu'on attend.
 *
 * UNE RALLONGE COMPTÉE (Direction, 06/12/2026) se dit « Comptée », suivie de ce que son dossier attend encore :
 * jamais « à confirmer », jamais « en attente » tout court — sa somme est dans la caisse.
 */
export function libelleRemise(etat: EtatRemise, status: PettyCashStatus, rallonge = false): Libelle {
  if (rallonge && rallongeComptee(etat)) {
    const dossier = DOSSIER_RALLONGE[etat];
    if (status === "CLOSED") return dossier ? { label: `Soldée — ${dossier}`, tone: "neutral" } : PETTY_CASH_STATUS_LABEL.CLOSED;
    return { label: dossier ? `Comptée — ${dossier}` : "Comptée — versée", tone: "success" };
  }
  if (etat !== "VERSEE") return ETAT_REMISE_LABEL[etat];
  if (status === "ALLOTTED") return { label: LIBELLE_A_CONFIRMER, tone: "warning" };
  return PETTY_CASH_STATUS_LABEL[status];
}

/**
 * LA PHRASE DU DOSSIER D'UNE RALLONGE COMPTÉE — ce qu'il attend encore, et de qui ; `null` quand il n'attend plus
 * rien. Elle ne dit jamais que la somme est hors de la caisse : elle y est depuis l'accord (Direction, 06/12/2026).
 */
export function dossierDeLaRallonge(etat: EtatRemise): string | null {
  switch (etat) {
    case "EN_ATTENTE":
      return "Son dossier de paiement attend l'autorisation du centre de paiement, puis le paiement des Finances.";
    case "A_VERSER":
      return "Elle attend son paiement par les Finances (« Paiements à faire »).";
    default:
      return null;
  }
}

/**
 * LE STATUT QUE LE FOND RETIENT POUR UNE REMISE — ou `null` quand elle reste hors du fond.
 *
 * Versée (ou d'avant la règle) : son statut, tel quel. Qui attend l'argent sans avoir jamais été reçue
 * reste dehors. Mais une remise CONFIRMÉE dont les Finances ont défait le paiement (« non payé » après
 * « payé ») n'est plus en main : elle compte comme « à confirmer » — sa somme sort du solde, et les
 * dépenses déjà faites dessus restent comptées (l'argent dépensé est sorti du tiroir, quoi qu'il arrive
 * au paiement). L'ignorer tout à fait ferait disparaître ces dépenses avec elle.
 *
 * UNE RALLONGE (Direction, 06/12/2026) : en main dès son accord, quel que soit l'état de son argent, qu'elle ait
 * été confirmée ou non — une seule fois. Refusée ou annulée, elle sort comme une remise qui attend : sa somme
 * quitte le solde, les dépenses déjà faites dessus restent comptées.
 */
export function statutPourLeFond(etat: EtatRemise, status: string, nbDepenses: number, rallonge = false): string | null {
  if (rallonge) {
    if (status === "CLOSED") return status;
    if (rallongeComptee(etat)) return "RECEIVED";
    return nbDepenses > 0 ? "ALLOTTED" : null;
  }
  if (!remiseEnAttente(etat)) return status;
  if (status === "RECEIVED" || nbDepenses > 0) return "ALLOTTED";
  return null;
}

/**
 * Le préfixe que le refus du centre écrit dans la note de la remise (`suitesDuRefus`, finances/actions-centre.ts) —
 * d'où l'écran relit le motif. Les deux phrases sont tenues ensemble par le banc `centre-paie-caisse-flow`.
 */
export const PREFIXE_REFUS_REMISE = "Refusée par le centre de paiement : ";

/** Le motif du refus, relu dans la note de la remise — `null` quand elle n'en porte pas. */
export function motifDuRefus(note: string | null): string | null {
  if (!note) return null;
  const i = note.lastIndexOf(PREFIXE_REFUS_REMISE);
  if (i < 0) return null;
  return note.slice(i + PREFIXE_REFUS_REMISE.length).trim() || null;
}

/** Une rallonge comptée ne se confirme pas : elle est dans la caisse depuis son accord (Direction, 06/12/2026). */
export const REFUS_CONFIRMATION_RALLONGE =
  "Cette rallonge compte dans la caisse depuis son accord : il n'y a pas de réception à confirmer — son paiement par les Finances ne fait que régulariser le dossier.";

/**
 * POURQUOI LA DÉTENTRICE NE PEUT PAS ENCORE CONFIRMER — ou `null` quand elle le peut.
 *
 * Chaque refus nomme ce qu'on attend, et de qui : « impossible » ferait chercher une panne là où
 * il n'y a qu'une étape en cours. Une rallonge comptée n'a rien à confirmer, à aucun moment : la confirmer
 * ne la compterait pas une seconde fois, mais attesterait un geste qui n'a plus de sens.
 */
export function refusConfirmationRemise(etat: EtatRemise, rallonge = false): string | null {
  if (rallonge && rallongeComptee(etat)) return REFUS_CONFIRMATION_RALLONGE;
  switch (etat) {
    case "VERSEE": return null;
    case "EN_ATTENTE":
      return "Cette remise attend encore l'autorisation du centre de paiement : la somme n'est pas partie, vous ne pouvez pas confirmer l'avoir reçue.";
    case "A_VERSER":
      return "Les Finances doivent encore verser cette remise. Vous confirmerez sa réception une fois la somme en main.";
    case "REFUSEE":
      return "Le centre de paiement a refusé cette remise : il n'y a rien à recevoir.";
    case "ANNULEE":
      return "Cette remise a été annulée : il n'y a rien à recevoir.";
  }
}

/** L'écart toléré entre l'accord d'une rallonge et la naissance de sa remise — le même geste, quelques instants. */
const FENETRE_ACCORD_MS = 10 * 60_000;
const AVANCE_TOLEREE_MS = 5_000;

/**
 * LA REMISE QU'UN ACCORD DE RALLONGE A FAIT NAÎTRE — relue sans lien en base.
 *
 * La demande (`PettyCashTopUpRequest`) ne nomme pas la remise que son accord crée : son `allotmentId` est la caisse
 * sur laquelle elle a été DEMANDÉE. Mais `decidePettyCashTopUp` écrit les deux dans le même geste — la décision
 * (`decidedAt`, `decidedById`, `amountGranted`), puis aussitôt la remise : même montant, même auteur, née juste après,
 * portant un ordre de rallonge. Chaque accord se rapproche donc de la PREMIÈRE remise de rallonge qui lui répond, et
 * chaque remise ne répond qu'à un accord. Rien trouvé (rallonge d'avant le centre, remise hors des lignes lues) :
 * l'accord reste sans remise, et l'écran s'en tient à la décision.
 */
export function apparierRallonges(
  accords: readonly { id: string; decidedAt: Date | null; decidedById: string | null; amountGranted: number | null }[],
  remises: readonly { id: string; createdAt: Date; createdById: string | null; amount: number; rallonge: boolean }[],
): Map<string, string> {
  const prises = new Set<string>();
  const out = new Map<string, string>();
  const tries = [...accords].filter((a) => a.decidedAt && a.amountGranted !== null && a.amountGranted > 0)
    .sort((a, b) => a.decidedAt!.getTime() - b.decidedAt!.getTime());
  const candidates = remises.filter((r) => r.rallonge).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const a of tries) {
    const t = a.decidedAt!.getTime();
    const r = candidates.find((c) => !prises.has(c.id)
      && c.amount === a.amountGranted
      && (c.createdById ?? null) === (a.decidedById ?? null)
      && c.createdAt.getTime() >= t - AVANCE_TOLEREE_MS
      && c.createdAt.getTime() <= t + FENETRE_ACCORD_MS);
    if (!r) continue;
    prises.add(r.id);
    out.set(a.id, r.id);
  }
  return out;
}

/**
 * LE BADGE D'UNE RALLONGE ACCORDÉE (Direction, 06/12/2026) — il dit si sa somme compte dans la caisse. `remise` est
 * l'état de l'argent de la remise que l'accord a fait naître (`apparierRallonges`) ; `null` quand elle n'est pas
 * retrouvée : le badge s'en tient alors à l'accord, comme avant.
 */
export function libelleRallongeAccordee(montant: string, remise: EtatRemise | null): Libelle {
  const accordee = `Accordée — ${montant}`;
  if (remise === null) return { label: accordee, tone: "success" };
  if (remise === "REFUSEE") return { label: `${accordee} · refusée par le centre de paiement`, tone: "danger" };
  if (remise === "ANNULEE") return { label: `${accordee} · annulée`, tone: "neutral" };
  return { label: `${accordee} · comptée dans la caisse`, tone: "success" };
}
