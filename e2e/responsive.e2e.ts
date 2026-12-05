import { expect, test, type Browser, type Locator } from "@playwright/test";

// Layout on a phone (390 px wide): the page never scrolls sideways, even with a long user name and the four cells of
// the header. Runs after auth.e2e.ts (sign-up is open on `web-open`); keep it short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

test("on a 390 px screen the header and the main pages do not overflow sideways", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(60_000 * slow);
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.200" },
  });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Hortense Montgolfier-Delacroix");
  await page.getByLabel("Email").fill("hortense@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const home = page.url();

  await page.getByRole("button", { name: /^(Create an account|Add an account)$/ }).click();
  const dialog = page.getByRole("dialog", { name: "New account" });
  await dialog.getByLabel("Name").fill("Main");
  await dialog.getByRole("button", { name: "Create the account" }).click();
  await expect(page.locator('[data-account="Main"]')).toBeVisible();

  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  // What sticks out, for the failure message.
  const culprits = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth && !e.closest("details:not([open]) > :not(summary)"))
        .slice(0, 6)
        .map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").slice(0, 40)} ${Math.round(e.getBoundingClientRect().right)}`)
        .join(" | "),
    );
  const expectFits = async (where: string) => {
    await page.waitForLoadState("networkidle");
    expect(await overflow(), `${where}: ${await culprits()}`).toBeLessThanOrEqual(0);
    // Every cell of the header stays inside the screen.
    const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll("header > a, header nav > a, header nav summary")].map((e) => e.getBoundingClientRect().right)));
    expect(right, `${where}: header`).toBeLessThanOrEqual(390);
  };

  await expectFits("home");
  // No "Categories" cell in the header on a phone (it would wrap onto an extra line): the workspace menu holds the link.
  await expect(page.locator("header nav > a", { hasText: "Categories" })).toBeHidden();
  const headerHeight = (await page.locator("header").boundingBox())!.height;
  await page.locator("header nav details summary").first().click();
  await expect(page.getByRole("link", { name: /^Categories/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const wide = await page.context().newPage();
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.goto(home);
  await expect(wide.locator("header nav > a", { hasText: "Categories" })).toBeVisible();
  expect((await wide.locator("header").boundingBox())!.height, "desktop header is a single row").toBeLessThan(headerHeight);
  await wide.close();
  // One line on a phone, even with a long workspace name: the label sits above the name, which is cut with an ellipsis.
  const renamed = await page.request.patch(`/api/workspaces/${home.split("/").pop()}`, {
    data: { name: "Famille Montgolfier-Delacroix (joint)" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(renamed.status()).toBe(200);
  const stacked = async (where: string) => {
    await page.waitForLoadState("networkidle");
    const tops = await page.evaluate(() => [...document.querySelectorAll("header nav > a, header nav summary")].filter((e) => (e as HTMLElement).offsetParent).map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size, `${where}: header cells share one line ${tops}`).toBe(1);
    const label = (await page.locator("header nav details summary .label").first().boundingBox())!;
    const name = (await page.locator("header nav details summary [data-ws-name]").first().boundingBox())!;
    expect(name.y, `${where}: name under label`).toBeGreaterThanOrEqual(label.y + label.height - 1);
    await expectFits(where);
  };
  // With a modal dialog open: the page does not scroll sideways and no button of the dialog sticks out of the screen sideways (a tall dialog scrolls inside itself).
  const expectDialogFits = async (where: string, dialog: Locator) => {
    await expectFits(where);
    const boxes = await dialog.getByRole("button").evaluateAll((buttons) =>
      buttons.map((b) => {
        const { x, y, width, height } = b.getBoundingClientRect();
        return { name: (b.textContent ?? "").trim(), x, y, width, height };
      }),
    );
    expect(boxes.length, `${where}: buttons found`).toBeGreaterThan(0);
    for (const b of boxes) {
      expect(b.x >= 0 && b.x + b.width <= 390, `${where}: button "${b.name}" ${JSON.stringify(b)}`).toBe(true);
    }
  };
  await page.reload();
  await expect(page.getByText("Hello")).toBeVisible();
  await stacked("home, long workspace name");
  await page.getByRole("button", { name: /^(Create an account|Add an account)$/ }).click();
  await expectDialogFits("account dialog", page.getByRole("dialog", { name: "New account" }));
  await page.keyboard.press("Escape");
  await page.locator('[data-account="Main"] a').click();
  await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
  await expectFits("account");
  await page.goto(`${new URL(home).pathname}/categories`);
  await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();
  await expectFits("categories");
  const voyages = await page.request.post(`/api/workspaces/${home.split("/").pop()}/categories`, {
    data: { name: "Voyages" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(voyages.status()).toBe(201);
  await page.reload();
  await page.getByRole("button", { name: /^Voyages/ }).click();
  await page.getByRole("button", { name: "Delete “Voyages”" }).click();
  await expectDialogFits("category delete dialog", page.locator("dialog.confirm"));
  await page.keyboard.press("Escape");

  // The edit dialog in French (the longest labels): its three buttons stay inside the sheet, none is cut off.
  const accounts = (await (await page.request.get(`/api/workspaces/${home.split("/").pop()}/accounts?today=2026-01-01`)).json()).accounts as { id: string }[];
  const created = await page.request.post(`/api/workspaces/${home.split("/").pop()}/operations`, {
    data: { accountId: accounts[0].id, amount: -1250, date: "2026-01-01", description: "Edit me", cleared: false },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(created.status()).toBe(201);
  const french = await browser.newContext({ baseURL: base, locale: "fr", viewport: { width: 390, height: 844 }, storageState: await context.storageState() });
  const fr = await french.newPage();
  await fr.goto(`${new URL(home).pathname}/accounts/${accounts[0].id}`);
  await fr.locator("[data-op]").filter({ hasText: "Edit me" }).click();
  const sheet = fr.getByRole("dialog", { name: "Modifier la transaction" });
  await expect(sheet).toBeVisible();
  for (const name of ["Supprimer", "Annuler", "Enregistrer"]) {
    const box = await sheet.getByRole("button", { name, exact: true }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, `button ${name}: ${JSON.stringify(box)}`).toBe(true);
  }
  expect(await fr.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "edit dialog: sideways overflow").toBeLessThanOrEqual(0);
  await french.close();
  await context.close();
});
