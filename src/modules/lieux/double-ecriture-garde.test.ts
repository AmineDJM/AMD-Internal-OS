import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * LA GARDE DE LA DOUBLE ÉCRITURE DES LIEUX (refonte V2-D) — sur le modèle de `client-bundle-guard.test.ts`.
 *
 * Toute écriture (`create`, `update`, `upsert`…) sur une des cinq fiches qui portent `wilayaCode` doit, dans le même
 * fichier, appeler `reposerWilayaCode` — sinon le texte change et le code reste celui d'avant, en silence, jusqu'au
 * prochain passage de la reprise. Un fichier qui n'écrit qu'un ÉTAT (dernière visite, délégué, e-mail, actif) figure
 * ci-dessous avec sa raison ; il ne doit alors pas même NOMMER une colonne de lieu. Un écrivain ajouté demain fait
 * échouer `npm test` en nommant le fichier.
 */

const RACINE = join(__dirname, "..", "..", "..");
const ECRITURE = /\.(medicalDoctor|medicalInstitution|companyContact|supplier|salesSector)\.(create|createMany|update|updateMany|upsert)\(/;
const COLONNE_DE_LIEU = /\b(wilaya|city|wilayaPivot|region|country)\b/;

/** Les écrivains qui ne touchent aucun lieu — chacun avec ce qu'il écrit. */
const EXCEPTIONS: Record<string, { raison: string; litLeLieu?: true }> = {
  "src/modules/referentiels/infra/organisations/fiches.ts": {
    raison: "ne pose que `organisationId` sur la fiche (lien au référentiel R2) ; LIT le pays d'un fournisseur sans l'écrire",
    litLeLieu: true,
  },
  "src/lib/actions/force-de-vente-actions.ts": { raison: "affecte un praticien à un délégué (delegateId)" },
  "src/lib/actions/medical-directory-crud-actions.ts": { raison: "déplace des fiches d'un annuaire à l'autre (directoryId) ; la fusion de doublons (T2 bis, décision 0062) fait passer le lieu par updateDoctor, qui repose le code" },
  "src/modules/visite-medicale/actions-visites.ts": { raison: "date de dernière visite (lastVisit)" },
  "src/lib/actions/internes/sales-planning/secteurs.ts": {
    raison: "renomme un secteur RETIRÉ pour libérer son nom (name) ; l'écriture du secteur et de son lieu reste dans `sales-planning-actions.ts`",
  },
  "src/lib/custom-fields.ts": { raison: "champs personnalisés (JSON custom)" },
  "src/lib/medical/profil-rapide.ts": { raison: "crée un profil praticien depuis un bénéficiaire : nom et établissement, aucun lieu" },
  "src/lib/medical/rattachement-auto.ts": { raison: "pose établissement et service ; LIT la wilaya sans l'écrire", litLeLieu: true },
  "src/lib/quality/fix.ts": { raison: "corrige un e-mail" },
  // Lot T2 (décision 0052) — le banc d'audit de l'Assistant IA.
  "src/modules/assistant-ia/infra/testing/audit/taches/annuaire-marketing-semis.ts": {
    raison: "semis du banc (base locale) : écrit la wilaya ET son code officiel (`wilayaCode`) ensemble, à la création", litLeLieu: true,
  },
  "src/modules/assistant-ia/infra/testing/audit/taches/annuaire-marketing.ts": {
    raison: "remet les fiches du banc à leur état initial (téléphone, adresse, actif, nom) ; LIT la wilaya dans ses vérificateurs", litLeLieu: true,
  },

  // Lot I4 (décision 0067) — l'annuaire fictif du rejeu « chefs de service d'infectiologie ».
  "src/modules/assistant-ia/infra/testing/annuaire-i4.ts": {
    raison: "semis du banc (base locale) : écrit la wilaya ET son code officiel (`wilayaCode`) ensemble, à la création", litLeLieu: true,
  },
  "src/modules/assistant-ia/infra/testing/audit/semis-documents.ts": { raison: "semis du banc d'audit (T1) : des partenaires sans lieu (nom, sphère, nature) — jamais en production" },
};

function fichiers(dir: string): string[] {
  return readdirSync(dir).flatMap((nom) => {
    const chemin = join(dir, nom);
    if (statSync(chemin).isDirectory()) return nom === "node_modules" ? [] : fichiers(chemin);
    return /\.(ts|tsx)$/.test(nom) && !/\.test\.tsx?$/.test(nom) ? [chemin] : [];
  });
}

const ecrivains = fichiers(join(RACINE, "src"))
  .map((f) => ({ fichier: relative(RACINE, f).split("\\").join("/"), texte: readFileSync(f, "utf8") }))
  .filter((f) => ECRITURE.test(f.texte));

describe("double écriture des lieux — chaque écrivain des cinq fiches", () => {
  it("trouve des écrivains (la garde n'est pas désarmée)", () => {
    expect(ecrivains.length).toBeGreaterThan(10);
  });

  it("appelle reposerWilayaCode, ou figure dans les exceptions motivées", () => {
    const fautifs = ecrivains.filter((f) => !f.texte.includes("reposerWilayaCode(") && !EXCEPTIONS[f.fichier]).map((f) => f.fichier);
    expect(fautifs, "Écrit une fiche à wilayaCode sans appeler reposerWilayaCode (modules/lieux/api — infra/rattachement-prisma.ts)").toEqual([]);
  });

  it("une exception n'écrit aucun lieu — elle n'en nomme même pas la colonne", () => {
    const suspects = ecrivains
      .filter((f) => EXCEPTIONS[f.fichier] && !EXCEPTIONS[f.fichier].litLeLieu && COLONNE_DE_LIEU.test(f.texte))
      .map((f) => f.fichier);
    expect(suspects).toEqual([]);
  });

  it("aucune exception périmée (fichier disparu, ou qui n'écrit plus ces fiches)", () => {
    const vivants = new Set(ecrivains.map((f) => f.fichier));
    expect(Object.keys(EXCEPTIONS).filter((f) => !vivants.has(f))).toEqual([]);
  });
});
