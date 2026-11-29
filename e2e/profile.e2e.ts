import { expect, test } from "@playwright/test";

// Runs after auth.e2e.ts, which created the account.
const email = "ada@example.com";
const name = "Ada Lovelace";
const oldPassword = "correct horse battery";
const newPassword = "a much better password";

test("language choice and password change", async ({ page }) => {
  // Close to the default 30 s: sign-in attempts are rate limited and the run is slow under load.
  test.setTimeout(90_000);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `Hello ${name}` })).toBeVisible();

  // The language changes at once, without a reload.
  await page.getByText(name, { exact: true }).click();
  await page.getByRole("button", { name: "Français" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();

  // The menu closes when the page re-renders; open it again.
  await page.getByText(name, { exact: true }).click();

  // It survives signing out and in again (the sign-in page itself follows the browser, which asks for English).
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();

  // Change the password: a wrong current one is refused.
  await page.getByText(name, { exact: true }).click();
  await page.getByRole("link", { name: "Profil" }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await page.getByLabel("Mot de passe actuel").fill("not the password");
  await page.getByLabel("Nouveau mot de passe").fill(newPassword);
  await page.getByRole("button", { name: "Changer le mot de passe" }).click();
  await expect(page.getByRole("alert")).toContainText("incorrect");

  await page.getByLabel("Mot de passe actuel").fill(oldPassword);
  await page.getByRole("button", { name: "Changer le mot de passe" }).click();
  await expect(page.getByRole("status")).toContainText("Mot de passe modifié");

  // Only the new password works now.
  await page.getByText(name, { exact: true }).click();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(oldPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();
});
