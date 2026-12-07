import PDFDocument from "pdfkit";
import { dzd, type Annexe, type ModeleRapportSolde } from "@/lib/general-means/rapport-solde";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE RAPPORT RÉCAPITULATIF D'UNE CAISSE SOLDÉE, EN PDF (Super Admin, 07/12/2026). SERVEUR SEULEMENT.
 *
 * A4 portrait, sobre, du style du rapport du budget marketing : l'en-tête (société, département, détentrice, période,
 * « soldée le … par … »), la synthèse, les remises, les dépenses une par une, les totaux par nature, puis « Annexes — les
 * bons » : chaque justificatif sous le titre de sa ligne (date · libellé · montant), puis les bons de remise.
 *
 *   • Une IMAGE (photo de ticket) est redressée selon son EXIF, réduite à ~200 DPI et posée dans le cadre de sa page
 *     (`sharp`, puis pdfkit).
 *   • Un PDF garde ses pages VECTORIELLES : pdfkit dessine pour chacune une page titrée avec un cadre vide, puis `mupdf`
 *     pose la page d'origine dans ce cadre (un « Form XObject » : contenu et ressources greffés, /Rotate et CropBox
 *     respectés). Si la pose échoue, la page d'origine remplace la page titrée — rien ne se perd.
 *   • Une pièce qui ne se lit pas est listée « illisible », avec la raison, et n'a pas de page : le rapport ne tombe pas.
 *
 * Helvetica couvre le français sans police à embarquer — le texte passe par `texte()`, qui ramène tout à WinAnsi.
 * `pdfkit`, `sharp` et `mupdf` n'existent que côté Node : aucun composant client n'importe ce module
 * (`client-bundle-guard.test.ts`). Le modèle (ce que le rapport dit) est dans `rapport-solde.ts`, pur et testé.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

type MuPdf = typeof import("mupdf");
type DocMuPdf = InstanceType<MuPdf["PDFDocument"]>;
type Doc = PDFKit.PDFDocument;

/** Ce que la lecture d'un fichier en a fait — préparé AVANT le dessin, pour que l'index dise d'emblée ce qui est illisible. */
export type PieceLue =
  | { genre: "IMAGE"; octets: Buffer }
  | { genre: "PDF"; source: DocMuPdf; total: number; pages: number }
  | { genre: "ILLISIBLE"; motif: string };

/** Au-delà, les pages d'une même pièce sont comptées mais pas reproduites (un rapport n'est pas une archive). */
export const PAGES_MAX_PAR_PIECE = 30;

const ENCRE = "#18212F";
const GRIS = "#5B6676";
const TRAIT = "#D5DCE6";
const FOND = "#EEF2F7";
const ROUGE = "#C8323C";
const VERT = "#1E8A5A";
const AMBRE = "#eda100";

const L = 595.28, H = 841.89, M = 40;
const LARGEUR = L - 2 * M;
/** Le bas utile d'une page : sous cette ligne, le pied. */
const BAS = H - 58;
/** Le cadre où se pose une pièce, sous son titre (coordonnées pdfkit : origine en haut à gauche). */
const CADRE = { x: M, y: 122, w: LARGEUR, h: H - 122 - 52 };

const WIN_ANSI_EN_PLUS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");
/** Le texte ramené à ce que Helvetica (WinAnsi) sait écrire : espaces insécables, flèches et signes moins remplacés. */
export function texte(s: string): string {
  return s.normalize("NFC")
    .replace(/[    ]/g, " ").replace(/→/g, "->").replace(/[−‐‑]/g, "-").replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7e¡-ÿ]/g, (c) => (WIN_ANSI_EN_PLUS.has(c) ? c : "?"));
}

const detruire = (o: unknown) => (o as { destroy?: () => void } | null)?.destroy?.();

/** Les octets sont-ils un JPEG ou un PNG (ce que pdfkit lit tel quel) ? */
const jpegOuPng = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b.subarray(1, 4).toString("latin1") === "PNG");

/**
 * LIRE UNE PIÈCE — un PDF s'ouvre avec mupdf (ses annotations cuites dans la page), une image est redressée et réduite
 * avec sharp. Ne lève jamais : ce qui ne se lit pas rend `ILLISIBLE`, avec la raison à écrire dans le rapport.
 */
export async function lirePiece(octets: Buffer | null, absent = "fichier introuvable dans le stockage"): Promise<PieceLue> {
  if (!octets || octets.length === 0) return { genre: "ILLISIBLE", motif: absent };
  if (octets.subarray(0, 5).toString("latin1") === "%PDF-") {
    let source: DocMuPdf | null = null;
    try {
      const mupdf = await import("mupdf");
      source = new mupdf.PDFDocument(new Uint8Array(octets));
      if (source.needsPassword()) { detruire(source); return { genre: "ILLISIBLE", motif: "PDF protégé par mot de passe" }; }
      const total = source.countPages();
      if (total === 0) { detruire(source); return { genre: "ILLISIBLE", motif: "PDF sans page lisible" }; }
      // Les tampons, les champs remplis, les notes : ils font partie de la pièce telle qu'on l'a vue.
      try { source.bake(); } catch { /* une annotation abîmée n'empêche pas la page */ }
      return { genre: "PDF", source, total, pages: Math.min(total, PAGES_MAX_PAR_PIECE) };
    } catch {
      detruire(source);
      return { genre: "ILLISIBLE", motif: "PDF endommagé" };
    }
  }
  try {
    const sharp = (await import("sharp")).default;
    // Redressée selon l'EXIF (une photo de téléphone), réduite à ~200 DPI sur A4, fond blanc sous la transparence.
    const jpeg = await sharp(octets, { failOn: "none" })
      .rotate()
      .resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 82 })
      .toBuffer();
    return { genre: "IMAGE", octets: jpeg };
  } catch {
    if (jpegOuPng(octets)) return { genre: "IMAGE", octets };
    return { genre: "ILLISIBLE", motif: "format non pris en charge (ni image ni PDF)" };
  }
}

/** Rend la mémoire des PDF ouverts par `lirePiece`. */
export function libererPieces(pieces: ReadonlyMap<string, PieceLue>): void {
  for (const p of pieces.values()) if (p.genre === "PDF") detruire(p.source);
}

/** Ce que l'index et le tableau disent d'une pièce : son nombre de pages, ou pourquoi elle est illisible. */
export function etatDeLaPiece(p: PieceLue | undefined): string {
  if (!p || p.genre === "ILLISIBLE") return `illisible${p?.genre === "ILLISIBLE" ? ` — ${p.motif}` : ""}`;
  if (p.genre === "IMAGE") return "image, 1 page";
  return p.pages < p.total ? `PDF, ${p.pages} pages sur ${p.total}` : `PDF, ${p.total} page${p.total > 1 ? "s" : ""}`;
}

// ── Le dessin ───────────────────────────────────────────────────────────────────────────────

interface Colonne { t: string; w: number; droite?: boolean }
interface Style { taille: number; gras?: boolean; couleur?: string; droite?: boolean }

/**
 * UNE ligne de texte, coupée d'une ellipse quand elle déborde. pdfkit ne coupe qu'avec une HAUTEUR : avec une largeur
 * seule, il passe à la ligne — et un long libellé débordait sur la ligne suivante du tableau.
 */
function uneLigne(d: Doc, t: string, x: number, y: number, w: number, s: Style): void {
  d.fillColor(s.couleur ?? ENCRE).font(s.gras ? "Helvetica-Bold" : "Helvetica").fontSize(s.taille)
    .text(texte(t), x, y, { width: w, height: s.taille * 1.6, ellipsis: true, align: s.droite ? "right" : "left" });
}

class Redacteur {
  y = 0;
  constructor(readonly doc: Doc, readonly m: ModeleRapportSolde) {}

  /** La première page : le bandeau, comme le rapport du budget marketing. */
  bandeau(): void {
    const d = this.doc;
    d.rect(0, 0, L, 64).fill("#0B2545");
    d.rect(0, 64, L, 3).fill("#1B7F79");
    uneLigne(d, this.m.titre, M, 18, LARGEUR, { taille: 15, gras: true, couleur: "#FFFFFF" });
    uneLigne(d, this.m.sousTitre, M, 40, LARGEUR, { taille: 9, couleur: "#D8DEE6" });
    this.y = 84;
  }

  /** Une page suivante : un en-tête mince (le titre et la ligne de la caisse). */
  nouvellePage(): void {
    const d = this.doc;
    d.addPage({ size: "A4", margin: 0 });
    uneLigne(d, `${this.m.titre} · ${this.m.sousTitre}`, M, 24, LARGEUR, { taille: 8, couleur: GRIS });
    d.moveTo(M, 38).lineTo(L - M, 38).lineWidth(0.5).strokeColor(TRAIT).stroke();
    this.y = 52;
  }

  place(hauteur: number): void {
    if (this.y + hauteur > BAS) this.nouvellePage();
  }

  section(t: string): void {
    this.place(44);
    uneLigne(this.doc, t, M, this.y, LARGEUR, { taille: 11, gras: true });
    this.y += 17;
  }

  identite(): void {
    for (const l of this.m.identite) {
      uneLigne(this.doc, l.libelle, M, this.y + 1, 105, { taille: 8.5, couleur: GRIS });
      uneLigne(this.doc, l.valeur, M + 110, this.y, LARGEUR - 110, { taille: 10, gras: true });
      this.y += 15;
    }
    this.y += 8;
  }

  synthese(): void {
    const d = this.doc, s = this.m.synthese;
    const tuiles = [
      { l: "Total remis", v: dzd(s.remis), n: `dont rallonges ${dzd(s.dontRallonges)}`, rouge: false },
      { l: "Total dépensé", v: dzd(s.depense), n: `${s.nbDepenses} dépense${s.nbDepenses > 1 ? "s" : ""}`, rouge: false },
      { l: "Reliquat rendu", v: dzd(s.reliquat), n: s.reliquat < 0 ? "caisse dépassée" : `en main ${dzd(s.recu)}`, rouge: s.reliquat < 0 },
      { l: "Nombre de dépenses", v: String(s.nbDepenses), n: `sur ${s.nbRemises} remise${s.nbRemises > 1 ? "s" : ""}`, rouge: false },
    ];
    const ecart = 8, w = (LARGEUR - ecart * 3) / 4;
    tuiles.forEach((t, i) => {
      const x = M + i * (w + ecart);
      d.roundedRect(x, this.y, w, 52, 4).fill(FOND);
      uneLigne(d, t.l, x + 8, this.y + 7, w - 16, { taille: 8, couleur: GRIS });
      uneLigne(d, t.v, x + 8, this.y + 19, w - 16, { taille: 13, gras: true, couleur: t.rouge ? ROUGE : ENCRE });
      uneLigne(d, t.n, x + 8, this.y + 37, w - 16, { taille: 7.5, couleur: GRIS });
    });
    this.y += 60;
    if (s.horsDeLaMain > 0) {
      this.note(`Dont ${dzd(s.horsDeLaMain)} remis mais pas en main au solde (réception non confirmée) : hors du reliquat.`, GRIS);
    }
    for (const e of this.m.ecarts) this.note(e, AMBRE);
    this.y += 6;
  }

  /** Une note de plusieurs lignes, son liseré à gauche. */
  note(t: string, couleur: string): void {
    const d = this.doc;
    const h = d.font("Helvetica").fontSize(8.5).heightOfString(texte(t), { width: LARGEUR - 10 });
    this.place(h + 6);
    d.rect(M, this.y, 3, h + 2).fill(couleur);
    d.fillColor(ENCRE).font("Helvetica").fontSize(8.5).text(texte(t), M + 9, this.y + 1, { width: LARGEUR - 10 });
    this.y += h + 8;
  }

  entete(cols: readonly Colonne[]): void {
    this.doc.rect(M, this.y - 3, LARGEUR, 15).fill(FOND);
    let x = M;
    for (const c of cols) {
      uneLigne(this.doc, c.t, x + 3, this.y, c.w - 6, { taille: 8, gras: true, droite: c.droite });
      x += c.w;
    }
    this.y += 15;
  }

  /** Une ligne de tableau ; `dessus` reçoit (x, y) de chaque cellule pour ce que le texte ne dit pas (la coche). */
  ligne(cols: readonly Colonne[], valeurs: readonly (string | null)[], o: { gras?: boolean; sous?: (string | null)[]; rouge?: number[]; dessus?: (i: number, x: number, y: number) => void } = {}): void {
    const sous = o.sous?.some(Boolean) ?? false;
    const h = sous ? 25 : 15;
    if (this.y + h > BAS) { this.nouvellePage(); this.entete(cols); }
    let x = M;
    cols.forEach((c, i) => {
      const v = valeurs[i];
      if (v !== null && v !== undefined) {
        uneLigne(this.doc, v, x + 3, this.y, c.w - 6, { taille: 8.5, gras: o.gras, droite: c.droite, couleur: o.rouge?.includes(i) ? ROUGE : ENCRE });
      }
      const s = o.sous?.[i];
      if (s) uneLigne(this.doc, s, x + 3, this.y + 11, c.w - 6, { taille: 7, couleur: GRIS });
      o.dessus?.(i, x, this.y);
      x += c.w;
    });
    this.y += h;
    this.doc.moveTo(M, this.y - 3).lineTo(M + LARGEUR, this.y - 3).lineWidth(0.4).strokeColor(TRAIT).stroke();
  }

  coche(x: number, y: number): void {
    this.doc.save().moveTo(x, y + 4).lineTo(x + 3, y + 7.5).lineTo(x + 8.5, y).lineWidth(1.3).strokeColor(VERT).stroke().restore();
  }

  remises(): void {
    const m = this.m;
    this.section(`Les remises (${m.remises.length})`);
    const cols: Colonne[] = [{ t: "Date", w: 58 }, { t: "Nature", w: 82 }, { t: "Montant", w: 80, droite: true }, { t: "État", w: 160 }, { t: "Ordre", w: 70 }, { t: "Détenue par", w: 65 }];
    this.entete(cols);
    for (const r of m.remises) this.ligne(cols, [r.date, r.nature, dzd(r.montant), r.etat, r.reference, r.detentrice]);
    this.ligne(cols, ["Total", null, dzd(m.totalRemises), null, null, null], { gras: true });
    this.y += 10;
  }

  depenses(): void {
    const m = this.m;
    this.section(`Les dépenses (${m.depenses.length})`);
    if (m.depenses.length === 0) {
      uneLigne(this.doc, "Aucune dépense sur cette caisse.", M, this.y, LARGEUR, { taille: 9, couleur: GRIS });
      this.y += 22;
      return;
    }
    const cols: Colonne[] = [{ t: "N°", w: 24 }, { t: "Date", w: 54 }, { t: "Libellé", w: 196 }, { t: "Nature", w: 103 }, { t: "Montant", w: 76, droite: true }, { t: "Justificatif", w: 62 }];
    this.entete(cols);
    for (const e of m.depenses) {
      const lue = e.justificatif === "OUI";
      this.ligne(cols, [String(e.rang), e.date, e.libelle, e.nature, dzd(e.montant), lue ? null : e.justificatif === "ILLISIBLE" ? "illisible" : "—"], {
        sous: [null, null, e.precision, null, null, null],
        rouge: lue ? [] : [5],
        // LA COCHE : un trait dessiné (Helvetica n'a pas le glyphe ✓), puis les codes de ses annexes.
        dessus: (i, x, y) => {
          if (i !== 5 || !lue) return;
          this.coche(x + 3, y);
          uneLigne(this.doc, e.annexes.join(", "), x + 15, y + 0.5, 44, { taille: 7.5, couleur: GRIS });
        },
      });
    }
    this.ligne(cols, [null, null, "Total", null, dzd(m.totalDepenses), null], { gras: true });
    this.y += 10;
  }

  parNature(): void {
    const m = this.m;
    if (m.parNature.length === 0) return;
    this.section("Par nature");
    const cols: Colonne[] = [{ t: "Nature", w: 255 }, { t: "Dépenses", w: 70, droite: true }, { t: "Montant", w: 110, droite: true }, { t: "Part", w: 80, droite: true }];
    this.entete(cols);
    for (const n of m.parNature) this.ligne(cols, [n.nature, String(n.depenses), dzd(n.montant), `${n.part} %`]);
    this.ligne(cols, ["Total", null, dzd(m.totalDepenses), null], { gras: true });
    this.y += 10;
  }

  indexDesAnnexes(pieces: ReadonlyMap<string, PieceLue>): void {
    const m = this.m;
    this.section(`Annexes — les bons (${m.annexes.length})`);
    if (m.annexes.length === 0) {
      uneLigne(this.doc, "Aucune pièce jointe aux dépenses ni aux remises.", M, this.y, LARGEUR, { taille: 9, couleur: GRIS });
      this.y += 18;
      return;
    }
    const cols: Colonne[] = [{ t: "", w: 30 }, { t: "Ligne", w: 300 }, { t: "Pièce", w: 185 }];
    for (const a of m.annexes) {
      const etat = a.lisible ? etatDeLaPiece(pieces.get(a.documentId)) : `illisible${a.motif ? ` — ${a.motif}` : ""}`;
      this.ligne(cols, [a.code, a.titre, etat], { sous: [null, a.detail, null], rouge: a.lisible ? [] : [2] });
    }
  }

  /** L'en-tête d'une page d'annexe : son code, la ligne dont c'est le bon (sur deux lignes au plus), le fichier. */
  enteteAnnexe(a: Annexe, page: string | null): void {
    const d = this.doc;
    this.nouvellePage();
    const genre = a.genre === "JUSTIFICATIF" ? "Justificatif" : "Bon de remise";
    uneLigne(d, `Annexe ${a.code} — ${genre}`, M, this.y, LARGEUR, { taille: 8.5, couleur: GRIS });
    const titre = texte(a.titre);
    d.font("Helvetica-Bold").fontSize(11.5);
    const h = Math.min(d.heightOfString(titre, { width: LARGEUR }), 29);
    d.fillColor(ENCRE).text(titre, M, this.y + 13, { width: LARGEUR, height: 29, ellipsis: true });
    uneLigne(d, `${a.detail}${page ? ` — ${page}` : ""}`, M, this.y + 16 + h, LARGEUR, { taille: 8.5, couleur: GRIS });
    d.rect(CADRE.x, CADRE.y, CADRE.w, CADRE.h).lineWidth(0.5).strokeColor(TRAIT).stroke();
  }

  pieds(): void {
    const d = this.doc;
    const r = d.bufferedPageRange();
    for (let i = r.start; i < r.start + r.count; i++) {
      d.switchToPage(i);
      uneLigne(d, this.m.pied, M, H - 30, LARGEUR - 90, { taille: 7.5, couleur: GRIS });
      uneLigne(d, `Page ${i - r.start + 1} / ${r.count}`, L - M - 90, H - 30, 90, { taille: 7.5, couleur: GRIS, droite: true });
    }
  }
}

/** Une page d'origine à poser dans le cadre d'une page titrée. */
interface Pose { page: number; source: DocMuPdf; srcPage: number }

export async function rendreRapportSoldePdf(m: ModeleRapportSolde, pieces: ReadonlyMap<string, PieceLue>): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: texte(`${m.titre} — ${m.sousTitre}`) } });
  const morceaux: Buffer[] = [];
  doc.on("data", (c: Buffer) => morceaux.push(c));
  const fin = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(morceaux))));
  const r = new Redacteur(doc, m);

  r.bandeau();
  r.identite();
  r.synthese();
  r.remises();
  r.depenses();
  r.parNature();
  r.indexDesAnnexes(pieces);

  // LES ANNEXES — une page par image, une page titrée par page de PDF (posée ensuite par mupdf).
  const poses: Pose[] = [];
  for (const a of m.annexes) {
    const p = pieces.get(a.documentId);
    if (!a.lisible || !p || p.genre === "ILLISIBLE") continue;
    if (p.genre === "IMAGE") {
      r.enteteAnnexe(a, null);
      try {
        doc.image(p.octets, CADRE.x + 4, CADRE.y + 4, { fit: [CADRE.w - 8, CADRE.h - 8], align: "center", valign: "center" });
      } catch {
        doc.fillColor(ROUGE).font("Helvetica").fontSize(9).text(texte("Image illisible : le fichier n'a pas pu être reproduit."), CADRE.x + 10, CADRE.y + 10, { width: CADRE.w - 20 });
      }
      continue;
    }
    for (let k = 0; k < p.pages; k++) {
      r.enteteAnnexe(a, `page ${k + 1} sur ${p.total}`);
      poses.push({ page: doc.bufferedPageRange().count - 1, source: p.source, srcPage: k });
    }
  }
  r.pieds();
  doc.end();
  const base = await fin;
  return poses.length ? poserLesPages(base, poses) : base;
}

// ── mupdf : la page d'origine, posée dans son cadre ────────────────────────────────────────

const nombres = (o: { length: number; get(i: number): { asNumber(): number } }): number[] => {
  const out: number[] = [];
  for (let i = 0; i < o.length; i++) out.push(o.get(i).asNumber());
  return out;
};

/**
 * LA MATRICE qui pose la boîte (x0, y0, x1, y1) d'une page tournée de `rot` (sens horaire, comme l'affiche un lecteur) au
 * centre du cadre (fx, fy, fw, fh), en coordonnées PDF (origine en bas à gauche), à la plus grande échelle qui tient.
 */
export function matriceDePose(boite: readonly [number, number, number, number], rot: number, cadre: { fx: number; fy: number; fw: number; fh: number }): number[] {
  const [x0, y0, x1, y1] = boite;
  const w = x1 - x0, h = y1 - y0;
  const [dw, dh] = rot === 90 || rot === 270 ? [h, w] : [w, h];
  const s = Math.min(cadre.fw / dw, cadre.fh / dh);
  const ox = cadre.fx + (cadre.fw - dw * s) / 2, oy = cadre.fy + (cadre.fh - dh * s) / 2;
  if (rot === 90) return [0, -s, s, 0, ox - s * y0, oy + s * (x0 + w)];
  if (rot === 180) return [-s, 0, 0, -s, ox + s * (x0 + w), oy + s * (y0 + h)];
  if (rot === 270) return [0, s, -s, 0, ox + s * (y0 + h), oy - s * x0];
  return [s, 0, 0, s, ox - s * x0, oy - s * y0];
}

async function poserLesPages(base: Buffer, poses: readonly Pose[]): Promise<Buffer> {
  const mupdf = await import("mupdf");
  const out = new mupdf.PDFDocument(new Uint8Array(base));
  try {
    const cartes = new Map<DocMuPdf, ReturnType<DocMuPdf["newGraftMap"]>>();
    for (const p of poses) {
      const carte = cartes.get(p.source) ?? out.newGraftMap();
      cartes.set(p.source, carte);
      try {
        poser(out, carte, p);
      } catch (e) {
        // LA PAGE D'ORIGINE, TELLE QUELLE, à la place de la page titrée : la pièce reste au rapport.
        console.error("[rapport-solde] page de PDF non posée dans son cadre — reprise telle quelle", e);
        out.deletePage(p.page);
        out.graftPage(p.page, p.source, p.srcPage);
      }
    }
    return Buffer.from(out.saveToBuffer("garbage,compress").asUint8Array());
  } finally {
    detruire(out);
  }
}

function poser(out: DocMuPdf, carte: ReturnType<DocMuPdf["newGraftMap"]>, p: Pose): void {
  const page = p.source.findPage(p.srcPage);
  const media = nombres(page.getInheritable("MediaBox"));
  const crop = page.getInheritable("CropBox");
  const b = crop.isNull() ? media : nombres(crop);
  const boite = [Math.min(b[0]!, b[2]!), Math.min(b[1]!, b[3]!), Math.max(b[0]!, b[2]!), Math.max(b[1]!, b[3]!)] as const;
  const r = page.getInheritable("Rotate");
  const rot = (((r.isNull() ? 0 : r.asNumber()) % 360) + 360) % 360;

  // Le contenu de la page d'origine (un flux ou un tableau de flux), décodé, devient celui d'un Form XObject.
  const contenu = page.get("Contents");
  const flux: Buffer[] = [];
  if (contenu.isArray()) for (let i = 0; i < contenu.length; i++) flux.push(Buffer.from(contenu.get(i).readStream().asUint8Array()), Buffer.from("\n"));
  else if (contenu.isStream()) flux.push(Buffer.from(contenu.readStream().asUint8Array()));
  const forme = out.newDictionary();
  forme.put("Type", out.newName("XObject"));
  forme.put("Subtype", out.newName("Form"));
  forme.put("BBox", [...boite]);
  const ressources = page.getInheritable("Resources");
  if (!ressources.isNull()) forme.put("Resources", carte.graftObject(ressources));
  const xobjet = out.addStream(Buffer.concat(flux), forme);

  const cible = out.findPage(p.page);
  let res = cible.get("Resources");
  if (res.isNull()) { cible.put("Resources", out.newDictionary()); res = cible.get("Resources"); }
  let xs = res.get("XObject");
  if (xs.isNull()) { res.put("XObject", out.newDictionary()); xs = res.get("XObject"); }
  xs.put("PieceSolde", xobjet);

  // pdfkit laisse son repère retourné (« 1 0 0 -1 0 H cm ») actif en fin de page : son contenu passe entre q et Q, et la
  // pièce se pose dans le repère PDF d'origine.
  const m = matriceDePose(boite, rot, { fx: CADRE.x, fy: H - (CADRE.y + CADRE.h), fw: CADRE.w, fh: CADRE.h });
  const avant = out.addStream(Buffer.from("q\n"), out.newDictionary());
  const apres = out.addStream(Buffer.from(`\nQ\nq ${m.map((n) => n.toFixed(4)).join(" ")} cm /PieceSolde Do Q\n`), out.newDictionary());
  const anciens = cible.get("Contents");
  const tous = out.newArray();
  tous.push(avant);
  if (anciens.isArray()) for (let i = 0; i < anciens.length; i++) tous.push(anciens.get(i));
  else if (!anciens.isNull()) tous.push(anciens);
  tous.push(apres);
  cible.put("Contents", tous);
}
