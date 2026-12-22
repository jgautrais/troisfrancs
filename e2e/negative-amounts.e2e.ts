import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

// How amounts below zero stand out (red; a balance semibold too) and when a day header shows its total. Runs after auth.e2e.ts.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return iso(d);
};

async function signUp(browser: Browser, name: string, email: string, address: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": address } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspaceId = page.url().split("/").pop()!;
  const headers = { origin: new URL(page.url()).origin };
  const post = async (path: string, data: unknown) => {
    const res = await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers });
    expect(res.status()).toBeLessThan(300);
    return res.json();
  };
  return { context, page, workspaceId, post };
}

/** The computed value of a colour token in the theme of the page. */
const token = (page: Page, name: string) => page.evaluate((v) => {
  const probe = document.createElement("i");
  probe.style.color = `var(${v})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}, name);

async function looks(amount: Locator, color: string, weight?: string) {
  await expect(amount).toHaveCSS("color", color);
  if (weight) await expect(amount).toHaveCSS("font-weight", weight);
}

test("a flow below zero is red, a balance below zero red and semibold, a lone row has no day total", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId, post } = await signUp(browser, "Neg Ative", "neg-ative@example.com", "198.51.100.232");
  try {
    const account = await post("accounts", { name: "Main", currency: "EUR", openingBalance: 10000 });
    const category = await post("categories", { name: "Courses" });
    const op = (description: string, amount: number, date: string, extra: object = {}) => post("operations", { accountId: account.id, amount, date, description, cleared: false, ...extra });
    // Balance after each, oldest first: 300.00, 100.00 below zero, then lower still.
    await op("Salary", 20000, daysAgo(3));
    await op("Rent", -40000, daysAgo(2));
    await op("Bread", -500, daysAgo(1));
    await op("Cheese", -700, daysAgo(1));
    await op("Power", -900, daysAgo(0), { estimated: true, categoryId: category.id });
    await post("budgets", { categoryId: category.id, currency: "EUR", period: "month", amount: 5000, projected: true, accountId: account.id, today: daysAgo(0) });

    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`/w/${workspaceId}/accounts/${account.id}`);
      await page.waitForLoadState("networkidle");
      const [red, green, muted, violet, ink] = await Promise.all(["--alert-danger", "--amount-pos", "--ink-muted", "--estimated", "--ink"].map((v) => token(page, v)));
      expect(red).not.toBe(ink);
      const row = (name: string) => page.locator("[data-op]").filter({ hasText: name });
      const flow = (name: string) => row(name).locator(".jr-amt .amount");
      const running = (name: string) => row(name).locator(".jr-bal .amount");

      await looks(flow("Rent"), red, "400");
      await looks(flow("Salary"), green, "400");
      // A forecast transaction stays violet and italic below zero.
      await looks(flow("Power"), violet);
      await expect(flow("Power")).toHaveCSS("font-style", "italic");

      await looks(running("Salary"), muted, "400");
      await looks(running("Rent"), red, "600");
      await expect(running("Rent")).toHaveCSS("font-size", "14px");
      await expect(running("Rent")).toContainText("−€100.00");
      await looks(page.locator('[data-balance="balance"] .amount'), red, "600");
      await looks(page.locator('[data-balance="net"] .amount'), red);
      // A forecast balance below zero is red too, still italic.
      const projected = page.locator('[data-balance="projected"] .amount');
      await looks(projected, red, "600");
      await expect(projected).toHaveCSS("font-style", "italic");

      // Day totals: grey, and only when the header says more than its single row. A day of one Budget line has none.
      const day = (name: string) => page.locator(".jr-table [role='rowgroup']").filter({ has: row(name) });
      await looks(day("Bread").locator(".jr-day-total .amount"), muted);
      await expect(day("Rent").locator(".jr-day-total")).toHaveCount(0);
      const lines = page.locator(".jr-table [role='rowgroup']").filter({ has: page.locator("[data-budget-line]") }).filter({ hasNot: page.locator("[data-op]:not([data-budget-line])") });
      await expect(lines.first()).toBeVisible();
      await expect(lines.locator(".jr-day-total")).toHaveCount(0);
      // The header keeps its height without the total.
      const height = async (name: string) => (await day(name).locator(".jr-day").boundingBox())!.height;
      expect(await height("Rent")).toBeCloseTo(await height("Bread"), 0);
    }

    // The amount field keeps its digits and its sign button in ink.
    await page.locator("[data-op]").filter({ hasText: "Rent" }).getByRole("button", { name: "Rent" }).click();
    const sheet = page.locator("dialog[open]");
    const ink = await token(page, "--ink");
    await expect(sheet.locator("#operation-amount")).toHaveCSS("color", ink);
    await expect(sheet.getByRole("button", { name: "Negative amount" })).toHaveCSS("color", ink);
    await page.keyboard.press("Escape");

    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    const [red, muted] = await Promise.all(["--alert-danger", "--ink-muted"].map((v) => token(page, v)));
    await looks(page.locator('[data-account="Main"] .amount-large'), red, "600");
    await looks(page.locator('[data-section="dashboard-balance"] .amount-large'), red, "600");
    await looks(page.locator("[data-totals] .amount-large"), red, "600");
    const todo = page.locator('[data-section="todo"]');
    const group = (name: string) => todo.locator(".op-table > [role='rowgroup']").filter({ hasText: name });
    await looks(group("Bread").locator(".op-day .amount"), muted);
    await expect(group("Rent").locator(".op-day [role='cell']")).toHaveCount(0);
    // The Balance row of the Summary: red below zero.
    const below = page.locator(".sum-balance td[data-negative] > span").first();
    await looks(below, red, "600");

    await page.goto(`/w/${workspaceId}/accounts`);
    await page.waitForLoadState("networkidle");
    await looks(page.locator('[data-account="Main"] .amount'), red, "600");
  } finally {
    await context.close();
  }
});

test("a day cut by a page break keeps its total on both pages", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId, post } = await signUp(browser, "Page Break", "page-break@example.com", "198.51.100.233");
  try {
    const account = await post("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
    const op = (description: string, amount: number, date: string) => post("operations", { accountId: account.id, amount, date, description, cleared: true });
    // 50 rows to a page: 49 of the newer day, then one of the two rows of the older one.
    for (const n of [1, 2]) await op(`Older ${n}`, -100 * n, daysAgo(2));
    for (let i = 0; i < 49; i++) await op(`Newer ${i}`, -100, daysAgo(1));
    for (const [query, rows] of [["", 50], ["?page=2", 1]] as const) {
      await page.goto(`/w/${workspaceId}/accounts/${account.id}${query}`);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("[data-op]")).toHaveCount(rows, { timeout: 15_000 * slow });
      const older = page.locator(".jr-table [role='rowgroup']").filter({ hasText: "Older" });
      await expect(older.locator("[data-op]")).toHaveCount(1);
      await expect(older.locator(".jr-day-total")).toContainText("−€3.00");
    }
  } finally {
    await context.close();
  }
});
