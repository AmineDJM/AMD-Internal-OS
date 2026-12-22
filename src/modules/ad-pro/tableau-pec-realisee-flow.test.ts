import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CurrentUser } from "@/lib/session";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));
let ACTOR: CurrentUser | null = null;
vi.mock("@/lib/session", () => ({ requireUser: async () => ACTOR, requireUserAuNomDeLaVue: async () => ACTOR }));
// La porte du DG sur le total reste ouverte (seuils INJECTÉS, §118.132) : ce test ne porte pas sur elle.
vi.mock("@/lib/settings", async (importOriginal) => {
  const vrai = await importOriginal<typeof import("@/lib/settings")>();
  return { ...vrai, getAppSettings: async () => ({ ...(await vrai.getAppSettings()), adProDgThreshold: 900_000_000 }) };
});

import type { UserRole } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerDocumentsEtContenu, retirerNoeudsDriveEtContenu } from "@/lib/actions/internes/menage-de-banc";
import { getAccess } from "@/lib/rbac";
import { addCareBeneficiary, marquerPriseEnChargeRealisee } from "./actions-prise-en-charge";
import { cocherCasePec, joindrePiecePec } from "./actions-prise-en-charge-tableau";
import { chargerTableauPec } from "./infra/requetes/tableau-pec";
import { envoiAuxFinances } from "./infra/prise-en-charge/realisation";
import { faitsDuDossierDetaille } from "./infra/prise-en-charge/dossier-detaille";
import { casesARegler, dossierDetaille, realisationSurLaFiche } from "./domaine/prise-en-charge/dossier-detaille";
import { peutMarquerRealisee } from "./domaine/prise-en-charge/fiches";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 * « MARQUER RÉALISÉE » SUR UNE PRISE EN CHARGE EN TABLEAU (recette Ad & Pro du 14/12/2026, pas PI30 et PN21).
 *
 * Le tableau « Prise en charge des professionnels » (07/12/2026) range ses cases, ses pièces et ses BC dans les tables du
 * circuit d'avant (`CareCell`, `CareQuote`, `CarePecBc`) : la règle du « dossier détaillé » (`dossierDetaille`) le prend donc
 * pour une prise en charge commencée dans le circuit d'avant, et l'action exige un « envoi aux Finances » dont le bouton
 * (« Transmettre aux Finances ») ne vit que dans l'ancien panneau — que la fiche ne monte plus quand le tableau répond. La
 * fiche, elle, ne propose « Marquer réalisée » que sans dossier détaillé et avec des postes (`AdProItem`), qu'un tableau n'a
 * pas. Une prise en charge en tableau ne pouvait donc JAMAIS passer « Réalisée » — ni le badge, ni « Rouvrir la demande ».
 *
 * LA RÈGLE (Direction, 14/12/2026 — option A) : quand le tableau répond, il décide seul. Plus rien n'attend — chaque case
 * payée ou refusée, chaque poste d'avant le tableau réglé — et la prise en charge se marque réalisée, sans envoi aux Finances.
 *
 * Le décor : une prise en charge nationale validée, un professionnel accepté, deux cases — le billet (par BC, chez l'agence)
 * et l'inscription (paiement direct, sur la pro forma de l'organisateur). Les pièces se joignent par les VRAIES actions du
 * tableau (jointes par la Direction Marketing : acceptées d'office). Le reste du circuit est posé tel qu'il le laisse : le BC
 * — signé, acheté, payé sur la facture finale de l'agence — et l'ordre de dépense de la pro forma, ÉMIS (le circuit des BC et
 * le règlement ont leurs propres tests). L'inscription attend son règlement : refusé, et le refus la nomme ; les Finances la
 * règlent, plus rien n'attend.
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════
 */
let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const RUN = `__pecreal${Date.now().toString(36)}`;
const ROLES = { kam: "MEDICAL_DELEGATE", dm: "PRODUCT_MANAGER", dir: "DIRECTION" } as const;
type Qui = keyof typeof ROLES;

const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const pdf = (nom: string) => new File([new TextEncoder().encode(`%PDF-1.4\n% ${nom} ${Math.random()}\n%%EOF\n`)], nom, { type: "application/pdf" });
const msg = (r: { ok: boolean; error?: string; message?: string }) => JSON.stringify(r);

suite("Prise en charge en tableau — « Marquer réalisée » quand plus rien n'attend (base réelle)", () => {
  const u = {} as Record<Qui, string>;
  const comme = async (qui: Qui) => {
    const x = await prisma.user.findUniqueOrThrow({ where: { id: u[qui] } });
    ACTOR = { id: x.id, name: x.name, email: x.email, role: ROLES[qui] as UserRole, secondaryRole: null, access: await getAccess(x.id, ROLES[qui] as UserRole), mustChangePassword: false } as CurrentUser;
    return ACTOR;
  };
  let pecId = "";
  const C = { billet: "", inscription: "" };
  const PIECE = { devis: "", proForma: "" };
  let ordreDirectId = "";
  const PEC = () => ({ entityType: "CONGRESS_NATIONAL", entityId: pecId });
  const lire = () => prisma.congressNational.findUniqueOrThrow({ where: { id: pecId }, select: { requestStatus: true, status: true } });
  const marquer = () => marquerPriseEnChargeRealisee(undefined, fd({ scope: "NATIONAL", requestId: pecId }));
  const joindre = async (type: string, fournisseur: string, cases: { id: string; montantDzd: number }[]) => {
    const f = fd({ ...PEC(), type, fournisseur, reference: `${RUN}-${type}`, cases: JSON.stringify(cases) });
    f.set("fichier", pdf(`${type}.pdf`));
    const r = await joindrePiecePec(undefined, f);
    expect(r.ok, msg(r)).toBe(true);
    return r.id!;
  };

  beforeAll(async () => {
    const cles = Object.keys(ROLES) as Qui[];
    const comptes = await Promise.all(cles.map((k) => prisma.user.create({ data: { name: `${RUN}${k}`, email: `${RUN}${k}@t.dz`, role: ROLES[k], passwordHash: "x" } })));
    cles.forEach((k, i) => { u[k] = comptes[i]!.id; });
    // Une prise en charge nationale VALIDÉE (statut d'origine, sans instance de circuit) : le délégué la demande, la Direction
    // Marketing en est la référente.
    pecId = (await prisma.congressNational.create({
      data: { name: `${RUN} Journées de pneumologie`, requesterId: u.kam, productManagerId: u.dm, requestStatus: "APPROVED", city: "Constantine", date: new Date("2026-12-03"), endDate: new Date("2026-12-05") },
      select: { id: true },
    })).id;

    await comme("dm");
    // Ajouté par la Direction Marketing : accepté d'office (décision 11).
    const pro = await addCareBeneficiary(undefined, fd({ scope: "NATIONAL", requestId: pecId, lastName: `${RUN} Bensalem`, firstName: "Dr" }));
    expect(pro.ok, msg(pro)).toBe(true);
    // Cochées par la Direction Marketing : validées d'office (décision 11).
    const billet = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: pro.id!, colonne: "BILLETTERIE", villeDepart: "Alger", villeArrivee: "Constantine", dateDebut: "2026-12-03", dateFin: "2026-12-05" }));
    expect(billet.ok, msg(billet)).toBe(true);
    C.billet = billet.id!;
    const inscription = await cocherCasePec(undefined, fd({ ...PEC(), beneficiaireId: pro.id!, colonne: "INSCRIPTION" }));
    expect(inscription.ok, msg(inscription)).toBe(true);
    C.inscription = inscription.id!;
    // Les pièces, jointes par la Direction Marketing : acceptées d'office (décision 7).
    PIECE.devis = await joindre("DEVIS", "Tassili Voyages", [{ id: C.billet, montantDzd: 46_000 }]);
    PIECE.proForma = await joindre("PRO_FORMA", "Société algérienne de pneumologie", [{ id: C.inscription, montantDzd: 18_000 }]);

    // CE QUE LE CIRCUIT LAISSE : le BC n°1 de l'agence (signé, le billet acheté, payé sur la facture finale) et l'ordre de
    // dépense de la pro forma (paiement direct), émis — pas encore réglé.
    const ordreBc = await prisma.expenseOrder.create({
      data: {
        reference: `${RUN}OD-BC1`, label: `${RUN} BC n°1 Tassili Voyages`, amount: 46_000, category: "EVENEMENT", sourceType: "CONGRESS_NATIONAL", sourceId: pecId,
        requiresInvoice: true, status: "PAID", paidDate: new Date(),
      },
    });
    const bc = await prisma.carePecBc.create({
      data: { congressNationalId: pecId, numero: 1, fournisseur: "Tassili Voyages", creeParId: u.dm, paiementDemandeLe: new Date(), paiementDemandeParId: u.dm, expenseOrderId: ordreBc.id },
    });
    await prisma.carePecBcLigne.create({
      data: { bcId: bc.id, cellId: C.billet, libelle: "Billet Alger → Constantine", montantDzd: 46_000, statut: "ACHETEE", acheteLe: new Date(), acheteParId: u.dm },
    });
    const ordreDirect = await prisma.expenseOrder.create({
      data: {
        reference: `${RUN}OD-PF`, label: `${RUN} inscription`, amount: 18_000, category: "EVENEMENT", sourceType: "CONGRESS_NATIONAL", sourceId: pecId,
        status: "PENDING",
      },
    });
    ordreDirectId = ordreDirect.id;
    await prisma.careQuote.update({ where: { id: PIECE.proForma }, data: { expenseOrderId: ordreDirect.id } });
  }, 120_000);

  afterAll(async () => {
    ACTOR = null;
    const ids = Object.values(u).filter(Boolean);
    const sujet = (await prisma.congressNational.findUnique({ where: { id: pecId }, select: { careReservationDossierId: true } }).catch(() => null))?.careReservationDossierId;
    await retirerDocumentsEtContenu({ where: { entityId: pecId } }).catch(() => {});
    await prisma.carePecBc.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careQuote.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.careBeneficiary.deleteMany({ where: { congressNationalId: pecId } }).catch(() => {});
    await prisma.expenseOrder.deleteMany({ where: { reference: { startsWith: RUN } } }).catch(() => {});
    if (sujet) await prisma.dossier.deleteMany({ where: { id: sujet } }).catch(() => {});
    await prisma.auditLog.deleteMany({ where: { OR: [{ entityId: pecId }, { actorId: { in: ids } }] } }).catch(() => {});
    await prisma.adProPorteDg.deleteMany({ where: { entityId: pecId } }).catch(() => {});
    await prisma.congressNational.deleteMany({ where: { id: pecId } }).catch(() => {});
    await prisma.fileVersion.deleteMany({ where: { node: { ownerId: { in: ids } } } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids }, type: "FILE" } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { ownerId: { in: ids } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: ids } }, { link: `/congress-national/${pecId}` }] } }).catch(() => {});
    await retirerComptesEtSemis({ where: { id: { in: ids } } }).catch(() => {});
  }, 120_000);

  it("PRÉMISSES : le billet payé, l'inscription en paiement ; ses pièces et son BC en font un « dossier détaillé » ; aucun poste, aucun envoi aux Finances", async () => {
    await comme("dm");
    const t = await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId);
    expect(t?.cases.map((c) => [c.id, c.etat])).toEqual([[C.billet, "PAYEE"], [C.inscription, "PAIEMENT_DEMANDE"]]);
    expect(dossierDetaille(await faitsDuDossierDetaille("NATIONAL", pecId)), "la règle d'avant prend le tableau pour un dossier détaillé").toBe(true);
    expect(await prisma.adProItem.count({ where: { congressNationalId: pecId } })).toBe(0);
    expect(await envoiAuxFinances("NATIONAL", pecId)).toBeNull();
  });

  it("une case attend encore son règlement : refusé — et le refus NOMME la case, sa ligne, son état ; le délégué demandeur lit la même règle", async () => {
    await comme("dm");
    const t = (await chargerTableauPec(ACTOR!, "CONGRESS_NATIONAL", pecId))!;
    const inscription = t.cases.find((c) => c.id === C.inscription)!;
    const ligne = t.lignes.find((l) => l.beneficiaireId === inscription.beneficiaireId)!.nom;
    const attendu = `Tout n'est pas réglé — « ${inscription.libelle} » (${ligne}, paiement demandé) : une prise en charge se marque réalisée quand chaque case du tableau est payée ou refusée.`;
    const parLaDm = await marquer();
    expect(parLaDm.ok === false ? parLaDm.error : "réalisée").toBe(attendu);
    // Le délégué demandeur — qui peut aussi la marquer réalisée — voit le tableau sans montants, mais les mêmes états.
    await comme("kam");
    const parLeDelegue = await marquer();
    expect(parLeDelegue.ok === false ? parLeDelegue.error : "réalisée").toBe(attendu);
    expect((await lire()).requestStatus).toBe("APPROVED");
  });

  // LA FICHE LIT LA MÊME RÈGLE (recette du 20/12/2026, PN21) : les ordres autorisés mais pas réglés, la Direction Marketing
  // ne voyait rien — ni bouton, ni raison. « À vous » dit désormais le motif du serveur ; la Direction, qui ne marque pas, rien.
  it("la fiche, ordres autorisés mais pas réglés : la Direction Marketing lit le motif du serveur (sans bouton) ; la Direction, rien", async () => {
    const lecture = async (qui: Qui) => {
      const moi = await comme(qui);
      const t = await chargerTableauPec(moi, "CONGRESS_NATIONAL", pecId);
      return realisationSurLaFiche({
        tableau: Boolean(t), dossierActif: dossierDetaille(await faitsDuDossierDetaille("NATIONAL", pecId)), requestStatus: "APPROVED",
        peutMarquer: peutMarquerRealisee({ id: moi.id, roles: [moi.role] }, { requesterId: u.kam }),
        envoyeeAuxFinances: Boolean(await envoiAuxFinances("NATIONAL", pecId)), postes: [], cases: t ? casesARegler(t) : null,
      });
    };
    const parLaDm = await lecture("dm");
    expect(parLaDm?.peut).toBe(false);
    expect(parLaDm && !parLaDm.peut ? parLaDm.motif : "").toContain("paiement demandé");
    await comme("dm");
    const refus = await marquer();
    expect(refus.ok === false ? refus.error : "réalisée", "le motif de la fiche est celui de l'action").toBe(parLaDm && !parLaDm.peut ? parLaDm.motif : "");
    expect(await lecture("dir")).toBeNull();
  });

  it("les Finances règlent l'inscription — chaque case payée : la Direction Marketing la marque réalisée → COMPLETED, sans envoi aux Finances, avec trace d'audit", async () => {
    await prisma.expenseOrder.update({ where: { id: ordreDirectId }, data: { status: "PAID", paidDate: new Date() } });
    await comme("dm");
    const r = await marquer();
    expect(r.ok, msg(r)).toBe(true);
    expect(await lire()).toEqual({ requestStatus: "COMPLETED", status: "COMPLETED" });
    expect(await envoiAuxFinances("NATIONAL", pecId), "aucun envoi aux Finances n'a été nécessaire").toBeNull();
    const trace = await prisma.auditLog.findFirst({ where: { entityId: pecId, field: "requestStatus", newValue: "COMPLETED" }, select: { actorId: true, oldValue: true, summary: true } });
    expect(trace).toEqual({ actorId: u.dm, oldValue: "APPROVED", summary: `Prise en charge « ${RUN} Journées de pneumologie » marquée réalisée — chaque case du tableau payée ou refusée.` });
    const encore = await marquer();
    expect(encore.ok === false ? encore.error : "réalisée").toBe("Cette prise en charge est déjà marquée réalisée.");
  });
});
