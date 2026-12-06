// EN PREMIER, comme le worker : le contexte asynchrone de Next, réel hors de son serveur.
import "@/lib/async-local-storage-global";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { personneDuGeste } from "@/lib/contexte-geste";
import { retirerComptesEtSemis } from "@/lib/actions/internes/menage-de-banc";
import type { CurrentUser } from "@/lib/session";
import { annulerGeste } from "./annulation";
import { infoModele } from "./modeles";
import { serialiserLigne } from "./valeurs";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LA PRISE D'UN CIRCUIT N'EST PAS UNE DONNÉE (défaire la recette, 06/12/2026).
 *
 * Un geste qui fait avancer un circuit PREND l'instance (`claimedAt`, §118.186) avant son premier effet et la REND à la
 * fin. En « Agir comme », le journal s'inscrit APRÈS LE CALME de la requête (`effets/vue-exacte.ts`) : un geste qui
 * s'interrompt (un envoi, un document) est inscrit en DEUX LOTS — la prise, relue encore tenue, dans le premier ; l'étape
 * avancée et la restitution dans le second. La répétition de l'annulation (rien n'est écrit) jugeait le premier lot sur
 * la base telle qu'elle est — « claimedAt vaut maintenant — (le geste y avait mis …) » — et refusait TOUT le geste.
 * Champ technique (`modeles.ts`) : ni comparé ni restauré ; l'étape revient, aucun verrou n'est remis.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `zprisecircuit${Date.now()}`;
let moi: CurrentUser;
let personne = "";
let instanceId = "";

suite("annuler un geste « Agir comme » qui a pris puis rendu un circuit", () => {
  beforeAll(async () => {
    const sa = await prisma.user.create({ data: { name: `${TAG} Super Admin`, email: `${TAG}sa@t.dz`, passwordHash: "x", role: "SUPER_ADMIN" } });
    personne = (await prisma.user.create({ data: { name: `${TAG} Leila`, email: `${TAG}l@t.dz`, passwordHash: "x", role: "MEDICAL_DELEGATE" } })).id;
    moi = (await personneDuGeste(sa.id))!;
    const definitionId = (await prisma.workflowDefinition.create({ data: { category: TAG, name: TAG } })).id;
    // L'état LAISSÉ par le geste : l'étape avancée, la prise rendue.
    instanceId = (await prisma.workflowInstance.create({ data: { definitionId, entityType: "SPONSORING", entityId: TAG, category: TAG, currentSlug: "final" } })).id;
  });

  afterAll(async () => {
    await prisma.workflowInstance.deleteMany({ where: { category: TAG } }).catch(() => undefined);
    await prisma.workflowDefinition.deleteMany({ where: { category: TAG } }).catch(() => undefined);
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => undefined);
  });

  it("la prise du premier lot ne bloque plus : l'étape revient, et le circuit reste libre", async () => {
    const info = infoModele("WorkflowInstance")!;
    const ligne = serialiserLigne(await prisma.workflowInstance.findUniqueOrThrow({ where: { id: instanceId } }), new Set(info.scalaires))!;
    const prise = { $date: new Date(Date.now() - 60 * 60_000).toISOString() };
    const g = await prisma.assistantGesteJournal.create({
      data: {
        principalId: personne, parVueExacteId: moi.id, origine: "vue-exacte", capaciteId: "vue-exacte:/sponsoring/[id]",
        libelle: `Action sur /sponsoring/[id] — en tant que ${TAG} Leila`, resultat: "FAIT",
        effets: {
          create: [
            // Lot 1, inscrit PENDANT le geste : la prise, encore tenue quand la ligne a été relue.
            {
              ordre: 0, type: "ECRITURE", modele: "WorkflowInstance", operation: "UPDATE", enregistrementId: instanceId, champs: ["claimedAt"],
              avant: { ...ligne, claimedAt: null, currentSlug: "analysis" }, apres: { ...ligne, claimedAt: prise, currentSlug: "analysis" },
            },
            // Lot 2 : l'étape avancée, et la prise rendue.
            {
              ordre: 1, type: "ECRITURE", modele: "WorkflowInstance", operation: "UPDATE", enregistrementId: instanceId, champs: ["claimedAt", "currentSlug"],
              avant: { ...ligne, claimedAt: prise, currentSlug: "analysis" }, apres: { ...ligne, claimedAt: null, currentSlug: "final" },
            },
          ],
        },
      },
    });
    const r = await annulerGeste(g.id, moi);
    expect("refus" in r ? r.refus : null, "le geste se défait en entier").toBeNull();
    const relue = await prisma.workflowInstance.findUniqueOrThrow({ where: { id: instanceId } });
    expect(relue.currentSlug, "le circuit revient à l'étape d'avant le geste").toBe("analysis");
    expect(relue.claimedAt, "la prise n'est pas remise : le circuit n'est pas reverrouillé").toBeNull();
  });
});
