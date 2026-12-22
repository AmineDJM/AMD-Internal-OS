import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Confidentiality, DocumentCategory, EntityType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { peutOuvrirDocument } from "@/lib/entity-access/ouverture-pieces";
import { chargerDossiersDesLignes } from "./api";
import { GET as zipGET } from "@/app/api/documents/[id]/zip/route";

let ACTEUR: SessionUser | null = null;
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => ACTEUR, requireUser: async () => ACTEUR }));

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * « PAYER » MONTRE LES PIÈCES DU BC DE PRISE EN CHARGE QUE L'ORDRE PAIE (recette du 20/12/2026) — joué en base.
 *
 *  • le panneau : la facture (justificatif), puis le BC signé (Finances avant Direction Marketing), puis le billet / la
 *    confirmation de chaque ligne, dans l'ordre des lignes — ni le fichier d'une case hors du BC, ni celui d'une autre demande ;
 *  • l'ouverture : qui voit l'ordre sans voir le congrès (Finances ; son demandeur, sans Legal non plus) ouvre ces fichiers-là —
 *    pas un fichier du congrès hors du BC, rien d'un BC sans ordre ; un compte sans aucun des deux accès n'ouvre rien.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;
const RUN = `__piecesBcPec${Date.now().toString(36)}__`;

async function acteur(id: string): Promise<SessionUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  const role = u.role as SessionUser["role"];
  return { id, name: u.name, email: u.email, role, secondaryRole: null, access: await getAccess(id, role), mustChangePassword: false } as SessionUser;
}

suite("Banque & paiements — les pièces du BC de prise en charge payé", () => {
  let companyId = "", financeId = "", demandeurId = "", etrangerId = "", kamId = "";
  let pecId = "", autrePecId = "", ordreId = "";
  let bc1 = "", bc2 = "", legal1 = "", legal2 = "";
  const cell = { a: "", b: "", hors: "", bc2: "" };
  const doc = { facture: "", signeFin: "", signeDm: "", billetA: "", devisA: "", confB: "", hors: "", autreDemande: "", bc2Billet: "", bc2Signe: "", zipB: "" };
  const meta = new Map<string, { entityType: EntityType; entityId: string; stepKey: string | null }>();

  const fichier = async (
    cle: keyof typeof doc, entityType: EntityType, entityId: string, stepKey: string | null, createdAt: Date,
    o: { category?: DocumentCategory; confidentiality?: Confidentiality; ext?: string } = {},
  ) => {
    const d = await prisma.document.create({
      data: {
        name: `${RUN}${cle}.${o.ext ?? "pdf"}`, entityType, entityId, stepKey, fileKey: `${RUN}/${cle}`, mimeType: "application/pdf", sizeBytes: 10,
        category: o.category ?? "SUPPORTING_DOC", confidentiality: o.confidentiality ?? "INTERNAL", createdAt,
      },
      select: { id: true },
    });
    doc[cle] = d.id;
    meta.set(d.id, { entityType, entityId, stepKey });
  };
  const piece = (id: string) => ({ id, ...meta.get(id)! });
  const t = (min: number) => new Date(Date.UTC(2026, 11, 1, 10, min));

  beforeAll(async () => {
    const mk = (n: string, role: SessionUser["role"]) => prisma.user.create({ data: { name: `${RUN}${n}`, email: `${RUN}${n}@t.dz`, role, passwordHash: "x" }, select: { id: true } });
    companyId = (await prisma.company.create({ data: { name: `${RUN} Pharma`, shortName: RUN.slice(-12) } })).id;
    financeId = (await prisma.user.create({ data: { name: `${RUN}finance`, email: `${RUN}finance@t.dz`, role: "FINANCE_BUDGET_MANAGER", passwordHash: "x", companyAccess: { create: [{ companyId, canEdit: true }] } }, select: { id: true } })).id;
    etrangerId = (await mk("etranger", "VIEWER")).id;
    // Le DEMANDEUR de l'ordre (sans Finances, sans Legal, sans le congrès) : `canAccessEntity(EXPENSE_ORDER, VIEW)` par la
    // seule règle de l'ordre — c'est lui qui prouve la porte des copies signées, que le compte Finances lit déjà par Legal.
    demandeurId = (await mk("demandeur", "VIEWER")).id;
    kamId = (await mk("kam", "MEDICAL_DELEGATE")).id;

    const pec = (nom: string) => prisma.congressNational.create({
      data: { name: `${RUN} ${nom}`, requesterId: kamId, requestStatus: "APPROVED", companyId, city: "Oran", date: new Date("2026-12-12"), endDate: new Date("2026-12-14"), circuitAchatAt: new Date() },
      select: { id: true },
    });
    pecId = (await pec("Congrès")).id;
    autrePecId = (await pec("Autre congrès")).id;
    const benef = await prisma.careBeneficiary.create({ data: { congressNationalId: pecId, firstName: "Amine", lastName: `${RUN}Kaci` }, select: { id: true } });
    const caseDe = (label: string, serviceKind: "TICKET" | "HOTEL") => prisma.careCell.create({ data: { beneficiaryId: benef.id, kind: "SERVICE", serviceKind, label: `${RUN}${label}` }, select: { id: true } });
    cell.a = (await caseDe("billet", "TICKET")).id;
    cell.b = (await caseDe("hotel", "HOTEL")).id;
    cell.hors = (await caseDe("hors-bc", "TICKET")).id;
    cell.bc2 = (await caseDe("bc2", "TICKET")).id;

    ordreId = (await prisma.expenseOrder.create({
      data: {
        reference: `${RUN}-OD`, label: `${RUN} BC n°1`, amount: 186_000, beneficiary: `${RUN} Agence`, companyId, status: "PENDING", centralStatus: "APPROVED",
        requestedById: demandeurId, sourceType: "CONGRESS_NATIONAL", sourceId: pecId,
      },
      select: { id: true },
    })).id;
    legal1 = (await prisma.legalDocument.create({ data: { title: `${RUN} BC 077`, kind: "PURCHASE_ORDER", direction: "OUT", companyId } })).id;
    legal2 = (await prisma.legalDocument.create({ data: { title: `${RUN} BC 078`, kind: "PURCHASE_ORDER", direction: "OUT", companyId } })).id;
    bc1 = (await prisma.carePecBc.create({ data: { congressNationalId: pecId, numero: 1, fournisseur: `${RUN} Agence`, legalDocumentId: legal1 }, select: { id: true } })).id;
    bc2 = (await prisma.carePecBc.create({ data: { congressNationalId: pecId, numero: 2, fournisseur: `${RUN} Agence`, legalDocumentId: legal2 }, select: { id: true } })).id;
    // L'ordre des lignes : b (hôtel) d'abord, puis a (billet) — l'ordre des fichiers du panneau le suit, pas celui des dépôts.
    await prisma.carePecBcLigne.create({ data: { bcId: bc1, cellId: cell.b, libelle: "Hôtel", montantDzd: 62_000, createdAt: t(0) } });
    await prisma.carePecBcLigne.create({ data: { bcId: bc1, cellId: cell.a, libelle: "Billet", montantDzd: 124_000, createdAt: t(1) } });
    await prisma.carePecBcLigne.create({ data: { bcId: bc2, cellId: cell.bc2, libelle: "Billet", montantDzd: 40_000, createdAt: t(2) } });

    await fichier("facture", "CONGRESS_NATIONAL", pecId, `BC_PEC:${bc1}`, t(10));
    // Le devis du CHIFFRAGE, rangé sur la même case que le billet (et déposé avant lui) : « Devis », après le billet.
    await fichier("devisA", "CONGRESS_NATIONAL", pecId, cell.a, t(9), { category: "QUOTE" });
    await fichier("billetA", "CONGRESS_NATIONAL", pecId, cell.a, t(11));
    await fichier("confB", "CONGRESS_NATIONAL", pecId, cell.b, t(12));
    await fichier("hors", "CONGRESS_NATIONAL", pecId, cell.hors, t(13));
    // Une autre demande, la même clé : jamais la pièce de ce BC.
    await fichier("autreDemande", "CONGRESS_NATIONAL", autrePecId, cell.a, t(14));
    // Le visa Finances est déposé AVANT celui de la DM ici : la copie Finances fait foi quand même.
    await fichier("signeFin", "LEGAL_DOCUMENT", legal1, "BC_SIGNE", t(15));
    await fichier("signeDm", "LEGAL_DOCUMENT", legal1, "BC_SIGNE_DM", t(16));
    await fichier("bc2Billet", "CONGRESS_NATIONAL", pecId, cell.bc2, t(17));
    await fichier("bc2Signe", "LEGAL_DOCUMENT", legal2, "BC_SIGNE", t(18));
    // Un billet déposé en ZIP sur une ligne du BC payé.
    await fichier("zipB", "CONGRESS_NATIONAL", pecId, cell.b, t(19), { ext: "zip" });
    await prisma.carePecBc.update({ where: { id: bc1 }, data: { expenseOrderId: ordreId, factureDocumentId: doc.facture, paiementDemandeLe: new Date() } });
  }, 60_000);

  afterAll(async () => {
    await retirerDocumentsEtContenu({ where: { name: { startsWith: RUN } } }).catch(() => {});
    await prisma.carePecBc.deleteMany({ where: { congressNationalId: { in: [pecId, autrePecId] } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: [legal1, legal2] } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { expenseOrderId: ordreId } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: ordreId } }).catch(() => {});
    await prisma.careBeneficiary.deleteMany({ where: { congressNationalId: { in: [pecId, autrePecId] } } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: { in: [pecId, autrePecId] } } }).catch(() => {});
    const ids = [financeId, demandeurId, etrangerId, kamId].filter(Boolean);
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: RUN } } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => {});
  }, 60_000);

  it("le panneau : la facture, puis le BC signé (Finances), puis les fichiers des lignes dans l'ordre des lignes — rien d'autre", async () => {
    const vue = (await chargerDossiersDesLignes([{ id: ordreId, beneficiary: `${RUN} Agence`, sourceType: "CONGRESS_NATIONAL", sourceId: pecId }])).get(ordreId)!;
    expect(vue.justificatif?.documentId, "la facture du BC est le justificatif").toBe(doc.facture);
    expect(vue.autresPieces.map((p) => p.documentId)).toEqual([doc.signeFin, doc.confB, doc.zipB, doc.billetA, doc.devisA]);
    expect(vue.autresPieces.map((p) => p.nature)).toEqual(["Bon de commande signé", "Billet / confirmation", "Billet / confirmation", "Billet / confirmation", "Devis"]);
    const tous = [vue.justificatif!.documentId, ...vue.autresPieces.map((p) => p.documentId)];
    for (const x of [doc.signeDm, doc.hors, doc.autreDemande, doc.bc2Billet, doc.bc2Signe]) expect(tous).not.toContain(x);
  });

  it("à défaut de la copie Finances, la copie signée de la Direction Marketing", async () => {
    await prisma.document.update({ where: { id: doc.signeFin }, data: { stepKey: "AUTRE" } });
    try {
      const vue = (await chargerDossiersDesLignes([{ id: ordreId, beneficiary: null, sourceType: "CONGRESS_NATIONAL", sourceId: pecId }])).get(ordreId)!;
      expect(vue.autresPieces.map((p) => p.documentId)).toEqual([doc.signeDm, doc.confB, doc.zipB, doc.billetA, doc.devisA]);
    } finally {
      await prisma.document.update({ where: { id: doc.signeFin }, data: { stepKey: "BC_SIGNE" } });
    }
  });

  it("PRÉMISSE : Finances voit l'ordre (et Legal), pas le congrès ; le demandeur voit l'ordre seul ; l'étranger rien", async () => {
    const f = await acteur(financeId);
    expect(await canAccessEntity(f, "EXPENSE_ORDER", ordreId, "VIEW")).toBe(true);
    expect(await canAccessEntity(f, "CONGRESS_NATIONAL", pecId, "VIEW")).toBe(false);
    const d = await acteur(demandeurId);
    expect(await canAccessEntity(d, "EXPENSE_ORDER", ordreId, "VIEW")).toBe(true);
    expect(await canAccessEntity(d, "CONGRESS_NATIONAL", pecId, "VIEW")).toBe(false);
    expect(await canAccessEntity(d, "LEGAL_DOCUMENT", legal1, "VIEW")).toBe(false);
    const e = await acteur(etrangerId);
    expect(await canAccessEntity(e, "EXPENSE_ORDER", ordreId, "VIEW")).toBe(false);
    expect(await canAccessEntity(e, "CONGRESS_NATIONAL", pecId, "VIEW")).toBe(false);
    expect(await canAccessEntity(e, "LEGAL_DOCUMENT", legal1, "VIEW")).toBe(false);
  });

  it("qui voit l'ordre ouvre la facture et les fichiers des lignes du BC payé ; son demandeur, les copies signées aussi", async () => {
    const f = await acteur(financeId);
    for (const x of [doc.facture, doc.billetA, doc.devisA, doc.confB]) expect(await peutOuvrirDocument(f, piece(x)), x).toBe(true);
    const d = await acteur(demandeurId);
    for (const x of [doc.facture, doc.signeFin, doc.signeDm, doc.billetA, doc.confB]) expect(await peutOuvrirDocument(d, piece(x)), x).toBe(true);
  });

  it("… mais pas un fichier du congrès hors du BC, ni la même clé sur une autre demande, ni rien d'un BC sans ordre", async () => {
    const f = await acteur(financeId);
    const d = await acteur(demandeurId);
    for (const x of [doc.hors, doc.autreDemande, doc.bc2Billet]) {
      expect(await peutOuvrirDocument(f, piece(x)), x).toBe(false);
      expect(await peutOuvrirDocument(d, piece(x)), x).toBe(false);
    }
    expect(await peutOuvrirDocument(d, piece(doc.bc2Signe)), "la copie signée d'un BC sans ordre").toBe(false);
    // La porte s'ouvre au paiement demandé, pas avant : le même BC, sans ordre, ne rend plus rien.
    await prisma.carePecBc.update({ where: { id: bc1 }, data: { expenseOrderId: null } });
    try {
      for (const x of [doc.facture, doc.billetA, doc.confB]) expect(await peutOuvrirDocument(f, piece(x)), x).toBe(false);
      for (const x of [doc.facture, doc.signeFin, doc.signeDm, doc.billetA, doc.confB]) expect(await peutOuvrirDocument(d, piece(x)), x).toBe(false);
    } finally {
      await prisma.carePecBc.update({ where: { id: bc1 }, data: { expenseOrderId: ordreId } });
    }
  });

  it("la route ZIP prend la même porte : le payeur parcourt le billet ZIP ; un ZIP CONFIDENTIEL ne s'ouvre pas à qui lit seulement son objet", async () => {
    let confidentiel = "";
    const appel = (id: string) => zipGET(new NextRequest(`http://localhost/api/documents/${id}/zip`), { params: Promise.resolve({ id }) });
    try {
      ACTEUR = await acteur(financeId);
      // Le fichier n'existe pas dans le stockage du banc : passé la porte, la route répond « introuvable », jamais 403.
      expect((await appel(doc.zipB)).status, "le payeur passe la porte").not.toBe(403);
      ACTEUR = await acteur(etrangerId);
      expect((await appel(doc.zipB)).status).toBe(403);
      // F9 : une pièce CONFIDENTIELLE s'ouvre à qui peut MODIFIER son objet (ou l'a déposée, ou en est lecteur nommé) —
      // l'ancienne garde de la route (VIEW sur l'entité) la laissait parcourir à qui la lit seulement.
      // Le ZIP CONFIDENTIEL se dépose sur l'ordre (par un autre) le temps de ce test : il deviendrait le justificatif sinon.
      const conf = await prisma.document.create({
        data: { name: `${RUN}confidentiel.zip`, entityType: "EXPENSE_ORDER", entityId: ordreId, fileKey: `${RUN}/confidentiel`, mimeType: "application/zip", sizeBytes: 10, category: "SUPPORTING_DOC", confidentiality: "CONFIDENTIAL", uploadedById: financeId },
        select: { id: true },
      });
      confidentiel = conf.id;
      const d = await acteur(demandeurId);
      expect(await canAccessEntity(d, "EXPENSE_ORDER", ordreId, "VIEW"), "PRÉMISSE : le demandeur lit son ordre").toBe(true);
      expect(await canAccessEntity(d, "EXPENSE_ORDER", ordreId, "UPDATE"), "PRÉMISSE : … sans le modifier").toBe(false);
      ACTEUR = d;
      expect((await appel(confidentiel)).status, "CONFIDENTIEL : lire l'objet ne suffit pas").toBe(403);
      // … et qui l'a déposée passe la porte (F9).
      ACTEUR = await acteur(financeId);
      expect((await appel(confidentiel)).status).not.toBe(403);
    } finally {
      ACTEUR = null;
      if (confidentiel) await prisma.document.deleteMany({ where: { id: confidentiel } });
    }
  });

  it("un compte sans accès à l'ordre ni au congrès n'ouvre rien", async () => {
    const e = await acteur(etrangerId);
    for (const x of Object.values(doc)) expect(await peutOuvrirDocument(e, piece(x)), x).toBe(false);
  });
});
