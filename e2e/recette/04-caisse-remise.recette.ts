import { test, expect, graine } from "./banc";
import { compteBancaire, db, fermer, pdfDeTest } from "./donnees";
import { cliquerDecisif } from "../decisif";
import { nomDe } from "./comptes";

/**
 * PARCOURS 4 — CAISSE D'AVANCE / REMISE (lot caisse FUSIONNÉ).
 *
 * LA VOIE DIRECTE (Finances, 22/12/2026) : ni centre de paiement, ni bon de remise exigé. Saisie par qui tient
 * « Payer » (le Super Admin ici), la remise est VERSÉE dans le même geste (sans budget : une remise n'est pas une
 * dépense) ; elle n'entre dans la caisse qu'à la CONFIRMATION DU CAISSIER. Le bon, s'il existe, se joint encore.
 * Une seule caisse, celle des Moyens généraux.
 */

let reference = "";
test.beforeAll(async () => { await compteBancaire("CPA Caisse", 5_000_000); });
test.afterAll(async () => { await fermer(); });

const remise = () => db().pettyCashAllotment.findFirst({
  where: { departmentId: graine().departements.MOYENS_GENERAUX }, orderBy: { createdAt: "desc" }, include: { expenseOrder: true },
});

test("Super Admin — remettre une somme en caisse : versée dans le geste, sans centre ni bon de remise", async ({ recette: r, page }) => {
  await r.connecter("superAdmin");
  await r.etape("Ouvrir « Moyens généraux »", "Carte de la caisse d'avance ; formulaire « Remettre une somme en caisse » (ou bouton « Remettre une somme »)", async () => {
    await r.aller("/moyens-generaux");
    const bouton = page.getByRole("button", { name: "Remettre une somme" });
    if (await bouton.isVisible().catch(() => false)) await bouton.click();
    await expect(page.getByText("Remettre une somme en caisse")).toBeVisible();
  });
  // LE BON DE REMISE N'EST PLUS EXIGÉ (Finances, 22/12/2026) : sans lui, la remise est versée — rien ne « l'attend ».
  await r.controle("Saisir 5 000 SANS bon de remise, « Remettre et verser »",
    "La remise est VERSÉE : ni « attend son bon de remise », ni « Joindre le bon de remise », ni centre de paiement", async () => {
      const form = page.locator("form").filter({ hasText: "Remettre une somme en caisse" });
      await form.locator("input[name='amount']").fill("5000");
      await form.locator("select[name='holderId']").selectOption({ label: nomDe("caissier") });
      await form.getByRole("button", { name: "Remettre et verser" }).click();
      await expect(page.getByText(/Remise de 5[\s  ]000 DZD versée/).first()).toBeVisible({ timeout: 20_000 });
      const rm = await remise();
      expect([rm?.expenseOrder?.status, rm?.expenseOrder?.centralStatus], "versée, sans centre").toEqual(["PAID", "NOT_REQUIRED"]);
      expect(rm?.transactionId ?? null, "une sortie de banque écrite").not.toBeNull();
      await r.aller("/moyens-generaux");
      await expect(page.getByText(/attend son bon de remise/i)).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Joindre le bon de remise" })).toHaveCount(0);
      return `ordre ${rm?.expenseOrder?.reference} : ${rm?.expenseOrder?.status} (${rm?.expenseOrder?.centralStatus})`;
    });
  await r.etape("Saisir 24 000, choisir le caissier, joindre le bon de remise (facultatif), « Remettre et verser »",
    "« Remise de 24 000 DZD versée (OD-…) à … : elle comptera dans la caisse dès que la réception en est confirmée. » Le bon est rangé sur l'ordre.", async () => {
      await r.aller("/moyens-generaux");
      const ouvrir = page.getByRole("button", { name: "Remettre une somme" });
      if (await ouvrir.isVisible().catch(() => false)) await ouvrir.click();
      const form = page.locator("form").filter({ hasText: "Remettre une somme en caisse" });
      await form.locator("input[name='amount']").fill("24000");
      await form.locator("select[name='holderId']").selectOption({ label: nomDe("caissier") });
      await form.locator("input[name='bonDeRemise']").setInputFiles(pdfDeTest("Bon de remise caisse 24000"));
      await form.getByRole("button", { name: "Remettre et verser" }).click();
      await expect(page.getByText(/Remise de 24[\s  ]000 DZD versée \(/)).toBeVisible({ timeout: 20_000 });
      const rm = await remise();
      expect([rm?.expenseOrder?.status, rm?.expenseOrder?.centralStatus]).toEqual(["PAID", "NOT_REQUIRED"]);
      expect(rm?.transactionId ?? null, "versée : la sortie de banque est écrite").not.toBeNull();
      expect(await db().document.count({ where: { entityType: "EXPENSE_ORDER", entityId: rm!.expenseOrderId! } }), "le bon joint est rangé sur l'ordre").toBe(1);
      reference = rm?.expenseOrder?.reference ?? "";
      return `ordre ${reference} versé`;
    });
  await r.controle("Le caissier ouvre « Moyens généraux »", "« Versée — à confirmer par le caissier » ; « Confirmer la réception » est offert — rien ne parle du centre ni du bon", async () => {
    const tel = await r.telephone("caissier");
    await r.aller("/moyens-generaux", tel);
    await expect(tel.getByText(/à confirmer par le caissier/i).first()).toBeVisible();
    await expect(tel.getByText(/en attente du centre de paiement|attend son bon de remise/i)).toHaveCount(0);
    await expect(tel.getByRole("button", { name: /Confirmer la réception/ }).first()).toBeVisible();
    return r.sansDebordement(tel);
  });
});

test("Finances — la remise ne passe ni par le centre ni par « Paiements à faire » : elle est déjà payée, SANS budget", async ({ recette: r }) => {
  await r.connecter("finances");
  await r.controle("Lire l'ordre de la remise", "Payé, sans autorisation du centre requise, sans ligne budgétaire", async () => {
    const rm = await remise();
    expect([rm?.expenseOrder?.status, rm?.expenseOrder?.centralStatus, rm?.expenseOrder?.budgetCategoryId ?? null]).toEqual(["PAID", "NOT_REQUIRED", null]);
    return `${rm?.expenseOrder?.reference} : ${rm?.expenseOrder?.status}`;
  });
});

test("Caissier — confirmer la réception : la somme entre dans la caisse", async ({ recette: r, page }) => {
  await r.connecter("caissier");
  await r.etape("Ouvrir « Moyens généraux »", "La remise payée attend sa confirmation : bouton « Confirmer la réception »", async () => {
    await r.aller("/moyens-generaux");
    await expect(page.getByRole("button", { name: /Confirmer la réception/ }).first()).toBeVisible();
  });
  await r.etape("Cliquer « Confirmer la réception » sur les deux remises versées", "« En caisse » compte désormais 29 000 DZD (5 000 + 24 000) ; les remises sont confirmées", async () => {
    // « Confirmer la réception » est un bouton DÉCISIF : deux clics.
    const aConfirmer = () => db().pettyCashAllotment.count({ where: { departmentId: graine().departements.MOYENS_GENERAUX, status: "ALLOTTED" } });
    for (const reste of [1, 0]) {
      await cliquerDecisif(page.getByRole("button", { name: /Confirmer la réception/ }).first());
      await expect.poll(aConfirmer, { timeout: 15_000 }).toBe(reste);
      await r.aller("/moyens-generaux");
    }
    await expect(page.getByText(/29[\s  ]000/).first()).toBeVisible();
  });
  await r.controle("Un autre compte (assistante) ouvre la caisse", "Elle ne peut pas confirmer une remise qui ne lui est pas faite", async () => {
    await r.connecter("assistante");
    await r.aller("/moyens-generaux");
    await expect(page.getByRole("button", { name: /Confirmer la réception/ })).toHaveCount(0);
  });
});
