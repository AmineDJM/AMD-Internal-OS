import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { demandesAuCentreAdPro } from "./infra/requetes/centre";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE PRESTATAIRE D'UN BC DU REGISTRE, À LA FICHE DU CENTRE (recette du 05/12/2026, défaut n° 30).
 *
 * Le BC « BC-RECETTE-0512-CO6 » d'un consulting nommait son fournisseur (Dr Nadir Belkacemi), et la fiche du centre
 * affichait « Prestataire — » : la ligne du centre ne reprenait pas la partie du BC. Le visa en attente est posé à la
 * main : l'aiguillage d'un BC vers le centre dépend du seuil des BC en vigueur, réglage global de la base, et
 * `ad-pro-centre-renvoi-flow.test.ts` le joue par le vrai chemin. Ici ne compte que ce que la ligne AFFICHE.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__centreprest__${Date.now()}`;

suite("Centre Ad & Pro — le prestataire d'un BC du registre (n° 30)", () => {
  const docs: string[] = [];

  afterAll(async () => {
    await prisma.adProGateVisa.deleteMany({ where: { entityType: "LEGAL_DOCUMENT", entityId: { in: docs } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: docs } } }).catch(() => {});
  });

  it("la ligne d'un BC du registre porte sa partie : la fiche n'affiche plus « Prestataire — »", async () => {
    const d = await prisma.legalDocument.create({
      data: {
        title: `${TAG} BC honoraires`, reference: `${TAG}CO6`, kind: "PURCHASE_ORDER",
        counterparty: "Dr Nadir Belkacemi (banc)", amount: 1_800_000, sourceType: "CONSULTING_CONTRACT",
      },
      select: { id: true },
    });
    docs.push(d.id);
    await prisma.adProGateVisa.create({ data: { entityType: "LEGAL_DOCUMENT", entityId: d.id, status: "PENDING", amount: 1_800_000 } });

    const ligne = (await demandesAuCentreAdPro()).find((l) => l.entityId === d.id);
    expect(ligne?.forme, "PRÉMISSE : le BC attend au centre").toBe("BC_LEGAL");
    expect(ligne?.prestataire).toBe("Dr Nadir Belkacemi (banc)");
  });
});
