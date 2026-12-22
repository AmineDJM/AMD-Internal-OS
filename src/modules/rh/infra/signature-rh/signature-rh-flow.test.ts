import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import type { NextRequest } from "next/server";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({
  requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR, getCurrentUser: async () => ACTOR, getCurrentUserPourEcrire: async () => ACTOR,
}));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { getBlob } from "@/lib/drive-storage";
import { deposerVisuel } from "@/lib/signature-en-ligne/visuels";
import { REFUS_VUE_EXACTE } from "@/lib/signature-en-ligne/second-facteur";
import { remplacerLecteurInterrupteurIaPourTests } from "@/lib/ai-settings";
import { lignesDesCircuits } from "@/lib/queries/action-center-circuits";
import { genererAttestationDeTravail, genererOrdreDeMission, preparerAttestationDeTravail, processHrRequest, setEmployeeDocumentVisibility } from "@/modules/rh/actions-documents";
import { lireSignatairesRh, signerDocumentRh } from "@/modules/rh/actions-signature-rh";
import { demandeSigneePar, etatSignatureDemandeRh, getMyHrDossier, lireDemandeRh, tachesSignatureRh } from "@/modules/rh/api";
import { PHRASE_AUCUN_SIGNATAIRE_RH, REFUS_RELECTURE_RH } from "@/modules/rh/partage";
import { POST as deposerPieceRh } from "@/app/api/rh/upload/route";

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__sigrh${Date.now().toString(36)}__`;
const MDP = "signature-rh-2026";

async function actorFor(id: string): Promise<CurrentUser> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role: u.role as SessionUser["role"], access: await getAccess(id, u.role), mustChangePassword: false };
}
const form = (fields: Record<string, string>): FormData => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const png = (couleur: string) => sharp({ create: { width: 300, height: 150, channels: 4, background: couleur } }).png().toBuffer();

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * REMIS UNE FOIS SIGNÉ (Direction, 20/12/2026) — toute la chaîne, par les VRAIS points d'entrée, contre la base.
 *
 * Personne ne tient d'abord le droit « Signer les documents RH » : la génération le dit et ne produit rien. Le Super Admin
 * l'attribue (une ligne d'accès) ; les RH génèrent l'attestation : le PDF est rattaché CACHÉ, la demande reste « en cours »,
 * la signataire est désignée et prévenue — pas la salariée ; sa tâche paraît dans « Aujourd'hui ». « Prête » à la main est
 * refusé. Une autre personne qui tient le droit, « Agir comme », la relecture non cochée, un mauvais mot de passe, une
 * signature ou un cachet absents : refusés, rien ne bouge. La signataire signe : le PDF signé est remis (visible), la
 * demande « prête », la salariée prévenue, le non signé reste au dossier, caché ; une seconde signature est refusée.
 * L'ordre de mission se régénère sans planter ; un second dépôt manuel non plus.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */
suite("Documents RH — remis une fois signés et cachetés en ligne", () => {
  let rhId = "", sigId = "", autreId = "", salarieUserId = "", companyId = "", employeeId = "", sigEmpId = "", requestId = "", omId = "", missionId = "";

  beforeAll(async () => {
    remplacerLecteurInterrupteurIaPourTests(async () => true); // IA coupée : le chemin déterministe.
    const hash = await bcrypt.hash(MDP, 4);
    const mk = (n: string, role: SessionUser["role"], name = `${TAG}${n}`) =>
      prisma.user.create({ data: { name, email: `${TAG}${n}@t.dz`, role, passwordHash: hash } });
    rhId = (await mk("rh", "DIRECTION")).id;
    // La signataire n'a PAS le module « Demandes RH » : seul le droit de signer.
    sigId = (await mk("sig", "MEDICAL_DELEGATE", `BELHADJ Sara ${TAG}`)).id;
    autreId = (await mk("autre", "MEDICAL_DELEGATE", `MEZIANE Karim ${TAG}`)).id;
    salarieUserId = (await mk("salarie", "MEDICAL_DELEGATE")).id;
    companyId = (await prisma.company.create({
      data: { name: `${TAG} Pharma`, legalIdentity: { create: { legalName: `${TAG} PHARMA`, legalForm: "SARL", managerName: "SAIDI Karim", managerTitle: "Gérant" } } },
    })).id;
    employeeId = (await prisma.employee.create({
      data: { fullName: `KACI Lina ${TAG}`, companyId, userId: salarieUserId, position: "Déléguée médicale", hireDate: new Date("2025-07-01"), birthDate: new Date("1990-03-05") },
    })).id;
    sigEmpId = (await prisma.employee.create({ data: { fullName: `BELHADJ Sara ${TAG}`, position: "Directrice des Ressources Humaines", companyId, userId: sigId } })).id;
    requestId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "WORK_CERTIFICATE", details: "Pour mon visa" } })).id;
    // L'ordre de mission d'une mission d'équipe (Ad & Pro) : il passe « ordre émis » à la SIGNATURE, plus à la génération.
    missionId = (await prisma.missionAssignment.create({ data: { entityType: "EVENT", entityId: `${TAG}-evt`, userId: salarieUserId, orderStatus: "REQUESTED", createdById: rhId } })).id;
    omId = (await prisma.hrDocumentRequest.create({ data: { employeeId, type: "MISSION_ORDER", details: "Salon d'Oran", missionAssignmentId: missionId } })).id;
  }, 60_000);

  afterAll(async () => {
    remplacerLecteurInterrupteurIaPourTests(null);
    ACTOR = null;
    const reqs = [requestId, omId].filter(Boolean);
    const comptes = [rhId, sigId, autreId, salarieUserId].filter(Boolean);
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityType: "HR_REQUEST", entityId: { in: reqs } }, { entityType: "EMPLOYEE", entityId: { in: [employeeId, sigEmpId] } }, { actorId: { in: comptes } }] } }).catch(() => {});
    await prisma.signatureVisuelle.deleteMany({ where: { userId: { in: comptes } } }).catch(() => {});
    await prisma.documentReference.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.documentSequence.deleteMany({ where: { companyId } }).catch(() => {});
    await prisma.employeeDocument.deleteMany({ where: { employeeId } }).catch(() => {});
    await prisma.hrDocumentRequest.deleteMany({ where: { id: { in: reqs } } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { entityType: "MISSION_ASSIGNMENT", entityId: missionId } }).catch(() => {});
    await prisma.missionAssignment.deleteMany({ where: { id: missionId } }).catch(() => {});
    await prisma.employee.deleteMany({ where: { id: { in: [employeeId, sigEmpId] } } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: companyId } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { userId: { in: comptes } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  });

  const saisie = async (extra: Record<string, string> = {}) => {
    ACTOR = await actorFor(rhId);
    const p = await preparerAttestationDeTravail(form({ requestId }));
    if (!p.ok) throw new Error(p.error);
    const c = p.champs;
    return form({
      requestId, reference: "", civilite: "Madame", salarie: c.salarie, dateNaissance: c.dateNaissance, lieuNaissance: "Alger", poste: c.poste || "Déléguée médicale",
      dateEmbauche: c.dateEmbauche || "2025-07-01", societe: c.societe, societeSignature: c.societeSignature, signataireCivilite: "Madame",
      signataireId: p.signataireId ?? "", signataire: c.signataire, signataireFonction: c.signataireFonction, lieuSignature: "Alger", dateSignature: "2026-12-20", ...extra,
    });
  };

  it("PERSONNE NE TIENT LE DROIT : la génération le dit, rien n'est rattaché", async () => {
    const f = await saisie();
    // Le Super Admin peut toujours signer : on vérifie que NOS comptes ne sont pas désignés (d'autres bancs, en parallèle,
    // peuvent en désigner d'autres — la base est partagée) et le refus d'un compte sans droit.
    ACTOR = await actorFor(rhId);
    const l = await lireSignatairesRh(form({ requestId }));
    expect(l.ok && l.signataires.some((s) => s.designe && [sigId, autreId].includes(s.userId))).toBe(false);
    f.set("signataireId", sigId);
    f.set("signataireFonction", "Directrice des Ressources Humaines");
    const r = await genererAttestationDeTravail(f);
    expect(r.ok).toBe(false);
    expect(r.error === PHRASE_AUCUN_SIGNATAIRE_RH || /ne tient pas \(ou plus\) le droit/.test(r.error ?? "")).toBe(true);
    expect(await prisma.employeeDocument.count({ where: { requestId } })).toBe(0);
  }, 60_000);

  it("GÉNÉRER : le PDF caché, la demande en cours, la signataire désignée et prévenue — pas la salariée ; sa tâche « Aujourd'hui »", async () => {
    for (const userId of [sigId, autreId]) await prisma.userAccess.create({ data: { userId, module: "HR_SIGNATURE", canView: true, canUpdate: true, scope: "ALL" } });
    const f = await saisie();
    // Deux désignées : la seule dont la fiche est dans la société est proposée d'office (`signataireRhPropose`) — un fait
    // de CETTE société, que les désignées d'autres bancs, ailleurs, ne changent pas.
    expect(f.get("signataireId"), "la seule désignée de la société est proposée d'office").toBe(sigId);
    f.set("signataireId", sigId);
    f.set("signataireFonction", "Directrice des Ressources Humaines");
    const r = await genererAttestationDeTravail(f);
    expect(r.ok, r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(d.status).toBe("IN_PROGRESS");
    expect(d.fulfilment?.mime).toBe("application/pdf");
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
    expect(await prisma.notification.count({ where: { userId: salarieUserId } })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: sigId, title: { startsWith: "À signer — Attestation de travail" } } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: autreId } })).toBe(0);
    const taches = await tachesSignatureRh(sigId);
    expect(taches.map((t) => t.requestId)).toEqual([requestId]);
    expect(taches[0].titre).toBe(`Signer — Attestation de travail de KACI Lina ${TAG}`);
    expect(await tachesSignatureRh(autreId)).toEqual([]);
    const lignes = await lignesDesCircuits(await actorFor(sigId));
    expect(lignes.find((l) => l.key === `rh-signer-${requestId}`)?.href).toBe(`/rh/demandes/${requestId}#signature`);
    const etat = await etatSignatureDemandeRh(requestId);
    expect(etat.attente).toMatchObject({ signataireId: sigId, documentId: d.fulfilment!.id });
  }, 60_000);

  it("« PRÊTE » À LA MAIN est refusé tant que le document attend sa signature", async () => {
    ACTOR = await actorFor(rhId);
    const r = await processHrRequest(form({ id: requestId, status: "READY" }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/attend sa signature en ligne/);
    expect((await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("IN_PROGRESS");
  });

  it("LE PDF À SIGNER ne se partage pas à la main, et « Mon dossier » n'en montre rien (revue, 22/12/2026)", async () => {
    ACTOR = await actorFor(rhId);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    const r = await setEmployeeDocumentVisibility(form({ id: d.fulfilment!.id, visible: "1" }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/attend sa signature en ligne/);
    expect((await prisma.employeeDocument.findUniqueOrThrow({ where: { id: d.fulfilment!.id } })).visibleToEmployee).toBe(false);
    const dossier = await getMyHrDossier(salarieUserId);
    expect(dossier?.requests.find((x) => x.id === requestId)?.fulfilmentDocId, "pas de bouton « Document » vers un PDF caché").toBeNull();
    // La fiche de la demande dit, comme la file, qui doit signer.
    expect((await lireDemandeRh(rhId, requestId))?.aSignerPar).toBe(`BELHADJ Sara ${TAG}`);
  });

  it("LES REFUS : une autre signataire, « Agir comme », sans relecture, mauvais mot de passe, sans signature ni cachet", async () => {
    const signer = (extra: Record<string, string> = {}) => signerDocumentRh(form({ requestId, lu: "oui", motDePasse: MDP, ...extra }));
    ACTOR = await actorFor(autreId);
    expect((await signer()).error).toMatch(/à signer par BELHADJ Sara/);
    ACTOR = await actorFor(rhId);
    expect((await signer()).error).toMatch(/pas le droit de signer les documents RH/);
    ACTOR = { ...(await actorFor(sigId)), impersonatedBy: { id: rhId, name: "Admin" } };
    expect((await signer()).error).toBe(REFUS_VUE_EXACTE);
    ACTOR = await actorFor(sigId);
    expect((await signer({ lu: "" })).error).toBe(REFUS_RELECTURE_RH);
    expect((await signer({ motDePasse: "faux" })).error).toBe("Mot de passe incorrect.");
    expect((await signer()).error).toMatch(/Déposez d'abord votre signature ET votre cachet/);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(d.status).toBe("IN_PROGRESS");
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
  }, 60_000);

  it("SIGNER : le PDF signé remis, la demande prête, la salariée prévenue, le non signé gardé caché ; une seconde signature est refusée", async () => {
    expect(await deposerVisuel(sigId, "SIGNATURE", new File([await png("#1d4ed8")], "signature.png", { type: "image/png" }))).toBeNull();
    expect(await deposerVisuel(sigId, "CACHET", new File([await png("#b91c1c")], "cachet.png", { type: "image/png" }))).toBeNull();
    const avant = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    ACTOR = await actorFor(sigId);
    const r = await signerDocumentRh(form({ requestId, lu: "oui", motDePasse: MDP }));
    expect(r.ok, r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: requestId }, include: { fulfilment: true } });
    expect(d.status).toBe("READY");
    expect(d.handledById).toBe(sigId);
    expect(d.fulfilment!.id).not.toBe(avant.fulfilment!.id);
    expect(d.fulfilment!.name).toMatch(/\(signé\)\.pdf$/);
    expect(d.fulfilment!.visibleToEmployee).toBe(true);
    const nonSigne = await prisma.employeeDocument.findUniqueOrThrow({ where: { id: avant.fulfilment!.id } });
    expect(nonSigne.requestId).toBeNull();
    expect(nonSigne.visibleToEmployee).toBe(false);
    const [octetsAvant, octetsApres] = await Promise.all([getBlob(avant.fulfilment!.blobId), getBlob(d.fulfilment!.blobId)]);
    expect(octetsApres!.subarray(0, 5).toString()).toBe("%PDF-");
    expect(octetsApres!.equals(octetsAvant!)).toBe(false);
    expect(await prisma.notification.count({ where: { userId: salarieUserId, title: { startsWith: "Votre document est prêt" } } })).toBe(1);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: "HR_REQUEST", entityId: requestId, field: "signature_rh" } });
    expect(audit.module).toBe("RH");
    expect(JSON.parse(audit.newValue!)).toMatchObject({ signataireId: sigId, signataireNom: `BELHADJ Sara ${TAG}`, titre: "Directrice des Ressources Humaines", documentSigneId: d.fulfilment!.id });
    expect(JSON.parse(audit.newValue!).empreinteRelu).toMatch(/^[0-9a-f]{64}$/);
    const etat = await etatSignatureDemandeRh(requestId);
    expect(etat.attente).toBeNull();
    expect(etat.signee?.signataireNom).toBe(`BELHADJ Sara ${TAG}`);
    expect(await tachesSignatureRh(sigId)).toEqual([]);
    // La signataire sans le module « Demandes RH » garde sa page après avoir signé (revue, 22/12/2026) ; personne d'autre.
    expect(await demandeSigneePar(requestId, sigId)).toEqual({ type: "WORK_CERTIFICATE", employeeName: `KACI Lina ${TAG}` });
    expect(await demandeSigneePar(requestId, autreId)).toBeNull();
    const dossier = await getMyHrDossier(salarieUserId);
    expect(dossier?.requests.find((x) => x.id === requestId)?.fulfilmentDocId).toBe(d.fulfilment!.id);
    const encore = await signerDocumentRh(form({ requestId, lu: "oui", motDePasse: MDP }));
    expect(encore.error).toMatch(/n'attend aucune signature/);
  }, 90_000);

  it("L'ORDRE DE MISSION se régénère sans planter : une seule pièce rattachée, cachée, à signer", async () => {
    ACTOR = await actorFor(rhId);
    const om = (ref: string) => {
      const f = form({
        requestId: omId, dateEmission: "2026-12-20", reference: ref, entreprise: `${TAG} Pharma`, adresse: "Alger", collaborateur: `KACI Lina ${TAG}`,
        fonction: "Déléguée médicale", objet: "de représenter la société au salon", destination: "Oran", transport: "Véhicule de service",
        signataireId: sigId, signataireFonction: "Directrice des Ressources Humaines",
      });
      f.append("dateDepart", "2026-12-22"); f.append("dateRetour", "2026-12-23");
      return genererOrdreDeMission(f);
    };
    const r1 = await om(`901/DPG/2026${TAG}`);
    expect(r1.ok, r1.error).toBe(true);
    const r2 = await om(`902/DPG/2026${TAG}`);
    expect(r2.ok, r2.error).toBe(true);
    expect(await prisma.employeeDocument.count({ where: { requestId: omId } })).toBe(1);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: omId }, include: { fulfilment: true } });
    expect(d.status).toBe("IN_PROGRESS");
    expect(d.fulfilment?.visibleToEmployee).toBe(false);
    expect((await etatSignatureDemandeRh(omId)).attente?.documentId).toBe(d.fulfilment!.id);
    // Généré n'est pas émis : la mission d'équipe attend la signature.
    expect((await prisma.missionAssignment.findUniqueOrThrow({ where: { id: missionId } })).orderStatus).toBe("REQUESTED");
  }, 90_000);

  it("L'ORDRE DE MISSION SIGNÉ est remis, et la mission d'équipe passe « ordre émis » — à la signature", async () => {
    ACTOR = await actorFor(sigId);
    const r = await signerDocumentRh(form({ requestId: omId, lu: "oui", motDePasse: MDP }));
    expect(r.ok, r.error).toBe(true);
    const d = await prisma.hrDocumentRequest.findUniqueOrThrow({ where: { id: omId }, include: { fulfilment: true } });
    expect(d.status).toBe("READY");
    expect(d.fulfilment?.visibleToEmployee).toBe(true);
    expect(d.fulfilment?.name).toMatch(/\(signé\)\.pdf$/);
    const mission = await prisma.missionAssignment.findUniqueOrThrow({ where: { id: missionId } });
    expect(mission.orderStatus).toBe("ISSUED");
    expect(mission.issuedById).toBe(sigId);
  }, 90_000);

  it("UN SECOND DÉPÔT MANUEL sur la même demande ne plante plus : la pièce précédente quitte la demande", async () => {
    ACTOR = await actorFor(rhId);
    const deposer = async (nom: string) => {
      const fd = form({ employeeId, requestId: omId, category: "OTHER", name: nom, visibleToEmployee: "1" });
      fd.set("file", new File([Buffer.from("%PDF-1.4\n% scan signé\n")], nom, { type: "application/pdf" }));
      return deposerPieceRh(new Request("http://localhost/api/rh/upload", { method: "POST", body: fd }) as unknown as NextRequest);
    };
    const premier = await deposer(`Ordre signé ${TAG}.pdf`);
    expect(premier.status, await premier.clone().text()).toBe(200);
    const second = await deposer(`Ordre signé v2 ${TAG}.pdf`);
    expect(second.status, await second.clone().text()).toBe(200);
    const rattachees = await prisma.employeeDocument.findMany({ where: { requestId: omId } });
    expect(rattachees).toHaveLength(1);
    expect(rattachees[0].name).toBe(`Ordre signé v2 ${TAG}.pdf`);
    // Un scan déposé à la main remplace la pièce à signer : plus rien n'attend de signature.
    expect((await etatSignatureDemandeRh(omId)).attente).toBeNull();
  }, 60_000);
});
