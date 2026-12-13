import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { deciderConformiteSupport, transmettreBatSupport } from "./promo-conformite-actions";
import { fileConformiteSupports } from "@/lib/queries/promo-conformite";
import { chargerPageStock } from "@/lib/queries/promo-stock";
import { REFUS_CONFORMITE, refusSortieConformite } from "@/lib/promo/conformite";
import { doter, transferer } from "./promo-stock-actions";
import { remettreAuMedecin, reserverPourEvenement, sousVerrou } from "@/lib/promo/stock-ecriture";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = "__conf__";

async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  const access = await getAccess(id, u.role as SessionUser["role"]);
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], secondaryRole: u.secondaryRole as SessionUser["role"] | null, access, mustChangePassword: false } as CurrentUser;
}

const bat = (nom: string) => new File([Buffer.from(`%PDF-1.4\n% ${nom} ${Date.now()}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`)], nom, { type: "application/pdf" });
const form = (champs: Record<string, string | File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(champs)) fd.set(k, v);
  return fd;
};

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA CONFORMITÉ D'UN SUPPORT DU STOCK DE BOUT EN BOUT (Direction, 13/12/2026 — « Visa et BAT du support »),
 * par les VRAIES actions :
 *
 *   dm    directrice de la Direction Marketing (tient le magasin) — transmet le BAT
 *   pm2   membre de la Direction Marketing, sous dm — ne transmet pas
 *   pha   pharmacien de l'information médicale — décide
 *   k1    délégué médical — ni l'un ni l'autre, et ne voit pas la file
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Stock promotionnel — la conformité de chaque support (visa et BAT)", () => {
  const ids: Record<string, string> = {};
  let article = "";

  beforeAll(async () => {
    await nettoyer();
    const faire = (nom: string, role: string) =>
      prisma.user.create({ data: { name: `${TAG}${nom}`, email: `${TAG}${nom}@t.dz`, role: role as never, passwordHash: "x" } });
    const [dm, pm2, pha, k1] = await Promise.all([
      faire("dm", "PRODUCT_MANAGER"), faire("pm2", "PRODUCT_MANAGER"), faire("pha", "MEDICAL_INFO_PHARMACIST"), faire("k1", "MEDICAL_DELEGATE"),
    ]);
    const k2 = await faire("k2", "MEDICAL_DELEGATE");
    Object.assign(ids, { dm: dm.id, pm2: pm2.id, pha: pha.id, k1: k1.id, k2: k2.id });
    const eDm = await prisma.employee.create({ data: { fullName: `${TAG}dm`, userId: dm.id }, select: { id: true } });
    await prisma.employee.create({ data: { fullName: `${TAG}pm2`, userId: pm2.id, managerId: eDm.id } });
    const p = await prisma.product.create({
      data: { code: `${TAG}P1`, canonicalName: `${TAG}Nivolex`, dci: `${TAG}nivolumab`, identityKey: `${TAG}nivolex` } as never,
      select: { id: true },
    });
    const cat = await prisma.promoCatalogueArticle.create({
      data: { reference: `${TAG}CAT`, nom: `${TAG}Fiche posologique`, famille: "CONSOMMABLE", exigeProduit: true }, select: { id: true },
    });
    const it = await prisma.promoStockItem.create({
      data: { catalogueId: cat.id, name: `${TAG}Fiche posologique`, produitsCle: p.id, produits: { create: { productId: p.id } } },
      select: { id: true },
    });
    article = it.id;
  });

  afterAll(async () => {
    await nettoyer();
  });

  async function nettoyer() {
    const users = await prisma.user.findMany({ where: { email: { startsWith: TAG } }, select: { id: true } });
    const uids = users.map((u) => u.id);
    const cat = await prisma.promoCatalogueArticle.findMany({ where: { nom: { startsWith: TAG } }, select: { id: true } });
    const items = cat.length ? await prisma.promoStockItem.findMany({ where: { catalogueId: { in: cat.map((c) => c.id) } }, select: { id: true } }) : [];
    if (items.length) {
      await retirerDocumentsEtContenu({ where: { entityType: "PROMO_STOCK_ITEM", entityId: { in: items.map((i) => i.id) } } }).catch(() => {});
      await prisma.promoStockItem.deleteMany({ where: { id: { in: items.map((i) => i.id) } } });
    }
    await prisma.promoCatalogueArticle.deleteMany({ where: { nom: { startsWith: TAG } } });
    await prisma.product.deleteMany({ where: { code: { startsWith: TAG } } });
    await prisma.employee.updateMany({ where: { fullName: { startsWith: TAG } }, data: { managerId: null } });
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: TAG } } });
    if (uids.length) {
      await prisma.notification.deleteMany({ where: { userId: { in: uids } } });
      await prisma.userAccess.deleteMany({ where: { userId: { in: uids } } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: uids } } }).catch(() => undefined);
    }
    await retirerComptesEtSemis({ where: { id: { in: uids } } });
  }

  const comme = async (qui: string) => { ACTOR = await actorFor(ids[qui]!); };
  const etat = () => prisma.promoStockItem.findUniqueOrThrow({ where: { id: article }, select: { conformiteStatut: true, conformiteVisa: true, conformiteValableJusquau: true, conformiteNote: true } });
  const notifs = (qui: string, titre: string) => prisma.notification.count({ where: { userId: ids[qui]!, title: titre } });

  it("SEULE LA DIRECTION MARKETING TRANSMET : le délégué et un membre sous la directrice sont refusés ; un BAT est exigé", async () => {
    await comme("k1");
    expect(await transmettreBatSupport(form({ id: article, bat: bat("bat.pdf") }))).toEqual({ ok: false, error: REFUS_CONFORMITE.transmettre });
    await comme("pm2");
    expect(await transmettreBatSupport(form({ id: article, bat: bat("bat.pdf") }))).toEqual({ ok: false, error: REFUS_CONFORMITE.transmettre });
    await comme("dm");
    expect(await transmettreBatSupport(form({ id: article }))).toEqual({ ok: false, error: REFUS_CONFORMITE.sansFichier });
    expect((await etat()).conformiteStatut).toBeNull();
  });

  it("LA DIRECTRICE TRANSMET LE BAT : en contrôle, la pièce est rattachée au support, le pharmacien est prévenu ; pas de second contrôle en même temps", async () => {
    await comme("dm");
    const r = await transmettreBatSupport(form({ id: article, bat: bat("bat-v1.pdf") }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await etat()).conformiteStatut).toBe("EN_CONTROLE");
    expect(await prisma.document.count({ where: { entityType: "PROMO_STOCK_ITEM", entityId: article } })).toBe(1);
    expect(await notifs("pha", "BAT d'un support à contrôler")).toBe(1);
    expect(await transmettreBatSupport(form({ id: article, bat: bat("bat-bis.pdf") }))).toEqual({ ok: false, error: REFUS_CONFORMITE.enControle });

    // La porte étroite du pharmacien : il lit la pièce sans avoir le module du stock.
    const pha = await actorFor(ids.pha!);
    expect(await canAccessEntity(pha, "PROMO_STOCK_ITEM", article, "VIEW")).toBe(true);
    expect(await canAccessEntity(pha, "PROMO_STOCK_ITEM", article, "UPDATE")).toBe(false);
  });

  it("SEUL LE PHARMACIEN DÉCIDE ; « non conforme » exige le motif, la directrice en est prévenue, puis transmet un BAT corrigé", async () => {
    await comme("dm");
    expect(await deciderConformiteSupport(form({ id: article, decision: "CONFORME", visa: "VP-1" }))).toEqual({ ok: false, error: REFUS_CONFORMITE.decider });
    await comme("pha");
    expect(await deciderConformiteSupport(form({ id: article, decision: "NON_CONFORME" }))).toEqual({ ok: false, error: REFUS_CONFORMITE.motif });
    expect(await deciderConformiteSupport(form({ id: article, decision: "CONFORME" }))).toEqual({ ok: false, error: REFUS_CONFORMITE.visa });
    const r = await deciderConformiteSupport(form({ id: article, decision: "NON_CONFORME", note: "Mentions légales absentes" }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(await etat()).toMatchObject({ conformiteStatut: "NON_CONFORME", conformiteNote: "Mentions légales absentes" });
    expect(await notifs("dm", "BAT d'un support non conforme")).toBe(1);
    // Rien n'attend plus : une seconde décision ne passe pas.
    expect(await deciderConformiteSupport(form({ id: article, decision: "CONFORME", visa: "VP-1" }))).toEqual({ ok: false, error: REFUS_CONFORMITE.rienAControler });

    await comme("dm");
    expect((await transmettreBatSupport(form({ id: article, bat: bat("bat-v2.pdf") }))).ok).toBe(true);
    expect(await etat()).toMatchObject({ conformiteStatut: "EN_CONTROLE", conformiteNote: null });
    expect(await notifs("pha", "BAT corrigé d'un support à contrôler")).toBe(1);
  });

  it("CONFORME AVEC LE VISA : lu par le stock et la file ; un visa valable ne se resoumet pas, un visa expiré si", async () => {
    await comme("pha");
    const fin = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
    expect((await deciderConformiteSupport(form({ id: article, decision: "CONFORME", visa: "VP-2026-114", valableJusquau: fin }))).ok).toBe(true);
    expect(await etat()).toMatchObject({ conformiteStatut: "CONFORME", conformiteVisa: "VP-2026-114", conformiteValableJusquau: new Date(`${fin}T12:00:00Z`) });

    const file = await fileConformiteSupports(await actorFor(ids.pha!));
    expect(file?.conformes.map((l) => l.id)).toContain(article);
    expect(file?.conformes.find((l) => l.id === article)?.fichiers.map((f) => f.nom)).toEqual(["bat-v2.pdf", "bat-v1.pdf"]);
    expect(await fileConformiteSupports(await actorFor(ids.k1!)), "le délégué ne voit pas la file").toBeNull();
    const page = await chargerPageStock(await actorFor(ids.dm!));
    expect(page.articles.find((a) => a.id === article)?.conformite).toMatchObject({ etat: "CONFORME", visa: "VP-2026-114", attendue: true });

    await comme("dm");
    expect(await transmettreBatSupport(form({ id: article, bat: bat("bat-v3.pdf") }))).toEqual({ ok: false, error: REFUS_CONFORMITE.dejaConforme });

    // Le visa expire : le support passe « à renouveler », et la directrice resoumet.
    await prisma.promoStockItem.update({ where: { id: article }, data: { conformiteValableJusquau: new Date(Date.now() - 2 * 86_400_000) } });
    const apres = await fileConformiteSupports(await actorFor(ids.dm!));
    expect(apres?.aRenouveler.find((l) => l.id === article)?.etat).toBe("EXPIREE");
    expect((await transmettreBatSupport(form({ id: article, bat: bat("bat-v3.pdf") }))).ok).toBe(true);
    expect(await notifs("pha", "Visa d'un support à renouveler")).toBe(1);
  });

  it("LOT 4 — LE MATÉRIEL NON CONFORME NE SORT PLUS : ni dotation, ni transfert, ni remise, ni réservation ; il revient au magasin", async () => {
    // Du stock au magasin et chez k1 (inventaire d'ouverture).
    const lot = await prisma.promoStockLot.create({ data: { itemId: article, numero: 1, origine: "OUVERTURE" }, select: { id: true } });
    await prisma.promoStockMovement.createMany({ data: [
      { itemId: article, lotId: lot.id, holderId: null, kind: "OPENING", delta: 50 },
      { itemId: article, lotId: lot.id, holderId: ids.k1!, kind: "OPENING", delta: 10 },
    ] });
    const bloque = refusSortieConformite("NON_CONFORME");
    await prisma.promoStockItem.update({ where: { id: article }, data: { conformiteStatut: "NON_CONFORME", conformiteNote: "Mentions absentes" } });

    await comme("dm");
    expect(await doter(form({ itemId: article, versId: ids.k1!, quantite: "5" }))).toEqual({ ok: false, error: `Le magasin ne peut pas doter : ${bloque}` });
    await comme("k1");
    expect(await transferer(form({ itemId: article, versId: ids.k2!, quantite: "2" }))).toEqual({ ok: false, error: bloque });
    const remise = await sousVerrou(article, (tx) => remettreAuMedecin(tx, article, {
      holderId: ids.k1!, quantite: 1, ancre: { visitId: "aucune" }, doctorId: null, motif: null, auteurId: ids.k1!, maintenant: new Date(),
    }));
    expect(remise).toEqual({ ok: false, refus: bloque, conformite: true });
    const reservation = await sousVerrou(article, (tx) => reserverPourEvenement(tx, article, { ligneId: "aucune", quantite: 1, motif: null, auteurId: ids.dm!, maintenant: new Date() }));
    expect(reservation).toEqual({ ok: false, refus: bloque, conformite: true });

    // Le retour au magasin reste ouvert : le délégué ne garde pas un matériel qu'il ne peut ni remettre ni rendre.
    const retour = await transferer(form({ itemId: article, quantite: "3" }));
    expect(retour.ok, JSON.stringify(retour)).toBe(true);

    // Visa expiré : même blocage ; visa valable : la dotation repart.
    await prisma.promoStockItem.update({ where: { id: article }, data: { conformiteStatut: "CONFORME", conformiteVisa: "VP-9", conformiteValableJusquau: new Date(Date.now() - 2 * 86_400_000) } });
    await comme("dm");
    expect(await doter(form({ itemId: article, versId: ids.k1!, quantite: "5" }))).toEqual({ ok: false, error: `Le magasin ne peut pas doter : ${refusSortieConformite("EXPIREE")}` });
    await prisma.promoStockItem.update({ where: { id: article }, data: { conformiteValableJusquau: new Date(Date.now() + 30 * 86_400_000) } });
    const ok = await doter(form({ itemId: article, versId: ids.k1!, quantite: "5" }));
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
  });
});
