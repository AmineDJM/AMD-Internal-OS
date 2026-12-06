import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { createInvoice, setInvoicePaid, updateInvoice } from "@/lib/actions/invoice-actions";
import { createLegalDocument } from "@/lib/actions/legal-actions";
import { memeNumeroDeFacture } from "./identite";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * UNE FACTURE NE S'ENREGISTRE — ET NE SE RÈGLE — QU'UNE FOIS (recette du 06/12/2026, défaut R4).
 *
 * En production, la facture FAC-NB-2027-0042 d'un consultant (déjà enregistrée et réglée le 01/12) a été saisie de
 * nouveau le 06/12, sans un mot, puis réglée une seconde fois : la garde des doublons ne jugeait que le FICHIER joint, et
 * un numéro tapé n'y vaut jamais « certain ». La règle neuve, jouée par les vrais points d'entrée :
 *   • le même numéro (écrit autrement compris) chez le même fournisseur — la règle des doublons du contrôle qualité
 *     (`memeEmetteur`) — est refusé à l'enregistrement, avec ou sans fichier, et à la modification ;
 *   • le même numéro chez un autre fournisseur passe : deux fournisseurs numérotent souvent pareil ;
 *   • une fiche dont la jumelle est déjà réglée ne se marque pas « Réglée » (les doublons d'avant la garde compris).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

describe("le même numéro de facture, tel qu'on le saisit (pur)", () => {
  it("se lit sur la clé du numéro, puis sur ses seules lettres et chiffres", () => {
    expect(memeNumeroDeFacture("FAC-NB-2027-0042", "fac nb 2027 42")).toBe(true);
    expect(memeNumeroDeFacture("FAC-NB-2027-0042", "FACNB20270042")).toBe(true);
    expect(memeNumeroDeFacture("Facture n° FA 2026/0012", "FA-2026-12")).toBe(true);
    expect(memeNumeroDeFacture("FA-2026-12", "FA-2026-21")).toBe(false);
    expect(memeNumeroDeFacture("12/2026", "2026/12")).toBe(false);
    expect(memeNumeroDeFacture(null, "FA-1")).toBe(false);
    expect(memeNumeroDeFacture("sans numéro", "sans numéro"), "sans chiffre, ce n'est pas un numéro").toBe(false);
  });
});

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = Date.now().toString(36);
const TAG = `__memeNumero${RUN}__`;
// Un numéro propre au banc : la garde lit TOUT le registre, un numéro fixe croiserait les restes d'un banc interrompu.
const NUM = `FAC-NB${RUN.toUpperCase()}-2027-0042`;
const CONSULTANT = `Dr ${TAG} Belkacemi`;

async function actorFor(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}

function fd(values: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}

suite("Une facture ne s'enregistre qu'une fois chez son fournisseur (recette 06/12/2026, R4)", () => {
  let adminId = "";
  let partieId = "";
  let premiere = "";

  beforeAll(async () => {
    adminId = (await prisma.user.create({ data: { name: `${TAG}admin`, email: `${TAG}admin@t.dz`, role: "SUPER_ADMIN", passwordHash: "x" }, select: { id: true } })).id;
    partieId = (await prisma.companyContact.create({ data: { name: `${TAG} Froid Industriel SPA`, kind: "Prestataire", createdById: adminId }, select: { id: true } })).id;
    ACTOR = await actorFor(adminId, "SUPER_ADMIN");
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const docs = await prisma.legalDocument.findMany({ where: { title: { startsWith: TAG } }, select: { id: true, settlementTxId: true } });
    await prisma.auditLog.deleteMany({ where: { entityId: { in: docs.map((d) => d.id) } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { title: { startsWith: TAG } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { id: { in: docs.map((d) => d.settlementTxId).filter((x): x is string => Boolean(x)) } } }).catch(() => {});
    await prisma.financeTransaction.deleteMany({ where: { label: { contains: TAG } } }).catch(() => {});
    await prisma.companyContact.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  }, 60_000);

  it("1. la première facture s'enregistre ; la même — numéro écrit autrement, sans fichier — chez le même fournisseur est refusée", async () => {
    const a = await createInvoice(undefined, fd({ title: `${TAG} honoraires avril`, number: NUM, counterparty: CONSULTANT, amount: "1800000", direction: "OUT" }));
    expect(a.ok, JSON.stringify(a)).toBe(true);
    premiere = a.id!;
    const autreEcriture = NUM.toLowerCase().replace(/-0042$/, " 42");
    const b = await createInvoice(undefined, fd({ title: `${TAG} honoraires avril (saisie de nouveau)`, number: autreEcriture, counterparty: CONSULTANT.toUpperCase(), amount: "1800000", direction: "OUT" }));
    expect(b.ok).toBe(false);
    expect(b.error).toMatch(new RegExp(`La facture n° ${autreEcriture} de .+ est déjà au registre`));
    expect(b.error).toMatch(/à régler\)/);
    expect(b.error).toMatch(/la ferait payer deux fois/);
    expect(await prisma.legalDocument.count({ where: { title: { startsWith: `${TAG} honoraires avril` } } }), "rien n'est écrit").toBe(1);
  });

  it("2. le même numéro chez un AUTRE fournisseur s'enregistre : deux fournisseurs numérotent souvent pareil", async () => {
    const c = await createInvoice(undefined, fd({ title: `${TAG} autre cabinet`, number: NUM, counterparty: `${TAG} Cabinet Conseil SARL`, amount: "250000", direction: "OUT" }));
    expect(c.ok, JSON.stringify(c)).toBe(true);
  });

  it("3. modifier une facture vers le numéro d'une autre, chez le même fournisseur, est refusé ; la garder telle quelle ne l'est pas", async () => {
    const d = await createInvoice(undefined, fd({ title: `${TAG} honoraires mai`, number: `${NUM}-B`, counterparty: CONSULTANT, amount: "900000", direction: "OUT" }));
    expect(d.ok, JSON.stringify(d)).toBe(true);
    const vers = await updateInvoice(fd({ id: d.id!, title: `${TAG} honoraires mai`, number: NUM, counterparty: CONSULTANT, amount: "900000", direction: "OUT" }));
    expect(vers.ok).toBe(false);
    expect(vers.error).toMatch(/est déjà au registre/);
    const telle = await updateInvoice(fd({ id: premiere, title: `${TAG} honoraires avril`, number: NUM, counterparty: CONSULTANT, amount: "1800000", direction: "OUT" }));
    expect(telle.ok, telle.error).toBe(true);
  });

  it("4. une fiche dont la jumelle est déjà réglée ne se marque pas « Réglée » — la même facture ne sort pas deux fois de la banque", async () => {
    const regle = await setInvoicePaid({ id: premiere, paidDate: new Date().toISOString() });
    expect(regle.ok, regle.error).toBe(true);
    // Le doublon d'AVANT la garde, tel que la production en garde un : écrit sans passer par elle.
    const jumelle = await prisma.legalDocument.create({
      data: { title: `${TAG} doublon d'avant la garde`, kind: "INVOICE", direction: "OUT", reference: NUM, counterparty: CONSULTANT, amount: 1_800_000, createdById: adminId, updatedById: adminId },
      select: { id: true },
    });
    const second = await setInvoicePaid({ id: jumelle.id, paidDate: new Date().toISOString() });
    expect(second.ok).toBe(false);
    expect(second.error).toMatch(/est déjà réglée le .+ sur une autre fiche du registre/);
    const apres = await prisma.legalDocument.findUniqueOrThrow({ where: { id: jumelle.id }, select: { paidDate: true, settlementTxId: true } });
    expect(apres).toEqual({ paidDate: null, settlementTxId: null });
  });

  it("5. Legal — « Nouvelle facture » : la même règle, sur la partie choisie dans l'annuaire", async () => {
    const num = `F-${RUN.toUpperCase()}-501`;
    const r = await createLegalDocument(undefined, fd({ title: `${TAG} maintenance climatisation`, kind: "INVOICE", reference: num, counterpartyIds: partieId, amount: "180000", direction: "OUT" }));
    expect(r.ok, r.error).toBe(true);
    const bis = await createLegalDocument(undefined, fd({ title: `${TAG} maintenance climatisation (bis)`, kind: "INVOICE", reference: num, counterpartyIds: partieId, amount: "180000", direction: "OUT" }));
    expect(bis.ok).toBe(false);
    expect(bis.error).toMatch(/est déjà au registre/);
  });
});
