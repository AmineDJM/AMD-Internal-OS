import { describe, it, expect } from "vitest";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { incrusterDetaille, lignesDuSceau } from "./incruster";
import { chargerMupdf } from "@/lib/artifact/adapters/pdf/adapter";
import type { Rect } from "./placement";
import { carteDepuisPixels, Integrale } from "./espace-libre";

/**
 * UN DOCUMENT RH SIGNÉ EN LIGNE (Direction, 20/12/2026) — la qualité « RH » de l'incrustation : UN signataire, UN bloc, un
 * sceau SANS QR ni adresse de vérification (une page publique montrerait les données d'un salarié). Les BC (deux signataires,
 * QR) gardent leurs bancs dans `incruster.test.ts`.
 */
function attestationDeTest(): Promise<Buffer> {
  return new Promise((ok) => {
    const doc = new PDFDocument({ size: "A4" });
    const morceaux: Buffer[] = [];
    doc.on("data", (c: Buffer) => morceaux.push(c));
    doc.on("end", () => ok(Buffer.concat(morceaux)));
    doc.text("ATTESTATION DE TRAVAIL", 200, 120);
    doc.text("Nous soussignés attestons que Madame KACI Lina est employée au sein de la société.", 60, 220, { width: 480 });
    doc.text("Fait à Alger le 20 décembre 2026", 340, 520);
    doc.text("La Directrice des Ressources Humaines", 340, 540);
    doc.end();
  });
}

const image = (couleur: string) => sharp({ create: { width: 300, height: 150, channels: 4, background: couleur } }).png().toBuffer();

async function encreDans(pdf: Buffer, r: Rect): Promise<number> {
  const mupdf = await chargerMupdf();
  const doc = new mupdf.PDFDocument(pdf);
  const pix = doc.loadPage(doc.countPages() - 1).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
  return new Integrale(carteDepuisPixels(pix.getPixels(), pix.getWidth(), pix.getHeight(), pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0), pix.getStride())).encre(r);
}

describe("incruster — un document RH, un signataire, sans QR", () => {
  it("le sceau sans adresse n'a pas de ligne « Vérifier », et prend la largeur du QR", () => {
    const avec = lignesDuSceau("Signé électroniquement par Sara BELHADJ, Directrice des Ressources Humaines\n20/12/2026 10:42 — empreinte 1a2b3c4d", "https://exemple.test/v/abc");
    const sans = lignesDuSceau("Signé électroniquement par Sara BELHADJ, Directrice des Ressources Humaines\n20/12/2026 10:42 — empreinte 1a2b3c4d", null);
    expect(avec.some((l) => l.texte.startsWith("Vérifier"))).toBe(true);
    expect(sans.some((l) => l.texte.startsWith("Vérifier"))).toBe(false);
    expect(sans).toHaveLength(2);
    expect(sans[0].taille).toBeGreaterThanOrEqual(avec[0].taille);
  });

  it("pose signature, cachet et sceau sur la dernière page, sans recouvrir le texte ni le chevaucher", async () => {
    const base = await attestationDeTest();
    const r = await incrusterDetaille(base, {
      qualite: "RH", signature: await image("#1d4ed8"), cachet: await image("#b91c1c"), urlVerification: null,
      mention: "Signé électroniquement par Sara BELHADJ, Directrice des Ressources Humaines\n20/12/2026 10:42 — empreinte 1a2b3c4d",
    });
    expect(r.emplacement.par).toBe("regle");
    const mupdf = await chargerMupdf();
    const doc = new mupdf.PDFDocument(r.pdf);
    expect(doc.countPages()).toBe(1);
    const page = doc.loadPage(0);
    expect(page.search("ATTESTATION DE TRAVAIL").length).toBe(1);
    expect(page.search("Directrice des Ressources Humaines").length).toBeGreaterThan(0);
    // Rien de neuf ne recouvre l'encre de la page d'avant.
    const pix = new mupdf.PDFDocument(base).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
    const I = new Integrale(carteDepuisPixels(pix.getPixels(), pix.getWidth(), pix.getHeight(), pix.getNumberOfComponents() + (pix.getAlpha() ? 1 : 0), pix.getStride()));
    for (const k of ["signature", "cachet", "sceau"] as const) {
      expect(I.encre(r.emplacement[k]), k).toBe(0);
      expect(await encreDans(r.pdf, r.emplacement[k]), k).toBeGreaterThan(0);
    }
    const chevauche = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    expect(chevauche(r.emplacement.signature, r.emplacement.sceau)).toBe(false);
    expect(chevauche(r.emplacement.cachet, r.emplacement.sceau)).toBe(false);
  }, 30_000);
});
