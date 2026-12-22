import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 1_000, adProDgThreshold: 900_000_000 }) };
});
// L'APPEL À L'IA EST SIMULÉ : il rend ce que Luna lit du vrai devis d'El Bahia Voyages (les quatre lignes, le total, l'émetteur).
// `FICHE` est l'identifiant de la fiche d'annuaire du banc, reconnue « à coup sûr » (NIF) — la lecture la propose.
const LECTURE = { fiche: "", appels: 0 };
vi.mock("@/lib/pieces-lues/service", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/pieces-lues/service")>();
  return { ...vrai, proposerLecture: async () => { LECTURE.appels += 1; return { ok: true, proposition: propositionElBahia(LECTURE.fiche) }; } };
});

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu, retirerNoeudsDriveEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { addCareBeneficiary, decideCareBeneficiary } from "../actions-prise-en-charge";
import { choisirBudgetPec, cocherCasePec, joindrePiecePec, preparerBcPec } from "../actions-prise-en-charge-tableau";
import { apercuBrouillonBcPec, confirmerBrouillonBcPec } from "../actions-prise-en-charge-bc";
import { lirePiecePecAvantDepot } from "../actions-prise-en-charge-lecture";
import { regrouperSelection } from "../domaine/prise-en-charge/tableau";
import { repartirLecture } from "../domaine/prise-en-charge/repartition-lecture";
import { chargerTableauPec } from "./requetes/tableau-pec";
import { tiersDuFournisseurPec } from "./tiers-fiche";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * PN9 (recette du 20/12/2026) — LA PIÈCE D'UNE PRISE EN CHARGE : LE FOURNISSEUR DE L'ANNUAIRE, LA LECTURE PAR L'IA.
 *
 * Par les VRAIES actions, base locale, avec le VRAI fichier de la recette (`PN-09-devis-billets-hotels-El-Bahia-Voyages.pdf`)
 * quand il est là : la Direction Marketing choisit le fichier → l'IA (simulée) le lit, rien n'est écrit → la répartition
 * donne à chaque case son montant par nom et nature → la pièce part avec la FICHE d'annuaire (revérifiée) → les cases
 * portent la fiche, les BC se regroupent par elle → le BC imprime l'adresse, le RC, le NIF de la fiche.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `__pecpn9${Date.now().toString(36)}`;
const ROLES = { kam: "MEDICAL_DELEGATE", dm: "PRODUCT_MANAGER" } as const;
type Qui = keyof typeof ROLES;
const VRAI_FICHIER = "C:/Users/dell/Desktop/Djalil/recette-adpro-14-12/fichiers/PN-09-devis-billets-hotels-El-Bahia-Voyages.pdf";
const NIF = "099931000001412";

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const fichierDevis = () => existsSync(VRAI_FICHIER)
  ? new File([readFileSync(VRAI_FICHIER)], "PN-09-devis-billets-hotels-El-Bahia-Voyages.pdf", { type: "application/pdf" })
  : new File([new TextEncoder().encode(`%PDF-1.4\n% El Bahia ${Math.random()}\n%%EOF\n`)], "PN-09-devis.pdf", { type: "application/pdf" });
const msg = (r: unknown) => JSON.stringify(r);

const ligne = (rang: number, designation: string, montant: number) => ({
  rang, designation, designationCoupee: false, reference: null, unite: null, quantite: 1, prixUnitaire: montant, remise: null, tva: null,
  montantHt: montant, section: false, forfait: false, illisibles: [], suspecte: [],
});
function propositionElBahia(fiche: string) {
  return {
    lectureId: `${RUN}-lecture`, empreinte: "x", nomFichier: "PN-09.pdf", cible: "LEGAL_DOCUMENT", faits: { methode: "texte", confiance: null },
    noteMethode: "texte natif du PDF", lignesParModele: true, raisonSansLignes: null, sansLignes: null, coupe: null,
    entetes: {
      numero: { valeur: "EBV-TEST-1412-031" }, date: { valeur: "2026-12-14" }, totalHt: { valeur: 121200 }, netAPayer: { valeur: 121200 }, totalTtc: null,
      tva: [], totalTva: null, taxes: [], conflits: [],
    },
    piece: {
      devise: "DZD", numero: "EBV-TEST-1412-031", date: "2026-12-14", tvaDefaut: null, taxes: [], remiseGlobale: null,
      lignes: [
        ligne(1, "Billet avion Constantine - Oran A/R, 21/04 et 23/04/2027 — Dr Amina KACI-TEST", 26400),
        ligne(2, "Billet avion Alger - Oran A/R, 21/04 et 23/04/2027 — Dr Sofiane MANSOURI-TEST", 22800),
        ligne(3, "Hôtel Médina Oran (fictif), 2 nuits du 21 au 23/04/2027, single, petit-déjeuner — Dr Amina KACI-TEST", 36000),
        ligne(4, "Hôtel Médina Oran (fictif), 2 nuits du 21 au 23/04/2027, single, petit-déjeuner — Dr Sofiane MANSOURI-TEST", 36000),
      ],
    },
    controle: null,
    fournisseur: { statut: "CERTAIN", retenu: fiche, candidats: [{ id: fiche, nom: `${RUN} EL BAHIA VOYAGES` }], phrase: "Fournisseur reconnu par son NIF.", aCreer: null },
    appariement: null, suspectes: [],
    emetteur: { nom: "EL BAHIA VOYAGES", nif: NIF, rc: "31/00-TEST1412", adresse: "5, bd de l'Essai — 31000 Oran" },
    methodeLignes: "modele", reconciliation: null, destinataire: null, emetteurLu: null, verdict: "FIABLE",
  } as never;
}

suite("PN9 — la pièce d'une prise en charge : fiche d'annuaire et lecture par l'IA (base réelle)", () => {
  const u = {} as Record<Qui, string>;
  const comme = async (qui: Qui) => {
    const x = await prisma.user.findUniqueOrThrow({ where: { id: u[qui] } });
    ACTOR = { id: x.id, name: x.name, email: x.email, role: ROLES[qui] as UserRole, secondaryRole: null, access: await getAccess(x.id, ROLES[qui] as UserRole), mustChangePassword: false } as CurrentUser;
    return ACTOR;
  };
  let companyId = "", pecId = "", envId = "", catId = "", ficheId = "";
  const P = { amina: "", sofiane: "" };
  const C = { billetAmina: "", hotelAmina: "", billetSofiane: "", hotelSofiane: "" };
  const PEC = () => ({ entityType: "CONGRESS_NATIONAL", entityId: pecId });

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
    // La fiche de l'agence dans l'annuaire : sa société est celle de la demande (dans le périmètre de la Direction Marketing).
    ficheId = (await prisma.companyContact.create({
      data: {
        name: `${RUN} EL BAHIA VOYAGES`, kind: "Fournisseur", companyId, address: "5, bd de l'Essai", city: "Oran", wilaya: "Oran",
        rc: "31/00-TEST1412", nif: NIF, rib: "00799999000123456789", phone: "+213 41 00 14 12", email: "contact@elbahia-voyages.test",
      },
      select: { id: true },
    })).id;
    LECTURE.fiche = ficheId;
    pecId = (await prisma.congressNational.create({
      data: { name: `${RUN} Journées d'Oran de médecine interne`, requesterId: u.kam, productManagerId: u.dm, requestStatus: "APPROVED", companyId, city: "Oran", date: new Date("2027-04-22"), endDate: new Date("2027-04-23") },
      select: { id: true },
    })).id;
    const an = new Date().getUTCFullYear();
    envId = (await prisma.budgetEnvelope.create({
      data: { name: `${RUN}Enveloppe`, modules: ["CONGRESS_NATIONAL"], totalAmount: 50_000_000, periodStart: new Date(`${an}-01-01`), periodEnd: new Date(`${an + 1}-12-31`), accessUserIds: [u.dm] },
      select: { id: true },
    })).id;
    catId = (await prisma.budgetCategoryLine.create({ data: { envelopeId: envId, name: `${RUN}Congrès`, module: "CONGRESS_NATIONAL", allocated: 10_000_000 }, select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    const legaux = (await prisma.carePecBc.findMany({ where: { congressNationalId: pecId }, select: { legalDocumentId: true } }).catch(() => [])).map((b) => b.legalDocumentId).filter((x): x is string => Boolean(x));
    const sujet = (await prisma.congressNational.findUnique({ where: { id: pecId }, select: { careReservationDossierId: true } }).catch(() => null))?.careReservationDossierId;
    await retirerDocumentsEtContenu({ where: { entityId: { in: [pecId, ...legaux] } } }).catch(() => {});
    await prisma.adProGateVisa.deleteMany({ where: { entityId: { in: legaux } } }).catch(() => {});
    await prisma.carePecBc.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careQuote.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careBeneficiary.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    if (sujet) await prisma.dossier.deleteMany({ where: { id: sujet } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [pecId, ...legaux] } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: legaux } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: pecId } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: pecId } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { id: catId } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: envId } }).catch(() => {});
    await prisma.companyContact.deleteMany({ where: { id: ficheId } }).catch(() => {});
    await prisma.fileVersion.deleteMany({ where: { node: { ownerId: { in: ids } } } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids }, type: "FILE" } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids } } }).catch(() => {});
    await prisma.documentSequence.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { fullName: { startsWith: RUN } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { link: `/congress-national/${pecId}` } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.companyLegalIdentity.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.company.delete({ where: { id: companyId } }).catch(() => {});
  }, 120_000);

  it("1. deux professionnels acceptés ; la Direction coche leurs billets et leurs hôtels (validés d'office)", async () => {
    await comme("kam");
    for (const [k, prenom, nom] of [["amina", "Amina", "KACI"], ["sofiane", "Sofiane", "MANSOURI"]] as const) {
      const r = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, firstName: prenom, lastName: nom }));
      expect(r.ok, msg(r)).toBe(true);
      P[k] = r.id!;
    }
    await comme("dm");
    for (const id of [P.amina, P.sofiane]) expect((await decideCareBeneficiary(undefined, fd({ id, decision: "APPROVED" }))).ok).toBe(true);
    const cocher = async (beneficiaireId: string, colonne: string, champs: Record<string, string>) => {
      const r = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId, colonne, ...champs }));
      expect(r.ok, msg(r)).toBe(true);
      return r.id!;
    };
    // Cochées dans un AUTRE ordre que les lignes du devis.
    C.hotelSofiane = await cocher(P.sofiane, "HOTELLERIE", { hotel: "Médina", ville: "Oran", dateDebut: "2027-04-21", dateFin: "2027-04-23" });
    C.billetAmina = await cocher(P.amina, "BILLETTERIE", { villeDepart: "Constantine", villeArrivee: "Oran", dateDebut: "2027-04-21" });
    C.hotelAmina = await cocher(P.amina, "HOTELLERIE", { hotel: "Médina", ville: "Oran", dateDebut: "2027-04-21", dateFin: "2027-04-23" });
    C.billetSofiane = await cocher(P.sofiane, "BILLETTERIE", { villeDepart: "Alger", villeArrivee: "Oran", dateDebut: "2027-04-21" });
    expect((await choisirBudgetPec(undefined, fd({ ...PEC(), budgetCategoryId: catId }))).ok).toBe(true);
  });

  it("2. le délégué ne lit pas de pièce ; la Direction la lit — rien n'est écrit, l'émetteur est la fiche, les montants se répartissent par nom et nature", async () => {
    await comme("kam");
    const refus = await lirePiecePecAvantDepot((() => { const f = fd(PEC()); f.set("fichier", fichierDevis()); return f; })());
    expect(refus).toEqual({ ok: false, raison: "Seules la Direction Marketing et l'assistante de direction sollicitée joignent une pièce." });
    expect(LECTURE.appels).toBe(0);

    await comme("dm");
    const avant = await prisma.careQuote.count({ where: { congressNationalId: pecId } });
    const f = fd(PEC());
    f.set("fichier", fichierDevis());
    const r = await lirePiecePecAvantDepot(f);
    expect(r.ok, msg(r)).toBe(true);
    if (!r.ok) return;
    expect(LECTURE.appels).toBe(1);
    expect(r).toMatchObject({ reference: "EBV-TEST-1412-031", fournisseur: `${RUN} EL BAHIA VOYAGES`, fournisseurFiche: { id: ficheId }, montant: 121200, nbLignes: 4 });
    expect(r.lignes.map((l) => l.montant)).toEqual([26400, 22800, 36000, 36000]);
    expect(r.phrase).toMatch(/^Lu par l'IA : le fournisseur, le total TTC, la référence et 4 lignes/);
    expect(await prisma.careQuote.count({ where: { congressNationalId: pecId } })).toBe(avant);

    // La répartition que l'écran fait, sur les cases du tableau telles qu'il les reçoit.
    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    const cases = [C.hotelSofiane, C.billetAmina, C.hotelAmina, C.billetSofiane].map((id) => t.cases.find((c) => c.id === id)!);
    const rep = repartirLecture(r.lignes, cases.map((c) => {
      const l = t.lignes.find((x) => x.beneficiaireId === c.beneficiaireId)!;
      return { id: c.id, personne: l.estGroupe ? null : l.nom, kind: c.kind };
    }), r.montant);
    expect(rep.montants).toEqual({ [C.billetAmina]: 26400, [C.billetSofiane]: 22800, [C.hotelAmina]: 36000, [C.hotelSofiane]: 36000 });
    expect(rep.ecart).toBeNull();
  });

  it("3. joindre : une fiche inconnue est refusée ; la fiche choisie fait foi (nom et identifiant), la pièce est acceptée d'office", async () => {
    await comme("dm");
    const piece = (fournisseurId: string) => {
      const f = fd({
        ...PEC(), type: "DEVIS", fournisseur: "El Bahia (tapé)", fournisseurId, reference: "EBV-TEST-1412-031",
        cases: JSON.stringify([{ id: C.billetAmina, montantDzd: 26400 }, { id: C.billetSofiane, montantDzd: 22800 }, { id: C.hotelAmina, montantDzd: 36000 }, { id: C.hotelSofiane, montantDzd: 36000 }]),
      });
      f.set("fichier", fichierDevis());
      return f;
    };
    expect(await joindrePiecePec(undefined, piece(`${RUN}-inconnue`))).toEqual({ ok: false, error: "Le fournisseur choisi n'est plus dans l'annuaire, ou pas dans votre périmètre : rechoisissez-le." });
    expect(await prisma.careQuote.count({ where: { congressNationalId: pecId } })).toBe(0);

    const r = await joindrePiecePec(undefined, piece(ficheId));
    expect(r.ok, msg(r)).toBe(true);
    expect(await prisma.careQuote.findUniqueOrThrow({ where: { id: r.id! } })).toMatchObject({ supplier: `${RUN} EL BAHIA VOYAGES`, fournisseurId: ficheId, status: "ACCEPTED" });

    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    expect(t.cases.find((c) => c.id === C.hotelAmina)).toMatchObject({ etat: "ACCEPTEE", fournisseur: `${RUN} EL BAHIA VOYAGES`, fournisseurId: ficheId });
    expect(t.pieces.find((p) => p.id === r.id)).toMatchObject({ fournisseurId: ficheId });
    // UN BC pour l'agence, regroupé par sa fiche.
    const g = regrouperSelection(t, Object.values(C));
    expect(g.bc).toEqual([expect.objectContaining({ cle: `fiche:${ficheId}`, fournisseurId: ficheId, totalDzd: 121200 })]);
  });

  it("4. le bloc fournisseur du BC vient de la fiche : adresse, RC, NIF, RIB — et le BC émis les imprime", async () => {
    const { tiers, annuaire } = await tiersDuFournisseurPec({ fournisseurId: ficheId, fournisseur: "ignoré" });
    expect(annuaire).toBe(true);
    expect(tiers).toMatchObject({ nom: `${RUN} EL BAHIA VOYAGES`, rc: "31/00-TEST1412", nif: NIF, rib: "00799999000123456789", email: "contact@elbahia-voyages.test" });
    expect(tiers.adresse).toBe("5, bd de l'Essai\nOran, Oran");
    // Sans fiche (ou fiche effacée) : le nom de la pièce.
    expect(await tiersDuFournisseurPec({ fournisseurId: null, fournisseur: "Agence tapée" })).toEqual({ tiers: { nom: "Agence tapée" }, annuaire: false });
    expect(await tiersDuFournisseurPec({ fournisseurId: `${RUN}-effacee`, fournisseur: "Agence tapée" })).toEqual({ tiers: { nom: "Agence tapée" }, annuaire: false });

    await comme("dm");
    const prepare = await preparerBcPec(undefined, fd({ ...PEC(), cases: JSON.stringify(Object.values(C)) }));
    expect(prepare.ok, msg(prepare)).toBe(true);
    // Le brouillon (recette du 20/12/2026, PN12) garde la fiche : son aperçu imprime déjà le bloc fournisseur de l'annuaire.
    expect(await prisma.carePecBcBrouillon.findUniqueOrThrow({ where: { id: prepare.id! } })).toMatchObject({ fournisseurId: ficheId });
    const ap = await apercuBrouillonBcPec(fd({ brouillonId: prepare.id! }));
    expect(ap.ok && ap.annuaire, JSON.stringify(ap).slice(0, 300)).toBe(true);
    const r = await confirmerBrouillonBcPec(fd({ brouillonId: prepare.id! }));
    expect(r.ok, msg(r)).toBe(true);
    const bc = await prisma.carePecBc.findFirstOrThrow({ where: { congressNationalId: pecId }, select: { fournisseur: true, legalDocumentId: true } });
    expect(bc.fournisseur).toBe(`${RUN} EL BAHIA VOYAGES`);
    const doc = await prisma.legalDocument.findUniqueOrThrow({ where: { id: bc.legalDocumentId! }, select: { custom: true } });
    const spec = JSON.stringify(doc.custom);
    expect(spec).toContain(NIF);
    expect(spec).toContain("31/00-TEST1412");
  });
});
