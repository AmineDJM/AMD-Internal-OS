import sharp from "sharp";
import type { Rect } from "./placement";

/** La page avec les candidats dessinés et numérotés (1, 2, 3…) — ce que Luna regarde. */
export async function apercuAnnote(apercu: Buffer, echelle: number, candidats: readonly Rect[]): Promise<Buffer> {
  const m = await sharp(apercu).metadata();
  const l = m.width ?? 1, h = m.height ?? 1;
  const cadres = candidats.map((r, i) => {
    const x = r.x * echelle, y = r.y * echelle, w = r.w * echelle, hh = r.h * echelle;
    return `<rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="rgba(220,38,38,0.08)" stroke="#dc2626" stroke-width="3"/>
      <circle cx="${x + 16}" cy="${y + 16}" r="14" fill="#dc2626"/>
      <text x="${x + 16}" y="${y + 22}" font-size="18" font-family="Arial, Helvetica, sans-serif" font-weight="bold" fill="white" text-anchor="middle">${i + 1}</text>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${l}" height="${h}">${cadres}</svg>`;
  return sharp(apercu).composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer();
}
