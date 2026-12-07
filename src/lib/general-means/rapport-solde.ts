import { continuousCash, type CashRemittance } from "@/lib/general-means/continuous-cash";
import { SANS_NATURE, type PartDeNature } from "@/lib/general-means/ecran";
import { ETAT_REMISE_LABEL, libelleRemise, type EtatRemise } from "@/lib/general-means/remise-centre";
import { formatDate, formatMontant } from "@/lib/utils";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE RAPPORT RÉCAPITULATIF D'UNE CAISSE SOLDÉE (Super Admin, 07/12/2026) — le MODÈLE, sans base ni PDF.
 *
 * « Quand Radia fait "Solder la caisse", je veux un rapport récapitulatif en PDF montrant tous les détails, tous les
 * bons et tout — le financier le voit aussi, et Radia peut s'en servir. »
 *
 * Ce module décide de ce que dit le rapport : les totaux FIGÉS au solde (`totauxDuSolde`, que `closePettyCash` écrit dans
 * la transaction qui clôt), la période couverte, les remises (remise mensuelle ou rallonge, l'état de leur argent, la
 * référence de leur ordre), les dépenses une par une, les totaux par nature, et l'ordre des annexes — chaque bon sous le
 * titre de sa ligne. Le chargement (`lib/exports/rapport-solde.ts`) et le dessin (`rapport-solde-pdf.ts`, serveur
 * seulement) n'en décident rien. L'écran de la caisse y lit aussi l'historique de ses soldes.
 *
 * Module PUR — testé sans base (`rapport-solde.test.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

/** Au centime — et jamais « -0 » (0,3 − 0,1 − 0,2 s'écrirait « -0 DZD »). */
const cents = (n: number): number => {
  const c = Math.round(n * 100) / 100;
  return c === 0 ? 0 : c;
};
/** « 07/12/2026 » — à l'heure d'Alger, comme tout l'ERP. */
export const jourDuRapport = (iso: string): string => formatDate(iso, { day: "2-digit", month: "2-digit", year: "numeric" });
const heure = (iso: string): string => formatDate(iso, { hour: "2-digit", minute: "2-digit" });
/** « 12 500,50 DZD » — exact, jamais arrondi (décision du 05/10/2026). */
export const dzd = (n: number): string => `${formatMontant(n)} DZD`;

// ── LES TOTAUX FIGÉS AU SOLDE ─────────────────────────────────────────────────────────────────

export interface TotauxDuSolde {
  /** Tout ce qui a été remis sur les remises soldées ensemble, rallonges comprises. */
  remitted: number;
  /** Dont les rallonges accordées. */
  topUpAmount: number;
  /** Ce qui était EN MAIN : remises confirmées reçues et rallonges comptées. */
  received: number;
  spent: number;
  /** Le reliquat rendu : en main moins dépensé. */
  remaining: number;
  remittanceCount: number;
  expenseCount: number;
}

/**
 * LES TOTAUX DU FOND À L'INSTANT DU SOLDE — le calcul même de l'écran et des actions (`continuousCash`), plus la part
 * des rallonges et le nombre de dépenses. Appelé sous le verrou du département, sur les remises que le solde clôt.
 */
export function totauxDuSolde(remises: readonly (CashRemittance & { rallonge: boolean })[]): TotauxDuSolde {
  const ouvertes = remises.filter((r) => r.status !== "CLOSED");
  const fond = continuousCash(ouvertes);
  return {
    remitted: cents(fond.remitted),
    topUpAmount: cents(ouvertes.filter((r) => r.rallonge).reduce((a, r) => a + r.amount, 0)),
    received: cents(fond.received),
    spent: cents(fond.spent),
    remaining: cents(fond.remaining),
    remittanceCount: fond.remittanceCount,
    expenseCount: ouvertes.reduce((a, r) => a + r.expenses.length, 0),
  };
}

// ── CE QUE LE CHARGEMENT LUI DONNE ────────────────────────────────────────────────────────────

/** Une remise soldée, telle que la base la garde. */
export interface RemiseDuRapport {
  id: string;
  /** L'instant de la remise (ISO). */
  remittedAt: string;
  amount: number;
  /** Lu sur l'ordre de la remise (`estUneRallonge`). */
  rallonge: boolean;
  /** Où en était l'argent (`etatRemise`). */
  centre: EtatRemise;
  receivedAt: string | null;
  /** La référence de son ordre de dépense (« OD-2026-123 ») — `null` pour une remise d'avant le centre de paiement. */
  reference: string | null;
  holder: string | null;
}

/** Une pièce jointe — un justificatif de dépense ou un bon de remise —, et ce que sa lecture en a dit. */
export interface PieceDuRapport {
  documentId: string;
  nom: string;
  /** Le fichier a-t-il pu être lu (image ou PDF) ? Sinon, il est listé « illisible », sans page. */
  lisible: boolean;
  /** Pourquoi il ne l'a pas été (« format non pris en charge », « fichier introuvable »…). */
  motif?: string | null;
}

export interface DepenseDuRapport {
  id: string;
  /** La date de la dépense (ISO). */
  date: string;
  label: string;
  amount: number;
  /** Les « précisions » saisies ou lues sur la facture (fournisseur, numéro) — le fournisseur n'a pas de champ à lui. */
  notes: string | null;
  /** La nature (catégorie budgétaire) du ticket — `natureDeLaDepense`. */
  nature: string | null;
  /** Le ticket découpé par nature, article par article — `partsParNature`. */
  parts: readonly PartDeNature[];
  pieces: readonly PieceDuRapport[];
}

export interface BonDuRapport {
  remiseId: string;
  piece: PieceDuRapport;
  /** La nature du justificatif de l'ordre (« bon de remise » le plus souvent). */
  nature: string;
}

export interface DonneesRapportSolde {
  societe: string | null;
  departement: string;
  solde: TotauxDuSolde & { id: string; closedAt: string; closedBy: string | null };
  remises: readonly RemiseDuRapport[];
  depenses: readonly DepenseDuRapport[];
  bons: readonly BonDuRapport[];
}

// ── CE QUE LE RAPPORT DIT ─────────────────────────────────────────────────────────────────────

export interface LigneRemise {
  date: string;
  nature: "Remise mensuelle" | "Rallonge";
  montant: number;
  etat: string;
  reference: string;
  detentrice: string;
}

export interface LigneDepense {
  rang: number;
  date: string;
  libelle: string;
  precision: string | null;
  nature: string;
  montant: number;
  /** Une pièce lue (✓), des pièces toutes illisibles, ou aucune pièce (—). */
  justificatif: "OUI" | "ILLISIBLE" | "NON";
  /** Les codes de ses annexes (« A1 », « A2 »). */
  annexes: string[];
}

export interface LigneNature { nature: string; montant: number; /** Part du dépensé, en % entier. */ part: number; depenses: number }

export interface Annexe {
  /** « A1 », « A2 »… — l'ordre du rapport. */
  code: string;
  genre: "JUSTIFICATIF" | "BON_DE_REMISE";
  /** La ligne dont c'est le bon : « 12/11/2026 · Ramettes de papier · 2 400 DZD ». */
  titre: string;
  /** « Dépense n° 3 — ticket.jpg » ; « OD-2026-123 — bon-de-remise.pdf ». */
  detail: string;
  documentId: string;
  nom: string;
  lisible: boolean;
  motif: string | null;
}

export interface ModeleRapportSolde {
  titre: string;
  sousTitre: string;
  /** Le pied de chaque page. */
  pied: string;
  identite: { libelle: string; valeur: string }[];
  synthese: {
    remis: number; dontRallonges: number; recu: number; depense: number; reliquat: number;
    /** Remis mais pas en main au solde (réception non confirmée) : hors du reliquat. */
    horsDeLaMain: number;
    nbRemises: number; nbDepenses: number;
  };
  /** Ce qui ne retombe pas entre les totaux figés au solde et les lignes relues — dit, jamais tu. */
  ecarts: string[];
  remises: LigneRemise[];
  totalRemises: number;
  depenses: LigneDepense[];
  totalDepenses: number;
  parNature: LigneNature[];
  annexes: Annexe[];
  nomDeFichier: string;
}

/** Le TITRE de la nature d'une remise — la rallonge se lit sur son ordre. */
export const natureDeLaRemise = (rallonge: boolean): LigneRemise["nature"] => (rallonge ? "Rallonge" : "Remise mensuelle");

/**
 * L'ÉTAT D'UNE REMISE AU SOLDE, en une phrase — l'argent et sa réception (la remise mensuelle, Super Admin 24/11/2026), ou
 * ce que le dossier d'une rallonge comptée attendait encore (Direction, 06/12/2026).
 */
export function etatDansLeRapport(r: Pick<RemiseDuRapport, "centre" | "rallonge" | "receivedAt">): string {
  if (r.rallonge) return libelleRemise(r.centre, "RECEIVED", true).label;
  if (r.centre !== "VERSEE") return ETAT_REMISE_LABEL[r.centre].label;
  return r.receivedAt ? `Versée, reçue le ${jourDuRapport(r.receivedAt)}` : "Versée — réception non confirmée";
}

const parDate = <T extends { date: string; id: string }>(a: T, b: T): number => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);

export function modeleDuRapport(d: DonneesRapportSolde): ModeleRapportSolde {
  const s = d.solde;
  const jourSolde = jourDuRapport(s.closedAt);
  const remises = [...d.remises].sort((a, b) => a.remittedAt.localeCompare(b.remittedAt) || a.id.localeCompare(b.id));
  const depenses = [...d.depenses].sort(parDate);
  const detentrices = [...new Set(remises.map((r) => r.holder).filter((h): h is string => Boolean(h)))];
  const debut = remises[0]?.remittedAt ?? s.closedAt;

  // LES ANNEXES, DANS L'ORDRE DU RAPPORT : les justificatifs des dépenses par date, puis les bons de remise.
  const annexes: Annexe[] = [];
  const code = () => `A${annexes.length + 1}`;
  const lignesDepenses: LigneDepense[] = depenses.map((e, i) => {
    const rang = i + 1;
    const codes: string[] = [];
    for (const p of e.pieces) {
      const c = code();
      codes.push(c);
      annexes.push({
        code: c, genre: "JUSTIFICATIF", titre: `${jourDuRapport(e.date)} · ${e.label} · ${dzd(e.amount)}`,
        detail: `Dépense n° ${rang} — ${p.nom}`, documentId: p.documentId, nom: p.nom, lisible: p.lisible, motif: p.motif ?? null,
      });
    }
    return {
      rang,
      date: jourDuRapport(e.date),
      libelle: e.label,
      precision: e.notes?.trim() ? e.notes.trim().slice(0, 160) : null,
      nature: e.nature ?? SANS_NATURE,
      montant: e.amount,
      justificatif: e.pieces.some((p) => p.lisible) ? "OUI" : e.pieces.length > 0 ? "ILLISIBLE" : "NON",
      annexes: codes,
    };
  });
  const remiseParId = new Map(remises.map((r) => [r.id, r]));
  const bons = [...d.bons].sort((a, b) => (remiseParId.get(a.remiseId)?.remittedAt ?? "").localeCompare(remiseParId.get(b.remiseId)?.remittedAt ?? ""));
  for (const b of bons) {
    const r = remiseParId.get(b.remiseId);
    if (!r) continue;
    const nature = b.nature.charAt(0).toUpperCase() + b.nature.slice(1);
    annexes.push({
      code: code(), genre: "BON_DE_REMISE",
      titre: `${nature} · ${natureDeLaRemise(r.rallonge).toLowerCase()} du ${jourDuRapport(r.remittedAt)} · ${dzd(r.amount)}`,
      detail: `${r.reference ? `${r.reference} — ` : ""}${b.piece.nom}`,
      documentId: b.piece.documentId, nom: b.piece.nom, lisible: b.piece.lisible, motif: b.piece.motif ?? null,
    });
  }

  // PAR NATURE — article par article (`partsParNature`) : un ticket « café + ramettes » compte dans les deux.
  const totalDepenses = cents(depenses.reduce((a, e) => a + e.amount, 0));
  const natures = new Map<string, { montant: number; depenses: Set<string> }>();
  for (const e of depenses) {
    const parts = e.parts.length > 0 ? e.parts : [{ nature: e.nature, amount: e.amount }];
    for (const p of parts) {
      const cle = p.nature ?? SANS_NATURE;
      const n = natures.get(cle) ?? { montant: 0, depenses: new Set<string>() };
      n.montant = cents(n.montant + p.amount);
      n.depenses.add(e.id);
      natures.set(cle, n);
    }
  }
  const parNature = [...natures.entries()]
    .map(([nature, n]) => ({ nature, montant: n.montant, depenses: n.depenses.size, part: totalDepenses > 0 ? Math.round((n.montant / totalDepenses) * 100) : 0 }))
    .filter((n) => n.montant !== 0)
    .sort((a, b) => b.montant - a.montant || a.nature.localeCompare(b.nature));

  const totalRemises = cents(remises.reduce((a, r) => a + r.amount, 0));
  // LES TOTAUX FIGÉS FONT FOI ; une ligne corrigée depuis se voit — le rapport ne recalcule pas en silence.
  const ecarts: string[] = [];
  if (totalDepenses !== s.spent || depenses.length !== s.expenseCount) {
    ecarts.push(`Les dépenses relues aujourd'hui (${depenses.length}, ${dzd(totalDepenses)}) ne sont plus celles arrêtées au solde (${s.expenseCount}, ${dzd(s.spent)}) : une dépense a été corrigée ou retirée depuis.`);
  }
  if (totalRemises !== s.remitted || remises.length !== s.remittanceCount) {
    ecarts.push(`Les remises relues aujourd'hui (${remises.length}, ${dzd(totalRemises)}) ne sont plus celles arrêtées au solde (${s.remittanceCount}, ${dzd(s.remitted)}).`);
  }

  const identite = [
    ...(d.societe ? [{ libelle: "Société", valeur: d.societe }] : []),
    { libelle: "Département", valeur: d.departement },
    { libelle: "Détenue par", valeur: detentrices.length ? detentrices.join(", ") : "—" },
    { libelle: "Période couverte", valeur: `du ${jourDuRapport(debut)} au ${jourSolde}` },
    { libelle: "Soldée", valeur: `le ${jourSolde} à ${heure(s.closedAt)}${s.closedBy ? ` par ${s.closedBy}` : ""}` },
  ];

  return {
    titre: "Caisse d'avance — rapport récapitulatif",
    sousTitre: `${d.societe ? `${d.societe} · ` : ""}${d.departement} · soldée le ${jourSolde}`,
    pied: `${d.societe ? `${d.societe} · ` : ""}Caisse d'avance soldée le ${jourSolde} — rapport récapitulatif`,
    identite,
    synthese: {
      remis: s.remitted, dontRallonges: s.topUpAmount, recu: s.received, depense: s.spent, reliquat: s.remaining,
      horsDeLaMain: cents(Math.max(0, s.remitted - s.received)),
      nbRemises: s.remittanceCount, nbDepenses: s.expenseCount,
    },
    ecarts,
    remises: remises.map((r) => ({
      date: jourDuRapport(r.remittedAt), nature: natureDeLaRemise(r.rallonge), montant: r.amount,
      etat: etatDansLeRapport(r), reference: r.reference ?? "—", detentrice: r.holder ?? "—",
    })),
    totalRemises,
    depenses: lignesDepenses,
    totalDepenses,
    parNature,
    annexes,
    nomDeFichier: `Caisse d'avance — ${d.departement} — soldée le ${jourSolde.replace(/\//g, "-")}.pdf`,
  };
}

// ── L'HISTORIQUE DE L'ÉCRAN ───────────────────────────────────────────────────────────────────

/** L'adresse du rapport récapitulatif d'un solde — un téléchargement (`/api/…`), jamais un lien de notification. */
export const cheminRapportSolde = (soldeId: string): string => `/api/moyens-generaux/solde/${encodeURIComponent(soldeId)}/rapport`;

/** Ce que dit l'historique des remises closes sans fiche de solde qui n'ont pas été refusées : elles n'ont pas de rapport. */
export const LIBELLE_SANS_RAPPORT = "Soldées avant le rapport récapitulatif : ces remises n'en ont pas.";

/**
 * L'HISTORIQUE DES REMISES SOLDÉES, PAR SOLDE — chaque solde avec ses remises, dans l'ordre où l'historique les montre ;
 * les remises closes sans fiche (soldées avant le rapport récapitulatif, ou refusées par le centre) forment un dernier
 * groupe, sans solde. Une remise qui désigne un solde absent de la liste rejoint ce groupe : on n'invente pas sa fiche.
 */
export function groupesDeLHistorique<R extends { soldeId: string | null }, S extends { id: string }>(
  remises: readonly R[], soldes: readonly S[],
): { solde: S | null; remises: R[] }[] {
  const parId = new Map(soldes.map((s) => [s.id, s]));
  const groupes = new Map<string, { solde: S | null; remises: R[] }>();
  for (const r of remises) {
    const solde = r.soldeId ? parId.get(r.soldeId) ?? null : null;
    const cle = solde?.id ?? "";
    const g = groupes.get(cle) ?? { solde, remises: [] };
    g.remises.push(r);
    groupes.set(cle, g);
  }
  const sansSolde = groupes.get("");
  return [...[...groupes.values()].filter((g) => g.solde !== null), ...(sansSolde ? [sansSolde] : [])];
}

/** Le groupe sans solde mérite-t-il la phrase « sans rapport » ? Oui s'il porte une remise soldée — pas seulement des refus. */
export function aDesRemisesSansRapport(remises: readonly { centre: EtatRemise }[]): boolean {
  return remises.some((r) => r.centre !== "REFUSEE" && r.centre !== "ANNULEE");
}
