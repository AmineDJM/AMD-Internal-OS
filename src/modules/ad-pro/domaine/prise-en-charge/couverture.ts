import { cleDeNom } from "@/modules/referentiels/partage";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CE QUE LA PRISE EN CHARGE COUVRE, PROFESSIONNEL PAR PROFESSIONNEL (Direction, 06/12/2026).
 *
 * « Dans une prise en charge nationale ou internationale, on a la prise en charge de la billetterie, de l'hôtellerie, mais
 * également du déplacement, de l'alimentation, mais également le paiement de l'événement / du congrès. » Les postes disent
 * CE QUI est pris en charge ; la liste des professionnels dit POUR QUI — et chaque ligne porte ses puces : Billet, Hôtel,
 * Inscription, Visa, Repas, Per diem…
 *
 * D'où viennent les puces :
 *   • les FICHES des postes — un voyageur de la billetterie, une fiche de l'hôtellerie (ou toute fiche que porte un poste) —
 *     rapprochées du professionnel par sa Personne du référentiel (`personneId`), sinon par son NOM, mêmes mots, ordre, casse,
 *     accents et titres ignorés (`cleDeNom`, la règle des doublons de l'annuaire : « Dr BENSALEM Karima » ≡ « Karima
 *     Bensalem ») ;
 *   • un poste SANS fiche (une inscription, un per diem) qui NOMME le professionnel dans son libellé ou sa note — tous les
 *     mots de son nom y figurent ;
 *   • les prestations de son dossier détaillé (circuit d'avant), quand il en a.
 * Un poste sans fiche qui ne nomme personne couvre le GROUPE : il se dit une fois, au-dessus de la liste. Une fiche qui nomme
 * quelqu'un d'absent de la liste se dit aussi (« hors de la liste ») : un billet acheté pour une personne qu'on ne voit pas.
 *
 * Seuls les postes qui prennent en charge une PERSONNE comptent : billetterie, hôtellerie, déplacement, dîners et repas, et les
 * postes « Prestation », « Impression » (le poster d'un orateur) ou « Autre » (inscription, visa, per diem…, reconnus à leur
 * libellé — les préréglages de la prise en charge sont des postes « Autre »). Un stand, un symposium, une salle ou du
 * matériel sont des coûts de l'événement, pas une couverture. Un poste refusé ne couvre rien ; une prestation « sans objet »
 * non plus.
 *
 * Fonction PURE — testée (`couverture.test.ts`).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

export type CleCouverture = "BILLET" | "HOTEL" | "DEPLACEMENT" | "REPAS" | "INSCRIPTION" | "VISA" | "PER_DIEM" | "AUTRE";

const ORDRE: readonly CleCouverture[] = ["BILLET", "HOTEL", "DEPLACEMENT", "REPAS", "INSCRIPTION", "VISA", "PER_DIEM", "AUTRE"];

const LIBELLE: Record<Exclude<CleCouverture, "AUTRE">, string> = {
  BILLET: "Billet", HOTEL: "Hôtel", DEPLACEMENT: "Déplacement", REPAS: "Repas", INSCRIPTION: "Inscription", VISA: "Visa", PER_DIEM: "Per diem",
};

/** Les natures de poste qui prennent en charge une personne, et ce qu'elles couvrent ; `null` : le libellé le dira. */
const NATURES_COUVRANTES: ReadonlyMap<string, CleCouverture | null> = new Map<string, CleCouverture | null>([
  ["TICKETING", "BILLET"], ["ACCOMMODATION", "HOTEL"], ["TRAVEL", "DEPLACEMENT"], ["DINNER", "REPAS"], ["CATERING", "REPAS"],
  ["SERVICE", null], ["PRINTING", null], ["OTHER", null],
]);

/** Une prestation du dossier détaillé (`CareServiceKind`) ; absente ou `null` : le libellé le dira. */
const PRESTATIONS: ReadonlyMap<string, CleCouverture> = new Map<string, CleCouverture>([
  ["TICKET", "BILLET"], ["HOTEL", "HOTEL"], ["TRANSPORT", "DEPLACEMENT"], ["CATERING", "REPAS"], ["REGISTRATION", "INSCRIPTION"], ["VISA_FEE", "VISA"],
]);

/** Les mots d'un libellé qui disent ce qu'il couvre quand la nature ne le dit pas (« Inscription au congrès », « Frais de visa »). */
const PAR_LES_MOTS: readonly [RegExp, CleCouverture][] = [
  [/\binscription|\benregistrement|\bregistration/, "INSCRIPTION"],
  [/\bvisa/, "VISA"],
  [/\bper ?diem|\bindemnites? journalieres?/, "PER_DIEM"],
  [/\brepas|\bdejeuner|\bdiner|\brestauration|\btraiteur/, "REPAS"],
  [/\bbillet|\bvols?\b|\baerien/, "BILLET"],
  [/\bhotel|\bhebergement|\bnuitee/, "HOTEL"],
  [/\bdeplacement|\btransport|\btransfert|\btaxi|\bnavette|\blocation de voiture/, "DEPLACEMENT"],
];

const plier = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function cleParLesMots(libelle: string): CleCouverture | null {
  const t = plier(libelle);
  return PAR_LES_MOTS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** Une puce : ce qui est couvert, si c'est accordé, et ce qui la porte (au survol). */
export interface PuceCouverture {
  cle: CleCouverture;
  /** « Billet », « Hôtel »… ; pour ce que rien ne nomme, le libellé du poste lui-même (« Assurance voyage »). */
  libelle: string;
  /** Le poste est accordé par la Direction Marketing (ou la prestation d'avant, réglée). */
  accorde: boolean;
  /** Les postes (ou prestations) qui la portent — leurs libellés. */
  origines: string[];
}

export interface PosteCouvrant {
  kind: string;
  label: string;
  notes?: string | null;
  status: string;
  /** Les personnes de ses fiches (voyageurs, hébergements…) — vide : le poste ne nomme personne par fiche. */
  personnes: readonly { personneId: string | null; nom: string; prenom: string | null }[];
}

export interface ProfessionnelCouvert {
  id: string;
  personneId: string | null;
  nom: string;
  /** Les prestations de son dossier détaillé (circuit d'avant) — absentes pour une prise en charge en postes. */
  prestations?: readonly { serviceKind: string | null; label: string; status: string }[];
}

export interface Couverture {
  /** Les puces de chaque professionnel, par identifiant. */
  parProfessionnel: Record<string, PuceCouverture[]>;
  /** Les postes qui ne nomment personne : ils couvrent le groupe. */
  groupe: PuceCouverture[];
  /** Les personnes que les fiches des postes nomment, absentes de la liste des professionnels. */
  horsListe: { nom: string; puces: PuceCouverture[] }[];
}

/** Ajoute une puce à une liste : une même couverture ne se dit qu'une fois, accordée si l'un de ses postes l'est. */
function ajouter(liste: PuceCouverture[], p: PuceCouverture) {
  const deja = liste.find((x) => x.cle === p.cle && x.libelle === p.libelle);
  if (!deja) { liste.push({ ...p, origines: [...p.origines] }); return; }
  deja.accorde = deja.accorde || p.accorde;
  for (const o of p.origines) if (!deja.origines.includes(o)) deja.origines.push(o);
}

const trier = (l: PuceCouverture[]) => l.sort((a, b) => ORDRE.indexOf(a.cle) - ORDRE.indexOf(b.cle) || a.libelle.localeCompare(b.libelle, "fr"));

/** La puce d'un poste qui couvre une personne — `null` : le poste ne prend personne en charge (stand, salle…) ou est refusé. */
function puceDuPoste(p: PosteCouvrant): PuceCouverture | null {
  if (p.status === "REJECTED" || !NATURES_COUVRANTES.has(p.kind)) return null;
  const cle = NATURES_COUVRANTES.get(p.kind) ?? cleParLesMots(p.label) ?? "AUTRE";
  return { cle, libelle: cle === "AUTRE" ? p.label.trim() || "Autre" : LIBELLE[cle], accorde: p.status === "APPROVED", origines: [p.label] };
}

function puceDeLaPrestation(c: { serviceKind: string | null; label: string; status: string }): PuceCouverture | null {
  if (c.status === "WAIVED") return null;
  const cle = (c.serviceKind ? PRESTATIONS.get(c.serviceKind) : undefined) ?? cleParLesMots(c.label) ?? "AUTRE";
  return { cle, libelle: cle === "AUTRE" ? c.label.trim() || "Autre" : LIBELLE[cle], accorde: c.status === "SETTLED", origines: [c.label] };
}

/** Tous les mots du nom figurent dans le texte (au moins un mot) — un poste qui NOMME le professionnel. */
function nomme(texte: string, cle: string): boolean {
  if (!cle) return false;
  const mots = new Set(cleDeNom(texte).split(" "));
  return cle.split(" ").every((m) => mots.has(m));
}

/** LA COUVERTURE de chaque professionnel, du groupe, et ce que les fiches nomment hors de la liste. */
export function couvertureDesProfessionnels(professionnels: readonly ProfessionnelCouvert[], postes: readonly PosteCouvrant[]): Couverture {
  const parProfessionnel: Record<string, PuceCouverture[]> = Object.fromEntries(professionnels.map((p) => [p.id, []]));
  const cles = professionnels.map((p) => ({ id: p.id, personneId: p.personneId, cle: cleDeNom(p.nom) }));
  const groupe: PuceCouverture[] = [];
  const horsListe = new Map<string, { nom: string; puces: PuceCouverture[] }>();

  for (const poste of postes) {
    const puce = puceDuPoste(poste);
    if (!puce) continue;
    if (poste.personnes.length > 0) {
      for (const personne of poste.personnes) {
        const nom = [personne.prenom, personne.nom].filter((x) => x?.trim()).join(" ").trim();
        const cle = cleDeNom(nom);
        // La Personne du référentiel d'abord ; le nom ensuite.
        const qui = (personne.personneId ? cles.find((c) => c.personneId === personne.personneId) : undefined)
          ?? (cle ? cles.find((c) => c.cle === cle) : undefined);
        if (qui) ajouter(parProfessionnel[qui.id]!, puce);
        else if (cle) {
          const h = horsListe.get(cle) ?? { nom, puces: [] };
          ajouter(h.puces, puce);
          horsListe.set(cle, h);
        }
      }
      continue;
    }
    const texte = `${poste.label} ${poste.notes ?? ""}`;
    const nommes = cles.filter((c) => nomme(texte, c.cle));
    if (nommes.length === 0) ajouter(groupe, puce);
    for (const c of nommes) ajouter(parProfessionnel[c.id]!, puce);
  }

  for (const p of professionnels) {
    for (const c of p.prestations ?? []) {
      const puce = puceDeLaPrestation(c);
      if (puce) ajouter(parProfessionnel[p.id]!, puce);
    }
    trier(parProfessionnel[p.id]!);
  }
  return {
    parProfessionnel,
    groupe: trier(groupe),
    horsListe: [...horsListe.values()].map((h) => ({ nom: h.nom, puces: trier(h.puces) })).sort((a, b) => a.nom.localeCompare(b.nom, "fr")),
  };
}
