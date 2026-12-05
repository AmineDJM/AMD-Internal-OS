// EN PREMIER, comme le worker : le contexte asynchrone de Next, réel hors de son serveur.
import "@/lib/async-local-storage-global";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { prisma, prismaBrut } from "@/lib/prisma";
import { horsAgirComme, vueExacteDeRequete } from "@/lib/vue-exacte-requete";
import { gesteDeRequete } from "./magasin";
import { ORIGINE_AGIR_COMME, poserVueExacteDeRequete } from "./vue-exacte";

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * LE TRAVAIL DE FOND HORS DU JOURNAL « AGIR COMME » (recette du 05/12/2026, défaut n° 31).
 *
 * En production, le sondage de la messagerie (`/api/messaging/sync`, toutes les 12 s) réveille les tâches périodiques
 * sans les attendre. Sous « Agir comme », elles héritaient de la case de la requête : 1 170 écritures du système (index
 * des connaissances, indicateurs, baux) inscrites comme UN geste de Khaled, que « Annuler tout » aurait défaites. Ce banc
 * rejoue une requête marquée comme la session la marque, et vérifie que ce qui tourne sous `horsAgirComme` — et ce qu'il
 * programme — n'est plus ni rendu, ni capté, ni journalisé ; puis que le planificateur s'y range.
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 */

let dbOk = false;
try { await prisma.$queryRaw`SELECT 1`; dbOk = true; } catch { dbOk = false; }
const suite = dbOk ? describe : describe.skip;

const TAG = `__agirfond__${Date.now()}`;
const VUE = { superAdminId: `${TAG}sa`, superAdminNom: "Super Admin (banc)", cibleId: `${TAG}cible`, cibleNom: "Khaled (banc)" };
const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Une requête de Next telle que la session la marque en « Agir comme » : sa case de travail, puis la personne rendue. */
function requete<T>(fn: () => Promise<T>): Promise<T> {
  return workAsyncStorage.run({ route: "/api/messaging/sync" } as never, () => {
    poserVueExacteDeRequete(VUE);
    return fn();
  });
}

describe("« Agir comme » — le travail de fond n'est le geste de personne (n° 31)", () => {
  it("sous horsAgirComme, ni personne rendue ni geste à capter — et un minuteur armé dessous en hérite", async () => {
    await requete(async () => {
      expect(vueExacteDeRequete()?.cibleId, "PRÉMISSE : la requête est en « Agir comme »").toBe(VUE.cibleId);
      expect(gesteDeRequete(), "PRÉMISSE : ses écritures seraient captées").not.toBeNull();
      horsAgirComme(() => {
        expect(vueExacteDeRequete()).toBeNull();
        expect(gesteDeRequete()).toBeNull();
      });
      // LA CAUSE : un minuteur armé pendant la requête garde sa case — le battement du processus est armé ainsi.
      expect(await new Promise((r) => setTimeout(() => r(vueExacteDeRequete()?.cibleId ?? null), 1))).toBe(VUE.cibleId);
      // LE REMÈDE : armé sous horsAgirComme, il n'en voit plus rien.
      expect(await new Promise((r) => horsAgirComme(() => setTimeout(() => r(vueExacteDeRequete()), 1)))).toBeNull();
    });
  });

  it("le planificateur s'y range : ses minuteurs et ses passages, comme le passage réglementaire lancé par une route", () => {
    const lire = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8");
    const planif = lire("src/lib/scheduled.ts").split("\n");
    const minuteurs = planif.map((l, i) => ({ l, i })).filter(({ l }) => /\bsetInterval\(/.test(l));
    expect(minuteurs.length, "PRÉMISSE : le battement et la boucle des réveils").toBeGreaterThanOrEqual(2);
    for (const { i } of minuteurs) {
      expect(planif.slice(Math.max(0, i - 2), i + 1).join("\n"), `scheduled.ts:${i + 1} — minuteur armé hors de horsAgirComme`).toMatch(/horsAgirComme\(/);
    }
    expect(lire("src/lib/scheduled.ts")).toMatch(/horsAgirComme\(\(\) => executerTachesPlanifiees\(/);
    expect(lire("src/app/api/regulatory/intelligence/process/route.ts")).toMatch(/horsAgirComme\(\(\) => runDueRegulatoryJobs\(\)\)/);
  });
});

suite("« Agir comme » — le journal de la personne, avec la base (n° 31)", () => {
  afterAll(async () => {
    const gestes = (await prismaBrut.assistantGesteJournal.findMany({ where: { principalId: VUE.cibleId }, select: { id: true } })).map((g) => g.id);
    await prismaBrut.assistantEffet.deleteMany({ where: { gesteId: { in: gestes } } }).catch(() => {});
    await prismaBrut.assistantGesteJournal.deleteMany({ where: { id: { in: gestes } } }).catch(() => {});
    await prismaBrut.companyContact.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => {});
  });

  it("l'écriture de la requête entre au journal de la personne ; celle d'une tâche de fond lancée pendant, non", async () => {
    let geste = "";
    let fond = "";
    await requete(async () => {
      geste = (await prisma.companyContact.create({ data: { name: `${TAG} geste`, companyId: null }, select: { id: true } })).id;
      // Comme `void runScheduledJobs()` dans le sondage : lancée pendant la requête, sous horsAgirComme.
      await horsAgirComme(async () => {
        await attendre(20);
        fond = (await prisma.companyContact.create({ data: { name: `${TAG} fond`, companyId: null }, select: { id: true } })).id;
      });
    });
    expect(geste && fond, "PRÉMISSE : les deux écritures ont eu lieu").toBeTruthy();

    // L'entrée s'inscrit APRÈS LE CALME de la requête (`effets/vue-exacte.ts`) : on l'attend, bornée.
    let ids: (string | null)[] = [];
    for (let i = 0; i < 40 && !ids.includes(geste); i++) {
      await attendre(150);
      ids = (await prismaBrut.assistantEffet.findMany({
        where: { geste: { principalId: VUE.cibleId, origine: ORIGINE_AGIR_COMME } }, select: { enregistrementId: true },
      })).map((e) => e.enregistrementId);
    }
    expect(ids, "le geste de la requête est au journal, annulable").toContain(geste);
    expect(ids, "la tâche de fond n'est pas un geste de la personne").not.toContain(fond);
    const g = await prismaBrut.assistantGesteJournal.findFirst({ where: { principalId: VUE.cibleId }, select: { parVueExacteId: true, libelle: true } });
    expect(g?.parVueExacteId).toBe(VUE.superAdminId);
    expect(g?.libelle).toBe("Envoi sur /api/messaging/sync — en tant que Khaled (banc)");
  });
});
