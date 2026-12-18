import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

// The Balance chart of the page of an Account: 2 months by default, the period in the address, the value read with the keyboard,
// an update after a transaction is added. Runs after auth.e2e.ts (files run in name order). Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
let nextClient = 150;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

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

test("the chart of an Account opens on 2 months, keeps its period in the address and is read with the keyboard", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Cora Chart", "cora-chart@example.com");
  const year = new Date().getFullYear();
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 100_000 }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  const accountId = (await res.json()).id;

  await page.goto(`/w/${workspaceId}/accounts/${accountId}`);
  const chart = page.locator('[data-section="balance-chart"]');
  const plot = chart.getByRole("group", { name: "Balance over time" });
  const pressed = (name: string) => chart.getByRole("button", { name, exact: true });
  await expect(plot).toBeVisible();
  await expect(pressed("2 months")).toHaveAttribute("aria-pressed", "true");
  expect(new URL(page.url()).search).toBe("");
  expect((await plot.boundingBox())!.height).toBeGreaterThanOrEqual(200);
  // The chart sits between the Balances and the list.
  const order = await page.evaluate(() => {
    const at = (s: string) => document.querySelector(s)!.getBoundingClientRect().top;
    return [at("dl.ticker"), at('[data-section="balance-chart"]'), at(".jr-table, [data-empty='operations']")];
  });
  expect(order[0]).toBeLessThan(order[1]!);
  expect(order[1]).toBeLessThan(order[2]!);

  // The value of today read with the keyboard is the Balance of the ticker.
  await expect(page.locator('[data-balance="balance"]')).toContainText("1,000.00");
  await plot.focus();
  await plot.press("ArrowRight");
  await expect(chart.getByRole("status")).toContainText("1,000.00");

  // 12 months, a year: the address follows; a reload and the back button give the same view.
  await pressed("12 months").click();
  await expect(page).toHaveURL(/\?period=12m$/);
  await pressed("Year").click();
  await expect(page).toHaveURL(new RegExp(`\\?period=${year}$`));
  await chart.getByRole("button", { name: "Previous year" }).click();
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}$`));
  await expect(chart.locator("output")).toHaveText(String(year - 1));
  await page.reload();
  await expect(pressed("Year")).toHaveAttribute("aria-pressed", "true");
  await expect(chart.locator("output")).toHaveText(String(year - 1));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`\\?period=${year}$`));
  await page.goBack();
  await expect(pressed("12 months")).toHaveAttribute("aria-pressed", "true");

  // The projection selector does not touch the period.
  await pick(page.locator("#projection"), { index: 1 });
  await expect(pressed("12 months")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/\?period=12m$/);
  await context.close();
});

test("the chart follows a new transaction without reloading, and a filter of the list keeps the period", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dan Chart", "dan-chart@example.com");
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 100_000 }, headers: fromApp(page) });
  const accountId = (await res.json()).id;
  await page.goto(`/w/${workspaceId}/accounts/${accountId}?period=12m`);
  const chart = page.locator('[data-section="balance-chart"]');
  const plot = chart.getByRole("group", { name: "Balance over time" });
  await expect(chart.getByRole("button", { name: "12 months", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));

  await page.locator('[data-empty="operations"]').getByRole("button", { name: "Add" }).click();
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.locator("#operation-amount").pressSequentially("1250");
  await dialog.getByLabel("Description").fill("Groceries");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-balance="balance"]')).toContainText("987.50");

  await plot.focus();
  await plot.press("End");
  await expect(chart.getByRole("status")).toContainText("987.50");
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);

  // The data table is folded under the chart, one row per month in the long views.
  await chart.getByText("Data", { exact: true }).click();
  await expect(chart.locator("table tbody tr")).toHaveCount(12);

  // A filter of the list leaves the period alone, and the period leaves the filter alone.
  await page.getByRole("searchbox").first().fill("Groc");
  await expect(page).toHaveURL(/q=Groc/);
  expect(new URL(page.url()).searchParams.get("period")).toBe("12m");
  await expect(chart.getByRole("button", { name: "12 months", exact: true })).toHaveAttribute("aria-pressed", "true");
  await chart.getByRole("button", { name: "2 months", exact: true }).click();
  expect(new URL(page.url()).searchParams.get("q")).toBe("Groc");
  expect(new URL(page.url()).searchParams.has("period")).toBe(false);
  await context.close();
});

test("a 375 px screen does not scroll sideways and the selector reaches 44 px", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Eve Chart", "eve-chart@example.com");
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Retirement savings, long name 36ch", currency: "EUR", openingBalance: 0 }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  const accountId = (await res.json()).id;
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/w/${workspaceId}/accounts/${accountId}?period=2026`);
  const chart = page.locator('[data-section="balance-chart"]');
  await expect(chart.getByRole("group", { name: "Balance over time" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  for (const b of await chart.getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await context.close();
});
