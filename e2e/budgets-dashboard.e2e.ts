import { expect, test, type Browser, type Page } from "@playwright/test";

// The Budgets section of the home page: absent without an active Budget, after "Accounts", grouped by currency, closed and
// open card (the name cell toggles it), the link to the Budgets page, no overflow at 390 px. Runs after auth.e2e.ts (name order).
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

test("the section is absent without an active Budget, then groups the cards by currency and links to the page", async ({ browser }) => {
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
    await expect(page.locator('[data-section="budgets"]')).toHaveCount(0);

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
