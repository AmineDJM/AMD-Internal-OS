import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
/** Les seuils sont des réglages GLOBAUX que d'autres bancs font bouger : celui-ci injecte les siens. */
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), bcValidationThreshold: 500_000, adProDgThreshold: 1_000_000 }) };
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
import { addAdProItem, submitAdProItem } from "../actions-postes";
import { demanderProspection, deposerDevisDeLaDirection } from "../actions-postes-agence";
import { validerCreationPoste } from "../actions-postes-decision";
import { ajouterHebergement, ajouterVoyageur } from "../actions-postes-voyageurs";
import { envoyerFichesPretes, joindreDevisAgence } from "@/lib/actions/reservation-fiche-actions";
import { decideDocumentRequest } from "@/lib/actions/document-request-actions";
import { envoisDesFiches, fichesDuBureau } from "@/lib/queries/reservations-fiches";
import { etapeAgence, pasAgence } from "../domaine/parcours-agence";
import { envoiALAssistante, fichesDeLEnvoi } from "../domaine/envoi-assistante";
import { nomComplet } from "../domaine/voyageurs";
import { faitsAgenceDuPoste } from "../ecrans/postes/resume-poste";
import { loadAdProItems } from "./requetes/postes";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE DÉLÉGUÉ ENVOIE SES POSTES À L'ASSISTANTE — par les VRAIES actions (Direction, 06/12/2026, redit le 07/12).
 *
 *   1. un poste « par une agence » ajouté par le délégué : la Direction Marketing ne peut que « Valider la création du poste »
 *      (la prospection est refusée à tous avant) ; validé, le délégué l'envoie : la prospection est chez l'assistante ;
 *   2. une billetterie (deux voyageurs complets, un incomplet) : rien ne part avant la validation ; validée, le délégué envoie
 *      les fiches prêtes (et le poste est soumis) — deux lignes « Billet » au bureau du secrétariat ; le devis de l'agence joint
 *      par l'assistante est demandé à la Direction Marketing, qui l'accepte — le délégué ne le peut pas, et ne lit aucun montant ;
 *   3. une hôtellerie : la Direction Marketing joint elle-même le devis de l'agence — accepté d'office ;
 *   4. un poste « par une agence » : la Direction Marketing dépose UN devis — accepté, retenu en entier, le poste accordé et son
 *      BC en brouillon ; deux devis — elle les compare, sans transmission.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__envdeleg${Date.now().toString(36)}__`;
const DEBUT = new Date(Date.now() - 1_000);

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const pdf = (nom: string) => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]), `${nom}-${Date.now()}-${Math.random()}`], nom, { type: "application/pdf" });
/** Ce que le délégué peut lire (notifications) ne porte aucun montant. */
const SANS_MONTANT = /\d[\d\s ]*(DZD|USD)|montant/i;

suite("Ad & Pro — le délégué envoie ses postes à l'assistante ; la Direction Marketing valide, accepte, dépose (base réelle)", () => {
  const u = { kam: "", dm: "", ast: "" };
  let congres = "";
  let KAM: CurrentUser, DM: CurrentUser, AST: CurrentUser;
  const ligne = (rang: number, reference: string, quantity: number, unitPrice: number): LigneLue => ({ rang, reference, unit: "u", quantity, unitPrice, notes: [], suspecte: [] });

  beforeAll(async () => {
    const mk = async (n: string, role: SessionUser["role"]) =>
      (await prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } })).id;
    u.kam = await mk("leila", "MEDICAL_DELEGATE");
    u.dm = await mk("assia", "PRODUCT_MANAGER");
    u.ast = await mk("radia", "DIRECTION_ASSISTANT");
    ASSISTANTES = [u.ast];
    [KAM, DM, AST] = await Promise.all([acteur(u.kam, "MEDICAL_DELEGATE"), acteur(u.dm, "PRODUCT_MANAGER"), acteur(u.ast, "DIRECTION_ASSISTANT")]);
    // LA DEMANDE DU DÉLÉGUÉ, PRÉVALIDÉE : une prise en charge de congrès — les postes s'y ajoutent.
    congres = (await prisma.congressNational.create({ data: { name: `${TAG}Congrès de Sétif`, requesterId: u.kam, requestStatus: "APPROVED" }, select: { id: true } })).id;
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const postes = (await prisma.adProItem.findMany({ where: { congressNationalId: congres }, select: { id: true, reservationDossierId: true } }).catch(() => []));
    const ids = postes.map((p) => p.id);
    const reqs = await prisma.documentRequest.findMany({ where: { entityType: "AD_PRO_ITEM", entityId: { in: ids } }, select: { id: true, legalDocumentId: true } }).catch(() => []);
    const pieces = (await prisma.adProItemPiece.findMany({ where: { itemId: { in: ids } }, select: { legalDocumentId: true } }).catch(() => [])).map((p) => p.legalDocumentId);
    const legaux = [...new Set([...pieces, ...reqs.map((r) => r.legalDocumentId).filter((x): x is string => Boolean(x))])];
    const fiches = (await prisma.demandeReservation.findMany({ where: { itemId: { in: ids } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    const sujets = postes.map((p) => p.reservationDossierId).filter((x): x is string => Boolean(x));
    for (const cle of [...fiches, ...reqs.map((r) => r.id), ...sujets, ...ids, congres]) await prisma.notification.deleteMany({ where: { link: { contains: cle } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { entityId: { in: [...ids, congres, ...reqs.map((r) => r.id), ...legaux] } } }).catch(() => {});
    await prisma.demandeReservation.deleteMany({ where: { id: { in: fiches } } }).catch(() => {});
    await prisma.documentRequest.deleteMany({ where: { id: { in: reqs.map((r) => r.id) } } }).catch(() => {});
    await prisma.bcBrouillonVersion.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProDevis.deleteMany({ where: { legalDocumentId: { in: legaux } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: legaux } } }).catch(() => {});
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProExecutionPoste.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProVoyageur.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProHebergement.deleteMany({ where: { itemId: { in: ids } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: ids } } }).catch(() => {});
    await prisma.dossier.deleteMany({ where: { id: { in: sujets } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: congres } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: congres } }).catch(() => {});
    const comptes = Object.values(u).filter(Boolean);
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: comptes } }, { entityId: { in: [congres, ...ids, ...legaux] } }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: comptes } } }).catch(() => {});
  }, 120_000);

  /** Le délégué ajoute un poste à SA demande ; il attend la validation de sa création. */
  async function posteDuDelegue(champs: Record<string, string>): Promise<string> {
    ACTOR = KAM;
    const r = await addAdProItem(undefined, fd({ parent: "CONGRESS_NATIONAL", parentId: congres, ...champs, label: `${TAG}${champs.label}` }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const id = r.ok ? r.id! : "";
    const p = await prisma.adProItem.findUniqueOrThrow({ where: { id } });
    expect(p.status).toBe("DRAFT");
    expect(p.creationValideeLe, "la création attend la Direction Marketing").toBeNull();
    return id;
  }
  const ligneDuPoste = async (id: string) => (await loadAdProItems("CONGRESS_NATIONAL", congres)).find((i) => i.id === id)!;
  const regardDe = (marketing: boolean, auteur = false) => ({ marketing, assistante: false, infoMed: false, centre: false, fige: false, auteur, valideCreation: marketing });

  it("1. PAR UNE AGENCE : la Direction Marketing « Valider la création du poste » (la prospection refusée à tous avant) ; le délégué l'envoie — la prospection est chez l'assistante", async () => {
    const id = await posteDuDelegue({ kind: "PRINTING", label: "Brochures", voie: "AGENCE", cahierDesCharges: "2 000 brochures A5, quadri, livrées le 10/12." });

    // LA CARTE DE LA DIRECTION MARKETING : son geste est de valider la création — plus « Demander la prospection d'agences ».
    const avant = faitsAgenceDuPoste(await ligneDuPoste(id))!;
    expect(pasAgence(avant, regardDe(true)).geste).toEqual({ cle: "VALIDER_CREATION", libelle: "Valider la création du poste" });
    expect(pasAgence(avant, regardDe(false, true)).geste, "le délégué attend").toBeNull();
    ACTOR = DM;
    const tropTot = await demanderProspection(fd({ id, assistanteId: u.ast, cahierDesCharges: "2 000 brochures" }));
    expect(tropTot.ok ? "" : tropTot.error, "la prospection ne valide plus la création d'un coup").toMatch(/Validez d'abord la création du poste/);
    expect((await prisma.adProExecutionPoste.findUnique({ where: { itemId: id } }))?.prospectionDemandeeAt ?? null).toBeNull();

    const v = await validerCreationPoste(undefined, fd({ id }));
    expect(v.ok, JSON.stringify(v)).toBe(true);
    expect(v.ok ? v.message : "").toMatch(/le demandeur peut l'envoyer à l'assistante, qui lancera la prospection d'agences/);
    expect(await prisma.notification.count({ where: { userId: u.kam, title: "Poste validé par la Direction Marketing", link: { contains: id }, createdAt: { gte: DEBUT } } })).toBe(1);

    // LE SUIVI DU DÉLÉGUÉ : « Envoyer à l'assistante » — la prospection, son cahier des charges repris du poste.
    const ligne = await ligneDuPoste(id);
    expect(envoiALAssistante({
      kind: ligne.kind, status: ligne.status, voie: ligne.voie, creationValideeLe: ligne.creationValideeLe ?? null,
      prospectionDemandee: Boolean(ligne.agence?.faits.prospectionDemandee), demandesOuvertes: [],
    })).toEqual({ etat: "A_ENVOYER", geste: "PROSPECTION" });
    expect(ligne.agence?.cahierDesCharges).toMatch(/2 000 brochures/);
    expect(pasAgence(faitsAgenceDuPoste(ligne)!, regardDe(false, true)).geste).toEqual({ cle: "DEMANDER_PROSPECTION", libelle: "Envoyer à l'assistante" });

    ACTOR = KAM;
    const envoi = await demanderProspection(fd({ id, assistanteId: u.ast, cahierDesCharges: ligne.agence!.cahierDesCharges! }));
    expect(envoi.ok, JSON.stringify(envoi)).toBe(true);
    const p = await prisma.adProItem.findUniqueOrThrow({ where: { id }, include: { execution: true } });
    expect(p.status).toBe("PENDING");
    expect(p.execution?.prospectionDemandeeParId).toBe(u.kam);
    expect(p.execution?.assistanteId).toBe(u.ast);
    expect(await prisma.notification.count({ where: { userId: u.ast, type: "ASSIGNMENT", link: `/agences/${id}`, createdAt: { gte: DEBUT } } }), "Radia est prévenue").toBe(1);
    expect(etapeAgence(faitsAgenceDuPoste(await ligneDuPoste(id))!)).toBe("PROSPECTION");
  });

  it("2. BILLETTERIE : rien avant la validation ; le délégué envoie les fiches prêtes — deux lignes « Billet » au bureau, le poste soumis ; le devis de l'agence s'accepte par la Direction Marketing, jamais par le délégué", async () => {
    const id = await posteDuDelegue({ kind: "TICKETING", label: "Billetterie des orateurs" });
    ACTOR = KAM;
    const voyageur = async (nom: string, prenom: string, complet: boolean) => {
      const f = fd({ itemId: id, nom, prenom, villeDepart: "Alger", villeArrivee: "Sétif", trajet: "ALLER_RETOUR", transport: "AVION", ...(complet ? { dateDepart: "2026-12-14", dateRetour: "2026-12-16" } : {}) });
      if (complet) f.append("passeport", pdf(`${TAG}passeport-${nom}.pdf`));
      const r = await ajouterVoyageur(undefined, f);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.ok ? r.id! : "";
    };
    const v1 = await voyageur("Benali", "Karim", true);
    const v2 = await voyageur("Saadi", "Nora", true);
    await voyageur("Kaci", "Amine", false);

    const tropTot = await envoyerFichesPretes(fd({ itemId: id }));
    expect(tropTot.ok, "rien ne part avant la validation de la création").toBe(false);
    ACTOR = DM;
    expect((await validerCreationPoste(undefined, fd({ id }))).ok).toBe(true);

    // LE SUIVI DU DÉLÉGUÉ : « Envoyer à l'assistante » envoie LES FICHES (deux prêtes), et dit celle qui ne l'est pas.
    const ligne = await ligneDuPoste(id);
    const resume = fichesDeLEnvoi(ligne.voyageurs.map((v) => ({ nom: nomComplet(v), etat: ligne.envois?.[v.id]?.etat ?? null, manques: ligne.envois?.[v.id]?.manques ?? [] })));
    expect(resume.pretes).toBe(2);
    expect(resume.incompletes).toEqual([{ nom: "Amine Kaci", manques: ["date de départ", "passeport"] }]);
    expect(envoiALAssistante({ kind: ligne.kind, status: ligne.status, voie: ligne.voie, creationValideeLe: ligne.creationValideeLe ?? null, prospectionDemandee: false, demandesOuvertes: [], fiches: resume }))
      .toEqual({ etat: "A_ENVOYER", geste: "FICHES" });

    // LE GESTE DE L'ÉCRAN : la même action que « Envoyer les fiches prêtes », puis la soumission du brouillon.
    ACTOR = KAM;
    const envoi = await envoyerFichesPretes(fd({ itemId: id }));
    expect(envoi.ok, JSON.stringify(envoi)).toBe(true);
    expect(envoi.message).toMatch(/^2 fiches envoyées, chacune séparément\./);
    const s = await submitAdProItem(undefined, fd({ id }));
    expect(s.ok, JSON.stringify(s)).toBe(true);
    expect((await prisma.adProItem.findUniqueOrThrow({ where: { id } })).status, "la Direction Marketing l'accordera sans « Soumettre » à faire").toBe("PENDING");
    const bureau = (await fichesDuBureau(AST as unknown as SessionUser)).lignes.filter((l) => l.ficheId === v1 || l.ficheId === v2);
    expect(bureau.map((l) => l.nature)).toEqual(["BILLET", "BILLET"]);
    expect(await prisma.demandeReservation.count({ where: { itemId: id } }), "la fiche incomplète n'est pas partie").toBe(2);

    // RADIA JOINT LE DEVIS DE L'AGENCE (un pour les deux voyageurs) : il est demandé à la Direction Marketing, pas au délégué.
    const d1 = await prisma.demandeReservation.findUniqueOrThrow({ where: { voyageurId: v1 } });
    const d2 = await prisma.demandeReservation.findUniqueOrThrow({ where: { voyageurId: v2 } });
    ACTOR = AST;
    const f = fd({ id: d1.id, fournisseur: `${TAG}Genius Travel`, montant: "96000" });
    f.append("aussi", d2.id);
    f.append("attachment", pdf(`${TAG}devis-billets.pdf`));
    const j = await joindreDevisAgence(f);
    expect(j.ok, JSON.stringify(j)).toBe(true);
    expect(j.message).toMatch(/Devis transmis à la Direction Marketing/);
    const piece = await prisma.documentRequest.findUniqueOrThrow({ where: { id: (await prisma.demandeReservation.findUniqueOrThrow({ where: { id: d1.id } })).devisRef! } });
    expect(piece).toMatchObject({ status: "SUBMITTED", askedById: u.dm, askedToId: u.ast });
    expect((await envoisDesFiches({ voyageurIds: [v1] }))[v1]?.devisAgence).toMatchObject({ statut: "A_ACCEPTER", demandeurId: u.dm, fiches: 2 });
    const pourLeila = await prisma.notification.findMany({ where: { userId: u.kam, createdAt: { gte: DEBUT }, title: { contains: "Devis" } }, select: { title: true, body: true } });
    expect(pourLeila.map((n) => n.title)).toEqual(["Devis de l'agence reçu"]);
    for (const n of pourLeila) expect(n.body, "le délégué ne lit ni montant ni agence").not.toMatch(SANS_MONTANT);
    expect(await prisma.notification.count({ where: { userId: u.dm, title: "Devis de l'agence à accepter", createdAt: { gte: DEBUT } } })).toBe(1);
    const fil = await prisma.dossierMessage.findMany({ where: { dossierId: d1.dossierId ?? "" }, select: { body: true } });
    for (const m of fil) expect(m.body, "le fil de la fiche, que le délégué lit, sans montant").not.toMatch(/96/);

    // LE DÉLÉGUÉ NE L'ACCEPTE PAS ; LA DIRECTION MARKETING, OUI — le devis rejoint le poste.
    ACTOR = KAM;
    const refus = await decideDocumentRequest(fd({ id: piece.id, accept: "1" }));
    expect(refus.ok ? "" : refus.error).toBe("Le devis de l'agence s'accepte par la Direction Marketing.");
    ACTOR = DM;
    const accepte = await decideDocumentRequest(fd({ id: piece.id, accept: "1" }));
    expect(accepte.ok, JSON.stringify(accepte)).toBe(true);
    const classe = await prisma.documentRequest.findUniqueOrThrow({ where: { id: piece.id } });
    expect(classe.status).toBe("ACCEPTED");
    expect(await prisma.adProItemPiece.count({ where: { itemId: id, legalDocumentId: classe.legalDocumentId!, nature: "DEVIS" } }), "dans l'onglet « Devis » du poste").toBe(1);
  });

  it("3. HÔTELLERIE : la Direction Marketing joint elle-même le devis de l'agence (« Ce devis couvre aussi ») — accepté d'office, sans « Accepter le devis »", async () => {
    const id = await posteDuDelegue({ kind: "ACCOMMODATION", label: "Hôtellerie des orateurs" });
    ACTOR = KAM;
    const fiche = async (nom: string, prenom: string) => {
      const r = await ajouterHebergement(undefined, fd({ itemId: id, nom, prenom, hotel: "Hôtel El Ryad", ville: "Sétif", dateArrivee: "2026-12-14", dateDepart: "2026-12-16", typeChambre: "Single" }));
      expect(r.ok, JSON.stringify(r)).toBe(true);
      return r.ok ? r.id! : "";
    };
    const h1 = await fiche("Benali", "Karim");
    const h2 = await fiche("Saadi", "Nora");
    ACTOR = DM;
    expect((await validerCreationPoste(undefined, fd({ id }))).ok).toBe(true);
    ACTOR = KAM;
    expect((await envoyerFichesPretes(fd({ itemId: id }))).ok).toBe(true);
    const d1 = await prisma.demandeReservation.findUniqueOrThrow({ where: { hebergementId: h1 } });
    const d2 = await prisma.demandeReservation.findUniqueOrThrow({ where: { hebergementId: h2 } });

    // Le délégué ne joint pas de devis (il n'est ni l'assistante, ni la Direction Marketing).
    const f = () => { const x = fd({ id: d1.id, fournisseur: `${TAG}Hôtel El Ryad`, montant: "54000" }); x.append("aussi", d2.id); x.append("attachment", pdf(`${TAG}devis-hotel.pdf`)); return x; };
    expect((await joindreDevisAgence(f())).ok).toBe(false);
    ACTOR = DM;
    const j = await joindreDevisAgence(f());
    expect(j.ok, JSON.stringify(j)).toBe(true);
    expect(j.message).toMatch(/^Devis de l'agence joint et accepté — un seul devis pour 2 fiches/);
    const apres = await prisma.demandeReservation.findMany({ where: { id: { in: [d1.id, d2.id] } }, select: { etat: true, devisRef: true } });
    expect(apres.map((x) => x.etat)).toEqual(["DEVIS_RECU", "DEVIS_RECU"]);
    const piece = await prisma.documentRequest.findUniqueOrThrow({ where: { id: apres[0]!.devisRef! } });
    expect(piece.status, "accepté d'office").toBe("ACCEPTED");
    const legal = await prisma.legalDocument.findUniqueOrThrow({ where: { id: piece.legalDocumentId! } });
    expect(Number(legal.amount)).toBe(54_000);
    expect(await prisma.adProItemPiece.count({ where: { itemId: id, legalDocumentId: legal.id, nature: "DEVIS" } })).toBe(1);
    expect((await envoisDesFiches({ hebergementIds: [h2] }))[h2]?.devisAgence?.statut).toBe("ACCEPTE");
    const pourLeila = await prisma.notification.findMany({ where: { userId: u.kam, createdAt: { gte: DEBUT }, title: "Devis de l'agence accepté" }, select: { body: true } });
    expect(pourLeila.length).toBe(1);
    expect(pourLeila[0]!.body).not.toMatch(SANS_MONTANT);
  });

  it("4. PAR UNE AGENCE : la Direction Marketing dépose UN devis — accepté et retenu en entier, le poste accordé, son BC en brouillon ; deux — elle les compare, sans transmission", async () => {
    // Le poste du cas 1 : la prospection est chez Radia. Assia a reçu un devis elle-même.
    const id = (await prisma.adProItem.findFirstOrThrow({ where: { congressNationalId: congres, label: `${TAG}Brochures` } })).id;
    ACTOR = KAM;
    const parLeDelegue = fd({ id, fournisseur: `${TAG}Imprimerie Alpha` });
    parLeDelegue.append("attachment", pdf(`${TAG}devis-alpha.pdf`));
    expect((await deposerDevisDeLaDirection(parLeDelegue)).ok, "accepté au dépôt : la Direction Marketing seule").toBe(false);

    ACTOR = DM;
    LECTURE = { announced: 142_800, lignes: [ligne(0, "Brochures A5 quadri", 2_000, 50), ligne(1, "Livraison sur site", 1, 20_000)] };
    try {
      const f = fd({ id, fournisseur: `${TAG}Imprimerie Alpha`, reference: `${TAG}DV-1` });
      f.append("attachment", pdf(`${TAG}devis-alpha.pdf`));
      const r = await deposerDevisDeLaDirection(f);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.message).toMatch(/Devis accepté et retenu en entier — Agence retenue/);
      const p = await prisma.adProItem.findUniqueOrThrow({ where: { id }, include: { execution: true } });
      expect(p.status, "accordé, comme après le choix de l'agence").toBe("APPROVED");
      expect(Number(p.amountGranted), "120 000 HT, TTC 19 %").toBe(142_800);
      expect(p.execution?.agenceDevisId).toBe(r.id);
      expect(p.execution?.agenceRetenueAt).not.toBeNull();
      expect(p.execution?.devisTransmisParId, "sans « Transmettre à la Direction Marketing »").toBe(u.dm);
      const brouillon = (await prisma.adProDevis.findUniqueOrThrow({ where: { legalDocumentId: r.id! } })).bcBrouillon as { itemId?: string } | null;
      expect(brouillon?.itemId, "le BC naît en brouillon chez l'assistante").toBe(id);
      expect(["BC_A_PREPARER", "BC_CHEZ_ASSISTANTE"]).toContain(etapeAgence(faitsAgenceDuPoste(await ligneDuPoste(id))!));
    } finally {
      LECTURE = null;
    }

    // DEUX DEVIS D'UN COUP (deux cartes) : acceptés, à comparer — ni retenus d'office, ni à transmettre.
    const id2 = await posteDuDelegue({ kind: "STAND", label: "Stand 9 m²", voie: "AGENCE" });
    ACTOR = DM;
    expect((await validerCreationPoste(undefined, fd({ id: id2 }))).ok).toBe(true);
    LECTURE = { lignes: [ligne(0, "Stand 9 m² équipé", 1, 300_000)] };
    try {
      for (const agence of ["Atlas", "Béta"]) {
        const f = fd({ id: id2, fournisseur: `${TAG}${agence}`, devisDuLot: "2" });
        f.append("attachment", pdf(`${TAG}devis-${agence}.pdf`));
        const r = await deposerDevisDeLaDirection(f);
        expect(r.ok, JSON.stringify(r)).toBe(true);
        expect(r.message).toMatch(/Devis accepté — \d devis sur le poste : « Comparer les devis et choisir l'agence »/);
      }
    } finally {
      LECTURE = null;
    }
    const p2 = await prisma.adProItem.findUniqueOrThrow({ where: { id: id2 }, include: { execution: true } });
    expect(p2.status).toBe("PENDING");
    expect(p2.execution?.agenceRetenueAt ?? null).toBeNull();
    expect(p2.execution?.devisTransmisAt, "pas d'étape de transmission").not.toBeNull();
    expect(p2.execution?.assistanteId, "l'assistante qui finalisera le BC").toBe(u.ast);
    expect(pasAgence(faitsAgenceDuPoste(await ligneDuPoste(id2))!, regardDe(true)).geste).toEqual({ cle: "CHOISIR_AGENCE", libelle: "Comparer les devis et choisir l'agence" });
  });
});
