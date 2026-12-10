import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { CASE_DOCUMENT_INTERNE } from "@/lib/legal/partie-exigee";
import { legalFields } from "@/app/(app)/legal/legal-fields";
import { createLegalDocument, updateLegalDocument } from "./legal-actions";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__documentInterne__";

/**
 * Le formulaire de Legal tel qu'il part : la case « Document interne » PRÉCÉDÉE de son témoin (« off »), puis « on »
 * si elle est cochée ; `undefined` = un formulaire qui n'offre pas la case (« Pièces liées » d'une fiche).
 */
function formulaire(values: Record<string, string>, caseInterne?: boolean): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  if (caseInterne !== undefined) {
    f.append(CASE_DOCUMENT_INTERNE, "off");
    if (caseInterne) f.append(CASE_DOCUMENT_INTERNE, "on");
  }
  return f;
}

/**
 * LE DOCUMENT INTERNE — vérifié depuis les vrais points d'entrée (recette du 10/12/2026, « Demande RH »).
 *
 * Une pièce propre à la société — un document RH, une note interne — n'a pas de partie extérieure à choisir dans
 * l'annuaire, et la personne des RH n'a pas toujours le droit d'y créer un contact : « Enregistrer » répondait
 * « Choisissez au moins une partie », sans issue. La case « Document interne — aucune partie extérieure » lève
 * l'exigence ; le bon de commande et la facture la gardent.
 */
suite("Legal — le document interne s'enregistre sans partie", () => {
  beforeAll(async () => {
    const u = await prisma.user.create({
      data: { name: `${TAG}admin`, email: `${TAG}admin@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" },
      select: { id: true },
    });
    ACTOR = { id: u.id, name: `${TAG}admin`, email: `${TAG}admin@t.dz`, role: "SUPER_ADMIN", access: await getAccess(u.id, "SUPER_ADMIN"), mustChangePassword: false };
  }, 60_000);

  afterAll(async () => {
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  }, 60_000);

  it("case cochée : la demande RH s'enregistre sans partie — et se corrige ensuite sans en exiger une", async () => {
    const titre = `${TAG} Demande RH — attestation de travail`;
    const r = await createLegalDocument(undefined, formulaire({ title: titre, kind: "OTHER" }, true));
    expect(r.ok, r.error).toBe(true);
    const doc = await prisma.legalDocument.findUniqueOrThrow({ where: { id: r.id! }, select: { kind: true, counterpartyIds: true, counterparty: true } });
    expect(doc.kind).toBe("OTHER");
    expect(doc.counterpartyIds).toEqual([]);
    expect(doc.counterparty ?? "").toBe("");

    // Rouverte pour correction, la case revient COCHÉE (rien n'est perdu à rouvrir la fiche)…
    const caseDeLaFiche = legalFields({ title: titre, kind: "OTHER" }, "edit", [], [], [], false, { options: [], canCreate: false, selected: [] })
      .find((c) => "name" in c && c.name === CASE_DOCUMENT_INTERNE);
    expect(caseDeLaFiche && "defaultChecked" in caseDeLaFiche ? caseDeLaFiche.defaultChecked : undefined).toBe(true);
    // … et la correction passe sans partie inventée.
    const corrigee = await updateLegalDocument(formulaire({ id: r.id!, title: titre, kind: "OTHER", notes: "Pour le dossier du salarié." }, true));
    expect(corrigee.ok, corrigee.error).toBe(true);

    // Décochée, toujours sans partie : refusée — et le refus nomme la case.
    const decochee = await updateLegalDocument(formulaire({ id: r.id!, title: titre, kind: "OTHER" }, false));
    expect(decochee.ok).toBe(false);
    expect(decochee.error).toContain("Cochez « Document interne — aucune partie extérieure »");
  });

  it("case décochée, sans partie : refusée, et le refus nomme le remède — la case", async () => {
    const r = await createLegalDocument(undefined, formulaire({ title: `${TAG} Note interne`, kind: "CONTRACT" }, false));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/^Choisissez au moins une partie/);
    expect(r.error).toContain("Cochez « Document interne — aucune partie extérieure »");
  });

  it("le bon de commande et la facture gardent leur partie, même la case cochée", async () => {
    const bc = await createLegalDocument(undefined, formulaire({ title: `${TAG} BC sans fournisseur`, kind: "PURCHASE_ORDER" }, true));
    expect(bc.ok).toBe(false);
    expect(bc.error).toMatch(/^Un bon de commande ne peut pas être un document interne/);
    const facture = await createLegalDocument(undefined, formulaire({ title: `${TAG} Facture sans partie`, kind: "INVOICE", direction: "OUT" }, true));
    expect(facture.ok).toBe(false);
    expect(facture.error).toMatch(/^Une facture ne peut pas être un document interne/);
    expect(await prisma.legalDocument.count({ where: { title: { in: [`${TAG} BC sans fournisseur`, `${TAG} Facture sans partie`] } } })).toBe(0);
  });

  it("un formulaire SANS la case (« Pièces liées » d'une fiche) : la phrase d'avant, qui ne nomme pas une case absente", async () => {
    const r = await createLegalDocument(undefined, formulaire({ title: `${TAG} Engagement d'une fiche`, kind: "CONTRACT" }));
    expect(r.ok).toBe(false);
    expect(r.error).toBe("Choisissez au moins une partie dans l'annuaire de l'entreprise (« Créer un contact » l'y ajoute si elle en est absente).");
  });
});
