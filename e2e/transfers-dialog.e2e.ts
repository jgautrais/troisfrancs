import { expect, test, type Browser, type Page } from "@playwright/test";

// The transfer mode of the transaction dialog: the switch on creation only, the source of an account page, the targets
// of the same currency, the balances of both accounts, the edit and the delete of a transfer. Runs after auth.e2e.ts
// (files run in name order), which creates the administrator of `web-open`. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Each user comes from its own client address (Better Auth limits sign-ups per address); the range differs from the others.
let nextClient = 150;

async function signUp(browser: Browser, name: string, email: string, viewport = { width: 1280, height: 720 }) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  return { context, page, workspaceId: page.url().split("/").pop()! };
}

async function addAccount(page: Page, workspaceId: string, name: string, openingBalance: number, currency = "EUR") {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name, currency, openingBalance }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
}

const balance = (page: Page, name: string) => page.locator(`[data-account="${name}"]`);

async function chooseAccount(dialog: ReturnType<Page["getByRole"]>, label: string, name: RegExp) {
  await dialog.getByRole("combobox", { name: label }).click();
  await dialog.getByRole("option", { name }).click();
}

test("a transfer is created from the Operations page and from an account page, edited and deleted", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Tara Transfer", "tara-transfer@example.com");
  try {
    await addAccount(page, workspaceId, "Main", 100000);
    await addAccount(page, workspaceId, "Savings", 50000);
    await addAccount(page, workspaceId, "Reserve", 20000);
    await addAccount(page, workspaceId, "Dollars", 10000, "USD");
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");

    // From the Operations page: the switch is offered, no source is preset, the targets follow the source.
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = page.locator("dialog.sheet");
    // Transaction mode: the amount is signed (toggle and sign label).
    await expect(dialog.getByRole("button", { name: "Negative amount" })).toBeVisible();
    await expect(dialog.locator(".amount-tag")).toBeVisible();
    await dialog.locator(".mode-option", { hasText: "Transfer" }).click();
    await expect(page.getByRole("dialog", { name: "New transfer" })).toBeVisible();
    // Transfer mode: always above zero and neutral: no toggle, no sign label, ink colour.
    await expect(dialog.getByRole("button", { name: "Negative amount" })).toHaveCount(0);
    await expect(dialog.locator(".amount-sign, .amount-tag")).toHaveCount(0);
    await expect(dialog.getByRole("radio", { name: "Transfer" })).toBeChecked();
    await expect(dialog.getByText("Payee")).toHaveCount(0);
    await expect(dialog.getByText("Category")).toHaveCount(0);
    await expect(dialog.locator("#transfer-source").locator("xpath=..").locator(".apick-value")).toHaveCount(0);
    // An empty form is refused on its amount and its accounts.
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Enter an amount." })).toBeVisible();
    await expect(dialog.locator("#operation-amount")).toBeFocused();

    await dialog.locator("#operation-amount").pressSequentially("25000");
    await expect(dialog.locator(".amount-box")).toHaveAttribute("data-tone", "neutral");
    await chooseAccount(dialog, "From account", /Main/);
    await dialog.getByRole("combobox", { name: "To account" }).click();
    // Same currency as the source, and not the source itself.
    await expect(dialog.getByRole("option")).toHaveCount(2);
    await expect(dialog.getByRole("option", { name: /Dollars/ })).toHaveCount(0);
    await expect(dialog.getByRole("option", { name: /Main/ })).toHaveCount(0);
    await dialog.getByRole("option", { name: /Savings/ }).click();
    // Changing the source to the target clears the target; another currency leaves no target at all.
    await chooseAccount(dialog, "From account", /Savings/);
    await expect(dialog.locator("#transfer-target").locator("xpath=..").locator(".apick-value")).toHaveCount(0);
    await chooseAccount(dialog, "From account", /Dollars/);
    await expect(dialog.getByTestId("transfer-no-target")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
    await chooseAccount(dialog, "From account", /Main/);
    await expect(dialog.getByTestId("transfer-no-target")).toHaveCount(0);
    // The target was cleared by the source changes: it is asked for.
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Choose the account to transfer to." })).toBeVisible();
    await chooseAccount(dialog, "To account", /Savings/);
    await dialog.getByLabel("Description").fill("Monthly saving");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Transfer saved." })).toBeVisible();

    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    await expect(balance(page, "Main")).toContainText("€750.00");
    await expect(balance(page, "Savings")).toContainText("€750.00");
    await expect(balance(page, "Reserve")).toContainText("€200.00");

    // From an account page: the source is the account of the page.
    await balance(page, "Savings").getByRole("link").first().click();
    await expect(page.getByRole("heading", { name: "Savings" })).toBeVisible();
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const sheet = page.locator("dialog.sheet");
    await sheet.locator(".mode-option", { hasText: "Transfer" }).click();
    await expect(sheet.locator(".apick-value").first()).toContainText("Savings");
    await sheet.locator("#operation-amount").pressSequentially("5000");
    await chooseAccount(sheet, "To account", /Reserve/);
    await sheet.getByRole("button", { name: "Add", exact: true }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator('[data-op="x"], [data-op]').first()).toBeVisible();

    // A side of a transfer opens the whole transfer: no switch, its values, then the target changes.
    await page.locator("[data-op]").filter({ hasText: "Monthly saving" }).getByRole("button", { name: "Monthly saving" }).click();
    const edit = page.getByRole("dialog", { name: "Edit the transfer" });
    await expect(edit.getByRole("radio")).toHaveCount(0);
    await expect(edit.getByLabel("Description")).toHaveValue("Monthly saving");
    await expect(edit.locator("#operation-amount")).toHaveValue(/250\.00/);
    await expect(edit.locator(".apick-value").first()).toContainText("Main");
    await chooseAccount(edit, "To account", /Reserve/);
    await edit.getByRole("button", { name: "Save" }).click();
    await expect(edit).toBeHidden();

    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    await expect(balance(page, "Main")).toContainText("€750.00");
    await expect(balance(page, "Savings")).toContainText("€450.00");
    await expect(balance(page, "Reserve")).toContainText("€500.00");

    // Delete: both sides go and the balances come back.
    const rows = (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50`)).json()).operations as { description: string | null; transfer: { id: string } | null }[];
    expect(rows.filter((r) => r.transfer).length).toBe(2); // one merged row per transfer
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.locator("[data-op]").filter({ hasText: "Monthly saving" }).first().getByRole("button", { name: "Monthly saving" }).click();
    const del = page.getByRole("dialog", { name: "Edit the transfer" });
    await del.getByRole("button", { name: "Delete" }).click();
    await expect(del).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Transfer deleted." })).toBeVisible();
    await expect(page.locator("[data-op]").filter({ hasText: "Monthly saving" })).toHaveCount(0);
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    await expect(balance(page, "Main")).toContainText("€1,000.00");
    await expect(balance(page, "Reserve")).toContainText("€250.00");
  } finally {
    await context.close();
  }
});

test("the transfer mode shows an API refusal in words, and fits a 390 px screen", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Milo Narrow", "milo-narrow@example.com", { width: 390, height: 844 });
  try {
    await addAccount(page, workspaceId, "Main", 100000);
    await addAccount(page, workspaceId, "Savings", 50000);
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = page.locator("dialog.sheet");
    await dialog.locator(".mode-option", { hasText: "Transfer" }).click();
    // The switch cells are at least 44 px high, and the sheet does not scroll sideways.
    for (const label of ["Transaction", "Transfer"]) {
      const box = await dialog.locator(".mode-option", { hasText: label }).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    for (const b of await dialog.getByRole("button").evaluateAll((bs) => bs.map((b) => b.getBoundingClientRect()))) {
      expect(b.x >= 0 && b.x + b.width <= 390).toBe(true);
    }
    // The switch answers to the keyboard: arrows move the choice.
    await dialog.getByRole("radio", { name: "Transfer" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(dialog.getByRole("radio", { name: "Transaction" })).toBeChecked();
    await page.keyboard.press("ArrowRight");
    await expect(dialog.getByRole("radio", { name: "Transfer" })).toBeChecked();

    // The server refuses the second account once it has been deleted under the form: the message is in words.
    await dialog.locator("#operation-amount").pressSequentially("1000");
    await chooseAccount(dialog, "From account", /Main/);
    await chooseAccount(dialog, "To account", /Savings/);
    const accounts = (await (await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=2026-01-01`)).json()).accounts as { id: string; name: string }[];
    const gone = accounts.find((a) => a.name === "Savings")!;
    expect((await page.request.delete(`/api/workspaces/${workspaceId}/accounts/${gone.id}`, { data: { name: "Savings" }, headers: fromApp(page) })).status()).toBeLessThan(300);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: /no longer exists|Something went wrong/i })).toBeVisible();
    await expect(dialog).toBeVisible();
  } finally {
    await context.close();
  }
});
