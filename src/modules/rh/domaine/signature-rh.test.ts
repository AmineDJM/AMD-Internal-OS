import { describe, expect, it } from "vitest";
import {
  ecrireDesignation, enSuppleanceRh, estSigneEnLigne, lireDesignation, lireSignaturePosee, mentionSceauRh, nomDuDocumentSigne,
  REFUS_DROIT_SIGNATURE_RH, refusSignataireRh, signataireRhPropose, titreSignataireRh,
} from "./signature-rh";

/** Les règles pures de la signature en ligne des documents RH (Direction, 20/12/2026). */
describe("signature des documents RH — les règles", () => {
  const designe = { id: "u-sara", nom: "Sara BELHADJ" };

  it("qui signe : la personne désignée qui tient le droit ; le Super Admin en suppléance ; personne d'autre", () => {
    expect(refusSignataireRh({ userId: "u-sara", estSuperAdmin: false, aLeDroit: true, designe })).toBeNull();
    expect(refusSignataireRh({ userId: "u-sara", estSuperAdmin: false, aLeDroit: false, designe })).toBe(REFUS_DROIT_SIGNATURE_RH);
    expect(refusSignataireRh({ userId: "u-karim", estSuperAdmin: false, aLeDroit: true, designe })).toMatch(/à signer par Sara BELHADJ/);
    expect(refusSignataireRh({ userId: "u-admin", estSuperAdmin: true, aLeDroit: false, designe })).toBeNull();
    expect(enSuppleanceRh({ userId: "u-admin", estSuperAdmin: true, designeId: "u-sara" })).toBe(true);
    expect(enSuppleanceRh({ userId: "u-sara", estSuperAdmin: true, designeId: "u-sara" })).toBe(false);
  });

  it("le titre et la mention du sceau : la fonction, ou la suppléance ; l'empreinte en 8 caractères, sans adresse", () => {
    expect(titreSignataireRh("Directrice des Ressources Humaines", null)).toBe("Directrice des Ressources Humaines");
    expect(titreSignataireRh("", null)).toBe("Ressources humaines");
    expect(titreSignataireRh("DRH", "Sara BELHADJ")).toBe("Super Admin, en suppléance de Sara BELHADJ");
    const m = mentionSceauRh({ nom: "Sara BELHADJ", titre: "DRH", quand: "20/12/2026 10:42", empreinte: "0123456789abcdef" });
    expect(m).toBe("Signé électroniquement par Sara BELHADJ, DRH\n20/12/2026 10:42 — empreinte 01234567");
    expect(m).not.toMatch(/https?:/);
  });

  it("la désignation et la signature se relisent, jamais devinées ; le nom de la pièce signée", () => {
    const d = { signataireId: "u-sara", signataireNom: "Sara BELHADJ", signataireFonction: "DRH", documentId: "doc-1" };
    expect(lireDesignation(ecrireDesignation(d))).toEqual(d);
    expect(lireDesignation("{oups")).toBeNull();
    expect(lireDesignation(JSON.stringify({ signataireNom: "x" }))).toBeNull();
    expect(lireSignaturePosee(null)).toBeNull();
    expect(nomDuDocumentSigne("Attestation de travail 001-DG-2026 — KACI Lina.pdf")).toBe("Attestation de travail 001-DG-2026 — KACI Lina (signé).pdf");
    expect(nomDuDocumentSigne("X (signé).pdf")).toBe("X (signé).pdf");
    expect(estSigneEnLigne("WORK_CERTIFICATE")).toBe(true);
    expect(estSigneEnLigne("CNAS_CERTIFICATE")).toBe(false);
    // Les générateurs du Lot B (20/12/2026) : titre et attestation de congé, convocation à un entretien.
    for (const t of ["LEAVE_TITLE", "LEAVE_CERTIFICATE", "HR_INTERVIEW"]) expect(estSigneEnLigne(t), t).toBe(true);
  });

  it("le signataire proposé d'office : la seule désignée de la société, sinon la seule désignée ; jamais le Super Admin", () => {
    const o = (userId: string, designe: boolean, deLaSociete: boolean) => ({ userId, designe, deLaSociete });
    expect(signataireRhPropose([o("sara", true, true), o("karim", true, false), o("admin", false, true)])?.userId).toBe("sara");
    expect(signataireRhPropose([o("sara", true, false)])?.userId).toBe("sara");
    expect(signataireRhPropose([o("sara", true, false), o("karim", true, false)])).toBeNull();
    expect(signataireRhPropose([o("sara", true, true), o("karim", true, true)])).toBeNull();
    expect(signataireRhPropose([o("admin", false, true)])).toBeNull();
  });
});
