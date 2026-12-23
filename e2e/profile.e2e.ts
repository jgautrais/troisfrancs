import { expect, test, type Page } from "@playwright/test";

// Runs after auth.e2e.ts, which created the account.
const email = "ada@example.com";
const name = "Ada Lovelace";
const oldPassword = "correct horse battery";
const newPassword = "a much better password";

// Each test stays short: on a loaded machine every page load and sign-in is slow, and one long
// story went over the default 30 s (the time is spread over the steps, no single one is slow).
async function signIn(page: Page, password: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("the language choice is applied at once and survives signing in again", async ({ page }) => {
  await page.goto("/login");
  await signIn(page, oldPassword);
  await expect(page.getByRole("heading", { name: `Hello ${name}` })).toBeVisible();

  // The language changes at once, without a reload.
  await page.getByText(name, { exact: true }).click();
  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "Français" }).click();
  await expect(page.getByRole("heading", { name: "Paramètres" })).toBeVisible();
  await page.getByRole("link", { name: "Accueil" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();

  await page.getByText(name, { exact: true }).click();

  // It survives signing out and in again (the sign-in page itself follows the browser, which asks for English).
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, oldPassword);
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();
});

test("the Settings page keeps a preference after a reload, goes back when saving fails, and changes the language", async ({ page }) => {
  await page.goto("/login");
  await signIn(page, oldPassword);
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();

  // Reached from the user menu.
  await page.getByText(name, { exact: true }).click();
  await page.getByRole("link", { name: "Paramètres" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const transfers = page.getByRole("switch", { name: /Compter les virements/ });
  const addButton = page.getByRole("switch", { name: /Bouton d'ajout flottant/ });
  await expect(transfers).not.toBeChecked();
  await expect(addButton).toBeChecked();

  // Saved at once, with a toast, and still there after a reload.
  await page.getByTestId("pref-transfersInNet").click();
  await expect(page.locator(".toast")).toContainText("Préférence enregistrée");
  await expect(transfers).toBeChecked();
  await page.reload();
  await expect(page.getByRole("switch", { name: /Compter les virements/ })).toBeChecked();

  // A refused save puts the switch back.
  await page.route("**/api/me/preferences", (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
  await page.getByTestId("pref-addButton").click();
  await expect(page.locator(".toast")).toContainText("Enregistrement impossible");
  await expect(page.getByRole("switch", { name: /Bouton d'ajout flottant/ })).toBeChecked();
  await page.unroute("**/api/me/preferences");

  // The language changes on the page itself, and the switches keep what was saved.
  await page.getByRole("group", { name: "Langue" }).getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Count transfers/ })).toBeChecked();
  await page.getByTestId("pref-transfersInNet").click();
  await expect(page.locator(".toast")).toContainText("Preference saved");
  await page.getByRole("group", { name: "Language" }).getByRole("button", { name: "Français" }).click();
  await expect(page.getByRole("heading", { name: "Paramètres" })).toBeVisible();
  await expect(page.getByRole("switch", { name: /Compter les virements/ })).not.toBeChecked();
});

// Last: it changes the password of the account the other tests sign in with.
test("the password change refuses a wrong current password, then only the new one signs in", async ({ page }) => {
  await page.goto("/login");
  await signIn(page, oldPassword);
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();

  await page.getByText(name, { exact: true }).click();
  await page.getByRole("link", { name: "Paramètres" }).click();
  await page.getByRole("link", { name: "Sécurité" }).click();
  await expect(page).toHaveURL(/\/settings\/security$/);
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
  await signIn(page, oldPassword);
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password").fill(newPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: `Bonjour ${name}` })).toBeVisible();
});
