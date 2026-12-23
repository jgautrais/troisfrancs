import { expect, test, type Browser, type Page } from "@playwright/test";
import { addAccount } from "./accounts";

// The Budgets section of the home page, after "Accounts": without any Budget, what is missing then the creation of the first
// one in place; with none active, a sentence; else the cards grouped by currency, closed and open (the name cell toggles),
// the link to the Budgets page. No overflow at 390 px. Runs after auth.e2e.ts (name order).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 180;

async function signUp(browser: Browser, name: string, email: string, viewport = { width: 1280, height: 900 }) {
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

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status()).toBeLessThan(300);
  return res.json();
}

const sheet = (page: Page) => page.locator("dialog.sheet");
const nextMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("a new workspace: the section says what is missing, then creates the first Budget in place", async ({ browser }) => {
  test.setTimeout(240_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dash Empty", "dash-empty@example.com");
  try {
    const w = `/api/workspaces/${workspaceId}`;
    const section = page.locator('[data-section="budgets"]');
    const menuCount = page.locator(`a.menu-link[href="/w/${workspaceId}/budgets"] span.font-mono`);
    const create = section.getByRole("button", { name: "Create a Budget" });

    // No account: a sentence alone, the button is the one of the accounts.
    await expect(section.getByRole("heading", { name: "No Budgets" })).toBeVisible();
    await expect(section).toContainText("create an account first");
    await expect(section.getByRole("button")).toHaveCount(0);
    await expect(section.getByRole("link")).toHaveText(["Manage"]);
    await expect(section.locator("ol")).toHaveCount(0);
    await expect(page.locator('[data-empty="accounts"]').getByRole("heading", { name: "No account" })).toBeVisible();

    // The first account, created from the home page: the section moves on by itself.
    await addAccount(page, "Main");
    await expect(section).toContainText("A Budget is based on a category");
    await expect(section.getByRole("link", { name: "Open the categories" })).toHaveAttribute("href", `/w/${workspaceId}/categories`);
    await expect(create).toHaveCount(0);

    await post(page, `${w}/categories`, { name: "Groceries" });
    // A transaction, so that the Summary has a table to follow.
    const [main] = (await (await page.request.get(`${w}/accounts?today=${today()}`)).json()).accounts;
    await post(page, `${w}/operations`, { accountId: main.id, amount: -1000, date: today(), description: "Bread" });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(section.locator("ol > li")).toHaveText(["Choose a category, Groceries for example.", "Set an amount, per month or per year.", "Follow what you have left here."]);
    await expect(menuCount).toHaveText("0");

    // A category created in the form, then the form cancelled: nothing is lost, the focus is back on the button.
    await create.click();
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Leisure");
    await page.getByRole("option", { name: "Create “Leisure”" }).click();
    await expect(sheet(page)).toContainText("Leisure");
    await sheet(page).getByRole("button", { name: "Cancel" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(create).toBeFocused();
    await expect(page.locator(`a.menu-link[href="/w/${workspaceId}/categories"] span.font-mono`)).toHaveText("2");

    // Creation in place, on a category made in the form, counted in the projected balance.
    await create.click();
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Travel");
    await page.getByRole("option", { name: "Create “Travel”" }).click();
    const amount = sheet(page).locator("#budget-amount");
    await amount.click();
    await amount.pressSequentially("50000");
    await sheet(page).getByText("Include in projected balance").click();
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("Budget created: Travel.");
    await expect(section.locator("li.bitem", { hasText: "Travel" })).toContainText("500.00");
    await expect(section.getByRole("link", { name: "Manage the Budgets" })).toBeFocused();
    await expect(menuCount).toHaveText("1");
    // What depends on the Budgets follows: the projected balance of the account and the Summary.
    await expect(page.locator('li[data-account="Main"] .acct-proj').first()).toContainText("490.00");
    await expect(page.locator('[data-section="summary"] td[data-budget]').first()).toBeVisible();
    expect(page.url()).toMatch(new RegExp(`/w/${workspaceId}$`));
  } finally {
    await context.close();
  }
});

test("390 px: the empty states of the section and of the Budgets page, up to a Budget that has not started", async ({ browser }) => {
  test.setTimeout(240_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dash Later", "dash-later@example.com", { width: 390, height: 800 });
  try {
    const w = `/api/workspaces/${workspaceId}`;
    const section = page.locator('[data-section="budgets"]');
    const emptyPage = page.getByTestId("budgets-empty");
    const visit = async (path: string) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
    };
    const home = () => visit(`/w/${workspaceId}`);
    const budgetsPage = () => visit(`/w/${workspaceId}/budgets`);

    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await budgetsPage();
    await expect(emptyPage.getByRole("link", { name: "Open the accounts" })).toHaveAttribute("href", `/w/${workspaceId}/accounts`);
    await expect(emptyPage.getByRole("button")).toHaveCount(0);

    await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    await budgetsPage();
    await expect(emptyPage.getByRole("link", { name: "Open the categories" })).toBeVisible();
    await expect(emptyPage.getByRole("button")).toHaveCount(0);

    const cat = await post(page, `${w}/categories`, { name: "Groceries" });
    await budgetsPage();
    await expect(emptyPage.locator("ol > li")).toHaveText(["Choose a category, Groceries for example.", "Set an amount, per month or per year.", "Follow what you have left, here and on the home page."]);
    await expect(emptyPage.getByRole("button", { name: "Create a Budget" })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await home();
    await expect(section.getByRole("button", { name: "Create a Budget" })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // A Budget that starts next month: there is one, none to show.
    await post(page, `${w}/budgets`, { categoryId: cat.id, currency: "EUR", period: "month", amount: 10000, startMonth: nextMonth(), today: today() });
    await home();
    await expect(section).toContainText("No active Budgets");
    await expect(section).toContainText("Inactive and upcoming Budgets are on the Budgets page.");
    await expect(section.getByRole("link", { name: "Manage the Budgets" })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await section.getByRole("link", { name: "Budgets page" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/budgets$`));
  } finally {
    await context.close();
  }
});

test("a list in error never passes for an empty one", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page } = await signUp(browser, "Dash Error", "dash-error@example.com");
  try {
    const section = page.locator('[data-section="budgets"]');
    await page.route(/\/accounts\?/, (route) => route.fulfill({ status: 500, body: "" }));
    await page.reload();
    await expect(section.getByRole("alert")).toHaveText("The Budgets could not be loaded.");
    await expect(section.getByRole("heading", { name: "No Budgets" })).toHaveCount(0);
    await page.unroute(/\/accounts\?/);
    await section.getByRole("button", { name: "Try again" }).click();
    await expect(section).toContainText("create an account first");
  } finally {
    await context.close();
  }
});

test("without an active Budget the section stays, then groups the cards by currency and links to the page", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dash Budget", "dash-budget@example.com");
  try {
    const w = `/api/workspaces/${workspaceId}`;
    const eur = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    await post(page, `${w}/accounts`, { name: "Travel", currency: "USD", openingBalance: 5000 });
    const cat = await post(page, `${w}/categories`, { name: "A very long category name that must wrap" });
    const fun = await post(page, `${w}/categories`, { name: "Fun" });
    await post(page, `${w}/operations`, { accountId: eur.id, amount: -12000, date: today(), categoryId: cat.id, description: "Market" });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Accounts", level: 2 })).toBeVisible();
    await expect(page.locator('[data-section="budgets"]').getByRole("button", { name: "Create a Budget" })).toBeVisible();

    await post(page, `${w}/budgets`, { categoryId: cat.id, currency: "EUR", period: "month", amount: 10000, today: today() });
    const off = await post(page, `${w}/budgets`, { categoryId: fun.id, currency: "EUR", period: "month", amount: 5000, today: today() });
    const patched = await page.request.patch(`${w}/budgets/${off.id}`, { data: { month: today().slice(0, 7), active: false, today: today() }, headers: fromApp(page) });
    expect(patched.status()).toBe(200);
    await post(page, `${w}/budgets`, { categoryId: fun.id, currency: "USD", period: "year", amount: 60000, today: today() });
    await page.reload();
    await page.waitForLoadState("networkidle");

    const section = page.locator('[data-section="budgets"]');
    await expect(section.getByRole("heading", { name: "Budgets", level: 2 })).toBeVisible();
    // Right after "Accounts".
    const order = await page.locator("main h2").allTextContents();
    expect(order.indexOf("Budgets")).toBe(order.indexOf("Accounts") + 1);
    await expect(section.locator("[data-currency]")).toHaveCount(2);
    await expect(section.locator("[data-currency]").first()).toHaveAttribute("data-currency", "EUR");
    // The turned-off Budget is not there; the over-limit one shows its bar.
    await expect(section.locator("li.bitem")).toHaveCount(2);
    const long = section.locator("li.bitem", { hasText: "A very long category name" });
    await expect(long).toContainText("120.00");
    await expect(long.locator(".meter[data-over]")).toBeVisible();
    await expect(section.getByRole("combobox")).toHaveCount(0);

    // The whole name cell is one toggle: it opens and closes the card without leaving the page.
    const toggle = long.getByRole("button", { name: /A very long category name/ });
    const url = page.url();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(long.getByRole("link")).toHaveCount(0);
    await long.locator(".br-name").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(long.getByRole("region", { name: /A very long category name/ })).toBeVisible();
    await expect(long.getByRole("img").first()).toBeVisible();
    expect(page.url()).toBe(url);
    await long.locator(".br-name").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(long.getByRole("region")).toHaveCount(0);
    expect(page.url()).toBe(url);
    // The triangle does the same.
    await long.locator(".disclosure").click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(page.url()).toBe(url);

    // The link to the Budgets page sits at the right of the title; the lists have their own "See all".
    await expect(section.locator(".panel-head").getByRole("link", { name: "Manage the Budgets" })).toHaveText("Manage");
    await expect(section.getByRole("link", { name: /All Budgets/ })).toHaveCount(0);
    const todo = page.getByRole("link", { name: "See all the operations to clear" });
    await expect(todo).toHaveText("See all");
    expect(await todo.getAttribute("href")).toMatch(/\/operations\?dir=asc&to=&cleared=no$/);
    const recent = page.getByRole("link", { name: "See all the cleared operations" });
    expect(await recent.getAttribute("href")).toMatch(/\/operations\?to=&cleared=yes$/);
    await section.getByRole("link", { name: "Manage the Budgets" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/budgets$`));
  } finally {
    await context.close();
  }
});

test("390 px: no horizontal overflow with a long label, card open", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dash Phone", "dash-phone@example.com", { width: 390, height: 800 });
  try {
    const w = `/api/workspaces/${workspaceId}`;
    const eur = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    const cat = await post(page, `${w}/categories`, { name: "Supercalifragilisticexpialidocious-endless-name" });
    await post(page, `${w}/operations`, { accountId: eur.id, amount: -3000, date: today(), categoryId: cat.id, description: "x" });
    await post(page, `${w}/budgets`, { categoryId: cat.id, currency: "EUR", period: "year", amount: 120000, today: today() });
    await page.reload();
    await page.waitForLoadState("networkidle");
    const card = page.locator('[data-section="budgets"] li.bitem');
    await expect(card).toBeVisible();
    await card.getByRole("button").click();
    await expect(card.getByRole("region")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    // The header links of the panels stay inside the screen.
    for (const link of await page.locator(".panel-manage").all()) {
      const box = (await link.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }
  } finally {
    await context.close();
  }
});
