import { expect, test, type Browser, type Page } from "@playwright/test";
import { sideMenu } from "./navigation";

// The one add button of the application: the `n` key on every page, the Account preselected by the page, and the page
// reading its data again without reloading. Runs after auth.e2e.ts (files run in name order), which creates the
// administrator of `web-open`; sign-up is open there. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 90;

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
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

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status(), path).toBe(201);
  return (await res.json()) as { id: string };
}

/** Accounts created in an order that is not that of their names; Alpha is the first as listed. */
async function seed(page: Page, workspaceId: string) {
  const api = `/api/workspaces/${workspaceId}`;
  const account = (name: string, currency = "EUR") => post(page, `${api}/accounts`, { name, currency, openingBalance: 100000 });
  const zeta = await account("Zeta");
  const alpha = await account("Alpha");
  const voyage = await account("Voyage", "USD");
  const food = await post(page, `${api}/categories`, { name: "Food" });
  return { api, zeta, alpha, voyage, food };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const sheet = (page: Page) => page.locator("dialog.sheet");

/** Goes to a page and leaves a mark on the document, which a reload would lose. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => void ((window as unknown as { __kept: boolean }).__kept = true));
}
const kept = async (page: Page) => expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);

async function open(page: Page) {
  // The dialog just closed leaves the document a moment later; the key is ignored until then.
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(sheet(page)).toBeVisible();
}

/** Fills the open dialog with an expense of 10.00 and saves it. */
async function save(page: Page, description: string) {
  await sheet(page).locator("#operation-amount").pressSequentially("1000");
  await sheet(page).locator("#operation-description").fill(description);
  await sheet(page).getByRole("button", { name: "Add", exact: true }).click();
  await expect(sheet(page)).toBeHidden();
}

test("n opens one dialog on every page, on the account the page points to", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Gil Global", "gil-global@example.com");
  try {
    const { zeta, voyage } = await seed(page, workspaceId);
    const home = `/w/${workspaceId}`;
    const pages: [string, string][] = [
      [home, "Alpha"],
      [`${home}/accounts/${zeta.id}`, "Zeta"],
      [`${home}/operations`, "Alpha"],
      [`${home}/operations?currency=USD`, "Voyage"],
      [`${home}/operations?account=${voyage.id}`, "Voyage"],
      [`${home}/accounts`, "Alpha"],
      [`${home}/categories`, "Alpha"],
      [`${home}/payees`, "Alpha"],
      [`${home}/recurrences`, "Alpha"],
      [`${home}/budgets`, "Alpha"],
      ["/settings", "Alpha"],
      ["/settings/security", "Alpha"],
    ];
    for (const [path, account] of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      // Twice in a row: one dialog.
      await page.keyboard.press("n");
      await page.keyboard.press("n");
      await expect(sheet(page).locator(".apick-value"), path).toContainText(account);
      await expect(sheet(page)).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(sheet(page)).toHaveCount(0);
    }

    // The source of a transfer is the account of the page, and only there.
    await page.goto(`${home}/accounts/${zeta.id}`);
    await page.waitForLoadState("networkidle");
    await open(page);
    await sheet(page).locator(".mode-option", { hasText: "Transfer" }).click();
    await expect(sheet(page).locator(".apick-value").first()).toContainText("Zeta");
    await page.keyboard.press("Escape");
    await page.goto(home);
    await page.waitForLoadState("networkidle");
    await open(page);
    await sheet(page).locator(".mode-option", { hasText: "Transfer" }).click();
    await expect(sheet(page).locator("#transfer-source").locator("xpath=..").locator(".apick-value")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);

    // Not with a modifier, not from a field, not on a workspace that is not there.
    await page.keyboard.press("Control+n");
    await page.goto(`${home}/categories`);
    await page.waitForLoadState("networkidle");
    await page.getByLabel("New category", { exact: true }).press("n");
    await expect(sheet(page)).toHaveCount(0);
    await page.goto("/w/zzzzzzzzzzzz");
    await expect(page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
    await page.keyboard.press("n");
    await expect(sheet(page)).toHaveCount(0);

    // The focus goes back to the button, and a failure to read the accounts is said.
    await page.goto(home);
    await page.waitForLoadState("networkidle");
    const add = page.getByRole("button", { name: "Add", exact: true });
    await add.click();
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(add).toBeFocused();
    await page.route(/\/accounts\?/, (route) => route.abort());
    await expect(sheet(page)).toHaveCount(0);
    await add.click();
    await expect(page.locator(".toast")).toContainText("Accounts could not be loaded.");
    await expect(sheet(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("the home, account and Operations pages show what was added, as they were and without reloading", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Hal Here", "hal-here@example.com");
  try {
    const { api, alpha, food } = await seed(page, workspaceId);
    await post(page, `${api}/budgets`, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, today: today() });
    const home = `/w/${workspaceId}`;

    await visit(page, home);
    await open(page);
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Food");
    await page.keyboard.press("Enter");
    await save(page, "From home");
    await expect(page.locator(".toast")).toHaveCount(1);
    await expect(page.locator(".toast")).toContainText("Transaction saved.");
    await expect(page.locator('[data-account="Alpha"]')).toContainText("€990.00");
    await expect(page.locator('[data-section="todo"]')).toContainText("From home");
    await expect(page.locator("[data-budget]").first()).toContainText("€10");
    await kept(page);

    await visit(page, `${home}/accounts/${alpha.id}`);
    await open(page);
    await save(page, "From the account");
    await expect(page.locator('[data-balance="balance"]')).toContainText("€980.00");
    await expect(page.locator("[data-op]", { hasText: "From the account" })).toHaveAttribute("data-flash", "");
    await kept(page);

    // Page 2 of a filtered list sorted oldest first: the new row lands there, the address does not move.
    for (let i = 0; i < 80; i++) await post(page, `${api}/operations`, { accountId: alpha.id, amount: -100, date: "2026-01-01", description: `Old ${i}` });
    const filtered = `${home}/operations?page=2&sort=date&dir=asc&account=${alpha.id}`;
    await visit(page, filtered);
    await page.evaluate(() => window.scrollTo(0, 300));
    const rows = await page.locator("[data-op]").count();
    await open(page);
    await save(page, "From the list");
    await expect(page.locator("[data-op]", { hasText: "From the list" })).toBeVisible();
    await expect(page.locator("[data-op]")).toHaveCount(rows + 1);
    expect(page.url()).toContain(filtered);
    expect(await page.evaluate(() => window.scrollY)).toBe(300);
    await kept(page);
  } finally {
    await context.close();
  }
});

test("the management pages show what was added, or created from the selectors", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Ida Index", "ida-index@example.com");
  try {
    const { zeta } = await seed(page, workspaceId);
    const home = `/w/${workspaceId}`;
    const menu = sideMenu(page);

    // Accounts: the selected account stays, its balance moves and its currency locks.
    await visit(page, `${home}/accounts?a=${zeta.id}`);
    await expect(page.getByTestId("account-currency-locked")).toHaveCount(0);
    await open(page);
    await sheet(page).getByRole("combobox", { name: "Account" }).click();
    await sheet(page).getByRole("option", { name: /Zeta/ }).click();
    await save(page, "For Zeta");
    await expect(page.locator('ul[aria-label="Accounts"] [data-account="Zeta"]')).toContainText("€990.00");
    await expect(page.getByTestId("account-currency-locked")).toHaveText("EUR");
    expect(page.url()).toContain(`a=${zeta.id}`);
    await kept(page);

    // A category and a payee created in the selectors are there even though the dialog is cancelled.
    await visit(page, `${home}/categories`);
    await open(page);
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Travel");
    await sheet(page).getByRole("option", { name: "Create “Travel”" }).click();
    await expect(sheet(page).locator(".cpick-token")).toContainText("Travel");
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator("main").getByText("Travel").first()).toBeVisible();
    await expect(menu.getByLabel("2 categories", { exact: true })).toHaveCount(1);
    await kept(page);

    await visit(page, `${home}/payees`);
    await open(page);
    await sheet(page).getByRole("combobox", { name: "Payee" }).fill("Baker");
    // Closed while the creation is still on its way.
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/\/payees$/, async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await sheet(page).getByRole("option", { name: /Create “Baker”/ }).click();
    await sheet(page).getByRole("button", { name: "Close" }).click();
    await expect(sheet(page)).toHaveCount(0);
    answer();
    await expect(page.locator("[data-payee]", { hasText: "Baker" })).toBeVisible();
    await expect(menu.getByLabel("1 payees", { exact: true })).toHaveCount(1);
    await kept(page);

    await visit(page, `${home}/recurrences`);
    await open(page);
    await sheet(page).getByTestId("repeat-switch").locator("xpath=..").click();
    await save(page, "Every month");
    await expect(page.locator("tr.rule", { hasText: "Every month" })).toBeVisible();
    await expect(page.locator(".toast")).toHaveCount(1);
    await expect(page.locator(".toast")).toContainText("Recurrence created:");
    await expect(menu.getByLabel("1 recurrences", { exact: true })).toHaveCount(1);
    await kept(page);
  } finally {
    await context.close();
  }
});

test("the Budgets page follows, and a workspace without account starts by creating one", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Jo Zero", "jo-zero@example.com");
  try {
    const home = `/w/${workspaceId}`;
    await visit(page, home);
    await page.keyboard.press("n");
    const account = page.getByRole("dialog", { name: "New account" });
    await expect(account).toContainText("A transaction is added to an account. Create an account first.");
    await account.getByLabel("Name").fill("First");
    await account.getByRole("button", { name: "Create the account" }).click();
    await expect(page.locator('[data-account="First"]')).toBeVisible();
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await kept(page);

    const api = `/api/workspaces/${workspaceId}`;
    const food = await post(page, `${api}/categories`, { name: "Food" });
    await post(page, `${api}/budgets`, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, today: today() });
    await visit(page, `${home}/budgets`);
    await open(page);
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Food");
    await page.keyboard.press("Enter");
    await save(page, "Bread");
    await expect(page.locator("[data-budget]").first()).toContainText("€10");
    await kept(page);
  } finally {
    await context.close();
  }
});
