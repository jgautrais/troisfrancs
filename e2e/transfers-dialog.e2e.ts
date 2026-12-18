import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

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

const dayFrom = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

test("a transfer is repeated, its occurrences carry the icon, and 'this occurrence and the following' cuts the recurrence", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rex Repeat", "rex-repeat-transfer@example.com");
  try {
    await addAccount(page, workspaceId, "Main", 100000);
    await addAccount(page, workspaceId, "Savings", 50000);
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = page.locator("dialog.sheet");
    await dialog.locator(".mode-option", { hasText: "Transfer" }).click();
    await dialog.locator("#operation-amount").pressSequentially("5000");
    await dialog.getByLabel("Description").fill("Monthly saving");
    await chooseAccount(dialog, "From account", /Main/);
    await chooseAccount(dialog, "To account", /Savings/);
    await dialog.getByLabel("Date", { exact: true }).fill(dayFrom(2));
    await dialog.getByRole("switch", { name: "Repeat" }).check({ force: true });
    await pick(dialog.locator("#recur-unit"), "week");
    await pick(dialog.locator("#recur-end-kind"), "count");
    await dialog.getByLabel("Number of occurrences").fill("4");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Recurrence created: 4 occurrences.");

    // One merged row per occurrence, each with the icon.
    const rows = page.locator('[role="row"][data-op]').filter({ hasText: "Monthly saving" });
    await expect(rows).toHaveCount(4);
    await expect(rows.getByTestId("recur-icon")).toHaveCount(4);
    const schedules = async () => (await (await page.request.get(`/api/workspaces/${workspaceId}/schedules`)).json()) as { amount: number; targetAccountId: string | null; endDate: string | null }[];
    expect(await schedules()).toHaveLength(1);
    expect((await schedules())[0]).toMatchObject({ amount: 5000, targetAccountId: expect.any(String) });

    // Edit the second occurrence "and the following": a new recurrence starts there.
    await rows.nth(2).getByRole("button", { name: /Monthly saving/ }).click();
    await expect(dialog.getByRole("heading", { name: "Edit the transfer" })).toBeVisible();
    await expect(dialog.getByTestId("repeat-part-of")).toContainText("This transfer is part of a recurrence");
    await expect(dialog.getByTestId("repeat-part-sentence")).toContainText("4 upcoming");
    const amount = dialog.locator("#operation-amount");
    await amount.click();
    for (let i = 0; i < 8; i++) await amount.press("Backspace");
    await amount.pressSequentially("8000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const step = dialog.getByTestId("scope-step");
    await expect(dialog.getByRole("heading", { name: "Apply the changes to" })).toBeVisible();
    await step.getByRole("radio", { name: /This occurrence and the following/ }).check({ force: true });
    await expect(dialog.getByTestId("scope-statement")).toHaveText("3 occurrences will be changed");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Recurrence changed: 3 upcoming occurrences updated.");
    await expect.poll(async () => (await schedules()).map((s) => s.amount).sort()).toEqual([5000, 8000]);
    await expect(rows).toHaveCount(4);

    // The Recurrences page lists both rules with their two accounts, and edits a rule of transfers.
    await page.goto(`/w/${workspaceId}/recurrences`);
    const rule = page.locator("tr[data-rule]").filter({ hasText: "Monthly saving" });
    await expect(rule).toHaveCount(2);
    await expect(rule.first().locator(".c-account")).toContainText("Main");
    await expect(rule.first().locator(".c-account")).toContainText("Savings");
    await expect(rule.first()).toContainText("Transfer");
    await rule.first().getByRole("button", { name: /Edit/ }).click();
    await expect(dialog.getByTestId("rule-scope-note")).toBeVisible();
    await expect(dialog.getByRole("combobox", { name: "To account" })).toBeVisible();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");

    // Delete one occurrence alone, and bring it back with Undo.
    await rows.nth(3).getByRole("button", { name: /Monthly saving/ }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Delete an occurrence" })).toBeVisible();
    await dialog.getByRole("button", { name: "Delete 1 occurrence" }).click();
    await expect(dialog).toBeHidden();
    await expect(rows).toHaveCount(3);
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    await expect(rows).toHaveCount(4);
  } finally {
    await context.close();
  }
});
