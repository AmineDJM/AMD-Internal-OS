import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));

import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import { getAccess, type SessionUser } from "@/lib/rbac";
import { addAdProItem } from "../actions-postes";
import { contextePostes, loadAdProItems } from "./requetes/postes";
import { professionnelsDeLaPriseEnCharge, tracesDuDossierDetaille } from "./postes/natures-pec";
import { CHAMP_FICHES, prefixeFiche, professionnelsAAjouter } from "../domaine/fiches-saisie";
import { libelleNature, naturesProposees, presetDuPoste } from "../domaine/postes";
import { sansBonDeCommande } from "../domaine/poste-etapes";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LES POSTES D'UNE PRISE EN CHARGE, PAR NATURE (Direction, 06/12/2026) — par la VRAIE action d'ajout, base réelle.
 *
 *   • « Inscription au congrès » ajoutée par la Direction Marketing : un poste « Autre » au libellé du préréglage, payé
 *     DIRECTEMENT (sans BC) — que le formulaire envoie la voie ou que le chemin n'en envoie aucune ;
 *   • « Tous les professionnels » : la liste de la prise en charge, sans les refusés ni les retirés, devient une fiche par
 *     personne — et la billetterie ajoutée avec elles porte un voyageur par professionnel accepté ;
 *   • l'ancien dossier détaillé encore actif (un devis, une prestation chiffrée) : une hôtellerie ajoutée le DIT, une autre
 *     nature non.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__pecnat${Date.now().toString(36)}__`;
const PARENT = "CONGRESS_INTERNATIONAL" as const;

async function acteur(id: string, role: SessionUser["role"]): Promise<CurrentUser> {
  const access = await getAccess(id, role);
  const u = await prisma.user.findUniqueOrThrow({ where: { id } });
  return { id, name: u.name, email: u.email, role, access, mustChangePassword: false };
}
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };

suite("Ad & Pro — les natures d'une prise en charge : inscription directe, tous les professionnels, ancien dossier (base réelle)", () => {
  const u = { dm: "", kam: "" };
  let congres = "", praticien = "", accordeeId = "";

  beforeAll(async () => {
    const mk = async (n: string, role: SessionUser["role"]) =>
      (await prisma.user.create({ data: { name: `${TAG}${n}`, email: `${TAG}${n}@t.dz`, role, passwordHash: "x" } })).id;
    u.dm = await mk("dm", "PRODUCT_MANAGER");
    u.kam = await mk("kam", "MEDICAL_DELEGATE");
    // PRÉVALIDÉE : les postes s'ajoutent. Les montants d'une prise en charge internationale se saisissent en DZD.
    congres = (await prisma.congressInternational.create({
      data: { name: `${TAG}Congrès ESC`, requesterId: u.kam, requestStatus: "APPROVED", usdDzdRate: 240 }, select: { id: true },
    })).id;
    praticien = (await prisma.medicalDoctor.create({ data: { name: `Amel ${TAG}Haddad`, specialty: "Cardiologie" }, select: { id: true } })).id;
    // LA LISTE : un praticien de l'annuaire (accordé), deux profils libres (proposé, accordé), un refusé, un retiré.
    const ligne = (position: number, data: { doctorId?: string; firstName?: string; lastName?: string; status: "PROPOSED" | "APPROVED" | "REJECTED" | "WITHDRAWN" }) =>
      prisma.careBeneficiary.create({ data: { congressInternationalId: congres, position, ...data }, select: { id: true } });
    accordeeId = (await ligne(1, { doctorId: praticien, status: "APPROVED" })).id;
    await ligne(2, { firstName: "Karim", lastName: `${TAG}Benali`, status: "PROPOSED" });
    await ligne(3, { firstName: "Sami", lastName: `${TAG}Refuse`, status: "REJECTED" });
    await ligne(4, { firstName: "Lina", lastName: `${TAG}Retiree`, status: "WITHDRAWN" });
    await ligne(5, { firstName: "Nora", lastName: `${TAG}Saidi`, status: "APPROVED" });
  }, 60_000);

  afterAll(async () => {
    ACTOR = null;
    const postes = (await prisma.adProItem.findMany({ where: { congressInternationalId: congres }, select: { id: true } }).catch(() => [])).map((p) => p.id);
    const personnes = [
      ...(await prisma.adProVoyageur.findMany({ where: { itemId: { in: postes } }, select: { personneId: true } }).catch(() => [])),
      ...(await prisma.adProHebergement.findMany({ where: { itemId: { in: postes } }, select: { personneId: true } }).catch(() => [])),
    ].map((p) => p.personneId).filter((x): x is string => Boolean(x));
    const ids = Object.values(u).filter(Boolean);
    await prisma.adProItemDecision.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProExecutionPoste.deleteMany({ where: { itemId: { in: postes } } }).catch(() => {});
    await prisma.adProItem.deleteMany({ where: { id: { in: postes } } }).catch(() => {});
    await prisma.personne.deleteMany({ where: { id: { in: personnes } } }).catch(() => {});
    await prisma.careQuote.deleteMany({ where: { congressInternationalId: congres } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: congres } }).catch(() => {});
    await prisma.congressInternational.deleteMany({ where: { id: congres } }).catch(() => {});
    await prisma.medicalDoctor.deleteMany({ where: { id: praticien } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { link: { contains: congres } }] } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } });
  }, 60_000);

  it("« INSCRIPTION AU CONGRÈS » — le formulaire envoie le préréglage : un poste « Autre » à son libellé, payé directement, sans BC", async () => {
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    // Ce que le formulaire d'ajout envoie quand on choisit le préréglage : sa nature, son libellé, sa voie proposée.
    const inscription = naturesProposees(PARENT).find((n) => n.preset === "INSCRIPTION")!;
    const r = await addAdProItem(undefined, fd({
      parent: PARENT, parentId: congres, kind: inscription.kind, label: inscription.libellePoste!, voie: inscription.voie!,
    }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok ? r.avertissement : "", "une inscription ne réserve ni billet ni chambre").toBeUndefined();
    const poste = await prisma.adProItem.findUniqueOrThrow({ where: { id: r.id! } });
    expect(poste).toMatchObject({ kind: "OTHER", label: "Inscription au congrès", voie: "DIRECT" });
    expect(presetDuPoste(poste), "le préréglage se reconnaît à son libellé").toBe("INSCRIPTION");
    expect(sansBonDeCommande({ kind: poste.kind, voie: poste.voie }), "réglée à l'organisateur sur sa pro forma, sans BC").toBe(true);
    // La Direction Marketing l'a ajouté : création validée d'office, il attend son accord (montant et budget).
    expect(poste.creationValideeLe).not.toBeNull();
    expect(poste.status).toBe("PENDING");
    // Le tableau des postes le nomme par son préréglage.
    const ligne = (await loadAdProItems(PARENT, congres)).find((i) => i.id === poste.id)!;
    expect(ligne.voie).toBe("DIRECT");
    expect(libelleNature(ligne.kind, PARENT, ligne.label)).toBe("Inscription au congrès");
  });

  it("« INSCRIPTION AU CONGRÈS » arrivée SANS voie (l'assistant, un fichier) : la voie directe du préréglage s'applique quand même", async () => {
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    const r = await addAdProItem(undefined, fd({ parent: PARENT, parentId: congres, kind: "OTHER", label: "Inscription au congrès — ateliers" }));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const poste = await prisma.adProItem.findUniqueOrThrow({ where: { id: r.id! }, select: { voie: true, label: true } });
    expect(poste.voie).toBe("DIRECT");
    // Le per diem, lui, suit la règle générale (aucune voie imposée) — et n'appelle aucun avertissement.
    const pd = await addAdProItem(undefined, fd({ parent: PARENT, parentId: congres, kind: "OTHER", label: "Per diem" }));
    expect(pd.ok, JSON.stringify(pd)).toBe(true);
    expect((await prisma.adProItem.findUniqueOrThrow({ where: { id: pd.id! }, select: { voie: true } })).voie).toBeNull();
  });

  it("« TOUS LES PROFESSIONNELS » — la liste sans les refusés ni les retirés, dans son ordre ; le contexte des postes la porte", async () => {
    const liste = await professionnelsDeLaPriseEnCharge(PARENT, congres);
    expect(liste).toEqual([
      { prenom: "Amel", nom: `${TAG}Haddad` },
      { prenom: "Karim", nom: `${TAG}Benali` },
      { prenom: "Nora", nom: `${TAG}Saidi` },
    ]);
    const ctx = await contextePostes(await acteur(u.dm, "PRODUCT_MANAGER"), PARENT, congres);
    expect(ctx.professionnels).toEqual(liste);
    // Hors prise en charge : aucune liste, aucune lecture.
    expect(await professionnelsDeLaPriseEnCharge("SPONSORING", congres)).toEqual([]);
  });

  it("une BILLETTERIE ajoutée avec « Tous les professionnels » porte un voyageur par professionnel accepté — l'ancien dossier vide, rien à signaler", async () => {
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    const { aAjouter } = professionnelsAAjouter(await professionnelsDeLaPriseEnCharge(PARENT, congres), [], 0);
    // Le formulaire tel que `FichesNouveauPoste` le remplit : une fiche par personne, sous son préfixe, nom pré-rempli.
    const f = fd({ parent: PARENT, parentId: congres, kind: "TICKETING", label: `${TAG}Billets Alger – Amsterdam` });
    aAjouter.forEach((p, i) => {
      const pre = prefixeFiche(i);
      f.append(CHAMP_FICHES, pre);
      f.set(`${pre}prenom`, p.prenom);
      f.set(`${pre}nom`, p.nom);
      f.set(`${pre}trajet`, "ALLER_RETOUR");
      f.set(`${pre}transport`, "AVION");
      f.set(`${pre}villeDepart`, "Alger");
    });
    const r = await addAdProItem(undefined, f);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok ? r.message : "").toMatch(/3 voyageurs/);
    expect(r.ok ? r.avertissement : "x", "aucun ancien dossier détaillé : rien à signaler").toBeUndefined();
    const voyageurs = await prisma.adProVoyageur.findMany({ where: { itemId: r.id! }, orderBy: { position: "asc" }, select: { prenom: true, nom: true } });
    expect(voyageurs).toEqual([
      { prenom: "Amel", nom: `${TAG}Haddad` },
      { prenom: "Karim", nom: `${TAG}Benali` },
      { prenom: "Nora", nom: `${TAG}Saidi` },
    ]);
    expect(voyageurs.map((v) => v.nom).join(" ")).not.toMatch(/Refuse|Retiree/);
  });

  it("l'ANCIEN DOSSIER DÉTAILLÉ encore actif : une hôtellerie ajoutée le DIT ; une prestation vide n'est pas une trace", async () => {
    ACTOR = await acteur(u.dm, "PRODUCT_MANAGER");
    // Une case « prestation » vide (née d'office avec un professionnel accordé) ne commande rien : pas une trace.
    await prisma.careCell.create({ data: { beneficiaryId: accordeeId, kind: "SERVICE", serviceKind: "HOTEL", label: "Hôtellerie" } });
    expect(await tracesDuDossierDetaille(PARENT, congres)).toEqual({ devis: 0, bc: 0, chiffrageOuvert: false, postesDeGroupe: 0, prestationsChiffrees: 0 });
    // Un devis et une prestation chiffrée : le circuit d'avant est vivant.
    await prisma.careQuote.create({ data: { congressInternationalId: congres, supplier: `${TAG}Agence de voyage`, amountDzd: 480_000 } });
    await prisma.careCell.create({ data: { beneficiaryId: accordeeId, kind: "SERVICE", serviceKind: "TICKET", label: "Billet", amountDzd: 120_000 } });
    expect(await tracesDuDossierDetaille(PARENT, congres)).toMatchObject({ devis: 1, prestationsChiffrees: 1 });

    const hotel = await addAdProItem(undefined, fd({ parent: PARENT, parentId: congres, kind: "ACCOMMODATION", label: `${TAG}Hôtel du congrès` }));
    expect(hotel.ok, JSON.stringify(hotel)).toBe(true);
    expect(hotel.ok ? hotel.avertissement : "").toMatch(/^Attention — le dossier détaillé de cette prise en charge est encore actif \(1 devis, 1 prestation chiffrée\)/);
    expect(hotel.ok ? hotel.avertissement : "").toMatch(/chambre ne doit pas être réservée deux fois/);
    // L'ajout n'est pas refusé : le poste existe.
    expect(await prisma.adProItem.count({ where: { id: hotel.id! } })).toBe(1);

    // Une autre nature (le déplacement sur place) ne réserve ni billet ni chambre : rien à dire.
    const taxi = await addAdProItem(undefined, fd({ parent: PARENT, parentId: congres, kind: "TRAVEL", label: `${TAG}Navette aéroport` }));
    expect(taxi.ok, JSON.stringify(taxi)).toBe(true);
    expect(taxi.ok ? taxi.avertissement : "x").toBeUndefined();
  });
});
