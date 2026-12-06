import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => undefined }), headers: () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, requireModule: async () => ACTOR }));
/** La lecture d'une pièce par le modèle est un service externe : ici, elle échoue — le dépôt, lui, ne doit jamais échouer pour autant. */
vi.mock("@/lib/pieces-lues/service", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/pieces-lues/service")>();
  return { ...vrai, proposerLecture: async () => ({ ok: false, error: "Lecture coupée dans ce banc." }) };
});

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { canAccessEntity } from "@/lib/entity-access";
import { envoyerFiche, prendreFiche } from "@/lib/actions/reservation-fiche-actions";
import { trancheLaDemande } from "../domaine/cles-de-geste";
import { ajouterDevisPoste, demanderPaiementPoste } from "../actions-postes-paiement";
import { submitAdProItem } from "../actions-postes";
import { ajouterVoyageur } from "../actions-postes-voyageurs";
import { submitEventForApproval } from "../actions-evenements";
import { droitsDesPostes } from "../ecrans/fiche-gestes";
import { ouEnEstLePoste, posteQuiVousAttend } from "../ecrans/postes/resume-poste";
import { canAllocate, canEditItems, droitsSurLesPostes, porteurDeCles } from "./postes/commun";
import { contextePostes, loadAdProItems } from "./requetes/postes";
import { getActionCenter } from "@/lib/queries/action-center";
import { natureDe } from "@/lib/espace/aujourdhui";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * L'ASSISTANTE DE DIRECTION GARDE SES CLÉS AD & PRO — ET N'Y TIENT QUE SES GESTES (recette 03/12/2026, défaut 21).
 *
 * La console de Radia Kebir en production : les cinq modules Ad & Pro, TOUTES les clés (créer, modifier, valider…), portée
 * « ses lignes » (02/11/2026) — gardées par décision du 03/12/2026. Par les VRAIES actions, base locale :
 *   • la fiche lui est ouverte, mais ses postes ne lui disent plus « chez vous » pour le paiement direct (le geste de la
 *     Direction Marketing, AU12) : la ligne, la carte « À vous » ET l'action lisent la même règle (`droitsSurLesPostes`) ;
 *   • l'action le lui refuse — la Direction Marketing, elle, passe la porte ;
 *   • les autres gestes du demandeur (soumettre un poste, ajouter un voyageur, déposer un devis sur le poste d'un autre,
 *     soumettre l'événement d'un autre) lui sont refusés de même ;
 *   • SES gestes restent à elle : le devis de l'agence sur SA prospection (la carte « À vous » la lui montre), la fiche de
 *     voyage qu'on lui envoie ;
 *   • sur SA PROPRE demande (recette 03/12/2026, suite), elle est la demandeuse : ses clés y comptent, comme avant.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__astcles${Date.now().toString(36)}__`;
const ANNEE = new Date().getUTCFullYear();
const MODULES_AD_PRO = ["AD_PRO_OTHER", "CONGRESS_INTERNATIONAL", "CONGRESS_NATIONAL", "EVENTS", "SPONSORING"] as const;

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, secondaryRole: null, access: await getAccess(id, role), mustChangePassword: false };
}
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const pdf = (nom: string) => new File([Buffer.from(`%PDF-1.4\n% ${nom}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`)], nom, { type: "application/pdf" });
const su = (u: CurrentUser) => u as unknown as SessionUser;

suite("L'assistante de direction avec ses clés Ad & Pro : ses gestes, pas ceux du demandeur ni de l'arbitre (base réelle)", () => {
  const u = { kam: "", dm: "", ast: "" };
  let ev = "", ev2 = "", ev3 = "", enveloppe = "", categorie = "";
  let abonnement = "", prospection = "", brouillon = "", billetterie = "", voyageur = "", sonBrouillon = "";

  beforeAll(async () => {
    const mk = async (n: string, role: SessionUser["role"]) =>
      (await prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } })).id;
    u.kam = await mk("kam", "MEDICAL_DELEGATE");
    u.dm = await mk("dm", "PRODUCT_MANAGER");
    u.ast = await mk("ast", "DIRECTION_ASSISTANT");
    // LA CONSOLE DE PRODUCTION DE L'ASSISTANTE : toutes les clés des cinq modules Ad & Pro, portée « ses lignes ».
    await prisma.userAccess.createMany({
      data: MODULES_AD_PRO.map((module) => ({
        userId: u.ast, module, canView: true, canCreate: true, canUpdate: true, canDelete: true, canValidate: true, canExport: true, canUpload: true, scope: "ASSIGNED" as const,
      })),
    });
    ev = (await prisma.event.create({ data: { name: `${TAG}Journées d'hépatologie`, requesterId: u.kam, requestStatus: "APPROVED" } })).id;
    ev2 = (await prisma.event.create({ data: { name: `${TAG}Soirée scientifique`, requesterId: u.kam } })).id;
    // Le total de la demande validé par le DG (AU11) : la porte ne retient plus rien.
    await prisma.adProPorteDg.create({ data: { entityType: "EVENT", entityId: ev, statut: "VALIDEE", montant: 5_000_000, decideLe: new Date() } });
    enveloppe = (await prisma.budgetEnvelope.create({ data: { name: `${TAG}Ad & Pro`, periodStart: new Date(`${ANNEE}-01-01`), periodEnd: new Date(`${ANNEE}-12-31`) } })).id;
    categorie = (await prisma.budgetCategoryLine.create({ data: { envelopeId: enveloppe, name: `${TAG}Autres demandes` } })).id;

    // L'ABONNEMENT (AU7) : payé en direct sur pro forma, accordé, budget choisi — son paiement est à demander (AU12).
    abonnement = (await prisma.adProItem.create({
      data: { eventId: ev, label: `${TAG}Abonnement 2027`, kind: "OTHER", voie: "DIRECT", status: "APPROVED", amountGranted: 85_000, budgetCategoryId: categorie, supplier: "Éditions Médicales du Maghreb" },
    })).id;
    // SA PROSPECTION (AU8) : la Direction Marketing la lui a confiée — à elle de déposer les devis des agences (AU9).
    prospection = (await prisma.adProItem.create({ data: { eventId: ev, label: `${TAG}Tirés à part`, kind: "PRINTING", voie: "AGENCE", status: "PENDING" } })).id;
    await prisma.adProExecutionPoste.create({
      data: { itemId: prospection, assistanteId: u.ast, prospectionDemandeeAt: new Date("2000-01-01T00:00:00Z"), prospectionDemandeeParId: u.dm, cahierDesCharges: "3 000 tirés à part FR/AR." },
    });
    // Un poste en brouillon, et la billetterie dont la fiche du voyageur part chez l'assistante.
    brouillon = (await prisma.adProItem.create({ data: { eventId: ev, label: `${TAG}Traiteur`, kind: "CATERING", status: "DRAFT", amountEstimated: 40_000 } })).id;
    billetterie = (await prisma.adProItem.create({ data: { eventId: ev, label: `${TAG}Billetterie`, kind: "TICKETING", status: "PENDING", amountGranted: 124_750, supplier: "Genius Travel" } })).id;
    // SA PROPRE DEMANDE (recette 03/12/2026, suite) : un événement qu'elle a déposé, prévalidé, et son poste en brouillon.
    ev3 = (await prisma.event.create({ data: { name: `${TAG}Son séminaire`, requesterId: u.ast, requestStatus: "APPROVED" } })).id;
    // Sa création est VALIDÉE par la Direction Marketing (règle du 06/12/2026) : ce banc mesure les droits du demandeur.
    sonBrouillon = (await prisma.adProItem.create({ data: { eventId: ev3, label: `${TAG}Salle du séminaire`, kind: "VENUE", status: "DRAFT", amountEstimated: 60_000, creationValideeLe: new Date() } })).id;
  }, 120_000);

  afterAll(async () => {
    ACTOR = null;
    const postes = [abonnement, prospection, brouillon, billetterie, sonBrouillon].filter(Boolean);
    const evenements = [ev, ev2, ev3].filter(Boolean);
    const ids = Object.values(u).filter(Boolean);
    const legaux = [...new Set((await prisma.adProItemPiece.findMany({ where: { itemId: { in: postes } }, select: { legalDocumentId: true } }).catch(() => [])).map((p) => p.legalDocumentId))];
    const sujets = (await prisma.adProItem.findMany({ where: { id: { in: postes } }, select: { reservationDossierId: true } }).catch(() => []))
      .map((x) => x.reservationDossierId).filter((x): x is string => Boolean(x));
    const fiches = (await prisma.demandeReservation.findMany({ where: { itemId: { in: postes } }, select: { id: true } }).catch(() => [])).map((d) => d.id);
    // Les fiches envoyées préviennent TOUTES les assistantes actives de la base : leurs notifications se retrouvent par leur lien.
    for (const cle of [...fiches, ...sujets, ...postes, ...evenements]) await prisma.notification.deleteMany({ where: { link: { contains: cle } } }).catch(() => {});
    await retirerDocumentsEtContenu({ where: { OR: [{ entityType: "AD_PRO_ITEM", entityId: { in: postes } }, { entityType: "LEGAL_DOCUMENT", entityId: { in: legaux } }] } }).catch(() => {});
    await prisma.adProItemPiece.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProDevis.deleteMany({ where: { legalDocumentId: { in: legaux } } }).catch(() => {});
    await prisma.legalDocument.deleteMany({ where: { id: { in: legaux } } }).catch(() => {});
    await prisma.adProExecutionPoste.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    // Le poste emporte ses voyageurs, et leurs fiches de voyage (`onDelete: Cascade`).
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.dossier.deleteMany({ where: { id: { in: sujets } } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: { in: evenements } } }).catch(() => {});
    await prisma.event.deleteMany({ where: { id: { in: evenements } } }).catch(() => {});
    await prisma.budgetCategoryLine.deleteMany({ where: { id: categorie } }).catch(() => {});
    await prisma.budgetEnvelope.deleteMany({ where: { id: enveloppe } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { body: { contains: TAG } }, { title: { contains: TAG } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: [...postes, ...legaux, ...evenements] } }] } }).catch(() => {});
    await prisma.userAccess.deleteMany({ where: { userId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } });
  }, 120_000);

  it("PRÉMISSE : ses clés Ad & Pro lui ouvrent la fiche — et, lues seules, la feraient demandeuse et arbitre", async () => {
    const ast = await acteur(u.ast, "DIRECTION_ASSISTANT");
    for (const m of MODULES_AD_PRO) expect([...(ast.access.modules.get(m)?.actions ?? [])], m).toEqual(expect.arrayContaining(["VIEW", "CREATE", "UPDATE", "VALIDATE"]));
    expect(await canAccessEntity(su(ast), "EVENT", ev, "VIEW")).toBe(true);
    // La porte de la fiche seule lui ouvrirait la soumission de l'événement d'un autre.
    expect(await canAccessEntity(su(ast), "EVENT", ev2, "UPDATE")).toBe(true);
  });

  it("LES DROITS DE LA FICHE SUR SES POSTES : ni demandeuse ni arbitre ; la Direction Marketing, si — la règle des actions", async () => {
    const ast = su(await acteur(u.ast, "DIRECTION_ASSISTANT"));
    const dm = su(await acteur(u.dm, "PRODUCT_MANAGER"));
    expect(droitsSurLesPostes(ast, { parent: "EVENT", requesterId: u.kam })).toEqual({ canEdit: false, canAllocate: false });
    const deKam = (parent: "EVENT" | "AD_PRO_OTHER" | "SPONSORING") => ({ parent, requesterId: u.kam });
    expect([canEditItems(ast, deKam("EVENT")), canAllocate(ast, deKam("EVENT")), canEditItems(ast, deKam("AD_PRO_OTHER")), canAllocate(ast, deKam("SPONSORING"))]).toEqual([false, false, false, false]);
    expect(droitsSurLesPostes(dm, { parent: "EVENT", requesterId: u.kam })).toEqual({ canEdit: true, canAllocate: true });
  });

  it("LA LIGNE ET LA CARTE « À VOUS » : l'abonnement n'est plus « chez vous » pour elle — sa prospection, si", async () => {
    const items = await loadAdProItems("EVENT", ev);
    const ligneAbonnement = items.find((i) => i.id === abonnement)!;
    const ast = su(await acteur(u.ast, "DIRECTION_ASSISTANT"));
    const dAst = droitsDesPostes(ast, { surLesPostes: droitsSurLesPostes(ast, { parent: "EVENT", requesterId: u.kam }), decided: true, contexte: await contextePostes(ast, "EVENT", ev) });
    expect(ouEnEstLePoste(ligneAbonnement, dAst).aVous).toBe(false);
    expect(ouEnEstLePoste(ligneAbonnement, dAst).phrase).not.toMatch(/chez vous/);
    expect(posteQuiVousAttend(items, dAst)).toMatchObject({ id: prospection, geste: "Déposer les devis des agences" });
    // La Direction Marketing tient le paiement direct : « chez vous », pour elle.
    const dm = su(await acteur(u.dm, "PRODUCT_MANAGER"));
    const dDm = droitsDesPostes(dm, { surLesPostes: droitsSurLesPostes(dm, { parent: "EVENT", requesterId: u.kam }), decided: true, contexte: await contextePostes(dm, "EVENT", ev) });
    expect(ouEnEstLePoste(ligneAbonnement, dDm)).toMatchObject({ phrase: "Joindre la proforma et demander le paiement — chez vous", aVous: true });
  });

  it("« MON ESPACE » (recette 06/12/2026, R3) : le paiement direct arrive dans la file de la Direction Marketing — ni chez le délégué, ni chez l'assistante", async () => {
    // Le demandeur est un délégué : il suit ses postes sans les détails, sa fiche ne lui montre pas la carte. C'est la Direction
    // Marketing qui tient le paiement direct (« — chez vous » pour elle, ci-dessus) : la file le lui dit aussi.
    const ligne = (await getActionCenter(su(await acteur(u.dm, "PRODUCT_MANAGER")))).items.find((i) => i.key === `poste-direct-${abonnement}`);
    expect(ligne).toMatchObject({ objet: `AD_PRO_ITEM:${abonnement}`, statusLabel: "Joindre la proforma et demander le paiement", href: `/events/${ev}#poste-${abonnement}` });
    expect(natureDe(ligne!)).toBe("poste-direct");
    for (const [id, role] of [[u.kam, "MEDICAL_DELEGATE"], [u.ast, "DIRECTION_ASSISTANT"]] as const) {
      expect((await getActionCenter(su(await acteur(id, role)))).items.some((i) => i.key === `poste-direct-${abonnement}`), role).toBe(false);
    }
  });

  it("L'ACTION, LA MÊME RÈGLE : le paiement direct lui est refusé ; la Direction Marketing passe la porte", async () => {
    ACTOR = await acteur(u.ast, "DIRECTION_ASSISTANT");
    const refus = await demanderPaiementPoste(undefined, fd({ id: abonnement, montant: "85000" }));
    expect(refus).toEqual({ ok: false, error: "Non autorisé." });
    // La Direction Marketing passe la porte : l'action s'arrête plus loin, sur la pro forma manquante — rien n'est écrit.
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    const dm = await demanderPaiementPoste(undefined, fd({ id: abonnement, montant: "85000" }));
    expect(dm.ok).toBe(false);
    expect(dm.error).toMatch(/^Joignez la proforma/);
    expect((await prisma.adProItem.findUniqueOrThrow({ where: { id: abonnement }, select: { expenseOrderId: true, orderStage: true } }))).toEqual({ expenseOrderId: null, orderStage: "NONE" });
  });

  it("LES AUTRES GESTES DU DEMANDEUR lui sont refusés — soumettre un poste, ajouter un voyageur, un devis sur le poste d'un autre", async () => {
    ACTOR = await acteur(u.ast, "DIRECTION_ASSISTANT");
    expect(await submitAdProItem(undefined, fd({ id: brouillon }))).toEqual({ ok: false, error: "Non autorisé." });
    expect(await ajouterVoyageur(undefined, fd({ itemId: billetterie, nom: "Haddad", prenom: "Amina" }))).toEqual({ ok: false, error: "Non autorisé." });
    const f = fd({ id: abonnement, fournisseur: `${TAG}Éditions`, montant: "85000" });
    f.append("attachment", pdf("proforma.pdf"));
    expect(await ajouterDevisPoste(undefined, f)).toEqual({ ok: false, error: "Non autorisé." });
  });

  it("L'ÉVÉNEMENT D'UN AUTRE : ni carte « À vous : soumettre », ni soumission par l'action", async () => {
    const ast = await acteur(u.ast, "DIRECTION_ASSISTANT");
    expect(trancheLaDemande(porteurDeCles(su(ast), "EVENTS", u.kam))).toBe(false);
    ACTOR = ast;
    expect(await submitEventForApproval(fd({ id: ev2 }))).toEqual({ ok: false, error: "Événement introuvable." });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: ev2 }, select: { requestStatus: true } })).requestStatus).toBeNull();
  });

  it("SES GESTES À ELLE, INTACTS : le devis de l'agence sur SA prospection, la fiche de voyage qu'on lui envoie", async () => {
    ACTOR = await acteur(u.ast, "DIRECTION_ASSISTANT");
    const f = fd({ id: prospection, fournisseur: `${TAG}El Djazair Print`, montant: "1172150", reference: `${TAG}EDP-DV-1` });
    f.append("attachment", pdf("devis-edp.pdf"));
    const devis = await ajouterDevisPoste(undefined, f);
    expect(devis.ok, JSON.stringify(devis)).toBe(true);

    // La Direction Marketing (le demandeur côté postes) remplit la fiche du voyageur et l'envoie ; l'assistante la prend.
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    const v = fd({
      itemId: billetterie, nom: "Haddad", prenom: "Amina", villeDepart: "Alger", villeArrivee: "Constantine",
      dateDepart: `${ANNEE + 1}-02-10`, dateRetour: `${ANNEE + 1}-02-12`, trajet: "ALLER_RETOUR", transport: "AVION",
    });
    v.append("passeport", pdf(`${TAG}passeport.pdf`));
    const ajout = await ajouterVoyageur(undefined, v);
    expect(ajout.ok, ajout.error).toBe(true);
    voyageur = ajout.id!;
    const envoi = await envoyerFiche(fd({ source: "VOYAGEUR", id: voyageur }));
    expect(envoi.ok, envoi.error).toBe(true);
    const demande = await prisma.demandeReservation.findUniqueOrThrow({ where: { voyageurId: voyageur }, select: { id: true } });
    ACTOR = await acteur(u.ast, "DIRECTION_ASSISTANT");
    const prise = await prendreFiche(fd({ id: demande.id }));
    expect(prise.ok, prise.error).toBe(true);
    expect((await prisma.demandeReservation.findUniqueOrThrow({ where: { id: demande.id }, select: { etat: true, priseParId: true } }))).toEqual({ etat: "PRISE", priseParId: u.ast });
  }, 60_000);

  it("SA PROPRE DEMANDE (recette 03/12/2026, suite) : elle en est la demandeuse — « chez vous » sur la fiche, et l'action l'accepte", async () => {
    const ast = su(await acteur(u.ast, "DIRECTION_ASSISTANT"));
    // `loadItem` rend la demande avec son demandeur : c'est sur lui que les gestes du demandeur se jugent.
    expect(droitsSurLesPostes(ast, { parent: "EVENT", requesterId: u.ast })).toEqual({ canEdit: true, canAllocate: true });
    const items = await loadAdProItems("EVENT", ev3);
    const d = droitsDesPostes(ast, { surLesPostes: droitsSurLesPostes(ast, { parent: "EVENT", requesterId: u.ast }), decided: true, contexte: await contextePostes(ast, "EVENT", ev3) });
    expect(ouEnEstLePoste(items.find((i) => i.id === sonBrouillon)!, d)).toMatchObject({ phrase: "Soumettre pour validation — chez vous", aVous: true });
    ACTOR = await acteur(u.ast, "DIRECTION_ASSISTANT");
    const soumis = await submitAdProItem(undefined, fd({ id: sonBrouillon }));
    expect(soumis.ok, soumis.ok === false ? soumis.error : "").toBe(true);
    expect((await prisma.adProItem.findUniqueOrThrow({ where: { id: sonBrouillon }, select: { status: true } })).status).toBe("PENDING");
  });
});
