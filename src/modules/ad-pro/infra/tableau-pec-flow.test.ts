import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
// Les seuils globaux INJECTÉS (§118.132) : tout BC passe au centre ; la porte du DG sur le total reste ouverte.
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 1_000, adProDgThreshold: 900_000_000 }) };
});

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu, retirerNoeudsDriveEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { addCareBeneficiary, decideCareBeneficiary } from "../actions-prise-en-charge";
import {
  choisirBudgetPec, cocherCasePec, deciderPiecePec, demanderDevisPec, demanderPaiementPiecePec, joindrePieceProfessionnelPec, joindrePiecePec, modifierCasePec,
  preparerBcPec, retirerCasePec, validerCasesPec,
} from "../actions-prise-en-charge-tableau";
import {
  apercuBrouillonBcPec, confirmerBrouillonBcPec, modifierBrouillonBcPec, previsualiserBrouillonBcPec, supprimerBrouillonBcPec,
} from "../actions-prise-en-charge-bc";
import { chargerTableauPec } from "./requetes/tableau-pec";
import { pageAchat, tachesAchatsPec, vueAchatsPec } from "./requetes/achats-pec";
import { refusAchatHorsBcPec } from "./prise-en-charge/achats";
import { totalDeLaDemande } from "./porte-dg";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * LE TABLEAU D'UNE PRISE EN CHARGE, DE BOUT EN BOUT (Direction, 07/12/2026), par les VRAIES actions contre la base :
 *
 *  deux professionnels acceptés → le délégué coche (billet, hôtel petit-déjeuner compris, inscription, deux activités) et la
 *  Direction coche la navette du groupe → « Valider les cases cochées » d'un clic (l'assistante est prévenue) → l'assistante
 *  joint le devis de l'agence (billets + hôtel ×2, à accepter) → la Direction l'accepte (les montants) → la Direction joint la
 *  pro forma de l'organisateur (inscriptions + atelier, acceptée d'office) → « Préparer le BC » : UN BC de 4 lignes pour
 *  l'agence → paiement direct de la pro forma : un ordre de dépense. La Direction voit les montants ; le délégué, aucun.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `__pectab${Date.now().toString(36)}`;
const ROLES = { kam: "MEDICAL_DELEGATE", dm: "PRODUCT_MANAGER", da: "DIRECTION_ASSISTANT" } as const;
type Qui = keyof typeof ROLES;

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const pdf = (nom: string) => new File([new TextEncoder().encode(`%PDF-1.4\n% ${nom} ${Math.random()}\n%%EOF\n`)], nom, { type: "application/pdf" });
const msg = (r: { ok: boolean; error?: string; message?: string }) => JSON.stringify(r);
/** Les montants s'écrivent avec l'espace fine insécable du français (`toLocaleString`) : on compare des espaces simples. */
const n = (s: string | undefined) => (s ?? "").replace(/\s/g, " ");

suite("Prise en charge — le tableau par professionnel (base réelle)", () => {
  const u = {} as Record<Qui, string>;
  const comme = async (qui: Qui) => {
    const x = await prisma.user.findUniqueOrThrow({ where: { id: u[qui] } });
    ACTOR = { id: x.id, name: x.name, email: x.email, role: ROLES[qui] as UserRole, secondaryRole: null, access: await getAccess(x.id, ROLES[qui] as UserRole), mustChangePassword: false } as CurrentUser;
    return ACTOR;
  };
  let companyId = "", pecId = "", catId = "", envId = "", intlId = "";
  /** Budget (08/12/2026) : une seconde catégorie de la nature (le choix par BC), une catégorie « Événements » (refusée). */
  let catBisId = "", catEvenementsId = "";
  const P = { a: "", b: "", y: "" };
  const C = { aBillet: "", aHotel: "", aInscr: "", aAct1: "", aAct2: "", bBillet: "", bHotel: "", bInscr: "", navette: "" };
  const PIECE = { devis: "", proForma: "" };
  const PEC = () => ({ entityType: "CONGRESS_NATIONAL", entityId: pecId });
  const cocher = async (beneficiaireId: string, colonne: string, champs: Record<string, string> = {}) => {
    const r = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId, colonne, ...champs }));
    expect(r.ok, msg(r)).toBe(true);
    return r.id!;
  };
  const piece = (type: string, fournisseur: string, cases: { id: string; montantDzd: number | null }[]) => {
    const f = fd({ ...PEC(), type, fournisseur, reference: `${RUN}-${type}`, cases: JSON.stringify(cases) });
    f.set("fichier", pdf(`${type}.pdf`));
    return f;
  };

  beforeAll(async () => {
    const cles = Object.keys(ROLES) as Qui[];
    const comptes = await Promise.all(cles.map((k) => prisma.user.create({ data: { name: `${RUN}${k}`, email: `${RUN}${k}@t.dz`, role: ROLES[k], passwordHash: "x" } })));
    cles.forEach((k, i) => { u[k] = comptes[i]!.id; });
    companyId = (await prisma.company.create({ data: { name: `${RUN} Pharma`, shortName: RUN.slice(-12), color: "#1B7F79" } })).id;
    await Promise.all([
      ...cles.map((k) => prisma.employee.create({ data: { fullName: `${RUN} ${k}`, userId: u[k], companyId } })),
      prisma.companyLegalIdentity.create({
        data: {
          companyId, legalName: `${RUN} Pharma SARL`, legalForm: "SARL", shareCapital: "10 000 000 DZD", rcNumber: "16/00-1234567B21", nif: "001916012345678",
          nis: "001916012345690", taxArticle: "16012345678", headOffice: "12 rue des Frères Bouadou, Alger", phone: "+213 21 00 00 00", email: "contact@t.dz",
          bankName: "BNA", bankAgency: "Hydra", rib: "001 00123 0123456789 45", managerName: "Direction", managerTitle: "Gérant",
        },
      }),
    ]);
    // Une prise en charge nationale prévalidée (statut d'origine, sans instance de circuit).
    pecId = (await prisma.congressNational.create({
      data: { name: `${RUN} Congrès de cardiologie`, requesterId: u.kam, productManagerId: u.dm, requestStatus: "APPROVED", companyId, city: "Oran", date: new Date("2027-08-26"), endDate: new Date("2027-08-31"), circuitAchatAt: new Date() },
      select: { id: true },
    })).id;
    // L'exercice de l'enveloppe contient la date de la demande (créée aujourd'hui) : la règle de la catégorie l'exige (08/12/2026).
    // La Direction Marketing la voit (menu du budget).
    const an = new Date().getUTCFullYear();
    envId = (await prisma.budgetEnvelope.create({
      data: { name: `${RUN}Enveloppe`, modules: ["CONGRESS_NATIONAL"], totalAmount: 50_000_000, periodStart: new Date(`${an}-01-01`), periodEnd: new Date(`${an + 1}-12-31`), accessUserIds: [u.dm] },
      select: { id: true },
    })).id;
    catId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Congrès`, module: "CONGRESS_NATIONAL", allocated: 10_000_000 }, select: { id: true } })).id;
    catBisId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Hébergement`, module: "CONGRESS_NATIONAL", allocated: 5_000_000 }, select: { id: true } })).id;
    catEvenementsId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Événements`, module: "EVENTS", allocated: 1_000_000 }, select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    const legaux = (await prisma.carePecBc.findMany({ where: { congressNationalId: pecId }, select: { legalDocumentId: true } }).catch(() => [])).map((b) => b.legalDocumentId).filter((x): x is string => Boolean(x));
    const sujet = (await prisma.congressNational.findUnique({ where: { id: pecId }, select: { careReservationDossierId: true } }).catch(() => null))?.careReservationDossierId;
    await retirerDocumentsEtContenu({ where: { entityId: { in: [pecId, ...legaux, ...(intlId ? [intlId] : [])] } } }).catch(() => {});
    if (intlId) {
      await prisma.careBeneficiary.deleteMany({ where: { congressInternationalId: intlId } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { entityId: intlId } }).catch(() => {});
      await prisma.congressInternational.deleteMany({ where: { id: intlId } }).catch(() => {});
    }
    await prisma.adProGateVisa.deleteMany({ where: { entityId: { in: legaux } } }).catch(() => {});
    const ordres = (await prisma.expenseOrder.findMany({ where: { sourceId: pecId }, select: { id: true } }).catch(() => [])).map((o) => o.id);
    await prisma.carePecBc.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careQuote.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careBeneficiary.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    const dossiersPaiement = (await prisma.paymentRequest.findMany({ where: { expenseOrderId: { in: ordres } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    await prisma.paymentRequestEvent.deleteMany({ where: { requestId: { in: dossiersPaiement } } }).catch(() => {});
    await prisma.paymentRequest.deleteMany({ where: { id: { in: dossiersPaiement } } }).catch(() => {});
    await prisma.dossier.deleteMany({ where: { OR: [{ sourceId: { in: ordres } }, ...(sujet ? [{ id: sujet }] : [])] } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { id: { in: ordres } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [pecId, ...legaux] } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: legaux } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: pecId } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: pecId } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { id: { in: [catId, catBisId, catEvenementsId] } } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: envId } }).catch(() => {});
    await prisma.fileVersion.deleteMany({ where: { node: { ownerId: { in: ids } } } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids }, type: "FILE" } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids } } }).catch(() => {});
    await prisma.documentSequence.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: RUN } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    // Les avis partis à chaque assistante active (sujet sans responsable) : ceux de cette fiche seulement.
    await prisma.notification.deleteMany({ where: { link: `/congress-national/${pecId}` } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.companyLegalIdentity.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.company.delete({ where: { id: companyId } }).catch(() => {});
  }, 120_000);

  it("1. deux professionnels proposés par le délégué, acceptés par la Direction Marketing", async () => {
    await comme("kam");
    for (const [k, nom] of [["a", "Nadia"], ["b", "Karim"]] as const) {
      const r = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, lastName: `${RUN} ${nom}`, firstName: "Dr" }));
      expect(r.ok, msg(r)).toBe(true);
      expect(r.message).toBe("Professionnel ajouté — la Direction Marketing l'accepte ou le refuse.");
      P[k] = r.id!;
    }
    // Proposés (« À décider ») ; la Direction Marketing est prévenue de chacun.
    expect((await prisma.careBeneficiary.findMany({ where: { id: { in: [P.a, P.b] } }, select: { status: true } })).map((b) => b.status)).toEqual(["PROPOSED", "PROPOSED"]);
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Professionnel à accepter — prise en charge" } })).toBe(2);
    await comme("dm");
    for (const id of [P.a, P.b]) {
      const r = await decideCareBeneficiary(undefined, fd({ id, decision: "APPROVED" }));
      expect(r.ok, msg(r)).toBe(true);
    }
  });

  it("2. le délégué coche et complète ; la Direction coche la navette du groupe (la ligne naît) ; une case par colonne", async () => {
    await comme("kam");
    C.aBillet = await cocher(P.a, "BILLETTERIE", { transport: "AVION", trajet: "ALLER_RETOUR", villeDepart: "Alger", villeArrivee: "Oran", dateDebut: "2027-08-26", dateFin: "2027-08-31" });
    C.aHotel = await cocher(P.a, "HOTELLERIE", { hotel: "Le Méridien", ville: "Oran", dateDebut: "2027-08-26", dateFin: "2027-08-31", chambre: "Single", repasCompris: JSON.stringify(["PETIT_DEJEUNER"]) });
    C.aInscr = await cocher(P.a, "INSCRIPTION", { notes: "Complète, 4 jours" });
    C.aAct1 = await cocher(P.a, "ACTIVITES", { libelle: "Atelier pratique d'angioplastie", dateDebut: "2027-08-28" });
    C.aAct2 = await cocher(P.a, "ACTIVITES", { libelle: "Visite guidée", dateDebut: "2027-08-29" });
    C.bBillet = await cocher(P.b, "BILLETTERIE", { villeDepart: "Alger", villeArrivee: "Oran", dateDebut: "2027-08-26" });
    C.bHotel = await cocher(P.b, "HOTELLERIE", { hotel: "Le Méridien", dateDebut: "2027-08-26", dateFin: "2027-08-31", repasCompris: JSON.stringify(["PETIT_DEJEUNER"]) });
    C.bInscr = await cocher(P.b, "INSCRIPTION");

    const double = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "BILLETTERIE", villeDepart: "Alger", villeArrivee: "Oran", dateDebut: "2027-08-26" }));
    expect(double).toMatchObject({ ok: false, error: "La case « Billetterie » est déjà cochée pour cette ligne : ouvrez-la pour la compléter." });
    const visa = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "VISA" }));
    expect(visa).toMatchObject({ ok: false, error: "La colonne « Frais de visa » n'existe qu'à l'international." });
    expect(await prisma.careCell.findUniqueOrThrow({ where: { id: C.aHotel }, select: { repasCompris: true } })).toEqual({ repasCompris: ["PETIT_DEJEUNER"] });
    // Les cases du délégué attendent la validation ; la Direction Marketing reçoit UN avis pour les huit (regroupé tant qu'il n'est pas lu).
    expect(await prisma.careCell.count({ where: { id: { in: [C.aBillet, C.aHotel, C.aInscr, C.aAct1, C.aAct2, C.bBillet, C.bHotel, C.bInscr] }, caseValideeLe: null } })).toBe(8);
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Cases à valider — prise en charge", link: `/congress-national/${pecId}` } })).toBe(1);

    await comme("dm");
    const nav = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: "GROUPE", colonne: "DEPLACEMENT", libelle: "Navette aéroport ↔ hôtel", notes: "2 trajets" }));
    expect(nav.ok, msg(nav)).toBe(true);
    expect(nav.message).toMatch(/^Case « .+ » cochée et validée — Pour le groupe\.$/);
    C.navette = nav.id!;
    // COCHÉE PAR LA DIRECTION MARKETING : validée d'office (08/12/2026).
    expect(await prisma.careCell.findUniqueOrThrow({ where: { id: C.navette }, select: { caseValideeParId: true } })).toEqual({ caseValideeParId: u.dm });
    const groupe = await prisma.careBeneficiary.findMany({ where: { congressNationalId: pecId, estGroupe: true } });
    expect(groupe).toHaveLength(1);
    expect(groupe[0]).toMatchObject({ status: "APPROVED", lastName: "Pour le groupe" });
    // La ligne du groupe ne se recrée pas : la case suivante du groupe va sur la même.
    const repasGroupe = await cocher("GROUPE", "REPAS", { repas: JSON.stringify({ DINER: { mode: "PRIS_EN_CHARGE", nombre: 3, dates: "29/08" } }) });
    expect(await prisma.careBeneficiary.count({ where: { congressNationalId: pecId, estGroupe: true } })).toBe(1);
    // Le délégué complète une case ; il retire celle (de la Direction) qu'il n'a pas cochée : non.
    await comme("kam");
    const m = await modifierCasePec(undefined, fd({ id: C.bBillet, dateDebut: "2027-08-26", dateFin: "2027-08-31" }));
    expect(m.ok, msg(m)).toBe(true);
    const r = await retirerCasePec(undefined, fd({ id: repasGroupe }));
    expect(r.ok).toBe(false);
    await comme("dm");
    expect((await retirerCasePec(undefined, fd({ id: repasGroupe }))).ok).toBe(true);
    expect(await prisma.careCell.count({ where: { id: repasGroupe } })).toBe(0);
  });

  it("3. « Valider les cases cochées » d'un clic — l'assistante est prévenue ; plus rien à valider ensuite", async () => {
    await comme("dm");
    const t = await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId);
    // Les 8 cases du délégué ; la navette, cochée par la Direction, est déjà validée (« À chiffrer ») et ne compte pas.
    expect(t?.aValider).toBe(8);
    expect(t?.cases.find((c) => c.id === C.navette)?.etat).toBe("A_CHIFFRER");
    expect(t?.cases.find((c) => c.id === C.aBillet)).toMatchObject({ etat: "A_VALIDER", cocheePar: `${RUN}kam` });
    expect(t?.peut.validerCases).toBe(true);
    const r = await validerCasesPec(undefined, fd(PEC()));
    expect(r.ok, msg(r)).toBe(true);
    expect(r.message).toMatch(/^8 cases validées\. L'assistante de direction est prévenue/);
    expect(await prisma.careCell.count({ where: { beneficiary: { congressNationalId: pecId }, kind: "SERVICE", caseValideeLe: { not: null } } })).toBe(9);
    expect(await prisma.notification.count({ where: { userId: u.da, title: { contains: "Cases à chiffrer" } } })).toBe(1);
    expect((await prisma.congressNational.findUniqueOrThrow({ where: { id: pecId } })).careReservationDossierId).toBeTruthy();
    expect(await validerCasesPec(undefined, fd(PEC()))).toMatchObject({ ok: false });
    // Le délégué ne valide pas.
    await comme("kam");
    expect(await validerCasesPec(undefined, fd(PEC()))).toMatchObject({ ok: false, error: "Seule la Direction Marketing valide les cases cochées." });
  });

  it("4. l'assistante joint le devis de l'agence (billets + hôtel ×2) : à accepter, la Direction est prévenue ; pas de seconde pièce", async () => {
    await comme("da");
    const t0 = await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId);
    expect(t0?.regard).toBe("ASSISTANTE");
    const cases = [{ id: C.aBillet, montantDzd: 145000 }, { id: C.aHotel, montantDzd: 312000 }, { id: C.bBillet, montantDzd: 145000 }, { id: C.bHotel, montantDzd: 312000 }];
    const r = await joindrePiecePec(undefined, piece("DEVIS", "Tassili Voyages", cases));
    expect(r.ok, msg(r)).toBe(true);
    expect(n(r.message)).toBe("Pièce jointe — devis « Tassili Voyages », 914 000 DZD, 4 cases. La Direction Marketing est prévenue : elle l'accepte ou la refuse.");
    PIECE.devis = r.id!;
    expect(await prisma.careQuote.findUniqueOrThrow({ where: { id: PIECE.devis } })).toMatchObject({ status: "PENDING", typePiece: "DEVIS", accepteeDOffice: false });
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Pièce à accepter — prise en charge" } })).toBe(1);
    const t = await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId);
    expect(t?.cases.find((c) => c.id === C.aHotel)).toMatchObject({ etat: "PIECE_A_ACCEPTER", montantDzd: 312000, fournisseur: "Tassili Voyages", repasCompris: ["PETIT_DEJEUNER"] });
    const encore = await joindrePiecePec(undefined, piece("DEVIS", "Autre agence", [{ id: C.aBillet, montantDzd: 140000 }]));
    expect(encore.ok).toBe(false);
    expect(encore.error).toMatch(/est déjà couverte par une pièce à accepter \(Tassili Voyages\) : refusez-la d'abord pour en joindre une autre\.$/);
    // Le DG : une pièce à accepter n'engage rien.
    expect(await totalDeLaDemande("CONGRESS_NATIONAL", pecId)).toBe(0);
  });

  it("5. la Direction accepte le devis : les cases prennent leur montant (validé)", async () => {
    await comme("da");
    expect(await deciderPiecePec(undefined, fd({ id: PIECE.devis, decision: "ACCEPTER" }))).toMatchObject({ ok: false, error: "Seule la Direction Marketing accepte ou refuse une pièce." });
    await comme("dm");
    expect(await deciderPiecePec(undefined, fd({ id: PIECE.devis, decision: "REFUSER" }))).toMatchObject({ ok: false });
    const r = await deciderPiecePec(undefined, fd({ id: PIECE.devis, decision: "ACCEPTER" }));
    expect(r.ok, msg(r)).toBe(true);
    const cell = await prisma.careCell.findUniqueOrThrow({ where: { id: C.aBillet } });
    expect([Number(cell.amountDzd), Number(cell.montantValideDzd), cell.quoteId]).toEqual([145000, 145000, PIECE.devis]);
    // Le DG : le devis compte UNE fois (par ses cases).
    expect(await totalDeLaDemande("CONGRESS_NATIONAL", pecId)).toBe(914000);
  });

  it("6. la Direction joint la pro forma de l'organisateur (inscriptions + atelier) : acceptée d'office", async () => {
    await comme("dm");
    const r = await joindrePiecePec(undefined, piece("PRO_FORMA", "Comité d'organisation", [{ id: C.aInscr, montantDzd: 228000 }, { id: C.bInscr, montantDzd: 228000 }, { id: C.aAct1, montantDzd: 38000 }]));
    expect(r.ok, msg(r)).toBe(true);
    expect(n(r.message)).toBe("Pièce acceptée d'office — pro forma « Comité d'organisation », 494 000 DZD, 3 cases.");
    PIECE.proForma = r.id!;
    expect(await prisma.careQuote.findUniqueOrThrow({ where: { id: PIECE.proForma } })).toMatchObject({ status: "ACCEPTED", typePiece: "PRO_FORMA", accepteeDOffice: true });
    expect(await totalDeLaDemande("CONGRESS_NATIONAL", pecId)).toBe(1408000);
  });

  it("6b. LE BUDGET (08/12/2026) : sans lui, ni BC ni paiement ; le délégué n'en voit rien ; la Direction choisit une catégorie que la règle accepte", async () => {
    const SANS_BUDGET = "Choisissez d'abord le budget de la prise en charge (en tête du tableau) : chaque BC et chaque paiement y est imputé.";
    await comme("dm");
    expect(await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet, C.aHotel, C.bBillet, C.bHotel]) }))).toMatchObject({ ok: false, error: SANS_BUDGET });
    expect(await demanderPaiementPiecePec(undefined, fd({ id: PIECE.proForma }))).toMatchObject({ ok: false, error: SANS_BUDGET });
    expect(await prisma.carePecBc.count({ where: { congressNationalId: pecId } })).toBe(0);
    expect(await prisma.expenseOrder.count({ where: { sourceId: pecId } })).toBe(0);

    // Le menu de la Direction : les catégories de la nature, pas « Événements » ; l'assistante voit le budget sans menu ; le délégué, rien.
    const dir = await chargerTableauPec(await comme("dm"), "CONGRESS_NATIONAL", pecId, { optionsBudget: true });
    expect(dir!.peut.choisirBudget).toBe(true);
    expect(dir!.budget).toMatchObject({ categoryId: null, libelle: null });
    const ids = dir!.budget!.options.map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining([catId, catBisId]));
    expect(ids).not.toContain(catEvenementsId);
    // Le chemin des menus : « Enveloppe [· Société] › Catégorie ».
    expect(dir!.budget!.options.find((o) => o.id === catId)!.libelle).toMatch(new RegExp(`^${RUN}Enveloppe.* › ${RUN}Congrès$`));
    const kam = await chargerTableauPec(await comme("kam"), "CONGRESS_NATIONAL", pecId, { optionsBudget: true });
    expect(kam!.budget).toBeNull();
    expect(kam!.peut.choisirBudget).toBe(false);
    const da = await chargerTableauPec(await comme("da"), "CONGRESS_NATIONAL", pecId, { optionsBudget: true });
    expect(da!.budget).toEqual({ categoryId: null, libelle: null, options: [] });
    expect(da!.peut.choisirBudget).toBe(false);

    // Seule la Direction choisit ; une catégorie que la règle refuse est refusée, avec la phrase de la règle.
    const choix = (id: string) => fd({ ...PEC(), budgetCategoryId: id });
    expect(await choisirBudgetPec(undefined, choix(catId))).toMatchObject({ ok: false, error: "Seule la Direction Marketing choisit le budget de la prise en charge." });
    await comme("dm");
    const refus = await choisirBudgetPec(undefined, choix(catEvenementsId));
    expect(refus.ok).toBe(false);
    expect(refus.error).toContain("est réservée aux dépenses « Événements »");
    const r = await choisirBudgetPec(undefined, choix(catId));
    expect(r, msg(r)).toMatchObject({ ok: true, message: `Budget choisi : « ${RUN}Enveloppe › ${RUN}Congrès ». Chaque BC et chaque paiement de la prise en charge y sera imputé.` });
    expect((await prisma.congressNational.findUniqueOrThrow({ where: { id: pecId } })).budgetCategoryId).toBe(catId);
    const apres = await chargerTableauPec(await comme("da"), "CONGRESS_NATIONAL", pecId);
    expect(apres!.budget).toMatchObject({ categoryId: catId, libelle: `${RUN}Enveloppe › ${RUN}Congrès` });
  });

  it("7. « Préparer le BC » : UN BROUILLON de 4 lignes pour l'agence (PN12) — relu, corrigé hors montants, supprimé sans rien consommer, puis confirmé : le BC n°1", async () => {
    await comme("dm");
    const seules = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aInscr]) }));
    expect(seules).toMatchObject({ ok: false, error: "Aucune case choisie ne part en BC : seuls les billets et l'hôtel acceptés, pas encore dans un BC, y partent. 1 case se paie directement : « Demander le paiement » sur leur pièce." });
    // Le budget choisi pour CE BC repasse la règle : « Événements » ne porte pas une prise en charge.
    const horsNature = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet, C.aHotel, C.bBillet, C.bHotel]), budgetCategoryId: catEvenementsId }));
    expect(horsNature.ok).toBe(false);
    expect(horsNature.error).toContain("est réservée aux dépenses « Événements »");
    // « PRÉPARER LE BC » NE NUMÉROTE PLUS (recette du 20/12/2026, PN12) : un BROUILLON, aucune pièce, aucun numéro.
    const quatre = [C.aBillet, C.aHotel, C.bBillet, C.bHotel];
    const pieces0 = await prisma.legalDocument.count({ where: { companyId } });
    const compteurs = () => prisma.documentSequence.findMany({ where: { companyId }, orderBy: { kind: "asc" }, select: { kind: true, year: true, last: true } });
    const sequences0 = await compteurs();
    const r0 = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([...quatre, C.aInscr]), budgetCategoryId: catBisId }));
    expect(r0.ok, msg(r0)).toBe(true);
    expect(n(r0.message)).toMatch(/^Brouillon de BC Tassili Voyages — 4 cases, 914 000 DZD\. Relisez l'aperçu.+« Confirmer le BC » : c'est la confirmation qui attribue le numéro\. 1 case hors BC/);
    expect(r0.message).toContain(`Budget : « ${RUN}Enveloppe › ${RUN}Hébergement ».`);
    const b0 = await prisma.carePecBcBrouillon.findUniqueOrThrow({ where: { id: r0.id! }, include: { cases: { orderBy: { position: "asc" } } } });
    expect(b0).toMatchObject({ congressNationalId: pecId, origine: "TABLEAU", fournisseur: "Tassili Voyages", budgetCategoryId: catBisId });
    expect(b0.cases.map((c) => [c.cellId, Number(c.montantDzd)])).toEqual([[C.aBillet, 145000], [C.aHotel, 312000], [C.bBillet, 145000], [C.bHotel, 312000]]);
    expect(await prisma.carePecBc.count({ where: { congressNationalId: pecId } })).toBe(0);
    expect(await prisma.legalDocument.count({ where: { companyId } })).toBe(pieces0);

    // Les cases retenues ne repartent ni dans un autre brouillon, ni dans un autre BC ; le tableau et la suite le disent.
    expect(await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet]) }))).toMatchObject({ ok: false });
    expect(await prisma.carePecBcBrouillon.count({ where: { congressNationalId: pecId } })).toBe(1);
    const tb = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(tb.cases.find((c) => c.id === C.aBillet)?.brouillonBc).toEqual({ id: b0.id });

    // L'aperçu à blanc : rien n'est numéroté ; les montants sont figés, la désignation se réécrit.
    const B = (o: Record<string, string> = {}) => fd({ brouillonId: b0.id, ...o });
    const ap = await apercuBrouillonBcPec(B());
    expect(ap.ok, JSON.stringify(ap).slice(0, 400)).toBe(true);
    if (!ap.ok) return;
    expect([ap.fournisseur, ap.cases, ap.totalDzd]).toEqual(["Tassili Voyages", 4, 914000]);
    expect(ap.valeurs.lignes).toHaveLength(4);
    expect(ap.valeurs.lignes.map((l) => l.unite)).toEqual(["forfait", "forfait", "forfait", "forfait"]);
    const saisie = (designations: string[], prix = ["145000", "312000", "145000", "312000"]) => {
      const f = B({ objet: `BC ${RUN} — congrès`, tvaDefaut: "0" });
      designations.forEach((d, k) => {
        f.append("ligneDesignation", d); f.append("ligneDetails", ""); f.append("ligneQuantite", "1"); f.append("lignePrix", prix[k]!);
        f.append("ligneRemise", ""); f.append("ligneTva", "0"); f.append("ligneSection", ""); f.append("ligneUnite", "forfait");
      });
      return f;
    };
    const libelles = ap.valeurs.lignes.map((l) => l.designation);
    expect(await modifierBrouillonBcPec(saisie(libelles, ["150000", "312000", "145000", "312000"]))).toMatchObject({ ok: false, error: expect.stringContaining("(ligne 1)") });
    expect(await modifierBrouillonBcPec(saisie(libelles.slice(0, 3)))).toMatchObject({ ok: false, error: expect.stringContaining("une ligne ne s'ajoute ni ne se retire") });
    expect(await modifierBrouillonBcPec(fd({ brouillonId: b0.id, tvaDefaut: "19" }))).toMatchObject({ ok: false, error: expect.stringContaining("ne se modifient pas") });
    const corrige = await modifierBrouillonBcPec(saisie([`Billet ${RUN} réécrit`, ...libelles.slice(1)]));
    expect(corrige, msg(corrige)).toMatchObject({ ok: true });
    const ecrit = await prisma.carePecBcBrouillon.findUniqueOrThrow({ where: { id: b0.id } });
    expect(ecrit.lignes).toEqual({ [C.aBillet]: { designation: `Billet ${RUN} réécrit`, details: [] } });
    expect(ecrit.corrections).toMatchObject({ objet: `BC ${RUN} — congrès` });
    const totaux = await previsualiserBrouillonBcPec(B());
    expect(totaux.ok, JSON.stringify(totaux).slice(0, 300)).toBe(true);
    // Le délégué ne touche pas au brouillon.
    await comme("kam");
    expect(await supprimerBrouillonBcPec(B())).toMatchObject({ ok: false, error: expect.stringContaining("Seule la Direction Marketing") });
    expect(await confirmerBrouillonBcPec(B())).toMatchObject({ ok: false });
    await comme("dm");

    // Supprimer le brouillon : rien n'est consommé, les cases redeviennent « à mettre en BC ».
    expect(await supprimerBrouillonBcPec(B())).toMatchObject({ ok: true });
    expect(await prisma.carePecBcBrouillon.count({ where: { congressNationalId: pecId } })).toBe(0);
    expect(await prisma.legalDocument.count({ where: { companyId } })).toBe(pieces0);
    expect(await compteurs()).toEqual(sequences0);

    // Un brouillon PÉRIMÉ (un montant revu depuis) : la confirmation le refuse.
    const r1 = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify(quatre), budgetCategoryId: catBisId }));
    expect(r1.ok, msg(r1)).toBe(true);
    await prisma.carePecBcBrouillonCase.updateMany({ where: { brouillonId: r1.id!, cellId: C.aBillet }, data: { montantDzd: 1 } });
    await prisma.carePecBcBrouillon.update({ where: { id: r1.id! }, data: { empreinte: "perime" } });
    expect(await confirmerBrouillonBcPec(fd({ brouillonId: r1.id! }))).toMatchObject({ ok: false, error: expect.stringContaining("Brouillon périmé") });
    expect(await supprimerBrouillonBcPec(fd({ brouillonId: r1.id! }))).toMatchObject({ ok: true });

    // RECETTE 20/12/2026 — le brouillon en attente a sa ligne « Confirmer le BC » dans « Aujourd'hui » de la Direction Marketing
    // (ses cases ne sont plus « à mettre dans un BC ») ; une prise en charge CLOSE ne le confirme plus : il se supprime seulement.
    const r1b = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify(quatre), budgetCategoryId: catBisId }));
    expect(r1b.ok, msg(r1b)).toBe(true);
    const tachesBrouillon = (await tachesAchatsPec(ACTOR!)).filter((x) => x.href.endsWith(`/${pecId}`));
    expect(tachesBrouillon.find((x) => x.key === `pec-achat-confirmer-${r1b.id}`)).toMatchObject({ statusLabel: "Confirmer le BC", montant: 914000 });
    const statut0 = (await prisma.congressNational.findUniqueOrThrow({ where: { id: pecId }, select: { requestStatus: true } })).requestStatus;
    await prisma.congressNational.update({ where: { id: pecId }, data: { requestStatus: "CANCELLED" } });
    try {
      expect(await confirmerBrouillonBcPec(fd({ brouillonId: r1b.id! }))).toMatchObject({ ok: false, error: expect.stringContaining("est close") });
      expect(await apercuBrouillonBcPec(fd({ brouillonId: r1b.id! }))).toMatchObject({ ok: false, error: expect.stringContaining("est close") });
      expect(await modifierBrouillonBcPec(fd({ brouillonId: r1b.id!, objet: "x" }))).toMatchObject({ ok: false, error: expect.stringContaining("est close") });
      expect(await prisma.legalDocument.count({ where: { companyId } })).toBe(pieces0);
      expect(await compteurs()).toEqual(sequences0);
      expect(await supprimerBrouillonBcPec(fd({ brouillonId: r1b.id! }))).toMatchObject({ ok: true });
    } finally {
      await prisma.congressNational.update({ where: { id: pecId }, data: { requestStatus: statut0 } });
    }

    // Préparer, puis CONFIRMER : le numéro, la pièce, le BC — le brouillon disparaît.
    const r2 = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify(quatre), budgetCategoryId: catBisId }));
    expect(r2.ok, msg(r2)).toBe(true);
    // Ce qui est corrigé dans le brouillon est ce qui est émis (`demandeDuBcPec`, la même composition) — les montants, ceux des cases.
    const ap2 = await apercuBrouillonBcPec(fd({ brouillonId: r2.id! }));
    if (!ap2.ok) throw new Error(ap2.error);
    const f2 = fd({ brouillonId: r2.id!, objet: `BC ${RUN} — objet corrigé`, tvaDefaut: "0" });
    ap2.valeurs.lignes.forEach((l, k) => {
      f2.append("ligneDesignation", k === 0 ? `Billet ${RUN} émis` : l.designation); f2.append("ligneDetails", k === 0 ? `Vol ${RUN}` : "");
      f2.append("ligneQuantite", l.quantite); f2.append("lignePrix", l.prix); f2.append("ligneRemise", l.remise); f2.append("ligneTva", l.tva);
      f2.append("ligneSection", ""); f2.append("ligneUnite", l.unite);
    });
    const corrige2 = await modifierBrouillonBcPec(f2);
    expect(corrige2, msg(corrige2)).toMatchObject({ ok: true });
    const r = await confirmerBrouillonBcPec(fd({ brouillonId: r2.id! }));
    expect(r.ok, msg(r)).toBe(true);
    const emis = await prisma.legalDocument.findUniqueOrThrow({ where: { id: (await prisma.carePecBc.findUniqueOrThrow({ where: { id: r.id! } })).legalDocumentId! }, select: { custom: true, amount: true } });
    const spec = (emis.custom as { fabrique: { spec: { objet?: string; lignes: { designation: string; details?: string[]; prixUnitaire: number; quantite: number }[] } } }).fabrique.spec;
    expect(spec.objet).toBe(`BC ${RUN} — objet corrigé`);
    expect(spec.lignes.map((l) => [l.designation === `Billet ${RUN} émis`, l.prixUnitaire, l.quantite])).toEqual([[true, 145000, 1], [false, 312000, 1], [false, 145000, 1], [false, 312000, 1]]);
    expect(spec.lignes[0]!.details).toEqual([`Vol ${RUN}`]);
    expect(Number(emis.amount)).toBe(914000);
    expect(n(r.message)).toMatch(/^BC n°1 \(.+\) — Tassili Voyages, 4 lignes, 914 000 DZD\. Signez-le pour l'envoyer au centre Ad & Pro\./);
    expect(await prisma.carePecBcBrouillon.count({ where: { congressNationalId: pecId } })).toBe(0);
    expect(await confirmerBrouillonBcPec(fd({ brouillonId: r2.id! }))).toMatchObject({ ok: false, error: expect.stringContaining("n'existe plus") });
    const bcs = await prisma.carePecBc.findMany({ where: { congressNationalId: pecId }, include: { lignes: true } });
    expect(bcs).toHaveLength(1);
    expect(bcs[0]).toMatchObject({ numero: 1, fournisseur: "Tassili Voyages", budgetCategoryId: catBisId });
    expect(bcs[0]!.lignes.map((l) => [l.cellId, Number(l.montantDzd)]).sort()).toEqual([[C.aBillet, 145000], [C.aHotel, 312000], [C.bBillet, 145000], [C.bHotel, 312000]].sort());
    // Une seconde fois : plus rien ne part.
    expect((await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet]) }))).ok).toBe(false);
    // Le DG : toujours une fois (lignes de BC = cases).
    expect(await totalDeLaDemande("CONGRESS_NATIONAL", pecId)).toBe(1408000);
  });

  it("7b. RECETTE 20/12/2026 — une prise en charge NEUVE (sans `circuitAchatAt`) lit ses BC : la fiche monte « Bons de commande » et la signature", async () => {
    await comme("dm");
    // Une prise en charge créée aujourd'hui ne porte plus `circuitAchatAt` (06/12/2026) : le décor le portait, le bug passait.
    await prisma.congressNational.update({ where: { id: pecId }, data: { circuitAchatAt: null } });
    try {
      const v = await vueAchatsPec(ACTOR!, "NATIONAL", pecId);
      expect(v.circuit).toBe(false);
      expect(v.peut.piloter).toBe(true);
      expect(v.bcs.map((b) => [b.numero, b.etape])).toEqual([[1, "SIGNATURE_DM"]]);
      // « Aujourd'hui » de la Direction Marketing : le BC à signer, et lui seul (montants et BC se décident dans le tableau).
      const taches = (await tachesAchatsPec(ACTOR!)).filter((x) => x.href.endsWith(`/${pecId}`));
      expect(taches.map((x) => x.statusLabel)).toEqual(["Signer et cacheter le BC"]);
      // Le billet d'une case DANS ce BC ne se dépose qu'après la signature des Finances ; une case directe garde ses règles.
      expect(await refusAchatHorsBcPec(C.aBillet)).toBe("Ce poste est dans le BC n°1, pas encore signé par les Finances : on n'achète qu'après leur signature.");
      expect(await refusAchatHorsBcPec(C.aInscr)).toBeNull();
      // LE PANNEAU « ACHETER — BC n°1 » MONTRE LES FICHIERS (recette du 20/12/2026) : la pièce sous sa ligne, la facture au
      // paiement ; la pièce d'une case HORS de ce BC n'y paraît pas.
      const bc = await prisma.carePecBc.findFirstOrThrow({ where: { congressNationalId: pecId, numero: 1 }, select: { id: true } });
      const doc = (name: string, stepKey: string, category: "SUPPORTING_DOC" | "INVOICE") =>
        prisma.document.create({ data: { name, stepKey, category, entityType: "CONGRESS_NATIONAL", entityId: pecId } });
      const billet = await doc(`${RUN}-ebillet.pdf`, C.aBillet, "SUPPORTING_DOC");
      await doc(`${RUN}-hors-bc.pdf`, C.aInscr, "SUPPORTING_DOC");
      const facture = await doc(`${RUN}-facture.pdf`, `BC_PEC:${bc.id}`, "INVOICE");
      const achat = await pageAchat("NATIONAL", pecId, 1);
      const ligne = achat!.lignes.find((l) => l.cellId === C.aBillet)!;
      expect(ligne.pieces.map((p) => [p.id, p.nom])).toEqual([[billet.id, `${RUN}-ebillet.pdf`]]);
      expect(achat!.lignes.flatMap((l) => l.pieces).map((p) => p.nom)).not.toContain(`${RUN}-hors-bc.pdf`);
      expect(achat!.facture?.id).toBe(facture.id);
      await prisma.document.deleteMany({ where: { entityId: pecId, name: { startsWith: RUN } } });
    } finally {
      await prisma.congressNational.update({ where: { id: pecId }, data: { circuitAchatAt: new Date() } });
    }
  });

  it("8. paiement direct de la pro forma : un ordre de dépense ; le devis de l'agence, lui, se paie par son BC", async () => {
    await comme("dm");
    expect(await demanderPaiementPiecePec(undefined, fd({ id: PIECE.devis }))).toMatchObject({
      ok: false, error: "Cette pièce couvre des billets ou de l'hôtel : ils se paient par leur bon de commande (« Préparer le BC »), pas directement.",
    });
    // L'assistante ne change pas le budget d'un paiement : celui de la prise en charge, ou la Direction.
    await comme("da");
    expect(await demanderPaiementPiecePec(undefined, fd({ id: PIECE.proForma, budgetCategoryId: catBisId }))).toMatchObject({
      ok: false, error: "Seule la Direction Marketing impute un BC ou un paiement à un autre budget que celui de la prise en charge.",
    });
    await comme("dm");
    // Sans choix pour ce paiement : le budget de la prise en charge.
    const r = await demanderPaiementPiecePec(undefined, fd({ id: PIECE.proForma }));
    expect(r.ok, msg(r)).toBe(true);
    const ordre = await prisma.expenseOrder.findUniqueOrThrow({ where: { id: r.id! } });
    expect([Number(ordre.amount), ordre.beneficiary, ordre.sourceId, ordre.budgetCategoryId]).toEqual([494000, "Comité d'organisation", pecId, catId]);
    expect(n(r.message)).toBe(`Paiement demandé : ordre de dépense ${ordre.reference} — 494 000 DZD, la pièce pour justificatif. Il passe au centre de paiement, puis aux Finances. Budget : « ${RUN}Enveloppe › ${RUN}Congrès ».`);
    expect((await prisma.careQuote.findUniqueOrThrow({ where: { id: PIECE.proForma } })).expenseOrderId).toBe(ordre.id);
    expect(await prisma.careCell.count({ where: { id: { in: [C.aInscr, C.bInscr, C.aAct1] }, expenseOrderId: ordre.id } })).toBe(3);
    expect(await demanderPaiementPiecePec(undefined, fd({ id: PIECE.proForma }))).toMatchObject({ ok: false, error: "Le paiement de cette pièce est déjà demandé : un seul ordre de dépense par pièce." });
  });

  it("9. la lecture : la Direction voit montants, fournisseurs, pièces et BC ; le délégué, aucun", async () => {
    await comme("dm");
    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(t.regard).toBe("DIRECTION");
    expect(t.internationale).toBe(false);
    expect(t.colonnes.map((c) => c.cle)).not.toContain("VISA");
    expect(t.lignes.map((l) => l.nom)).toEqual([`Dr ${RUN} Nadia`, `Dr ${RUN} Karim`, "Pour le groupe"]);
    const etat = (id: string) => t.cases.find((c) => c.id === id);
    expect(etat(C.aBillet)).toMatchObject({ etat: "DANS_UN_BC", montantDzd: 145000, fournisseur: "Tassili Voyages", libelle: "Billet Alger → Oran", voie: "BC" });
    expect(etat(C.aBillet)?.bc?.numero).toBe(1);
    expect(etat(C.aInscr)).toMatchObject({ etat: "PAIEMENT_DEMANDE", montantDzd: 228000, fournisseur: "Comité d'organisation", voie: "DIRECT" });
    expect(etat(C.aAct2)).toMatchObject({ etat: "A_CHIFFRER", montantDzd: null, libelle: "Visite guidée" });
    expect(etat(C.navette)).toMatchObject({ etat: "A_CHIFFRER", colonne: "DEPLACEMENT" });
    expect(t.pieces.map((p) => [p.type, p.etat, p.casesIds.length])).toEqual([["DEVIS", "ACCEPTEE", 4], ["PRO_FORMA", "PAIEMENT_DEMANDE", 3]]);
    expect(t.pieces[0]!.fichier?.url).toMatch(/^\/api\/documents\//);
    expect(t.bcs).toHaveLength(1);
    expect(t.bcs[0]).toMatchObject({ numero: 1, fournisseur: "Tassili Voyages", montantDzd: 914000, etat: "À signer par la Direction Marketing" });
    expect(t.totaux).toEqual({ parColonne: { BILLETTERIE: 290000, HOTELLERIE: 624000, INSCRIPTION: 456000, ACTIVITES: 38000 }, total: 1408000 });
    expect(t.lignes.find((l) => l.beneficiaireId === P.a)?.totalDzd).toBe(145000 + 312000 + 228000 + 38000);
    expect(t.lignes.find((l) => l.estGroupe)?.totalDzd).toBeNull();
    expect(t.aValider).toBe(0);

    await comme("kam");
    const d = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(d.regard).toBe("DEMANDEUR");
    expect(d.cases.length).toBe(t.cases.length);
    expect(d.cases.every((c) => c.montantDzd === null && c.fournisseur === null && c.piecesIds.length === 0)).toBe(true);
    expect([d.pieces, d.bcs, d.totaux]).toEqual([[], [], null]);
    expect(d.lignes.every((l) => l.totalDzd === null)).toBe(true);
    expect(d.peut).toMatchObject({ cocher: true, validerCases: false, joindrePiece: false, preparerBc: false, demanderPaiement: false });
    expect(d.postesHistoriques).toEqual([]);
  });

  it("10. « Demander un devis » de la Direction : une demande à l'assistante pour les cases à chiffrer", async () => {
    await comme("dm");
    const r = await demanderDevisPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aAct2, C.navette, C.aBillet]), note: "Avant vendredi" }));
    expect(r.ok, msg(r)).toBe(true);
    expect(n(r.message)).toMatch(/^Devis demandés à l'assistante de direction — 2 cases \(sujet .+\)\. Non demandées : Billet Alger → Oran \(dans un BC\)\.$/);
  });

  // ─────────────── FENÊTRES COMPLÈTES (07/12/2026) : une prise en charge INTERNATIONALE, un billet et un visa complets ───────────────

  it("11. le délégué remplit le billet et le visa en entier ; la lecture les rend dans `champs` et `details` ; les champs exigés se refusent vides", async () => {
    intlId = (await prisma.congressInternational.create({
      data: { name: `${RUN} ESC Barcelone`, requesterId: u.kam, productManagerId: u.dm, requestStatus: "APPROVED", companyId, country: "Espagne", city: "Barcelone", startDate: new Date("2027-08-26"), endDate: new Date("2027-08-31") },
      select: { id: true },
    })).id;
    await comme("kam");
    const pro = await addCareBeneficiary(undefined, fd({ scope: "INTERNATIONAL", requestId: intlId, lastName: `${RUN} Samia`, firstName: "Dr" }));
    expect(pro.ok, msg(pro)).toBe(true);
    await comme("dm");
    expect((await decideCareBeneficiary(undefined, fd({ id: pro.id!, decision: "APPROVED" }))).ok).toBe(true);
    await comme("kam");
    const INTL = { entityType: "CONGRESS_INTERNATIONAL", entityId: intlId, beneficiaireId: pro.id! };
    // Les champs exigés, en français — avant tout.
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "BILLETTERIE", villeDepart: "Alger" }))).toMatchObject({ ok: false, error: "Précisez la ville d'arrivée et la date aller." });
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "HOTELLERIE", hotel: "Mar Blau" }))).toMatchObject({ ok: false, error: "Précisez la date d'arrivée et la date de départ." });
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "VISA", adresse: "VFS Alger" }))).toMatchObject({ ok: false, error: "Précisez le type de visa." });
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "ACTIVITES" }))).toMatchObject({ ok: false, error: "Précisez le libellé de l'activité." });
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "VISA", typeVisa: "SCHENGEN_COURT_SEJOUR", heureDebut: "9h" }))).toMatchObject({ ok: false, error: "L'heure est illisible (HH:MM)." });
    expect(await cocherCasePec(undefined, fd({ ...INTL, colonne: "VISA", typeVisa: "TOURISTE" }))).toMatchObject({ ok: false, error: "Un choix de la fenêtre est inconnu : rechargez la page." });

    const r1 = await cocherCasePec(undefined, fd({
      ...INTL, colonne: "BILLETTERIE", transport: "AVION", trajet: "ALLER_RETOUR", villeDepart: "Alger", villeArrivee: "Barcelone",
      dateDebut: "2027-08-26", heureDebut: "08:30", dateFin: "2027-08-31", heureFin: "18:00", classe: "ECONOMIQUE", preferences: "Hublot, bagage en soute", notes: "Végétarien",
    }));
    expect(r1.ok, msg(r1)).toBe(true);
    const r2 = await cocherCasePec(undefined, fd({
      ...INTL, colonne: "VISA", typeVisa: "SCHENGEN_COURT_SEJOUR", detail: "Multi-entrées", adresse: "VFS Alger", dateDebut: "2027-07-10", heureDebut: "09:15", notes: "Photos d'identité à apporter",
    }));
    expect(r2.ok, msg(r2)).toBe(true);
    const r3 = await cocherCasePec(undefined, fd({ ...INTL, colonne: "INSCRIPTION", typeInscription: "ATELIER", detail: "Échocardiographie", statutParticipant: "ORATEUR", nombreJours: "2" }));
    expect(r3.ok, msg(r3)).toBe(true);
    const enBase = await prisma.careCell.findUniqueOrThrow({ where: { id: r1.id! }, select: { timeStart: true, champs: true } });
    expect(enBase).toEqual({ timeStart: "08:30", champs: { heureFin: "18:00", classe: "ECONOMIQUE", preferences: "Hublot, bagage en soute" } });

    await comme("dm");
    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_INTERNATIONAL", intlId))!;
    const billet = t.cases.find((c) => c.id === r1.id)!;
    expect(billet.champs).toMatchObject({
      transport: "AVION", trajet: "ALLER_RETOUR", villeDepart: "Alger", villeArrivee: "Barcelone", dateDebut: "2027-08-26", heureDebut: "08:30",
      dateFin: "2027-08-31", heureFin: "18:00", classe: "ECONOMIQUE", preferences: "Hublot, bagage en soute", notes: "Végétarien",
    });
    expect(billet.libelle).toBe("Billet Alger → Barcelone");
    expect(billet.details).toEqual([
      { libelle: "Mode", valeur: "Avion" }, { libelle: "Trajet", valeur: "Alger → Barcelone, aller-retour" },
      { libelle: "Aller", valeur: "26/08/2027 à 08:30" }, { libelle: "Retour", valeur: "31/08/2027 à 18:00" },
      { libelle: "Classe", valeur: "Économique" }, { libelle: "Préférences", valeur: "Hublot, bagage en soute" }, { libelle: "Notes", valeur: "Végétarien" },
    ]);
    const visa = t.cases.find((c) => c.id === r2.id)!;
    expect(visa.champs).toMatchObject({ typeVisa: "SCHENGEN_COURT_SEJOUR", detail: "Multi-entrées", adresse: "VFS Alger", dateDebut: "2027-07-10", heureDebut: "09:15" });
    expect(visa.libelle).toBe("Visa Schengen court séjour");
    expect(visa.details).toEqual([
      { libelle: "Type de visa", valeur: "Schengen court séjour — Multi-entrées" }, { libelle: "Consulat ou centre", valeur: "VFS Alger" },
      { libelle: "Rendez-vous", valeur: "10/07/2027 à 09:15" }, { libelle: "Notes", valeur: "Photos d'identité à apporter" },
    ]);
    const inscription = t.cases.find((c) => c.id === r3.id)!;
    expect(inscription.libelle).toBe("Inscription — atelier");
    expect(inscription.details).toEqual([
      { libelle: "Type d'inscription", valeur: "Atelier — Échocardiographie" }, { libelle: "Statut", valeur: "Orateur" }, { libelle: "Nombre de jours", valeur: "2" },
    ]);

    // « Modifier » : la même fenêtre ; ce qu'elle ne porte pas reste, ce qu'elle vide s'efface ; un champ exigé ne s'efface pas.
    const m = await modifierCasePec(undefined, fd({ id: r2.id!, heureDebut: "10:00", detail: "" }));
    expect(m.ok, msg(m)).toBe(true);
    expect((await prisma.careCell.findUniqueOrThrow({ where: { id: r2.id! }, select: { timeStart: true, champs: true } }))).toEqual({ timeStart: "10:00", champs: { typeVisa: "SCHENGEN_COURT_SEJOUR" } });
    expect(await modifierCasePec(undefined, fd({ id: r2.id!, typeVisa: "" }))).toMatchObject({ ok: false, error: "Précisez le type de visa." });
    expect(await modifierCasePec(undefined, fd({ id: r1.id!, dateDebut: "" }))).toMatchObject({ ok: false, error: "Précisez la date aller." });
    const n2 = await modifierCasePec(undefined, fd({ id: r1.id!, notes: "Siège côté couloir" }));
    expect(n2.ok, msg(n2)).toBe(true);
    expect((await prisma.careCell.findUniqueOrThrow({ where: { id: r1.id! }, select: { champs: true, notes: true } }))).toEqual({
      champs: { heureFin: "18:00", classe: "ECONOMIQUE", preferences: "Hublot, bagage en soute" }, notes: "Siège côté couloir",
    });
  });

  it("12. les pièces du professionnel depuis la fenêtre : le passeport joint, puis remplacé ; la lettre d'invitation ; jamais deux cases PIÈCE", async () => {
    await comme("dm");
    const avant = (await chargerTableauPec(ACTOR!, "CONGRESS_INTERNATIONAL", intlId))!;
    const ligne = avant.lignes.find((l) => !l.estGroupe)!;
    expect(ligne.pieces?.map((p) => [p.cle, p.etat, p.fichiers.length, p.peut.joindre])).toEqual([["PASSEPORT", "A_JOINDRE", 0, true], ["LETTRE_INVITATION", "A_JOINDRE", 0, true]]);

    await comme("kam");
    const joindre = (piece: string, nom: string, remplacer = false) => {
      const f = fd({ beneficiaireId: ligne.beneficiaireId, piece, ...(remplacer ? { remplacer: "1" } : {}) });
      f.append("fichier", pdf(nom));
      return joindrePieceProfessionnelPec(undefined, f);
    };
    expect(await joindrePieceProfessionnelPec(undefined, fd({ beneficiaireId: ligne.beneficiaireId, piece: "PASSEPORT" }))).toMatchObject({ ok: false, error: "Aucun fichier sélectionné." });
    const p1 = await joindre("PASSEPORT", "passeport-samia.pdf");
    expect(p1.ok, msg(p1)).toBe(true);
    expect(p1.message).toBe("Passeport reçu.");
    const t1 = (await chargerTableauPec(ACTOR!, "CONGRESS_INTERNATIONAL", intlId))!;
    const pass1 = t1.lignes.find((l) => l.beneficiaireId === ligne.beneficiaireId)!.pieces!.find((p) => p.cle === "PASSEPORT")!;
    expect([pass1.etat, pass1.fichiers.map((f) => f.nom)]).toEqual(["RECUE", ["passeport-samia.pdf"]]);
    expect(pass1.fichiers[0]!.url).toMatch(/^\/api\/documents\//);

    const p2 = await joindre("PASSEPORT", "passeport-samia-v2.pdf", true);
    expect(p2.ok, msg(p2)).toBe(true);
    expect(p2.message).toBe("Passeport remplacé.");
    const p3 = await joindre("LETTRE_INVITATION", "invitation-esc.pdf");
    expect(p3.ok, msg(p3)).toBe(true);
    const t2 = (await chargerTableauPec(ACTOR!, "CONGRESS_INTERNATIONAL", intlId))!;
    const pieces = t2.lignes.find((l) => l.beneficiaireId === ligne.beneficiaireId)!.pieces!;
    expect(pieces.map((p) => [p.cle, p.etat, p.fichiers.map((f) => f.nom)])).toEqual([
      ["PASSEPORT", "RECUE", ["passeport-samia-v2.pdf"]], ["LETTRE_INVITATION", "RECUE", ["invitation-esc.pdf"]],
    ]);
    // Les cases PIÈCE de la ligne : le passeport demandé à l'acceptation (pièces attendues de l'international) est REPRIS — jamais
    // un second ; la lettre d'invitation, qui n'existait pas, est née au dépôt.
    const docs = await prisma.careCell.findMany({ where: { beneficiaryId: ligne.beneficiaireId, kind: "DOCUMENT" }, select: { label: true, status: true } });
    expect(docs.sort((a, b) => a.label.localeCompare(b.label))).toEqual([
      { label: "Informations de voyage", status: "REQUESTED" }, { label: "Lettre d'invitation", status: "PROVIDED" },
      { label: "Passeport", status: "PROVIDED" }, { label: "Visa", status: "REQUESTED" },
    ]);
    expect(t2.lignes.find((l) => l.estGroupe)?.pieces).toBeUndefined();
  });

  // ─────────────── TOUT LE MONDE CRÉE, LA DIRECTION MARKETING PRÉ-VALIDE (08/12/2026) ───────────────

  it("13. la Direction ajoute un professionnel : accepté d'office ; l'assistante en ajoute un : « À décider », la Direction est prévenue", async () => {
    await comme("dm");
    const r = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, lastName: `${RUN} Lina`, firstName: "Dr" }));
    expect(r.ok, msg(r)).toBe(true);
    expect(r.message).toBe("Professionnel ajouté et accepté.");
    expect(await prisma.careBeneficiary.findUniqueOrThrow({ where: { id: r.id! }, select: { status: true, decidedById: true, decisionNote: true } }))
      .toEqual({ status: "APPROVED", decidedById: u.dm, decisionNote: "Ajouté par la Direction Marketing — accepté d'office." });
    // Ses pièces attendues naissent comme à l'acceptation.
    expect(await prisma.careCell.count({ where: { beneficiaryId: r.id!, kind: "DOCUMENT" } })).toBeGreaterThan(0);
    const avisAvant = await prisma.notification.count({ where: { userId: u.dm, title: "Professionnel à accepter — prise en charge" } });

    await comme("da");
    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(t.regard).toBe("ASSISTANTE");
    expect(t.peut).toMatchObject({ ajouterProfessionnel: true, cocher: true, validerCases: false });
    expect(t.lignes.find((l) => l.beneficiaireId === P.a)?.peut.cocher).toBe(true);
    const y = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, lastName: `${RUN} Yasmine`, firstName: "Dr" }));
    expect(y.ok, msg(y)).toBe(true);
    expect(y.message).toBe("Professionnel ajouté — la Direction Marketing l'accepte ou le refuse.");
    P.y = y.id!;
    expect((await prisma.careBeneficiary.findUniqueOrThrow({ where: { id: P.y } })).status).toBe("PROPOSED");
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Professionnel à accepter — prise en charge" } })).toBe(avisAvant + 1);
  });

  it("14. l'assistante et le délégué cochent (« À valider ») ; la Direction coche (validée d'office, hors du compte) ; un clic valide le reste", async () => {
    await comme("da");
    const d1 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "AUTRES", libelle: "Assurance voyage" }));
    expect(d1.ok, msg(d1)).toBe(true);
    expect(d1.message).toMatch(/^Case « Autres postes » demandée — Dr .+ : la Direction Marketing la valide\.$/);
    const d2 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "AUTRES", libelle: "Taxi" }));
    expect(d2.ok, msg(d2)).toBe(true);
    // Sur un professionnel « À décider », la case attend son acceptation.
    const surY = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.y, colonne: "INSCRIPTION" }));
    expect(surY.ok, msg(surY)).toBe(true);
    await comme("kam");
    const k1 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.b, colonne: "AUTRES", libelle: "Per diem" }));
    expect(k1.ok, msg(k1)).toBe(true);
    await comme("dm");
    const m1 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.b, colonne: "AUTRES", libelle: "Assurance voyage" }));
    expect(m1.ok, msg(m1)).toBe(true);
    expect(m1.message).toMatch(/^Case « Autres postes » cochée et validée — Dr .+\.$/);
    const m2 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.y, colonne: "ACTIVITES", libelle: "Atelier" }));
    expect(m2.message).toMatch(/cochée et validée — .+\. Elle attend l'acceptation du professionnel\.$/);
    // UN seul avis « Cases à valider » pour la fiche, toujours (non lu : les nouvelles cases ne le doublent pas).
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Cases à valider — prise en charge", link: `/congress-national/${pecId}` } })).toBe(1);
    // LA DIRECTION COCHE QUAND L'ASSISTANTE EST DÉJÀ SOLLICITÉE (13/12/2026) : la suite de la case, c'est elle — prévenue, mais
    // pas deux fois tant que l'avis de « Valider les cases cochées » (même titre, même fiche) n'est pas lu ; lu, la case suivante
    // en refait un. La case d'une ligne « À décider » (m2) ne part pas au chiffrage : rien.
    const avisDa = () => prisma.notification.count({ where: { userId: u.da, title: "Cases à chiffrer — prise en charge", link: `/congress-national/${pecId}` } });
    expect(await avisDa()).toBe(1);
    await prisma.notification.updateMany({ where: { title: "Cases à chiffrer — prise en charge", link: `/congress-national/${pecId}` }, data: { isRead: true } });
    const m3 = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "AUTRES", libelle: "Visa" }));
    expect(m3.ok, msg(m3)).toBe(true);
    expect(await avisDa()).toBe(2);
    expect((await prisma.notification.findFirstOrThrow({ where: { userId: u.da, isRead: false, title: "Cases à chiffrer — prise en charge" } })).body).toMatch(/la Direction Marketing a coché « [^»]+ » \(Dr .+\)\. Joignez le devis/);

    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    const vue = (id: string) => t.cases.find((c) => c.id === id)!;
    expect(vue(d1.id!)).toMatchObject({ etat: "A_VALIDER", cocheePar: `${RUN}da` });
    expect(vue(k1.id!)).toMatchObject({ etat: "A_VALIDER", cocheePar: `${RUN}kam` });
    expect(vue(m1.id!)).toMatchObject({ etat: "A_CHIFFRER", validee: true });
    expect(vue(surY.id!).etat).toBe("A_VALIDER");
    // À valider : les trois cases de l'assistante et du délégué sur des lignes acceptées — ni celles de la Direction, ni celle
    // de la ligne « À décider ».
    expect(t.aValider).toBe(3);

    // Retirer : chacun la sienne tant qu'elle est à valider ; celle d'un autre, non.
    await comme("da");
    const vueDa = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(vueDa.cases.find((c) => c.id === d2.id)?.peut).toEqual({ modifier: true, retirer: true });
    expect(vueDa.cases.find((c) => c.id === k1.id)?.peut).toEqual({ modifier: true, retirer: false });
    expect(vueDa.cases.find((c) => c.id === m1.id)?.peut).toEqual({ modifier: true, retirer: false });
    expect(await retirerCasePec(undefined, fd({ id: k1.id! }))).toMatchObject({ ok: false, error: "Cette case a été demandée par quelqu'un d'autre : seuls son auteur et la Direction Marketing la retirent." });
    expect(await retirerCasePec(undefined, fd({ id: m1.id! }))).toMatchObject({ ok: false, error: "Cette case est validée par la Direction Marketing (ou cochée par elle) : demandez-lui de la retirer." });
    const ret = await retirerCasePec(undefined, fd({ id: d2.id! }));
    expect(ret.ok, msg(ret)).toBe(true);
    const mod = await modifierCasePec(undefined, fd({ id: k1.id!, notes: "3 jours" }));
    expect(mod.ok, msg(mod)).toBe(true);

    // Un clic de la Direction valide les cases demandées (l'assistante, le délégué) ; celle de la ligne « À décider » attend.
    await comme("dm");
    const v = await validerCasesPec(undefined, fd(PEC()));
    expect(v.ok, msg(v)).toBe(true);
    expect(v.message).toMatch(/^2 cases validées\./);
    expect(await prisma.careCell.count({ where: { id: { in: [d1.id!, k1.id!] }, caseValideeLe: { not: null }, caseValideeParId: u.dm } })).toBe(2);
    expect((await prisma.careCell.findUniqueOrThrow({ where: { id: surY.id! } })).caseValideeLe).toBeNull();
  });
});
