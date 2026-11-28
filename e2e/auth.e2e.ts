import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const logFile = process.env.APP_LOG ?? "/logs/app.log";
const admin = { name: "Ada Lovelace", email: "ada@example.com", password: "correct horse battery" };

function setupToken() {
  const match = readFileSync(logFile, "utf8").match(/Open \S+\/setup and enter: (\S+)/);
  if (!match) throw new Error(`No setup token in ${logFile}`);
  return match[1];
}

test("setup, sign in, home, sign out", async ({ page }) => {
  // An empty instance sends every page to the setup form.
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Create the administrator account" })).toBeVisible();

  // A wrong code is refused, the code from the logs is accepted.
  await page.getByLabel("Display name").fill(admin.name);
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password").fill(admin.password);
  await page.getByLabel("Setup code").fill("WRONGCODE123");
  await page.getByRole("button", { name: "Create the account" }).click();
  await expect(page.getByRole("alert")).toContainText("not valid");

  await page.getByLabel("Setup code").fill(setupToken());
  await page.getByRole("button", { name: "Create the account" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Sign in and land on the home page.
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password").fill(admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { name: `Hello ${admin.name}` })).toBeVisible();

  // Sign out: back to the sign-in page, and the home page is protected again.
  await page.getByText(admin.name, { exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);

  // The setup page is closed now that an account exists.
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login$/);
});
