import { describe, it, expect } from "vitest";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { incrusterDetaille } from "./incruster";
import { chargerMupdf } from "@/lib/artifact/adapters/pdf/adapter";
import type { Rect } from "./placement";
import { carteDepuisPixels, Integrale } from "./espace-libre";

/** Un BC minimal : deux pages, la mention « Signature et cachet » sur la dernière. */
function bcDeTest(): Promise<Buffer> {
  return new Promise((ok) => {
    const doc = new PDFDocument({ size: "A4" });
    const morceaux: Buffer[] = [];
    doc.on("data", (c: Buffer) => morceaux.push(c));
    doc.on("end", () => ok(Buffer.concat(morceaux)));
    doc.text("BON DE COMMANDE N° 047/DG/2026");
    doc.addPage();
    // Un état graphique laissé ouvert : la signature ne doit pas en hériter.
    doc.save().translate(40, 40);
    doc.text("Pour Adventum Pharma", 340, 560);
    doc.text("Signature et cachet", 340, 580);
    doc.end();
  });
}

const image = (couleur: string) =>
  sharp({ create: { width: 300, height: 150, channels: 4, background: couleur } }).png().toBuffer();

async function pixelSombre(pdf: Buffer, r: { x: number; y: number; w: number; h: number }): Promise<boolean> {
  const mupdf = await chargerMupdf();
  const doc = new mupdf.PDFDocument(pdf);
  const page = doc.loadPage(doc.countPages() - 1);
  const pix = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
  const px = pix.getPixels(), n = pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0);
  // Le centre du quart gauche : la signature, jamais recouverte par le cachet posé à sa droite.
  const cx = Math.round(r.x + r.w / 4), cy = Math.round(r.y + r.h / 2);
  const i = cy * pix.getStride() + cx * n;
  return px[i] + px[i + 1] + px[i + 2] < 600;
}

/** L'encre d'un rectangle de la dernière page (le sceau est blanc par endroits : on compte, on ne pioche pas un pixel). */
async function encreDans(pdf: Buffer, r: Rect): Promise<number> {
  const mupdf = await chargerMupdf();
  const doc = new mupdf.PDFDocument(pdf);
  const pix = doc.loadPage(doc.countPages() - 1).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
  return new Integrale(carteDepuisPixels(pix.getPixels(), pix.getWidth(), pix.getHeight(), pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0), pix.getStride())).encre(r);
}

describe("incruster une signature en ligne dans un BC", () => {
  it("pose signature, cachet et sceau sur la dernière page, sans perdre le texte ; les deux signataires se suivent", async () => {
    const base = await bcDeTest();
    const signature = await image("#1d4ed8");
    const cachet = await image("#b91c1c");
    const commun = { signature, cachet, urlVerification: "https://exemple.test/verifier-bc/abc" };
    const dm = await incrusterDetaille(base, { ...commun, qualite: "DIRECTION_MARKETING", mention: "Signé électroniquement par Assia — Direction Marketing" });
    const fi = await incrusterDetaille(dm.pdf, { ...commun, qualite: "FINANCES", mention: "Signé électroniquement par Redouane — Finances" });
    const apresFi = fi.pdf;

    const mupdf = await chargerMupdf();
    const doc = new mupdf.PDFDocument(apresFi);
    expect(doc.countPages()).toBe(2);
    const page = doc.loadPage(1);
    expect(page.search("Signature et cachet").length).toBe(1);
    for (const e of [dm.emplacement, fi.emplacement]) {
      expect(e.par).toBe("regle");
      expect(await pixelSombre(apresFi, e.signature)).toBe(true);
      expect(await encreDans(apresFi, e.sceau)).toBeGreaterThan(0);
    }
    // Deux signataires, deux places : ni les blocs ni les sceaux ne se recouvrent.
    const chevauche = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(chevauche(dm.emplacement.cachet, fi.emplacement.cachet)).toBe(false);
    expect(chevauche(dm.emplacement.signature, fi.emplacement.signature)).toBe(false);
    expect(chevauche(dm.emplacement.sceau, fi.emplacement.sceau)).toBe(false);
  }, 30_000);

  it("NE RECOUVRE JAMAIS UN TEXTE : le pied d'identité imprimé sous la mention reste lisible (recette du 01/12/2026)", async () => {
    // La mise en page des BC de la fabrique : la mention, puis 30 points plus bas le pied d'identité de la société.
    const base = await new Promise<Buffer>((ok) => {
      const doc = new PDFDocument({ size: "A4" });
      const morceaux: Buffer[] = [];
      doc.on("data", (c: Buffer) => morceaux.push(c));
      doc.on("end", () => ok(Buffer.concat(morceaux)));
      doc.text("Arrêté le présent bon de commande à la somme de : Cent mille dinars.", 60, 500);
      doc.text("Pour SARL ADVENTUM Pharma", 340, 560).text("Assia Abdelaziz", 340, 575).text("Direction Marketing", 340, 590);
      doc.text("Signature et cachet", 340, 630);
      doc.fontSize(8).text("SARL ADVENTUM Pharma — Siège Social : Chéraga — RC 16/00 1019094 B 23 — NIF 002316101909460", 60, 668, { width: 480, align: "center" });
      doc.end();
    });
    const signature = await image("#1d4ed8");
    const cachet = await image("#b91c1c");
    const commun = { signature, cachet, urlVerification: "https://exemple.test/verifier-bc/abc" };
    const dm = await incrusterDetaille(base, { ...commun, qualite: "DIRECTION_MARKETING", mention: "Assia" });
    const fi = await incrusterDetaille(dm.pdf, { ...commun, qualite: "FINANCES", mention: "Redouane" });

    // L'encre de la page AVANT signature, sous chaque image posée : zéro point.
    const mupdf = await chargerMupdf();
    const page = new mupdf.PDFDocument(base).loadPage(0);
    const pix = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
    const I = new Integrale(carteDepuisPixels(pix.getPixels(), pix.getWidth(), pix.getHeight(), pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0), pix.getStride()));
    for (const e of [dm.emplacement, fi.emplacement]) {
      for (const r of [e.signature, e.cachet, e.sceau]) expect(I.encre(r)).toBe(0);
    }
  }, 30_000);

  it("le choix de Luna est suivi s'il désigne un candidat ; hors liste, la règle reprend la main", async () => {
    const base = await bcDeTest();
    const signature = await image("#1d4ed8");
    const cachet = await image("#b91c1c");
    const a = { signature, cachet, urlVerification: "https://exemple.test/verifier-bc/abc", qualite: "DIRECTION_MARKETING" as const, mention: "Assia" };
    let vus: readonly Rect[] = [];
    const parIa = await incrusterDetaille(base, a, { choisir: async ({ candidats }) => { vus = candidats; return candidats.length - 1; } });
    expect(parIa.emplacement.par).toBe("ia");
    expect(vus.length).toBeGreaterThan(1);
    expect(parIa.emplacement.signature.x).toBeCloseTo(vus[vus.length - 1].x, 5);
    const horsListe = await incrusterDetaille(base, a, { choisir: async () => 99 });
    expect(horsListe.emplacement.par).toBe("regle");
    const enPanne = await incrusterDetaille(base, a, { choisir: async () => { throw new Error("Luna indisponible"); } });
    expect(enPanne.emplacement.par).toBe("regle");
  }, 30_000);
});
