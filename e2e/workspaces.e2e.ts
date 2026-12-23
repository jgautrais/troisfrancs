import { expect, test } from "@playwright/test";

// Runs after profile.e2e.ts: the account exists, its password changed and its language is French.
const email = "ada@example.com";
const password = "a much better password";

// Requests that change data must carry the Origin of the app, as a browser sends it from the page itself.
const fromApp = (page: import("@playwright/test").Page) => ({ origin: new URL(page.url()).origin });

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

  // The former address leads to the section.
  await page.goto("/workspaces");
  await expect(page).toHaveURL(/\/settings\/workspaces$/);
  await expect(page.getByRole("heading", { name: "Portefeuilles", level: 2 })).toBeVisible();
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
  await page.goto("/settings/workspaces");
  await page.getByLabel("Nom").fill("association");
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page.getByRole("alert")).toContainText("déjà un portefeuille");
  await page.getByLabel("Nom").fill("Archives");
  await page.locator("label", { hasText: "Prune" }).click();
  await page.getByRole("button", { name: "Créer le portefeuille" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  // Let the page save this workspace as the last used one before leaving it.
  await page.waitForLoadState("networkidle");

  // Switch with the header selector: the address and the name shown change.
  const archivesUrl = page.url();
  const selector = page.locator("summary", { hasText: "Portefeuille" }).first();
  await expect(selector).toContainText("Archives");
  await selector.click();
  await page.getByRole("list", { name: "Portefeuilles" }).getByRole("link", { name: "Personnel" }).click();
  await expect(page).toHaveURL(defaultUrl);
  await expect(selector).toContainText("Personnel");
  await page.waitForLoadState("networkidle");
  await selector.click();
  await page.getByRole("list", { name: "Portefeuilles" }).getByRole("link", { name: "Archives" }).click();
  await expect(page).toHaveURL(archivesUrl);
  await expect(selector).toContainText("Archives");
  await page.waitForLoadState("networkidle");

  // Rename: the list and the header selector follow without a reload.
  await page.goto("/settings/workspaces");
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

  // A refused colour change puts the previous choice back.
  const refuse = (route: import("@playwright/test").Route) => route.fulfill({ status: 400, json: { error: "invalid_color" } });
  await page.route("**/api/workspaces/*", (route) => (route.request().method() === "PATCH" ? refuse(route) : route.continue()));
  await page.getByRole("region", { name: "Vos portefeuilles" }).getByText("Sarcelle", { exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("region", { name: "Vos portefeuilles" }).getByRole("radio", { name: "Ocre" })).toBeChecked();
  await page.unroute("**/api/workspaces/*");

  // Delete: the exact name is required.
  await page.getByRole("button", { name: "Supprimer", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("définitive");
  const confirm = dialog.getByRole("button", { name: "Supprimer définitivement" });
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(/retapez/).fill("Ass");
  await expect(confirm).toBeDisabled();
  await shoot(page, "delete", false);
  await dialog.getByLabel(/retapez/).fill("asso");
  await confirm.click();
  await expect(page.locator("[data-workspace]")).toHaveCount(2);
  await expect(page.locator('[data-workspace="Asso"]')).toHaveCount(0);

  // Deleting the workspace last used sends back to `/`, which opens another one.
  await page.getByRole("button", { name: "Modifier Archives" }).click();
  await page.getByRole("button", { name: "Supprimer", exact: true }).click();
  await page.getByRole("dialog").getByLabel(/retapez/).fill("Archives");
  await page.getByRole("dialog").getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(page).toHaveURL(defaultUrl);
  await page.goto("/settings/workspaces");
  // The last workspace cannot be deleted: the interface and the API both refuse.
  await expect(page.locator("[data-workspace]")).toHaveCount(1);
  await page.getByRole("button", { name: /Modifier/ }).click();
  await expect(page.getByRole("button", { name: "Supprimer", exact: true })).toBeDisabled();
  await expect(page.getByText("Le dernier portefeuille ne peut pas être supprimé")).toBeVisible();
  const id = (await page.locator("[data-workspace] a").first().getAttribute("href"))!.split("/").pop();
  const refused = await page.request.delete(`/api/workspaces/${id}`, { data: { name: "Default" }, headers: fromApp(page) });
  expect(refused.status()).toBe(409);
});

// Sign-up is open on this instance: two ordinary users, each in their own browser context.
test("a user cannot see or open the workspaces of another", async ({ browser }) => {
  const base = "http://web-open:3000";
  const secrets = ["Secret ledger", "Private savings"];

  // Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own (trusted proxy).
  let nextClient = 100;
  async function signUp(name: string, email: string) {
    const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
    const page = await context.newPage();
    await page.goto("/signup");
    await page.getByLabel("Display name").fill(name);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
    await page.waitForLoadState("networkidle");
    return { context, page };
  }

  const a = await signUp("Alice Owner", "alice@example.com");
  const ids: string[] = [];
  for (const name of secrets) {
    const res = await a.page.request.post("/api/workspaces", { data: { name }, headers: fromApp(a.page) });
    expect(res.status()).toBe(201);
    const created = await res.json();
    ids.push(created.id ?? created.workspace?.id);
  }
  expect(ids.every(Boolean)).toBe(true);
  await a.page.goto(`/w/${ids[0]}`);
  await a.page.getByText("Workspace", { exact: true }).first().click();
  await expect(a.page.getByRole("list", { name: "Workspaces" })).toContainText(secrets[0]);

  const b = await signUp("Bob Other", "bob@example.com");
  // Another user's address: the same "not found" page as an address that does not exist.
  for (const id of [ids[0], "ZZZZZZZZZZZZ"]) {
    await b.page.goto(`/w/${id}`);
    await expect(b.page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
    const html = await b.page.content();
    for (const name of secrets) expect(html).not.toContain(name);
  }
  // Nothing of A in B's selector, nor in the list the API gives B.
  await b.page.goto("/settings/workspaces");
  await b.page.getByText("Workspace", { exact: true }).first().click();
  const menu = await b.page.getByRole("list", { name: "Workspaces" }).innerText();
  const html = await b.page.content();
  for (const name of secrets) {
    expect(menu).not.toContain(name);
    expect(html).not.toContain(name);
  }
  const body = await (await b.page.request.get("/api/workspaces")).text();
  for (const name of secrets) expect(body).not.toContain(name);
  // The API treats A's workspace as absent, for reading, renaming and deleting.
  expect((await b.page.request.get(`/api/workspaces/${ids[0]}`)).status()).toBe(404);
  expect((await b.page.request.patch(`/api/workspaces/${ids[0]}`, { data: { name: "Mine now" }, headers: fromApp(b.page) })).status()).toBe(404);
  expect((await b.page.request.delete(`/api/workspaces/${ids[0]}`, { data: { name: secrets[0] }, headers: fromApp(b.page) })).status()).toBe(404);

  // A still has its workspace, untouched.
  const still = await a.page.request.get(`/api/workspaces/${ids[0]}`);
  expect(still.status()).toBe(200);
  expect(await still.text()).toContain(secrets[0]);
  await a.context.close();
  await b.context.close();
});
