import { describe, expect, it } from "vitest";
import PDFDocument from "pdfkit";
import { modeleDuRapport, type DonneesRapportSolde } from "./rapport-solde";
import { etatDeLaPiece, libererPieces, lirePiece, matriceDePose, rendreRapportSoldePdf, texte, type PieceLue } from "./rapport-solde-pdf";

/**
 * LE DESSIN DU RAPPORT RÉCAPITULATIF (Super Admin, 07/12/2026) — sans base : le texte ramené à ce qu'Helvetica écrit, la
 * pose d'une page tournée dans son cadre, la lecture des pièces (image, PDF, illisible), et un rapport entier relu par
 * mupdf : ses pages d'annexe, le texte VECTORIEL d'un reçu PDF posé dans son cadre, la pièce illisible listée.
 */

/** Un vrai PDF, fabriqué ici : chaque page porte son texte ; `tourner` met un /Rotate 90 sur la page voulue. */
async function pdf(pages: string[], tourner?: number): Promise<Buffer> {
  const d = new PDFDocument({ size: "A5", margin: 0 });
  const parts: Buffer[] = [];
  d.on("data", (c: Buffer) => parts.push(c));
  const fin = new Promise<Buffer>((r) => d.on("end", () => r(Buffer.concat(parts))));
  pages.forEach((t, i) => { if (i) d.addPage({ size: "A5", margin: 0 }); d.fontSize(18).text(t, 30, 40); });
  d.end();
  const brut = await fin;
  if (tourner === undefined) return brut;
  const mupdf = await import("mupdf");
  const doc = new mupdf.PDFDocument(new Uint8Array(brut));
  doc.findPage(tourner).put("Rotate", 90);
  return Buffer.from(doc.saveToBuffer("").asUint8Array());
}

async function png(): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp({ create: { width: 240, height: 320, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 0.6 } } }).png().toBuffer();
}

async function relire(octets: Buffer): Promise<string[]> {
  const mupdf = await import("mupdf");
  const doc = new mupdf.PDFDocument(new Uint8Array(octets));
  const pages: string[] = [];
  for (let i = 0; i < doc.countPages(); i++) pages.push(doc.loadPage(i).toStructuredText().asText());
  return pages;
}

describe("texte — ce qu'Helvetica (WinAnsi) sait écrire", () => {
  it("garde le français et la typographie WinAnsi, remplace le reste", () => {
    expect(texte("Café — « été » … œuvre N° 12 €")).toBe("Café — « été » … œuvre N° 12 €");
    expect(texte("12 400 DZD → reliquat −5")).toBe("12 400 DZD -> reliquat -5");
    expect(texte("مكتبة ✓")).toBe("????? ?");
    expect(texte("été")).toBe("été");
  });
});

describe("matriceDePose — une page, tournée ou non, centrée dans son cadre", () => {
  const cadre = { fx: 40, fy: 52, fw: 515, fh: 668 };
  const appliquer = (m: number[], x: number, y: number) => [m[0]! * x + m[2]! * y + m[4]!, m[1]! * x + m[3]! * y + m[5]!];
  const coins = (b: readonly [number, number, number, number]) => [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]]];

  it.each([0, 90, 180, 270])("rotation %i : les quatre coins tombent dans le cadre, et l'image est centrée", (rot) => {
    const boite = [10, 20, 430, 615] as const;
    const m = matriceDePose(boite, rot, cadre);
    const pts = coins(boite).map(([x, y]) => appliquer(m, x!, y!));
    const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
    for (const x of xs) { expect(x).toBeGreaterThanOrEqual(cadre.fx - 1e-6); expect(x).toBeLessThanOrEqual(cadre.fx + cadre.fw + 1e-6); }
    for (const y of ys) { expect(y).toBeGreaterThanOrEqual(cadre.fy - 1e-6); expect(y).toBeLessThanOrEqual(cadre.fy + cadre.fh + 1e-6); }
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(cadre.fx + cadre.fw / 2, 6);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(cadre.fy + cadre.fh / 2, 6);
  });

  it("rotation 90 : le haut de la page (y max) passe à droite, comme l'affiche un lecteur", () => {
    const m = matriceDePose([0, 0, 400, 600], 90, cadre);
    const [xHaut] = appliquer(m, 200, 600), [xBas] = appliquer(m, 200, 0);
    expect(xHaut!).toBeGreaterThan(xBas!);
  });
});

describe("lirePiece — ce qui se lit, et pourquoi le reste ne se lit pas", () => {
  it("absent, inconnu, PDF tronqué : illisibles, avec leur raison", async () => {
    expect(await lirePiece(null)).toEqual({ genre: "ILLISIBLE", motif: "fichier introuvable dans le stockage" });
    expect(await lirePiece(Buffer.from("bon 0.42"))).toEqual({ genre: "ILLISIBLE", motif: "format non pris en charge (ni image ni PDF)" });
    expect((await lirePiece(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x07]))).genre).toBe("ILLISIBLE");
  });

  it("une image devient un JPEG à fond blanc ; un PDF s'ouvre avec ses pages", async () => {
    const image = await lirePiece(await png());
    expect(image.genre).toBe("IMAGE");
    if (image.genre === "IMAGE") expect([image.octets[0], image.octets[1]]).toEqual([0xff, 0xd8]);
    const document = await lirePiece(await pdf(["UN", "DEUX"]));
    expect(document.genre === "PDF" ? [document.total, document.pages] : null).toEqual([2, 2]);
    expect(etatDeLaPiece(document)).toBe("PDF, 2 pages");
    libererPieces(new Map([["d", document]]));
  });
});

describe("rendreRapportSoldePdf — le rapport entier, relu", () => {
  it("synthèse, tableaux, index des annexes, une page par image, une page titrée par page de PDF — le reçu posé vectoriel", async () => {
    const d: DonneesRapportSolde = {
      societe: "Adventum", departement: "Moyens généraux",
      solde: { id: "s1", closedAt: "2026-12-07T13:32:00.000Z", closedBy: "Radia Kebir", remitted: 21_510, topUpAmount: 1_510, received: 21_510, spent: 5_400, remaining: 16_110, remittanceCount: 2, expenseCount: 2 },
      remises: [
        { id: "r1", remittedAt: "2026-11-02T09:00:00.000Z", amount: 20_000, rallonge: false, centre: "VERSEE", receivedAt: "2026-11-03T10:00:00.000Z", reference: "OD-2026-101", holder: "Radia Kebir" },
        { id: "r2", remittedAt: "2026-11-20T09:00:00.000Z", amount: 1_510, rallonge: true, centre: "SANS_BON", receivedAt: null, reference: "OD-2026-140", holder: "Radia Kebir" },
      ],
      depenses: [
        { id: "e1", date: "2026-11-10T08:00:00.000Z", label: "Ramettes de papier", amount: 2_400, notes: null, nature: "Papeterie", parts: [{ nature: "Papeterie", amount: 2_400 }],
          pieces: [{ documentId: "img", nom: "ticket.png", lisible: true }] },
        { id: "e2", date: "2026-11-15T08:00:00.000Z", label: "Café et eau", amount: 3_000, notes: "Épicerie El Baraka", nature: "Cuisine", parts: [{ nature: "Cuisine", amount: 3_000 }],
          pieces: [{ documentId: "doc", nom: "facture.pdf", lisible: true }, { documentId: "kaput", nom: "photo.heic", lisible: false, motif: "format non pris en charge (ni image ni PDF)" }] },
      ],
      bons: [],
    };
    const pieces = new Map<string, PieceLue>([
      ["img", await lirePiece(await png())],
      ["doc", await lirePiece(await pdf(["FACTURE-RECTO-4471", "FACTURE-VERSO-4471"], 1))],
      ["kaput", await lirePiece(Buffer.from("pas une image"))],
    ]);
    try {
      const sortie = await rendreRapportSoldePdf(modeleDuRapport(d), pieces);
      expect(sortie.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      const pages = await relire(sortie);
      const resume = pages.findIndex((t) => t.includes("Annexe A1"));
      expect(resume, "les annexes suivent la synthèse").toBeGreaterThan(0);
      // Une page pour l'image, deux pour la facture PDF ; la pièce illisible n'en a pas.
      expect(pages.length - resume).toBe(3);
      expect(pages[0]).toContain("Caisse d'avance — rapport récapitulatif");
      expect(pages[0]).toContain("Soldée");
      const tout = pages.join("\n");
      expect(tout).toContain("illisible — format non pris en charge");
      expect(pages[resume + 1]).toContain("FACTURE-RECTO-4471");
      expect(pages[resume + 2]).toContain("FACTURE-VERSO-4471");
      expect(pages[resume + 2]).toContain("page 2 sur 2");
      expect(pages.at(-1)).toContain(`Page ${pages.length} / ${pages.length}`);
    } finally {
      libererPieces(pieces);
    }
  }, 30_000);
});
