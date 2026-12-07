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
  cocherCasePec, deciderPiecePec, demanderDevisPec, demanderPaiementPiecePec, joindrePiecePec, modifierCasePec, preparerBcPec, retirerCasePec, validerCasesPec,
} from "../actions-prise-en-charge-tableau";
import { chargerTableauPec } from "./requetes/tableau-pec";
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
  let companyId = "", pecId = "", catId = "", envId = "";
  const P = { a: "", b: "" };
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
    envId = (await prisma.budgetEnvelope.create({ data: { name: `${RUN}Enveloppe`, modules: ["CONGRESS_NATIONAL"], totalAmount: 50_000_000, periodStart: new Date("2027-01-01"), periodEnd: new Date("2027-12-31") }, select: { id: true } })).id;
    catId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Congrès`, module: "CONGRESS_NATIONAL", allocated: 10_000_000 }, select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    const legaux = (await prisma.carePecBc.findMany({ where: { congressNationalId: pecId }, select: { legalDocumentId: true } }).catch(() => [])).map((b) => b.legalDocumentId).filter((x): x is string => Boolean(x));
    const sujet = (await prisma.congressNational.findUnique({ where: { id: pecId }, select: { careReservationDossierId: true } }).catch(() => null))?.careReservationDossierId;
    await retirerDocumentsEtContenu({ where: { entityId: { in: [pecId, ...legaux] } } }).catch(() => {});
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
    await prisma.budgetCategoryLine.deleteMany({ where: { id: catId } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: envId } }).catch(() => {});
    await prisma.fileVersion.deleteMany({ where: { node: { ownerId: { in: ids } } } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids }, type: "FILE" } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids } } }).catch(() => {});
    await prisma.documentSequence.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: RUN } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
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
      P[k] = r.id!;
    }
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
    C.bBillet = await cocher(P.b, "BILLETTERIE", { villeDepart: "Alger", villeArrivee: "Oran" });
    C.bHotel = await cocher(P.b, "HOTELLERIE", { hotel: "Le Méridien", repasCompris: JSON.stringify(["PETIT_DEJEUNER"]) });
    C.bInscr = await cocher(P.b, "INSCRIPTION");

    const double = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "BILLETTERIE" }));
    expect(double).toMatchObject({ ok: false, error: "La case « Billetterie » est déjà cochée pour cette ligne : ouvrez-la pour la compléter." });
    const visa = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: P.a, colonne: "VISA" }));
    expect(visa).toMatchObject({ ok: false, error: "La colonne « Frais de visa » n'existe qu'à l'international." });
    expect(await prisma.careCell.findUniqueOrThrow({ where: { id: C.aHotel }, select: { repasCompris: true } })).toEqual({ repasCompris: ["PETIT_DEJEUNER"] });

    await comme("dm");
    C.navette = await cocher("GROUPE", "DEPLACEMENT", { libelle: "Navette aéroport ↔ hôtel", notes: "2 trajets" });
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
    expect(t?.aValider).toBe(9);
    expect(t?.peut.validerCases).toBe(true);
    const r = await validerCasesPec(undefined, fd(PEC()));
    expect(r.ok, msg(r)).toBe(true);
    expect(r.message).toMatch(/^9 cases validées\. L'assistante de direction est prévenue/);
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

  it("7. « Préparer le BC » : UN BC de 4 lignes pour l'agence — les cases directes n'y vont pas", async () => {
    await comme("dm");
    const seules = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aInscr]) }));
    expect(seules).toMatchObject({ ok: false, error: "Aucune case choisie ne part en BC : seuls les billets et l'hôtel acceptés, pas encore dans un BC, y partent. 1 case se paie directement : « Demander le paiement » sur leur pièce." });
    const r = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet, C.aHotel, C.bBillet, C.bHotel, C.aInscr]), budgetCategoryId: catId }));
    expect(r.ok, msg(r)).toBe(true);
    expect(n(r.message)).toMatch(/^BC n°1 \(.+\) — Tassili Voyages, 4 cases, 914 000 DZD\. Signez le BC pour l'envoyer au centre Ad & Pro\. 1 case hors BC/);
    const bcs = await prisma.carePecBc.findMany({ where: { congressNationalId: pecId }, include: { lignes: true } });
    expect(bcs).toHaveLength(1);
    expect(bcs[0]).toMatchObject({ numero: 1, fournisseur: "Tassili Voyages", budgetCategoryId: catId });
    expect(bcs[0]!.lignes.map((l) => [l.cellId, Number(l.montantDzd)]).sort()).toEqual([[C.aBillet, 145000], [C.aHotel, 312000], [C.bBillet, 145000], [C.bHotel, 312000]].sort());
    // Une seconde fois : plus rien ne part.
    expect((await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aBillet]) }))).ok).toBe(false);
    // Le DG : toujours une fois (lignes de BC = cases).
    expect(await totalDeLaDemande("CONGRESS_NATIONAL", pecId)).toBe(1408000);
  });

  it("8. paiement direct de la pro forma : un ordre de dépense ; le devis de l'agence, lui, se paie par son BC", async () => {
    await comme("dm");
    expect(await demanderPaiementPiecePec(undefined, fd({ id: PIECE.devis }))).toMatchObject({
      ok: false, error: "Cette pièce couvre des billets ou de l'hôtel : ils se paient par leur bon de commande (« Préparer le BC »), pas directement.",
    });
    const r = await demanderPaiementPiecePec(undefined, fd({ id: PIECE.proForma, budgetCategoryId: catId }));
    expect(r.ok, msg(r)).toBe(true);
    const ordre = await prisma.expenseOrder.findUniqueOrThrow({ where: { id: r.id! } });
    expect([Number(ordre.amount), ordre.beneficiary, ordre.sourceId, ordre.budgetCategoryId]).toEqual([494000, "Comité d'organisation", pecId, catId]);
    expect(n(r.message)).toBe(`Paiement demandé : ordre de dépense ${ordre.reference} — 494 000 DZD, la pièce pour justificatif. Il passe au centre de paiement, puis aux Finances.`);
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

  it("10. « Demander les devis » de la Direction : une demande à l'assistante pour les cases à chiffrer", async () => {
    await comme("dm");
    const r = await demanderDevisPec(undefined, fd({ ...PEC(), cases: JSON.stringify([C.aAct2, C.navette, C.aBillet]), note: "Avant vendredi" }));
    expect(r.ok, msg(r)).toBe(true);
    expect(n(r.message)).toMatch(/^Devis demandés à l'assistante de direction — 2 cases \(sujet .+\)\. Non demandées : Billet Alger → Oran \(dans un BC\)\.$/);
  });
});
