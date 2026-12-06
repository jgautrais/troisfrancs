import { expect, test, type Browser } from "@playwright/test";

// The Summary of the home page: the table of the current year from the API sums, then the empty state. Runs after
// auth.e2e.ts (files run in name order); each story has its own user. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
let nextClient = 210;

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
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

test("the Summary shows the sums of the year, and the empty message without operations", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Sam Summary", "sam-summary@example.com");
  const from = (p = page) => ({ origin: new URL(p.url()).origin });
  const year = new Date().getFullYear();

  // An account but no operation: the title stays, the table is replaced by the message.
  const account = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers: from() });
  expect(account.status()).toBe(201);
  const accountId = (await account.json()).id;
  await page.reload();
  const summary = page.locator('[data-section="summary"]');
  await expect(summary.getByRole("heading", { name: "Summary" })).toBeVisible();
  await expect(summary.getByText("No operations in this period")).toBeVisible();

  const category = await page.request.post(`/api/workspaces/${workspaceId}/categories`, { data: { name: "Health", swatch: "blue" }, headers: from() });
  const categoryId = (await category.json()).id;
  const post = (data: object) => page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, cleared: false, description: "x", ...data }, headers: from() });
  // 0.40 EUR three times: each cell rounds to 0, the total (1.20) to 1.
  for (const month of ["01", "02", "03"]) expect((await post({ amount: -40, date: `${year}-${month}-10`, categoryId })).status()).toBe(201);
  expect((await post({ amount: 250_000, date: `${year}-06-15` })).status()).toBe(201);

  await page.reload();
  const table = summary.locator("[data-summary-table]");
  await expect(table).toBeVisible();
  const health = table.locator(`[data-row="out:${categoryId}"]`);
  await expect(health).toContainText("Health");
  await expect(health.locator("td").nth(0)).toHaveText("€0");
  await expect(health.locator("td").nth(12)).toHaveText("€1");
  await expect(health.locator("td").nth(0).locator("span[title]")).toHaveAttribute("title", "€0.40");
  await expect(table.locator('[data-total="in"]')).toContainText("€2,500");
  await expect(table.locator('[data-total="balance"]')).toContainText("€2,499");
  // Months to come carry a text marker, the current one too.
  await expect(table.getByRole("columnheader", { name: /current/ })).toHaveCount(1);
  // A phone width does not widen the page.
  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});
