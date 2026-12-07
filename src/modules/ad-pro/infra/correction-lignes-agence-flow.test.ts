import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
/** Les seuils sont des réglages GLOBAUX que d'autres bancs font bouger : celui-ci injecte les siens (porte du DG à 1 000 000). */
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 500_000, adProDgThreshold: 1_000_000 }) };
});

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { signatureDesLignes } from "@/lib/bons-de-commande/brouillon";
import { retenirLignesDesAgences, soumettreBcMarketing, transmettreDevisAgences } from "../actions-postes-agence";
import { enregistrerLignesDuDevis, lireLesLignesDuDevis, validerLignesDuDevis } from "../actions-postes-lignes";
import { retirerDemandeBC } from "../actions-postes-decision";
import { valeurDeLigne } from "../domaine/choix-agences";
import { devisDuPoste } from "./postes/commun";
import { lirePorteDg } from "./porte-dg";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * CORRIGER LES LIGNES D'UN DEVIS D'AGENCE APRÈS SA TRANSMISSION (Super Admin, 07/12/2026) — par les VRAIS gestes.
 *
 * « À la génération du BC, on me dit d'ajouter les quantités, et je ne peux pas : il n'y a aucun moyen. » Radia dépose un
 * devis dont une ligne est lue SANS quantité, le compare et le transmet ; la Direction Marketing ne peut pas cocher la ligne
 * (« saisissez-la depuis le devis ») — et, l'agence choisie, une ligne retenue corrigée perdait sa validation, le montant du
 * poste ne suivait pas (le BC se refusait pour un « dépassement »), l'aperçu du BC périmait, et le délégué demandeur pouvait
 * réécrire les lignes. Le banc rejoue chaque cas, sans recréer le poste :
 *
 *   1. la ligne sans quantité se complète, se coche, et le BC naît avec elle ;
 *   2. l'assistante corrige après la transmission — la Direction Marketing est prévenue, avec les valeurs ;
 *   3. l'agence choisie, une ligne retenue corrigée reste commandée (attestation), le montant suit, le BC se soumet ;
 *   4. la Direction Marketing complète puis coche une ligne après le choix : le montant suit, l'aperçu corrigé se refait ;
 *   5. le total monte au-dessus de ce que le DG a validé : sa porte se rouvre et le signale ;
 *   6. le BC validé et signé par la Direction Marketing : refus et remède (« Annuler la demande de BC ») ; signé par les
 *      Finances : figé ;
 *   7. une ligne retenue pour un autre poste reste protégée (et le devis d'une agence scindée ne se corrige que depuis son poste) ;
 *   8. qui corrige : l'assistante du poste, la Direction Marketing, le Super Admin — pas le délégué, pas une autre assistante.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__corrlg${Date.now().toString(36)}__`;

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}
const fd = (c: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(c)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
  return f;
};

interface LigneDeBanc { ref: string; q: number | null; p: number | null }
/** Une correction : par désignation (sans le marqueur du banc), la quantité et/ou le prix saisis. */
type Corrections = Record<string, { q?: string; p?: string }>;

suite("Ad & Pro — corriger les lignes d'un devis d'agence après sa transmission, sans recréer le poste (base réelle)", () => {
  const u = { kam: "", dm: "", ast: "", ast2: "", sa: "" };
  const R = { kam: "MEDICAL_DELEGATE", dm: "PRODUCT_MANAGER", ast: "DIRECTION_ASSISTANT", ast2: "DIRECTION_ASSISTANT", sa: "SUPER_ADMIN" } as const;
  const comme = async (qui: keyof typeof u) => { ACTOR = await acteur(u[qui], R[qui]); };
  const congres: string[] = [];
  const docs: string[] = [];
  const bcs: string[] = [];

  const nouveauCongres = async (nom: string) => {
    const id = (await prisma.congressNational.create({ data: { name: `${TAG}${nom}`, requesterId: u.kam, requestStatus: "APPROVED" }, select: { id: true } })).id;
    congres.push(id);
    return id;
  };
  /** Un poste « par une agence » en prospection chez l'assistante : les devis ne sont pas encore transmis. */
  async function posteEnProspection(label: string, congresId: string): Promise<string> {
    const maintenant = new Date();
    const id = (await prisma.adProItem.create({
      data: {
        congressNationalId: congresId, kind: "PRINTING", label: `${TAG}${label}`, voie: "AGENCE", conformiteRequise: false,
        status: "PENDING", submittedAt: maintenant, opsDecidedAt: maintenant, opsDecidedById: u.dm, createdById: u.kam,
      },
      select: { id: true },
    })).id;
    await prisma.adProExecutionPoste.create({
      data: { itemId: id, prospectionDemandeeAt: maintenant, prospectionDemandeeParId: u.dm, cahierDesCharges: `${TAG}cahier`, assistanteId: u.ast },
    });
    return id;
  }
  /** Un devis d'agence déposé par l'assistante, ses lignes LUES par la plateforme (TVA 19 %) — un chiffre illisible reste vide. */
  async function devisLu(itemId: string, congresId: string, agence: string, lignes: LigneDeBanc[]): Promise<{ pieceId: string; lignes: string[] }> {
    const doc = await prisma.legalDocument.create({
      data: { title: `${TAG}Devis ${agence}`, reference: `${TAG}DV-${agence}`, kind: "QUOTE", counterparty: `${TAG}${agence}`, sourceType: "CONGRESS_NATIONAL", sourceId: congresId, createdById: u.ast },
      select: { id: true },
    });
    docs.push(doc.id);
    await prisma.adProItemPiece.create({ data: { itemId, legalDocumentId: doc.id, nature: "DEVIS", createdById: u.ast } });
    await prisma.adProDevis.create({
      data: {
        legalDocumentId: doc.id, tvaRate: 19, createdById: u.ast, lectureNote: "Lignes lues par la plateforme.",
        lignes: { create: lignes.map((l, i) => ({ position: i, reference: `${TAG}${l.ref}`, quantity: l.q, unitPrice: l.p, lue: i + 1 })) },
      },
    });
    const ids = await prisma.adProDevisLigne.findMany({ where: { devis: { legalDocumentId: doc.id } }, orderBy: { position: "asc" }, select: { id: true } });
    return { pieceId: doc.id, lignes: ids.map((l) => l.id) };
  }
  async function transmettre(itemId: string) {
    await comme("ast");
    const t = await transmettreDevisAgences(fd({ id: itemId, compare: "oui" }));
    expect(t.ok, t.error).toBe(true);
  }
  async function retenir(itemId: string, cochees: [string, string][]) {
    await comme("dm");
    const f = fd({ id: itemId });
    for (const [pieceId, ligneId] of cochees) f.append("ligne", valeurDeLigne(pieceId, ligneId));
    return retenirLignesDesAgences(f);
  }
  /** Le formulaire de « Corriger les lignes », tel que l'écran l'envoie : toutes les lignes, corrigées ou non. */
  async function saisie(itemId: string, pieceId: string, o: { corrige?: Corrections; retire?: string[]; compare?: boolean } = {}): Promise<FormData> {
    const lignes = await prisma.adProDevisLigne.findMany({ where: { devis: { legalDocumentId: pieceId } }, orderBy: { position: "asc" } });
    const f = fd({ id: itemId, pieceId, tvaRate: "19", extraTaxLabel: "", extraTaxRate: "", announcedTotal: "" });
    for (const l of lignes) {
      const nom = l.reference.replace(TAG, "");
      if (o.retire?.includes(nom)) continue;
      const c = o.corrige?.[nom] ?? {};
      f.append("ligneId", l.id); f.append("ligneReference", l.reference); f.append("ligneUnite", l.unit ?? "");
      f.append("ligneQuantite", c.q ?? (l.quantity != null ? String(Number(l.quantity)) : ""));
      f.append("lignePrix", c.p ?? (l.unitPrice != null ? String(Number(l.unitPrice)) : ""));
    }
    if (o.compare) f.set("compare", "1");
    return f;
  }
  const poste = (id: string) => prisma.adProItem.findUniqueOrThrow({ where: { id }, include: { execution: true } });
  const montant = async (id: string) => Number((await poste(id)).amountGranted);
  const ligne = (id: string) => prisma.adProDevisLigne.findUniqueOrThrow({ where: { id } });
  const validees = (pieceId: string) => prisma.adProDevisLigne.findMany({ where: { devis: { legalDocumentId: pieceId }, validatedItemId: { not: null } }, orderBy: { position: "asc" }, select: { id: true, validatedItemId: true } });
  const brouillonDe = async (pieceId: string) => ((await prisma.adProDevis.findUniqueOrThrow({ where: { legalDocumentId: pieceId } })).bcBrouillon as { itemId?: string; lignes?: unknown; corrections?: { notes?: string } } | null);
  const filDuPoste = (id: string) => prisma.comment.findMany({ where: { entityType: "AD_PRO_ITEM", entityId: id }, orderBy: { createdAt: "asc" }, select: { body: true, authorId: true } });
  /** Les notifications d'une personne sur CE poste (le lien le désigne). */
  const notifs = (qui: keyof typeof u, titre: string, itemId: string) =>
    prisma.notification.findMany({ where: { userId: u[qui], title: { startsWith: titre }, link: { contains: itemId } }, orderBy: { createdAt: "asc" } });

  /**
   * LE BC ÉMIS, tel que « Valider, signer et cacheter » le laisse : la pièce au registre (chaînée au devis), rattachée au poste,
   * ses lignes portées, le brouillon consommé, la marche du BC prise, la signature de la Direction Marketing — et, au besoin,
   * celle des Finances.
   */
  async function bcEmis(itemId: string, pieceId: string, congresId: string, nom: string, o: { finances?: boolean } = {}): Promise<string> {
    const bc = (await prisma.legalDocument.create({
      data: {
        title: `${TAG}BC ${nom}`, reference: `${TAG}${nom}`, kind: "PURCHASE_ORDER", chainFromId: pieceId, sourceType: "CONGRESS_NATIONAL", sourceId: congresId,
        createdById: u.ast, ...(o.finances ? { signedAt: new Date() } : {}),
      },
      select: { id: true },
    })).id;
    bcs.push(bc);
    await prisma.adProItemPiece.create({ data: { itemId, legalDocumentId: bc, nature: "BON_DE_COMMANDE", createdById: u.dm } });
    await prisma.adProDevisLigne.updateMany({ where: { devis: { legalDocumentId: pieceId }, validatedItemId: itemId }, data: { bcId: bc } });
    await prisma.adProDevis.update({ where: { legalDocumentId: pieceId }, data: { bcBrouillon: Prisma.DbNull } });
    await prisma.adProItem.update({ where: { id: itemId }, data: { orderStage: "DIRECTION_OK", orderRequestedAt: new Date(), orderRequestedById: u.dm } });
    await prisma.adProExecutionPoste.update({ where: { itemId }, data: { bcSoumisAt: new Date(), bcSoumisParId: u.ast } });
    await prisma.signatureBC.create({ data: { legalDocumentId: bc, qualite: "DIRECTION_MARKETING", userId: u.dm, signataireNom: `${TAG}dm`, methode: "EN_LIGNE", jeton: `${TAG}${nom}-dm` } });
    return bc;
  }

  beforeAll(async () => {
    for (const qui of Object.keys(u) as (keyof typeof u)[]) {
      u[qui] = (await prisma.user.create({ data: { name: `${TAG}${qui}`, email: `${TAG}${qui}@t.dz`, role: R[qui], passwordHash: "x" } })).id;
    }
  }, 60_000);

  afterAll(async () => {
    const postes = (await prisma.adProItem.findMany({ where: { congressNationalId: { in: congres } }, select: { id: true } }).catch(() => [])).map((p) => p.id);
    const ids = Object.values(u).filter(Boolean);
    await prisma.comment.deleteMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: postes } } }).catch(() => {});
    await prisma.bcBrouillonVersion.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.signatureBC.deleteMany({ where: { legalDocumentId: { in: bcs } } }).catch(() => {});
    const vIds = (await prisma.validationRequest.findMany({ where: { entityType: "LEGAL_DOCUMENT", entityId: { in: bcs } }, select: { id: true } }).catch(() => [])).map((v) => v.id);
    await prisma.validationStep.deleteMany({ where: { requestId: { in: vIds } } }).catch(() => {});
    await prisma.validationRequest.deleteMany({ where: { id: { in: vIds } } }).catch(() => {});
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: bcs } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: docs } } }).catch(() => {});
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProExecutionPoste.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: { in: congres } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: { in: [...congres, ...postes, ...docs, ...bcs] } }, { actorId: { in: ids } }] } }).catch(() => {});
    await prisma.notification.deleteMany({
      where: { OR: [{ userId: { in: ids } }, ...[...congres, ...postes, ...bcs].map((x) => ({ link: { contains: x } })), { body: { contains: TAG } }] },
    }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: { in: congres } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  }, 60_000);

  it("1. LE CAS DE PRODUCTION — une ligne lue sans quantité : la Direction Marketing ne peut pas la cocher ; elle la complète là où elle bute, la coche, et le BC naît avec elle", async () => {
    const c = await nouveauCongres("Congrès d'Oran");
    const id = await posteEnProspection("Stand", c);
    const a = await devisLu(id, c, "Alpha", [{ ref: "Stand modulaire", q: 1, p: 900_000 }, { ref: "Montage", q: null, p: 150_000 }, { ref: "Écran LED", q: 1, p: 300_000 }]);
    await transmettre(id);

    // L'IMPASSE : la ligne sans quantité ne se retient pas.
    const refus = await retenir(id, a.lignes.map((l) => [a.pieceId, l]));
    expect(refus.ok).toBe(false);
    expect(refus.error).toMatch(/Montage » : la quantité est illisible ou nulle/);

    // LA SORTIE : la Direction Marketing la complète depuis le choix (« Corriger les lignes »), puis la coche.
    await comme("dm");
    const corrige = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Montage: { q: "1" } } }));
    expect(corrige.ok, corrige.error).toBe(true);
    const r = await retenir(id, a.lignes.map((l) => [a.pieceId, l]));
    expect(r.ok, r.error).toBe(true);
    const p = await poste(id);
    expect(p.status).toBe("APPROVED");
    expect(Number(p.amountGranted), "(900 000 + 150 000 + 300 000) HT, TTC 19 %").toBe(1_606_500);
    expect((await validees(a.pieceId)).length, "les trois lignes sont commandées").toBe(3);
    expect((await brouillonDe(a.pieceId))?.itemId, "le BC naît, la ligne complétée comprise").toBe(id);

    // DITE : au journal (avant → après), dans la discussion du poste (sans les valeurs : le délégué la lit aussi).
    expect(await prisma.auditLog.count({ where: { entityId: c, summary: { contains: "Montage » : quantité vide → 1" } } })).toBe(1);
    const fil = await filDuPoste(id);
    expect(fil.map((m) => m.body)).toEqual([expect.stringMatching(/^Lignes du devis « .*DV-Alpha » corrigées après leur transmission : « .*Montage » : correction de la quantité\.$/)]);
    expect(fil[0]!.authorId).toBe(u.dm);
  });

  it("2. L'ASSISTANTE CORRIGE APRÈS LA TRANSMISSION, l'agence pas encore choisie : un prix mal lu, une ligne lue deux fois retirée — la Direction Marketing est prévenue, avec les valeurs", async () => {
    const c = await nouveauCongres("Congrès de Tlemcen");
    const id = await posteEnProspection("Kakémonos", c);
    const a = await devisLu(id, c, "Beta", [{ ref: "Kakémono", q: 4, p: 1_000 }, { ref: "Kakémono (lu deux fois)", q: 4, p: 1_000 }]);
    await transmettre(id);
    await comme("ast");
    const r = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Kakémono: { p: "10000" } }, retire: ["Kakémono (lu deux fois)"] }));
    expect(r.ok, r.error).toBe(true);
    expect((await prisma.adProDevisLigne.findMany({ where: { devis: { legalDocumentId: a.pieceId } } })).map((l) => Number(l.unitPrice))).toEqual([10_000]);
    const n = await notifs("dm", "Lignes d'un devis d'agence corrigées par", id);
    expect(n, "la Direction Marketing, qui compare les devis, est prévenue — une fois").toHaveLength(1);
    expect(n[0]!.body).toMatch(/Kakémono » : prix unitaire HT 1.000.DZD → 10.000.DZD/u);
    expect(n[0]!.body).toContain("(lu deux fois) » retirée du devis");
    // Le choix se fait sur les lignes corrigées : 4 × 10 000 HT, TTC 19 %.
    const choix = await retenir(id, [[a.pieceId, a.lignes[0]!]]);
    expect(choix.ok, choix.error).toBe(true);
    expect(await montant(id)).toBe(47_600);
  });

  it("3. L'AGENCE CHOISIE, L'ASSISTANTE CORRIGE UNE LIGNE RETENUE : elle reste commandée sur son attestation, le montant du poste suit, la Direction Marketing est prévenue, le BC se soumet", async () => {
    const c = await nouveauCongres("Congrès d'Annaba");
    const id = await posteEnProspection("Comptoir", c);
    const a = await devisLu(id, c, "Gamma", [{ ref: "Comptoir", q: 1, p: 100_000 }, { ref: "Kakémono", q: 4, p: 10_000 }]);
    await transmettre(id);
    expect((await retenir(id, a.lignes.map((l) => [a.pieceId, l]))).ok).toBe(true);
    expect(await montant(id), "140 000 HT, TTC").toBe(166_600);

    await comme("ast");
    const sansAttestation = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Kakémono: { q: "6" } } }));
    expect(sansAttestation.ok).toBe(false);
    expect(sansAttestation.error).toContain("Cochez « J'ai comparé ces lignes au devis »");
    const incomplete = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Kakémono: { q: "" } }, compare: true }));
    expect(incomplete.ok, "une ligne retenue ne reste pas sans quantité").toBe(false);
    expect(incomplete.error).toMatch(/Cette ligne est retenue pour ce poste/);
    const vide = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { retire: ["Comptoir", "Kakémono"], compare: true }));
    expect(vide.ok, "vider la commande n'est pas une correction").toBe(false);
    expect(vide.error).toContain("Revoir la décision");

    const r = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Kakémono: { q: "6" } }, compare: true }));
    expect(r.ok, r.error).toBe(true);
    expect(r.message).toContain("La ligne retenue corrigée reste commandée.");
    expect(r.message).toMatch(/Montant du poste : 166.600.DZD → 190.400.DZD TTC/u);
    expect((await validees(a.pieceId)).map((l) => l.validatedItemId), "les deux lignes restent commandées").toEqual([id, id]);
    expect((await ligne(a.lignes[1]!)).validatedById, "sur l'attestation de qui corrige").toBe(u.ast);
    expect(await montant(id), "(100 000 + 60 000) HT, TTC").toBe(190_400);
    const n = await notifs("dm", "Lignes d'un devis d'agence corrigées par", id);
    expect(n).toHaveLength(1);
    expect(n[0]!.body).toContain("quantité 4 → 6");
    expect(n[0]!.body).toMatch(/Montant du poste : 166.600.DZD → 190.400.DZD TTC/u);
    expect((await filDuPoste(id)).at(-1)?.body).toMatch(/Kakémono » : correction de la quantité\. Le montant du poste suit ses lignes retenues\.$/);

    // L'ASSISTANTE NE CHANGE PAS LA COMMANDE : décocher une ligne est le choix de la Direction Marketing.
    const decoche = await validerLignesDuDevis(fd({ id, pieceId: a.pieceId, ligneId: [a.lignes[0]!] }));
    expect(decoche.ok).toBe(false);
    expect(decoche.error).toContain("se cochent par la Direction Marketing");

    // LE BC SE SOUMET : son aperçu suit les lignes retenues, il n'est pas « périmé ».
    const s = await soumettreBcMarketing(fd({ id }));
    expect(s.ok, s.error).toBe(true);
  });

  it("4. APRÈS LE CHOIX, la Direction Marketing complète une ligne qu'elle n'avait pas pu cocher et la coche : le montant suit, l'aperçu du BC corrigé dans le composeur reprend les lignes — le reste de l'aperçu est gardé", async () => {
    const c = await nouveauCongres("Congrès de Béjaïa");
    const id = await posteEnProspection("Stand B", c);
    const a = await devisLu(id, c, "Delta", [{ ref: "Stand", q: 1, p: 200_000 }, { ref: "Transport", q: null, p: 20_000 }]);
    await transmettre(id);
    expect((await retenir(id, [[a.pieceId, a.lignes[0]!]])).ok).toBe(true);
    expect(await montant(id)).toBe(238_000);

    // L'ASSISTANTE A CORRIGÉ L'APERÇU DANS LE COMPOSEUR : ses lignes, et une note de livraison.
    const vue = await devisDuPoste(id, a.pieceId);
    const lignesBc = vue!.brouillon!.lignesBc;
    const brut = (await prisma.adProDevis.findUniqueOrThrow({ where: { legalDocumentId: a.pieceId } })).bcBrouillon as Record<string, unknown>;
    await prisma.adProDevis.update({
      where: { legalDocumentId: a.pieceId },
      data: { bcBrouillon: { ...brut, lignes: lignesBc, signature: signatureDesLignes(lignesBc), corrections: { notes: "Livraison au stand B12" } } as unknown as Prisma.InputJsonValue },
    });
    expect((await devisDuPoste(id, a.pieceId))?.brouillon?.perime, "l'aperçu corrigé repose sur les lignes d'aujourd'hui").toBe(false);

    await comme("dm");
    const complete = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Transport: { q: "2" } } }));
    expect(complete.ok, complete.error).toBe(true);
    const sansAttestation = await validerLignesDuDevis(fd({ id, pieceId: a.pieceId, ligneId: a.lignes }));
    expect(sansAttestation.ok, "une ligne lue se coche sur l'attestation « J'ai comparé »").toBe(false);
    const v = await validerLignesDuDevis(fd({ id, pieceId: a.pieceId, ligneId: a.lignes, compare: "1" }));
    expect(v.ok, v.error).toBe(true);
    expect(v.message).toMatch(/Montant du poste : 238.000.DZD → 285.600.DZD TTC/u);
    expect(await montant(id), "(200 000 + 40 000) HT, TTC").toBe(285_600);
    const b = await brouillonDe(a.pieceId);
    expect(b?.lignes, "l'aperçu reprend les lignes du devis").toBeNull();
    expect(b?.corrections?.notes, "le reste de l'aperçu est gardé").toBe("Livraison au stand B12");
    expect(await prisma.bcBrouillonVersion.count({ where: { itemId: id, geste: "MODIFIE" } }), "l'historique du BC le dit").toBe(1);
    const n = await notifs("ast", "Lignes du devis corrigées par", id);
    expect(n.map((x) => x.body).join(" "), "l'assistante, qui finalise le BC, l'apprend").toContain("Transport » ajoutée à la commande");

    await comme("ast");
    const s = await soumettreBcMarketing(fd({ id }));
    expect(s.ok, s.error).toBe(true);
  });

  it("5. LE TOTAL MONTE AU-DESSUS DE CE QUE LE DG A VALIDÉ : sa porte se rouvre et le signale — comme pour tout total plus haut", async () => {
    const c = await nouveauCongres("Congrès de Sétif");
    const id = await posteEnProspection("Stand DG", c);
    const a = await devisLu(id, c, "Epsilon", [{ ref: "Stand", q: 1, p: 900_000 }]);
    await transmettre(id);
    expect((await retenir(id, [[a.pieceId, a.lignes[0]!]])).ok).toBe(true);
    expect(await montant(id)).toBe(1_071_000);
    // Le DG valide ce total.
    await prisma.adProPorteDg.upsert({
      where: { entityType_entityId: { entityType: "CONGRESS_NATIONAL", entityId: c } },
      create: { entityType: "CONGRESS_NATIONAL", entityId: c, statut: "VALIDEE", montant: 1_071_000, decideLe: new Date(), decideParId: u.sa },
      update: { statut: "VALIDEE", montant: 1_071_000, decideLe: new Date(), decideParId: u.sa, signaleMontant: null, signaleLe: null },
    });
    expect((await lirePorteDg("CONGRESS_NATIONAL", c)).etat).toBe("VALIDEE");

    await comme("ast");
    const r = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Stand: { p: "1000000" } }, compare: true }));
    expect(r.ok, r.error).toBe(true);
    expect(await montant(id)).toBe(1_190_000);
    const porte = await lirePorteDg("CONGRESS_NATIONAL", c);
    expect(porte.etat, "au-dessus de ce que le DG a validé, la porte se rouvre").toBe("EN_ATTENTE");
    expect(porte.total).toBe(1_190_000);
    const ligneDg = await prisma.adProPorteDg.findUniqueOrThrow({ where: { entityType_entityId: { entityType: "CONGRESS_NATIONAL", entityId: c } } });
    expect(Number(ligneDg.signaleMontant), "et le nouveau total est signalé au DG").toBe(1_190_000);
  });

  it("6. LE BC VALIDÉ ET SIGNÉ PAR LA DIRECTION MARKETING tient les lignes : refus avec le remède ; « Annuler la demande de BC », la correction passe et le BC se prépare de nouveau ; signé par les Finances : figé", async () => {
    const c = await nouveauCongres("Congrès de Batna");
    const id = await posteEnProspection("Salle", c);
    const a = await devisLu(id, c, "Zeta", [{ ref: "Salle", q: 1, p: 300_000 }, { ref: "Pause café", q: 50, p: 500 }]);
    await transmettre(id);
    expect((await retenir(id, a.lignes.map((l) => [a.pieceId, l]))).ok).toBe(true);
    expect(await montant(id)).toBe(386_750);
    await bcEmis(id, a.pieceId, c, "BC-1");

    await comme("ast");
    const refus = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { "Pause café": { q: "60" } }, compare: true }));
    expect(refus.ok).toBe(false);
    expect(refus.error).toMatch(/BC-1 est validé et signé par la Direction Marketing : les lignes de son devis ne se corrigent plus d'ici/);
    expect(refus.error).toContain("« Annuler la demande de BC »");
    await comme("dm");
    const coche = await validerLignesDuDevis(fd({ id, pieceId: a.pieceId, ligneId: [a.lignes[0]!] }));
    expect(coche.ok).toBe(false);
    expect(coche.error).toContain("« Annuler la demande de BC »");

    // LE REMÈDE : la demande de BC annulée (le BC, que les Finances n'ont pas signé, avec elle) — la correction passe.
    const annule = await retirerDemandeBC(undefined, fd({ id, motif: "Le nombre de pauses café est à corriger" }));
    expect(annule.ok, annule.error).toBe(true);
    await comme("ast");
    const r = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { "Pause café": { q: "60" } }, compare: true }));
    expect(r.ok, r.error).toBe(true);
    expect(await montant(id), "(300 000 + 30 000) HT, TTC").toBe(392_700);
    expect((await brouillonDe(a.pieceId))?.itemId, "le BC se prépare de nouveau, chez l'assistante").toBe(id);
    expect((await poste(id)).execution?.bcSoumisAt, "il est à finaliser et à soumettre de nouveau").toBeNull();

    // SIGNÉ PAR LES FINANCES : il engage la société — figé, et le refus ne promet pas d'annulation.
    await bcEmis(id, a.pieceId, c, "BC-2", { finances: true });
    const fige = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { "Pause café": { q: "70" } }, compare: true }));
    expect(fige.ok).toBe(false);
    expect(fige.error).toMatch(/signé par les Finances/);
    expect(fige.error).toMatch(/Les lignes de son devis ne se corrigent plus\.$/);
    expect(fige.error).not.toContain("Annuler la demande de BC");
    expect(Number((await prisma.adProDevisLigne.findUniqueOrThrow({ where: { id: a.lignes[1]! } })).quantity)).toBe(60);
  });

  it("7. UNE LIGNE RETENUE POUR UN AUTRE POSTE reste protégée : elle ne se corrige ni ne se retire que depuis lui ; le devis d'une agence scindée ne se corrige que depuis son poste", async () => {
    const c = await nouveauCongres("Congrès de Blida");
    const idA = await posteEnProspection("Impression A", c);
    const idB = (await prisma.adProItem.create({ data: { congressNationalId: c, kind: "PRINTING", label: `${TAG}Impression B`, status: "DRAFT", createdById: u.kam }, select: { id: true } })).id;
    // Un devis qui couvre les deux postes : sa première ligne est commandée pour B.
    const q = await devisLu(idA, c, "Eta", [{ ref: "Affiches", q: 10, p: 1_000 }, { ref: "Flyers", q: 1_000, p: 10 }]);
    await prisma.adProItemPiece.create({ data: { itemId: idB, legalDocumentId: q.pieceId, nature: "DEVIS", createdById: u.ast } });
    await prisma.adProDevisLigne.update({ where: { id: q.lignes[0]! }, data: { validatedItemId: idB, validatedAt: new Date(), validatedById: u.dm } });
    await transmettre(idA);

    await comme("ast");
    const corrigee = await enregistrerLignesDuDevis(await saisie(idA, q.pieceId, { corrige: { Affiches: { q: "20" } } }));
    expect(corrigee.ok).toBe(false);
    expect(corrigee.error).toMatch(/Affiches » est retenue pour le poste « .*Impression B » : elle se corrige depuis ce poste-là/);
    const retiree = await enregistrerLignesDuDevis(await saisie(idA, q.pieceId, { retire: ["Affiches"] }));
    expect(retiree.ok).toBe(false);
    const autre = await enregistrerLignesDuDevis(await saisie(idA, q.pieceId, { corrige: { Flyers: { p: "12" } } }));
    expect(autre.ok, autre.error).toBe(true);
    const affiches = await ligne(q.lignes[0]!);
    expect([affiches.validatedItemId, Number(affiches.quantity)], "la ligne de B est intacte").toEqual([idB, 10]);

    // LE CHOIX SCINDÉ : le devis de la seconde agence part avec son poste — il ne se corrige plus depuis l'origine.
    const idS = await posteEnProspection("Stand scindé", c);
    const al = await devisLu(idS, c, "Alpha S", [{ ref: "Stand", q: 1, p: 100_000 }]);
    const be = await devisLu(idS, c, "Beta S", [{ ref: "Kakémonos", q: 2, p: 10_000 }]);
    await transmettre(idS);
    const r = await retenir(idS, [[al.pieceId, al.lignes[0]!], [be.pieceId, be.lignes[0]!]]);
    expect(r.ok, r.error).toBe(true);
    const ne = (await prisma.adProItemPiece.findFirstOrThrow({ where: { legalDocumentId: be.pieceId, nature: "DEVIS" } })).itemId;
    expect(ne).not.toBe(idS);
    await comme("ast");
    const depuisLOrigine = await enregistrerLignesDuDevis(await saisie(idS, be.pieceId, { corrige: { Kakémonos: { q: "3" } }, compare: true }));
    expect(depuisLOrigine.ok).toBe(false);
    expect(depuisLOrigine.error).toContain("n'est plus rattaché à ce poste");
    const depuisSonPoste = await enregistrerLignesDuDevis(await saisie(ne, be.pieceId, { corrige: { Kakémonos: { q: "3" } }, compare: true }));
    expect(depuisSonPoste.ok, depuisSonPoste.error).toBe(true);
    expect((await validees(be.pieceId)).map((l) => l.validatedItemId)).toEqual([ne]);
    expect(await montant(ne), "30 000 HT, TTC").toBe(35_700);
    expect(await montant(idS), "l'autre agence ne bouge pas").toBe(119_000);
  });

  it("8. QUI CORRIGE APRÈS LA TRANSMISSION : l'assistante du poste, la Direction Marketing, le Super Admin — le délégué demandeur et une autre assistante sont refusés", async () => {
    const c = await nouveauCongres("Congrès de Tizi Ouzou");
    const id = await posteEnProspection("Traiteur", c);
    const a = await devisLu(id, c, "Theta", [{ ref: "Déjeuner", q: 100, p: 1_500 }]);
    await transmettre(id);

    await comme("kam");
    const delegue = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Déjeuner: { p: "1" } } }));
    expect(delegue.ok, "le délégué suit sans les détails : il ne corrige pas").toBe(false);
    expect(delegue.error).toMatch(/se corrigent par l'assistante chargée de la prospection ou par la Direction Marketing/);
    const relire = await lireLesLignesDuDevis(fd({ id, pieceId: a.pieceId }));
    expect(relire.ok).toBe(false);
    expect(relire.error).toMatch(/se corrigent par l'assistante chargée de la prospection/);
    const coche = await validerLignesDuDevis(fd({ id, pieceId: a.pieceId, ligneId: a.lignes, compare: "1" }));
    expect(coche.ok).toBe(false);
    await comme("ast2");
    const autre = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Déjeuner: { p: "2" } } }));
    expect(autre.ok, "une autre assistante n'y touche pas").toBe(false);
    expect(Number((await ligne(a.lignes[0]!)).unitPrice), "rien n'a bougé").toBe(1_500);
    expect(await prisma.adProDevisLigne.count({ where: { id: a.lignes[0]!, validatedItemId: { not: null } } })).toBe(0);

    await comme("sa");
    const sa = await enregistrerLignesDuDevis(await saisie(id, a.pieceId, { corrige: { Déjeuner: { p: "1400" } } }));
    expect(sa.ok, sa.error).toBe(true);
    expect(Number((await ligne(a.lignes[0]!)).unitPrice)).toBe(1_400);
  });
});
