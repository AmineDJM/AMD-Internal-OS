import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { retirerComptesEtSemis, retirerNoeudsDriveEtContenu } from "@/lib/actions/internes/menage-de-banc";
import {
  bilanDuNettoyage, ceQuiPartAvec, lireLesOrphelinsDeLIndex, retirerLesOrphelinsDeLIndex, sourceDeBase, sourceDuTravail,
  type OrphelinsDeLIndex,
} from "./orphelins";

/**
 * LES ORPHELINS DE L'INDEX (10/12/2026) — ce qu'Adam garde d'une source disparue se lit, puis se retire, et RIEN d'autre :
 * ni ce dont la source existe, ni ce qui précède la date, ni un travail en cours, ni une source que le nettoyage ne sait
 * pas vérifier.
 */

describe("orphelins de l'index — règles pures", () => {
  it("une version archivée renvoie à la source de son document", () => {
    expect(sourceDeBase("abc")).toBe("abc");
    expect(sourceDeBase("abc#v2")).toBe("abc");
    expect(sourceDeBase("abc#v12")).toBe("abc");
    expect(sourceDeBase("abc#vx")).toBe("abc#vx");
  });

  it("la source d'un travail d'analyse se lit dans sa clé de dédoublonnage", () => {
    expect(sourceDuTravail("parse:drive_file:n1")).toEqual({ sourceType: "drive_file", sourceId: "n1" });
    expect(sourceDuTravail("reparse:email:m1:1733000000000")).toEqual({ sourceType: "email", sourceId: "m1" });
    expect(sourceDuTravail("embed:i1")).toBeNull();
    expect(sourceDuTravail(null)).toBeNull();
  });

  it("le bilan : des lignes lisibles, et les totaux du retrait quand il a eu lieu", () => {
    const le = new Date("2026-11-21T10:00:00Z");
    const o: OrphelinsDeLIndex = {
      documents: [{ id: "d", titre: "S1-devis.pdf", source: "drive_file", le }],
      travaux: ["t1", "t2"],
      noms: [{ id: "n", nom: "Atlas Événements", fiche: "CompanyContact", le }],
    };
    const avec = { passages: 5, travauxDesDocuments: 3, alias: 2, liensVersLesNoms: 0 };
    const apercu = bilanDuNettoyage(new Date("2026-11-16T12:08:10Z"), o, avec, null);
    expect(apercu.depuis).toBe("16/11/2026");
    expect(apercu.documents).toEqual(["S1-devis.pdf — fichier du Drive disparu, indexé le 21/11/2026"]);
    expect(apercu.noms).toEqual(["Atlas Événements — fiche contact disparue, nom posé le 21/11/2026"]);
    expect(apercu.totaux).toEqual({ documents: 1, passages: 5, travaux: 5, noms: 1, alias: 2, liens: 0 });
    const fait = bilanDuNettoyage(new Date("2026-11-16T12:08:10Z"), o, avec, { documents: 1, travaux: 1, noms: 1, liensVersLesNoms: 0 });
    expect(fait.totaux.travaux).toBe(4);
  });
});

const TAG = "__orphelins__";
const HASH = `${TAG}hash`;

describe("orphelins de l'index — sur la base", () => {
  const depuis = new Date(Date.now() - 60_000);
  const avant = new Date(depuis.getTime() - 86_400_000);
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const owner = await prisma.user.create({ data: { name: `${TAG}owner`, email: `${TAG}owner@t.dz`, role: "VIEWER", passwordHash: "x" } });
    ids.user = owner.id;
    const node = await prisma.driveNode.create({ data: { name: `${TAG}-present.txt`, type: "FILE", ownerId: owner.id, mimeType: "text/plain", size: 10 } });
    ids.node = node.id;

    const doc = async (sourceType: string, sourceId: string, extra: { isCurrent?: boolean; createdAt?: Date } = {}) =>
      (await prisma.knowledgeItem.create({ data: { sourceType, sourceId, contentHash: HASH, title: `${TAG}${sourceId}`, ...extra }, select: { id: true } })).id;
    ids.present = await doc("drive_file", node.id);
    ids.absent = await doc("drive_file", `${TAG}absent`);
    ids.archive = await doc("drive_file", `${TAG}absent#v1`, { isCurrent: false });
    ids.courriel = await doc("email", `${TAG}courriel`);
    ids.ancien = await doc("drive_file", `${TAG}ancien`, { createdAt: avant });
    ids.tache = await doc("task", `${TAG}tache`);
    await prisma.knowledgeChunk.create({ data: { itemId: ids.absent, kind: "whole", ord: 0, text: "x", textFold: "x" } });
    await prisma.knowledgeJob.create({ data: { kind: "embed", itemId: ids.absent, status: "DONE", dedupeKey: `${TAG}embed` } });

    const travail = async (dedupeKey: string, status = "DONE") =>
      (await prisma.knowledgeJob.create({ data: { kind: "parse", status, dedupeKey }, select: { id: true } })).id;
    ids.travail = await travail(`parse:drive_file:${TAG}absent`);
    ids.retravail = await travail(`reparse:drive_file:${TAG}absent:1733000000000`);
    ids.travailPresent = await travail(`parse:drive_file:${node.id}`);
    ids.enCours = await travail(`parse:drive_file:${TAG}autre`, "RUNNING");

    const nom = async (cle: string, refType: string | null, refId: string | null, createdAt?: Date) =>
      (await prisma.knowledgeEntity.create({
        data: { kind: "organization", key: `${TAG}${cle}`, refType, refId, canonicalName: `${TAG}${cle}`, nameFold: `${TAG}${cle}`, ...(createdAt ? { createdAt } : {}) },
        select: { id: true },
      })).id;
    ids.nom = await nom("contact-absent", "CompanyContact", `${TAG}contact-absent`);
    ids.nomPresent = await nom("utilisateur", "User", owner.id);
    ids.nomAncien = await nom("contact-ancien", "CompanyContact", `${TAG}contact-ancien`, avant);
    ids.nomLibre = await nom("libre", null, null);
    await prisma.knowledgeAlias.create({ data: { entityId: ids.nom, alias: "Prestataire", aliasFold: "prestataire", source: "test" } });
    await prisma.knowledgeLink.create({ data: { itemId: ids.present, predicate: "mentions", toType: "entity", toId: ids.nom } });
  });

  afterAll(async () => {
    const cles = [{ dedupeKey: { contains: TAG } }, ...(ids.node ? [{ dedupeKey: `parse:drive_file:${ids.node}` }] : [])];
    await prisma.knowledgeJob.deleteMany({ where: { OR: cles } }).catch(() => {});
    await prisma.knowledgeItem.deleteMany({ where: { contentHash: HASH } }).catch(() => {});
    await prisma.knowledgeEntity.deleteMany({ where: { key: { startsWith: TAG } } }).catch(() => {});
    await retirerNoeudsDriveEtContenu({ where: { name: { startsWith: TAG } } }).catch(() => {});
    await retirerComptesEtSemis({ where: { email: { startsWith: TAG } } }).catch(() => {});
  });

  /** La part de la lecture qui est à ce banc : d'autres suites écrivent dans la même base, en même temps. */
  const deCeBanc = (o: OrphelinsDeLIndex): OrphelinsDeLIndex => {
    const a = new Set(Object.values(ids));
    return { documents: o.documents.filter((d) => a.has(d.id)), travaux: o.travaux.filter((t) => a.has(t)), noms: o.noms.filter((n) => a.has(n.id)) };
  };

  it("lit les documents, travaux et noms dont la source a disparu — depuis la date seulement", async () => {
    const o = deCeBanc(await lireLesOrphelinsDeLIndex({ depuis }));
    expect(o.documents.map((d) => d.id).sort()).toEqual([ids.absent, ids.archive, ids.courriel].sort());
    expect([...o.travaux].sort()).toEqual([ids.travail, ids.retravail].sort());
    expect(o.noms.map((n) => n.id)).toEqual([ids.nom]);
    expect(await ceQuiPartAvec(o)).toEqual({ passages: 1, travauxDesDocuments: 1, alias: 1, liensVersLesNoms: 1 });
  });

  it("retire ce qui a été lu, et rien d'autre ; la lecture suivante ne le trouve plus", async () => {
    const o = deCeBanc(await lireLesOrphelinsDeLIndex({ depuis }));
    expect(await retirerLesOrphelinsDeLIndex(o)).toEqual({ documents: 3, travaux: 2, noms: 1, liensVersLesNoms: 1 });

    const documents = await prisma.knowledgeItem.findMany({ where: { contentHash: HASH }, select: { id: true } });
    expect(documents.map((d) => d.id).sort()).toEqual([ids.present, ids.ancien, ids.tache].sort());
    expect(await prisma.knowledgeChunk.count({ where: { itemId: ids.absent } })).toBe(0);
    expect(await prisma.knowledgeJob.count({ where: { dedupeKey: `${TAG}embed` } })).toBe(0);
    const travaux = await prisma.knowledgeJob.findMany({
      where: { id: { in: [ids.travail, ids.retravail, ids.travailPresent, ids.enCours] } }, select: { id: true },
    });
    expect(travaux.map((t) => t.id).sort()).toEqual([ids.travailPresent, ids.enCours].sort());
    const noms = await prisma.knowledgeEntity.findMany({ where: { key: { startsWith: TAG } }, select: { id: true } });
    expect(noms.map((n) => n.id).sort()).toEqual([ids.nomPresent, ids.nomAncien, ids.nomLibre].sort());
    expect(await prisma.knowledgeAlias.count({ where: { entityId: ids.nom } })).toBe(0);
    expect(await prisma.knowledgeLink.count({ where: { toId: ids.nom } })).toBe(0);

    expect(deCeBanc(await lireLesOrphelinsDeLIndex({ depuis }))).toEqual({ documents: [], travaux: [], noms: [] });
  });
});
