import { expect, test } from "@playwright/test";

// Runs after profile.e2e.ts: the account exists, its password changed and its language is French.
const email = "ada@example.com";
const password = "a much better password";

// With SHOTS=<dir>, also saves screenshots of the page in both themes.
async function shoot(page: import("@playwright/test").Page, name: string, fullPage = true) {
  const dir = process.env.SHOTS;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${dir}/${name}-${scheme}.png`, fullPage });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("create, rename, recolour and delete workspaces", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  const defaultUrl = page.url();

  await page.goto("/workspaces");
  await expect(page.getByRole("heading", { name: "Portefeuilles", level: 1 })).toBeVisible();
  await expect(page.locator("[data-workspace]")).toHaveCount(1);

  // Empty name, then a name of 41 characters: an error, nothing created.
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page.getByRole("alert")).toContainText("Saisissez un nom");
  await page.getByLabel("Nom").fill("x".repeat(41));
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page.getByRole("alert")).toContainText("40 caractères");
  await expect(page.locator("[data-workspace]")).toHaveCount(1);

  // No colour chosen: the first swatch the user does not use (the Default one takes blue).
  await page.getByLabel("Nom").fill("Association");
  await expect(page.getByRole("radio", { name: "Sarcelle" })).toBeChecked();
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  expect(page.url()).not.toBe(defaultUrl);

  // A duplicate, whatever the case.
  await page.goto("/workspaces");
  await page.getByLabel("Nom").fill("association");
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page.getByRole("alert")).toContainText("déjà un portefeuille");
  await page.getByLabel("Nom").fill("Archives");
  await page.locator("label", { hasText: "Prune" }).click();
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  // Let the page save this workspace as the last used one before leaving it.
  await page.waitForLoadState("networkidle");

  // Rename: the list and the header selector follow without a reload.
  await page.goto("/workspaces");
  await shoot(page, "list");
  await page.getByRole("button", { name: "Modifier Association" }).click();
  await shoot(page, "edit");
  await page.getByLabel("Nom").first().fill("Archives");
  await page.getByRole("button", { name: "Renommer" }).click();
  await expect(page.getByRole("alert")).toContainText("déjà un portefeuille");
  await page.getByLabel("Nom").first().fill("Asso");
  await page.getByRole("button", { name: "Renommer" }).click();
  await expect(page.locator('[data-workspace="Asso"]')).toBeVisible();
  await page.getByText("Portefeuille", { exact: true }).first().click();
  await expect(page.getByRole("list", { name: "Portefeuilles" }).getByText("Asso")).toBeVisible();
  await page.keyboard.press("Escape");

  // Recolour with the keyboard: the radio group moves with the arrows.
  await page.getByRole("region", { name: "Vos portefeuilles" }).getByRole("radio", { name: "Sarcelle" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("region", { name: "Vos portefeuilles" }).getByRole("radio", { name: "Ocre" })).toBeChecked();
  await page.reload();
  await page.getByRole("button", { name: "Modifier Asso" }).click();
  await expect(page.getByRole("region", { name: "Vos portefeuilles" }).getByRole("radio", { name: "Ocre" })).toBeChecked();

  // Delete: the exact name is required.
  await page.getByRole("button", { name: "Supprimer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("définitive");
  const confirm = dialog.getByRole("button", { name: "Supprimer définitivement" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/retapez/).fill("asso");
  await expect(confirm).toBeDisabled();
  await shoot(page, "delete", false);
  await dialog.getByLabel(/retapez/).fill("Asso");
  await confirm.click();
  await expect(page.locator("[data-workspace]")).toHaveCount(2);
  await expect(page.locator('[data-workspace="Asso"]')).toHaveCount(0);

  // Deleting the workspace last used sends back to `/`, which opens another one.
  await page.getByRole("button", { name: "Modifier Archives" }).click();
  await page.getByRole("button", { name: "Supprimer", exact: true }).click();
  await page.getByRole("dialog").getByLabel(/retapez/).fill("Archives");
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(page).toHaveURL(defaultUrl);
  await page.goto("/workspaces");
  // The last workspace cannot be deleted: the interface and the API both refuse.
  await expect(page.locator("[data-workspace]")).toHaveCount(1);
  await page.getByRole("button", { name: /Modifier/ }).click();
  await expect(page.getByRole("button", { name: "Supprimer", exact: true })).toBeDisabled();
  await expect(page.getByText("Le dernier portefeuille ne peut pas être supprimé")).toBeVisible();
  const id = (await page.locator("[data-workspace] a").first().getAttribute("href"))!.split("/").pop();
  const refused = await page.request.delete(`/api/workspaces/${id}`, { data: { name: "Default" } });
  expect(refused.status()).toBe(409);
});
