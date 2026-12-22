import sharp from "sharp";
import QRCode from "qrcode";
import { chargerMupdf } from "@/lib/artifact/adapters/pdf/adapter";
import { ajuster, matricePdf, placement, rectDuQuad, type QualitePlacement, type Rect } from "./placement";
import { carteDepuisPixels, candidatsDuBloc, Integrale, piecesDuBloc, placerSceau, type CarteEncre } from "./espace-libre";

/**
 * INCRUSTER UNE SIGNATURE EN LIGNE DANS LE PDF D'UN BC (Direction, 15/11/2026) — serveur seulement (mupdf, sharp).
 *
 * Sur la DERNIÈRE page : la signature et le cachet de la personne sous la mention « Signature et cachet », puis son SCEAU
 * au pied de la page — un QR qui ouvre la page de vérification, et la mention « Signé électroniquement par … le … ».
 * Le contenu existant de la page est enveloppé (`q … Q`) avant l'ajout : un état graphique laissé ouvert par le
 * générateur ne déplace jamais la signature. Rien d'autre n'est touché ; une signature précédente reste en place.
 *
 * UN DOCUMENT RH (20/12/2026) — qualité `RH` : un signataire unique (aucune place réservée à un second), et un sceau
 * SANS QR ni adresse de vérification (`urlVerification: null`) : une page publique montrerait les données d'un salarié.
 */

export interface Apposition {
  qualite: QualitePlacement;
  signature: Buffer;
  cachet: Buffer;
  /** « Signé électroniquement par Assia — Direction Marketing — le 15/11/2026 à 10:42 ». */
  mention: string;
  /** L'adresse de vérification portée par le QR — `null` : un sceau sans QR (document RH). */
  urlVerification: string | null;
}

const echapper = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

/** Le sceau : 900 × 200 px (sa place sur le PDF ne change pas), le texte à droite du QR (180 px). */
const L_SCEAU = 900;
const H_SCEAU = 200;
const X_TEXTE = 210;
export const LARGEUR_TEXTE_SCEAU = L_SCEAU - X_TEXTE - 20;
/** Une chasse moyenne PRUDENTE (DejaVu Sans, lettres accentuées comprises) : 0,6 em par caractère. */
export const CHASSE_SCEAU = 0.6;

/**
 * LES LIGNES DU SCEAU — chacune ENTIÈRE, à la plus grande taille qui tient dans la largeur (recette, 21/11/2026). Coupée à
 * 70 caractères et dessinée en 30 px, la mention sortait du sceau : la qualité, la date — et, pour un Super Admin, « en
 * suppléance » — n'étaient pas sur le PDF ; l'adresse de vérification imprimée perdait la fin de son jeton. La mention
 * arrive en lignes (`\n`) : le nom, la qualité, la date ; l'adresse de vérification suit.
 */
export function lignesDuSceau(mention: string, url: string | null): { texte: string; taille: number }[] {
  const textes = [...mention.split("\n").map((t) => t.trim()).filter(Boolean), ...(url ? [`Vérifier : ${url}`] : [])].map((t) => t.slice(0, 140));
  // SANS QR (document RH, 20/12/2026), le texte prend la largeur que le QR laissait.
  const largeur = url ? LARGEUR_TEXTE_SCEAU : L_SCEAU - X_TEXTE_SANS_QR - 20;
  return textes.map((texte, i) => {
    const plafond = i === 0 ? 30 : 24;
    const tient = Math.floor(largeur / (Math.max(1, texte.length) * CHASSE_SCEAU));
    return { texte, taille: Math.max(10, Math.min(plafond, tient)) };
  });
}

/** Le sceau sans QR : le texte part du bord. */
const X_TEXTE_SANS_QR = 24;

/**
 * LE SCEAU : QR + les lignes de la mention et l'adresse de vérification, rendu en PNG (le texte ne dépend d'aucune police du
 * PDF). Sans adresse (`null`, document RH) : les lignes seules, ni QR ni « Vérifier ».
 */
export async function imageDuSceau(mention: string, url: string | null): Promise<Buffer> {
  const qr = url ? await QRCode.toBuffer(url, { margin: 0, width: 180, errorCorrectionLevel: "M" }) : null;
  const xTexte = qr ? X_TEXTE : X_TEXTE_SANS_QR;
  const lignes = lignesDuSceau(mention, url);
  // Le bloc de texte, centré en hauteur ; le sceau ne grandit que si les lignes ne tiennent pas (jamais à quatre lignes).
  const hauteurs = lignes.map(({ taille }) => Math.round(taille * 1.4));
  const total = hauteurs.reduce((a, b) => a + b, 0);
  const h = Math.max(H_SCEAU, total + 24);
  let y = Math.round((h - total) / 2);
  const textes = lignes.map(({ texte, taille }, i) => {
    y += hauteurs[i];
    return `<text x="${xTexte}" y="${y - Math.round(taille * 0.3)}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${taille}" fill="#0f172a">${echapper(texte)}</text>`;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${L_SCEAU}" height="${h}">
    <rect width="100%" height="100%" fill="white" fill-opacity="0.92"/>
    <rect x="1" y="1" width="${L_SCEAU - 2}" height="${h - 2}" fill="none" stroke="#1d4ed8" stroke-width="3" rx="10"/>
    ${textes.join("")}
  </svg>`;
  const fond = sharp(Buffer.from(svg));
  return (qr ? fond.composite([{ input: qr, left: 10, top: 10 }]) : fond).png().toBuffer();
}

/** Une image prête à poser : PNG, fond transparent conservé, 800 px au plus. */
export async function normaliserImage(octets: Buffer): Promise<{ png: Buffer; l: number; h: number }> {
  const png = await sharp(octets).rotate().resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  const m = await sharp(png).metadata();
  return { png, l: m.width ?? 1, h: m.height ?? 1 };
}

/**
 * Combien d'états graphiques (`q`) un flux de contenu laisse ouverts — les chaînes littérales `( … )` et les données
 * d'images en ligne écartées d'abord, pour ne pas compter une lettre « q » de texte comme un opérateur.
 */
export function profondeurOuverte(flux: string): number {
  const sansTexte = flux.replace(/\((?:\\.|[^\\)])*\)/g, " ").replace(/BI[\s\S]*?EI/g, " ");
  let n = 0;
  for (const m of sansTexte.matchAll(/(?:^|\s)([qQ])(?=\s|$)/g)) n += m[1] === "q" ? 1 : -1;
  return n;
}

/**
 * QUI CHOISIT PARMI LES PLACES LIBRES — Luna d'ordinaire (`choix-ia.ts`). Elle reçoit la page rendue et les emplacements
 * candidats (tous LIBRES), et rend l'indice retenu, ou `null` (indisponible, réponse illisible) : la règle choisit alors.
 */
export type ChoisirEmplacement = (e: {
  apercu: Buffer; echelle: number; candidats: readonly Rect[]; qualite: QualitePlacement; ancre: Rect | null;
}) => Promise<number | null>;

/** Où la signature a été posée, et qui l'a décidé : Luna, la règle des places libres, ou le gabarit fixe (page sans place). */
export interface Emplacement { signature: Rect; cachet: Rect; sceau: Rect; par: "ia" | "regle" | "gabarit" }

export async function incruster(pdf: Buffer, a: Apposition, o: { choisir?: ChoisirEmplacement } = {}): Promise<Buffer> {
  return (await incrusterDetaille(pdf, a, o)).pdf;
}

/** Ce que ce module demande à mupdf (non typé) : rendre une page, lire ses pixels. */
interface PixmapMupdf {
  getPixels(): Uint8Array | Uint8ClampedArray; getWidth(): number; getHeight(): number; getStride(): number;
  getNumberOfComponents(): number; getAlpha(): boolean | number; asPNG(): Uint8Array;
}
interface PageMupdf { toPixmap(matrice: unknown, espace: unknown, alpha: boolean): PixmapMupdf }
type ModuleMupdf = Awaited<ReturnType<typeof chargerMupdf>>;

/** Le dessin d'une page en carte d'encre (un point = un pixel). */
function carteDeLaPage(mupdf: ModuleMupdf, page: PageMupdf): CarteEncre {
  const pix = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
  const composantes = pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0);
  return carteDepuisPixels(pix.getPixels(), pix.getWidth(), pix.getHeight(), composantes, pix.getStride());
}

/**
 * OÙ POSER — sur les places LIBRES de la page (`espace-libre.ts`) : le sceau dans sa moitié du pied (plus haut si le pied est
 * imprimé), puis le bloc signature + cachet sur l'emplacement libre que Luna juge le plus naturel, ou à défaut le mieux
 * classé par la règle. Une page sans aucune place libre garde le gabarit fixe d'avant (`placement.ts`).
 */
async function emplacement(
  mupdf: ModuleMupdf, page: PageMupdf,
  dims: { w: number; h: number }, ancre: Rect | null, qualite: QualitePlacement, choisir?: ChoisirEmplacement,
): Promise<Emplacement> {
  const I = new Integrale(carteDeLaPage(mupdf, page));
  // UN DOCUMENT RH (20/12/2026) n'a qu'un signataire : aucun second sceau n'est réservé.
  const autreSceau = qualite === "RH" ? null : placerSceau(I, qualite === "FINANCES" ? "DIRECTION_MARKETING" : "FINANCES");
  const sceau = placerSceau(I, qualite, autreSceau ? [autreSceau] : []);
  // Les deux sceaux sont réservés : le bloc ne prend la place ni du sien, ni de celui de l'autre signataire à venir.
  const candidats = candidatsDuBloc(I, qualite, ancre, autreSceau ? [sceau, autreSceau] : [sceau]);
  if (candidats.length === 0) {
    const g = placement(dims, ancre, qualite);
    return { ...g, par: "gabarit" };
  }
  let i = 0, par: Emplacement["par"] = "regle";
  if (choisir && candidats.length > 1) {
    const echelle = 1.5;
    const apercu = Buffer.from(page.toPixmap(mupdf.Matrix.scale(echelle, echelle), mupdf.ColorSpace.DeviceRGB, false).asPNG());
    const r = await choisir({ apercu, echelle, candidats: candidats.map((c) => c.bloc.rect), qualite, ancre }).catch(() => null);
    if (r !== null && Number.isInteger(r) && r >= 0 && r < candidats.length) { i = r; par = "ia"; }
  }
  return { ...piecesDuBloc(candidats[i].bloc), sceau, par };
}

export async function incrusterDetaille(pdf: Buffer, a: Apposition, o: { choisir?: ChoisirEmplacement } = {}): Promise<{ pdf: Buffer; emplacement: Emplacement }> {
  const mupdf = await chargerMupdf();
  const doc = new mupdf.PDFDocument(pdf);
  try {
    const n = doc.countPages();
    if (n < 1) throw new Error("PDF sans page.");
    // LA PAGE DE LA MENTION « Signature et cachet » (la dernière qui la porte) — d'ordinaire la dernière page ; quand le pied
    // d'identité a basculé seul sur une page suivante, la signature reste près de sa mention. Sans mention : la dernière page.
    let numero = n - 1, hits: number[][][] = [];
    for (let p = n - 1; p >= 0; p--) {
      const h = doc.loadPage(p).search("Signature et cachet") as number[][][];
      if (h.length > 0) { numero = p; hits = h; break; }
    }
    const page = doc.loadPage(numero);
    const [x0, y0, x1, y1] = page.getBounds() as number[];
    const dims = { w: x1 - x0, h: y1 - y0 };
    const ancre = hits.length > 0 ? rectDuQuad(hits[hits.length - 1][0]) : null;
    const ou = await emplacement(mupdf, page, dims, ancre ? { ...ancre, x: ancre.x - x0, y: ancre.y - y0 } : null, a.qualite, o.choisir);

    const sceau = await imageDuSceau(a.mention, a.urlVerification);
    const images: { nom: string; png: Buffer; rect: Rect }[] = [];
    for (const [nom, octets, rect] of [["SigAMD", a.signature, ou.signature], ["CachetAMD", a.cachet, ou.cachet], ["SceauAMD", sceau, ou.sceau]] as const) {
      const img = await normaliserImage(octets);
      images.push({ nom: `${nom}${a.qualite === "FINANCES" ? "F" : a.qualite === "RH" ? "R" : "M"}`, png: img.png, rect: ajuster(rect, img.l, img.h) });
    }

    const pageObj = page.getObject();
    let ressources = pageObj.getInheritable("Resources");
    if (!ressources || ressources.isNull()) {
      ressources = doc.newDictionary();
      pageObj.put("Resources", ressources);
    }
    ressources = ressources.resolve();
    let xobjets = ressources.get("XObject");
    if (!xobjets || xobjets.isNull()) {
      xobjets = doc.newDictionary();
      ressources.put("XObject", xobjets);
    }
    xobjets = xobjets.resolve();
    const ops: string[] = [];
    for (const im of images) {
      xobjets.put(im.nom, doc.addImage(new mupdf.Image(im.png)));
      const [ma, mb, mc, md, me, mf] = matricePdf(im.rect, dims.h).map((v) => Number(v.toFixed(3)));
      ops.push(`q ${ma} ${mb} ${mc} ${md} ${me} ${mf} cm /${im.nom} Do Q`);
    }
    // Envelopper le contenu existant : « q » avant, autant de « Q » après qu'il en faut pour refermer AUSSI les états que
    // le générateur aurait laissés ouverts (une translation oubliée déplacerait la signature), puis nos images.
    const contenus = pageObj.get("Contents");
    const flux: { readStream(): { asString(): string } }[] = [];
    if (contenus && contenus.isArray()) contenus.forEach((c: never) => flux.push(c));
    else if (contenus && !contenus.isNull()) flux.push(contenus);
    const ouverts = Math.max(0, flux.reduce((n, f) => n + profondeurOuverte(f.readStream().asString()), 0));
    const avant = doc.addStream("q\n", {});
    const apres = doc.addStream(`${"Q\n".repeat(ouverts + 1)}${ops.join("\n")}\n`, {});
    const tableau = doc.newArray();
    tableau.push(avant);
    if (contenus && contenus.isArray()) contenus.forEach((c: unknown) => tableau.push(c));
    else if (contenus && !contenus.isNull()) tableau.push(contenus);
    tableau.push(apres);
    pageObj.put("Contents", tableau);
    return { pdf: Buffer.from(doc.saveToBuffer("compress").asUint8Array()), emplacement: ou };
  } finally {
    doc.destroy?.();
  }
}
