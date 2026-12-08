import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
/** Les seuils sont des réglages GLOBAUX que d'autres bancs font bouger : celui-ci injecte les siens (porte du DG hors d'atteinte). */
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 500_000, adProDgThreshold: 1_000_000_000_000 }) };
});
/** Les assistantes actives sont un fait GLOBAL : la vraie lecture, restreinte aux comptes du banc. */
let ASSISTANTES: string[] = [];
vi.mock("./pieces-poste", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("./pieces-poste")>();
  return { ...vrai, assistantesDeDirection: async () => (await vrai.assistantesDeDirection()).filter((a) => ASSISTANTES.includes(a.id)) };
});
/** LA LECTURE DU DEVIS PAR LE MODÈLE (service externe) : remplacée par une lecture déterministe — ce qu'on en fait reste vrai. */
type LigneLue = { rang: number; reference: string; unit: string | null; quantity: number | null; unitPrice: number | null; notes: string[]; suspecte: string[] };
let LECTURE: { lignes: LigneLue[]; announced?: number } | null = null;
vi.mock("@/lib/pieces-lues/service", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/pieces-lues/service")>();
  return { ...vrai, proposerLecture: async () => (LECTURE ? { ok: true, proposition: {} } : { ok: false, error: "La lecture est coupée dans ce banc." }) };
});
vi.mock("@/lib/pieces-lues/prerempli-devis-promo", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/pieces-lues/prerempli-devis-promo")>();
  return {
    ...vrai,
    lectureDevisPromo: () => ({
      lectureId: "lecture-du-banc", noteMethode: "texte natif, banc", sansLignes: null,
      prerempli: {
        fournisseurId: null, reference: null, quoteDate: null, tvaRate: 19, extraTaxLabel: null, extraTaxRate: null,
        announcedTotal: LECTURE?.announced ?? null, reserves: [], lignes: LECTURE?.lignes ?? [],
      },
    }),
  };
});

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { addAdProItem, submitAdProItem, setAdProItemBudget } from "../actions-postes";
import { annulerOrdrePoste, decideAdProItem, validerCreationPoste } from "../actions-postes-decision";
import { demanderPaiementPoste } from "../actions-postes-paiement";
import { deposerDevisDeLaDirection, retenirLignesDesAgences, transmettreDevisAgences } from "../actions-postes-agence";
import { enregistrerLignesDuDevis } from "../actions-postes-lignes";
import { budgetDesPostesAccordes, REFUS_BUDGET_APRES_PAIEMENT } from "../domaine/budget-demande";
import { valeurDeLigne } from "../domaine/choix-agences";
import { adProBudgetOptions, loadAdProItems } from "./requetes/postes";
import { engagementsDesCategories } from "@/lib/queries/budget-sources";
import { reprojeterMontantDemande } from "./postes/commun";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE BUDGET D'UN POSTE AD & PRO, DE BOUT EN BOUT — par les VRAIES actions (audit budget, 08/12/2026).
 *
 *   1. « Choisir le budget » ne propose que ce que la règle accepte (nature, exercice) ; le paiement l'attend ; l'ordre de
 *      dépense porte la catégorie du poste ; « Budget de la demande » = la somme des postes accordés ;
 *   2. le paiement demandé, le budget ne se change plus depuis la fiche (l'ordre et son écriture gardaient l'ancien : le même
 *      dinar sur deux budgets) — l'ordre annulé, il change, et le nouvel ordre suit ;
 *   3. le devis que la Direction Marketing dépose elle-même (07/12/2026) : le poste accordé à son total, le BC en brouillon —
 *      le budget reste à choisir, à part, parmi ce que la règle accepte ;
 *   4. une ligne retenue corrigée après la transmission : le montant accordé suit, « Budget de la demande » aussi, le budget
 *      choisi reste ;
 *   5. une AUTRE demande : la reprojection de son montant n'écrit plus dans la table des événements.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__budpos${Date.now().toString(36)}__`;
const ANNEE = new Date().getUTCFullYear();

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
const pdf = (nom: string) => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), `${nom}-${Date.now()}-${Math.random()}`], nom, { type: "application/pdf" });
const ok = (r: { ok: boolean; error?: string }) => expect(r.ok, r.error ?? "").toBe(true);
const refus = (r: { ok: boolean; error?: string }) => { expect(r.ok, "refus attendu").toBe(false); return r.error ?? ""; };

suite("Ad & Pro — le budget d'un poste : choix, paiement, devis de la Direction Marketing, correction des lignes (base réelle)", () => {
  const u = { kam: "", pm: "", ast: "" };
  const R = { kam: "MEDICAL_DELEGATE", pm: "PRODUCT_MANAGER", ast: "DIRECTION_ASSISTANT" } as const;
  const comme = async (qui: keyof typeof u) => { ACTOR = await acteur(u[qui], R[qui]); };
  let eventId = "", autreId = "", definitionId = "";
  const env: string[] = [];
  const cat = { a: "", b: "", sponsoring: "", anneeSuivante: "" };
  const docs: string[] = [];

  beforeAll(async () => {
    for (const qui of Object.keys(u) as (keyof typeof u)[]) {
      u[qui] = (await prisma.user.create({ data: { name: `${TAG}${qui}`, email: `${TAG}${qui}@t.dz`, role: R[qui], passwordHash: "x" } })).id;
    }
    ASSISTANTES = [u.ast];
    // UN ÉVÉNEMENT PRÉVALIDÉ du délégué : les postes s'y ajoutent.
    eventId = (await prisma.event.create({
      data: { name: `${TAG}Journée cardiologie`, requesterId: u.kam, status: "VALIDATED", requestStatus: "APPROVED", startDate: new Date(`${ANNEE}-12-20`) },
      select: { id: true },
    })).id;
    const enveloppe = async (nom: string, annee: number) => {
      const id = (await prisma.budgetEnvelope.create({
        data: {
          name: `${TAG}${nom}`, domaine: "MARKETING", modules: ["SPONSORING", "EVENTS", "CONGRESS_NATIONAL", "CONGRESS_INTERNATIONAL", "PROMO_MATERIAL", "AD_PRO_OTHER"],
          totalAmount: 10_000_000, periodStart: new Date(`${annee}-01-01`), periodEnd: new Date(`${annee}-12-31`), accessUserIds: [u.pm],
        },
        select: { id: true },
      })).id;
      env.push(id);
      return id;
    };
    const courante = await enveloppe("Ad & Pro", ANNEE);
    const suivante = await enveloppe("Ad & Pro suivante", ANNEE + 1);
    const ligne = async (envelopeId: string, nom: string, module: string) =>
      (await prisma.budgetCategoryLine.create({ data: { envelopeId, name: `${TAG}${nom}`, module, allocated: 2_000_000 }, select: { id: true } })).id;
    cat.a = await ligne(courante, "Événements A", "EVENTS");
    cat.b = await ligne(courante, "Événements B", "EVENTS");
    cat.sponsoring = await ligne(courante, "Sponsoring", "SPONSORING");
    cat.anneeSuivante = await ligne(suivante, "Événements", "EVENTS");
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const postes = (await prisma.adProItem.findMany({ where: { eventId }, select: { id: true } }).catch(() => [])).map((p) => p.id);
    const comptes = Object.values(u).filter(Boolean);
    const liees = (await prisma.adProItemPiece.findMany({ where: { itemId: { in: postes } }, select: { legalDocumentId: true } }).catch(() => [])).map((p) => p.legalDocumentId);
    const duRegistre = (await prisma.legalDocument.findMany({ where: { sourceId: eventId }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    const legaux = [...new Set([...docs, ...liees, ...duRegistre])];
    await prisma.adProItem.updateMany({ where: { id: { in: postes } }, data: { expenseOrderId: null } }).catch(() => {});
    const ordres = (await prisma.expenseOrder.findMany({ where: { sourceId: eventId }, select: { id: true } }).catch(() => [])).map((o) => o.id);
    const dossiers = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiers } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiers } } }).catch(() => {});
    await prisma.legalDocument.updateMany({ where: { id: { in: legaux } }, data: { expenseOrderId: null } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.comment.deleteMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: postes } } }).catch(() => {});
    await prisma.bcBrouillonVersion.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: [...postes, eventId, ...legaux] } } }).catch(() => {});
    await prisma.documentRequest.deleteMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: postes } } }).catch(() => {});
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProDevis.deleteMany({ where: { legalDocumentId: { in: legaux } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: legaux } } }).catch(() => {});
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProExecutionPoste.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: { in: [eventId, autreId] } } }).catch(() => {});
    await prisma.workflowInstance.deleteMany({ where: { entityId: { in: [eventId, autreId] } } }).catch(() => {});
    if (definitionId) await prisma.workflowDefinition.deleteMany({ where: { id: definitionId } }).catch(() => {});
    if (autreId) await prisma.adProOtherRequest.deleteMany({ where: { id: autreId } }).catch(() => {});
    await prisma.event.deleteMany({ where: { id: eventId } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { envelopeId: { in: env } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: { in: env } } }).catch(() => {});
    // Les notifications du banc, y compris celles des comptes permanents (centre de paiement, Finances) : par lien et par libellé.
    const cles = [eventId, autreId, ...postes, ...ordres, ...dossiers, ...legaux].filter(Boolean);
    await prisma.notification.deleteMany({
      where: { OR: [{ userId: { in: comptes } }, { title: { contains: TAG } }, { body: { contains: TAG } }, ...cles.map((x) => ({ link: { contains: x } }))] },
    }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: comptes } }, { entityId: { in: [eventId, autreId, ...postes, ...legaux] } }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  }, 120_000);

  const poste = (id: string) => prisma.adProItem.findUniqueOrThrow({ where: { id }, include: { execution: true } });
  /** « Budget de la demande », tel que la fiche le lit : la somme des postes accordés (`budgetDesPostesAccordes`). */
  const budgetDeLaDemande = async () => budgetDesPostesAccordes(await loadAdProItems("EVENT", eventId)).total;
  /** Ce que le poste pèse dans l'engagé de l'enveloppe courante — le calcul des tuiles (`engagementsDesCategories`). */
  const engageDuPoste = async (id: string) =>
    (await engagementsDesCategories([cat.a, cat.b, cat.sponsoring], new Date(Date.UTC(ANNEE, 11, 31, 23, 59, 59)))).details
      .filter((d) => d.posteId === id).map((d) => [d.categoryId, d.montant, d.nature]);
  /** La pro forma jointe, le paiement demandé par le délégué — le geste de la fiche. */
  const payer = async (id: string, montant = "50000") => {
    await comme("kam");
    const f = fd({ id, montant, reference: `${TAG}PF` });
    f.append("attachment", pdf(`${TAG}proforma.pdf`));
    return demanderPaiementPoste(undefined, f);
  };
  /** Le poste « réglé directement » (pro forma), décrit par le délégué, sa création validée, soumis puis accordé SANS budget. */
  async function posteDirectAccorde(label: string, montant: number): Promise<string> {
    await comme("kam");
    const a = await addAdProItem(undefined, fd({ parent: "EVENT", parentId: eventId, kind: "CATERING", voie: "DIRECT", label: `${TAG}${label}`, amountEstimated: String(montant), supplier: `${TAG}Traiteur` }));
    ok(a);
    const id = a.id!;
    await comme("pm"); ok(await validerCreationPoste(undefined, fd({ id })));
    await comme("kam"); ok(await submitAdProItem(undefined, fd({ id })));
    await comme("pm");
    const d = await decideAdProItem(undefined, fd({ id, decision: "APPROVED", amountGranted: String(montant) }));
    ok(d);
    expect(d.message ?? "", "l'étape suivante se nomme").toContain("« Choisir le budget »");
    return id;
  }

  let direct = "";
  let premierOrdre = "";

  it("1. « CHOISIR LE BUDGET » : le menu ne propose que ce que la règle accepte, le paiement l'attend, l'ordre porte la catégorie du poste", async () => {
    const avant = await budgetDeLaDemande();
    direct = await posteDirectAccorde("Pause-café", 50_000);
    expect((await poste(direct)).budgetCategoryId, "validé sans budget").toBeNull();
    expect(await budgetDeLaDemande(), "« Budget de la demande » : le poste accordé s'ajoute").toBe(avant + 50_000);

    // LE MENU : les catégories de la nature et de l'exercice de la demande — ni « Sponsoring », ni l'enveloppe de l'an prochain.
    const menu = (await adProBudgetOptions(await acteur(u.pm, "PRODUCT_MANAGER"), { nature: "EVENT", id: eventId })).map((o) => o.id);
    expect(menu).toEqual(expect.arrayContaining([cat.a, cat.b]));
    expect(menu).not.toContain(cat.sponsoring);
    expect(menu).not.toContain(cat.anneeSuivante);

    // LE PAIEMENT ATTEND LE BUDGET — et rien n'est écrit.
    expect(refus(await payer(direct))).toMatch(/n'a pas encore choisi le budget/);
    expect((await poste(direct)).expenseOrderId).toBeNull();

    // L'ACTION REFUSE CE QUE LE MENU NE PROPOSE PAS — en le disant ; le délégué ne choisit pas.
    await comme("kam");
    expect(refus(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.a })))).toMatch(/se choisit par/);
    await comme("pm");
    expect(refus(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.sponsoring })))).toMatch(/réservée aux dépenses « Sponsoring »/);
    expect(refus(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.anneeSuivante })))).toMatch(/exercice/);
    ok(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.a })));
    expect((await poste(direct)).budgetCategoryId).toBe(cat.a);

    // LE PAIEMENT : l'ordre de dépense (centre de paiement → Finances) porte la catégorie du poste — les Finances ne la redemandent pas.
    const r = await payer(direct);
    ok(r);
    premierOrdre = r.id!;
    const ordre = await prisma.expenseOrder.findUniqueOrThrow({ where: { id: premierOrdre }, select: { budgetCategoryId: true, amount: true } });
    expect(ordre.budgetCategoryId).toBe(cat.a);
    expect(Number(ordre.amount)).toBe(50_000);
    expect((await poste(direct)).expenseOrderId).toBe(premierOrdre);
  });

  it("2. LE PAIEMENT DEMANDÉ, LE BUDGET NE CHANGE PLUS DEPUIS LA FICHE : refus et remède ; l'ordre annulé, il change, et le nouvel ordre suit", async () => {
    await comme("pm");
    expect(refus(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.b })))).toBe(REFUS_BUDGET_APRES_PAIEMENT);
    expect(refus(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: "" }))), "retirer non plus").toBe(REFUS_BUDGET_APRES_PAIEMENT);
    expect((await poste(direct)).budgetCategoryId, "le poste garde le budget de son ordre").toBe(cat.a);
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: premierOrdre }, select: { budgetCategoryId: true } })).budgetCategoryId).toBe(cat.a);

    ok(await annulerOrdrePoste(undefined, fd({ id: direct, motif: "Mauvais budget." })));
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: premierOrdre }, select: { status: true } })).status).toBe("CANCELLED");
    ok(await setAdProItemBudget(undefined, fd({ id: direct, budgetCategoryId: cat.b })));
    const r = await payer(direct);
    ok(r);
    expect(r.id).not.toBe(premierOrdre);
    expect((await prisma.expenseOrder.findUniqueOrThrow({ where: { id: r.id! }, select: { budgetCategoryId: true } })).budgetCategoryId, "le nouvel ordre suit le budget").toBe(cat.b);
  });

  it("3. LE DEVIS DÉPOSÉ PAR LA DIRECTION MARKETING : accepté, le poste accordé à son total, le BC en brouillon — le budget reste à choisir, parmi ce que la règle accepte", async () => {
    await comme("kam");
    const a = await addAdProItem(undefined, fd({
      parent: "EVENT", parentId: eventId, kind: "PRINTING", voie: "AGENCE", label: `${TAG}Brochures`, cahierDesCharges: "2 000 brochures A5, quadri.",
    }));
    ok(a);
    const id = a.id!;
    await comme("pm");
    ok(await validerCreationPoste(undefined, fd({ id })));
    const avant = await budgetDeLaDemande();
    LECTURE = { announced: 142_800, lignes: [
      { rang: 0, reference: "Brochures A5 quadri", unit: "u", quantity: 2_000, unitPrice: 50, notes: [], suspecte: [] },
      { rang: 1, reference: "Livraison sur site", unit: "u", quantity: 1, unitPrice: 20_000, notes: [], suspecte: [] },
    ] };
    let r: Awaited<ReturnType<typeof deposerDevisDeLaDirection>>;
    try {
      const f = fd({ id, fournisseur: `${TAG}Imprimerie Alpha`, reference: `${TAG}DV-1` });
      f.append("attachment", pdf(`${TAG}devis-alpha.pdf`));
      r = await deposerDevisDeLaDirection(f);
    } finally {
      LECTURE = null;
    }
    ok(r);
    if (r.id) docs.push(r.id);
    expect(r.message).toMatch(/Devis accepté et retenu en entier/);
    expect(r.message, "l'étape du budget se nomme").toContain("« Choisir le budget »");
    const p = await poste(id);
    expect(p.status, "accordé au total de ses lignes").toBe("APPROVED");
    expect(Number(p.amountGranted), "120 000 HT, TTC 19 %").toBe(142_800);
    expect(p.budgetCategoryId, "le budget n'est pas choisi d'office").toBeNull();
    const brouillon = (await prisma.adProDevis.findUniqueOrThrow({ where: { legalDocumentId: r.id! } })).bcBrouillon as { itemId?: string } | null;
    expect(brouillon?.itemId, "le BC naît en brouillon — il n'attend pas le budget").toBe(id);
    expect(await budgetDeLaDemande(), "« Budget de la demande » suit le poste accordé").toBe(avant + 142_800);

    expect(refus(await setAdProItemBudget(undefined, fd({ id, budgetCategoryId: cat.sponsoring })))).toMatch(/réservée aux dépenses « Sponsoring »/);
    ok(await setAdProItemBudget(undefined, fd({ id, budgetCategoryId: cat.a })));
    expect((await poste(id)).budgetCategoryId).toBe(cat.a);
  });

  it("4. UNE LIGNE RETENUE CORRIGÉE APRÈS LA TRANSMISSION : le montant accordé suit, « Budget de la demande » aussi, le budget choisi reste", async () => {
    // Un poste « par une agence » en prospection chez l'assistante, un devis lu par la plateforme (TVA 19 %).
    const maintenant = new Date();
    const id = (await prisma.adProItem.create({
      data: {
        eventId, kind: "PRINTING", label: `${TAG}Comptoir`, voie: "AGENCE", conformiteRequise: false,
        status: "PENDING", submittedAt: maintenant, opsDecidedAt: maintenant, opsDecidedById: u.pm, createdById: u.kam,
      },
      select: { id: true },
    })).id;
    await prisma.adProExecutionPoste.create({ data: { itemId: id, prospectionDemandeeAt: maintenant, prospectionDemandeeParId: u.pm, cahierDesCharges: `${TAG}cahier`, assistanteId: u.ast } });
    const doc = (await prisma.legalDocument.create({
      data: { title: `${TAG}Devis Gamma`, reference: `${TAG}DV-Gamma`, kind: "QUOTE", counterparty: `${TAG}Gamma`, sourceType: "EVENT", sourceId: eventId, createdById: u.ast },
      select: { id: true },
    })).id;
    docs.push(doc);
    await prisma.adProItemPiece.create({ data: { itemId: id, legalDocumentId: doc, nature: "DEVIS", createdById: u.ast } });
    await prisma.adProDevis.create({
      data: {
        legalDocumentId: doc, tvaRate: 19, createdById: u.ast, lectureNote: "Lignes lues par la plateforme.",
        lignes: { create: [{ position: 0, reference: `${TAG}Comptoir`, quantity: 1, unitPrice: 100_000, lue: 1 }, { position: 1, reference: `${TAG}Kakémono`, quantity: 4, unitPrice: 10_000, lue: 2 }] },
      },
    });
    const lignes = await prisma.adProDevisLigne.findMany({ where: { devis: { legalDocumentId: doc } }, orderBy: { position: "asc" } });

    await comme("ast");
    ok(await transmettreDevisAgences(fd({ id, compare: "oui" })));
    await comme("pm");
    ok(await retenirLignesDesAgences(fd({ id, ligne: lignes.map((l) => valeurDeLigne(doc, l.id)) })));
    expect(Number((await poste(id)).amountGranted), "140 000 HT, TTC").toBe(166_600);
    expect(await engageDuPoste(id), "accordé, pas encore rangé : rien d'engagé").toEqual([]);
    ok(await setAdProItemBudget(undefined, fd({ id, budgetCategoryId: cat.a })));
    // LE BUDGET CHOISI, LE POSTE EST ENGAGÉ D'OFFICE (08/12/2026) — à son montant accordé, sans « Imputer ».
    expect(await engageDuPoste(id)).toEqual([[cat.a, 166_600, "ENGAGE"]]);
    const avant = await budgetDeLaDemande();

    // L'ASSISTANTE CORRIGE LA QUANTITÉ D'UNE LIGNE RETENUE (4 → 6) — le formulaire de « Corriger les lignes », toutes les lignes.
    await comme("ast");
    const f = fd({ id, pieceId: doc, tvaRate: "19", extraTaxLabel: "", extraTaxRate: "", announcedTotal: "", compare: "1" });
    for (const l of lignes) {
      f.append("ligneId", l.id); f.append("ligneReference", l.reference); f.append("ligneUnite", l.unit ?? "");
      f.append("ligneQuantite", l.reference.endsWith("Kakémono") ? "6" : String(Number(l.quantity)));
      f.append("lignePrix", String(Number(l.unitPrice)));
    }
    ok(await enregistrerLignesDuDevis(f));
    const p = await poste(id);
    expect(Number(p.amountGranted), "(100 000 + 60 000) HT, TTC").toBe(190_400);
    expect(p.budgetCategoryId, "le budget choisi reste").toBe(cat.a);
    expect(await budgetDeLaDemande(), "« Budget de la demande » suit le montant corrigé").toBe(avant + 23_800);
    expect(await engageDuPoste(id), "l'engagé suit le montant corrigé").toEqual([[cat.a, 190_400, "ENGAGE"]]);
  });

  it("5. UNE AUTRE DEMANDE : la reprojection de son montant n'écrit plus dans la table des événements", async () => {
    definitionId = (await prisma.workflowDefinition.create({ data: { category: `${TAG}cat`, name: `${TAG}circuit` }, select: { id: true } })).id;
    autreId = (await prisma.adProOtherRequest.create({
      data: { reference: `${TAG}AUT-1`, title: `${TAG}Autre demande`, requesterId: u.kam, status: "APPROVED", amount: 80_000 },
      select: { id: true },
    })).id;
    await prisma.workflowInstance.create({ data: { definitionId, entityType: "AD_PRO_OTHER", entityId: autreId, category: `${TAG}cat`, status: "APPROVED", amount: 80_000 } });
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await reprojeterMontantDemande("AD_PRO_OTHER", autreId);
      const nonReprojete = erreurs.mock.calls.filter((c) => String(c[0]).includes("montant de la demande non reprojeté"));
      expect(nonReprojete, "le montant d'une autre demande s'écrivait dans `event`, avec l'identifiant d'une autre table").toHaveLength(0);
    } finally {
      erreurs.mockRestore();
    }
    expect(Number((await prisma.adProOtherRequest.findUniqueOrThrow({ where: { id: autreId }, select: { amount: true } })).amount), "le montant demandé reste le sien").toBe(80_000);
  });
});
