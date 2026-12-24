import { expect, test, type Browser } from "@playwright/test";
import { pick } from "./select-menu";
import { mouseLongPress, touchPress } from "./long-press";

// The Balance chart at the top of the dashboard: one block per Currency, first panel of the page, untouched by the filters of the
// Summary. Runs after auth.e2e.ts (files run in name order). Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
let nextClient = 170;

async function signUp(browser: Browser, name: string, email: string, touch = false) {
  const context = await browser.newContext({ hasTouch: touch, baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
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

test("two Currencies make two blocks at the top of the dashboard, which the Summary filters do not change", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dora Dashboard", "dora-dashboard@example.com");
  const from = { origin: new URL(page.url()).origin };
  const requests: string[] = [];
  page.on("request", (r) => r.url().includes("/balance-series") && !r.url().includes("currency=") && requests.push(r.url()));
  const make = async (data: object) => {
    const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data, headers: from });
    expect(res.status()).toBe(201);
    return (await res.json()).id as string;
  };
  const main = await make({ name: "Compte courant du ménage très long", currency: "EUR", openingBalance: 123_456 });
  await make({ name: "Savings", currency: "EUR", openingBalance: 50_000 });
  const usd = await make({ name: "Dollars", currency: "USD", openingBalance: 7_000 });
  const year = new Date().getFullYear();
  for (const accountId of [main, usd]) {
    const op = await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, amount: -100, cleared: false, description: "x", date: `${year - 1}-03-10` }, headers: from });
    expect(op.status()).toBe(201);
  }

  requests.length = 0;
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const panel = page.locator('[data-section="dashboard-balance"]');
  await expect(panel.getByRole("heading", { name: "Balance over time" })).toBeVisible();
  const blocks = panel.locator("[data-currency]");
  await expect(blocks).toHaveCount(2);
  await expect(blocks.nth(0)).toHaveAttribute("data-currency", "EUR");
  await expect(blocks.nth(0)).toContainText("€1,733.56");
  await expect(blocks.nth(0)).toContainText("total balance today");
  await expect(blocks.nth(1)).toContainText("$69.00");
  // One request for both Currencies, none per Account.
  expect(requests).toHaveLength(1);
  // The panel is the first of the page, above the two columns, as wide as the page.
  const top = await page.evaluate(() => {
    const at = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    return { panel: at('[data-section="dashboard-balance"]'), grid: at(".home-grid"), title: at("h1") };
  });
  expect(top.title.bottom).toBeLessThanOrEqual(top.panel.top);
  expect(top.panel.bottom).toBeLessThanOrEqual(top.grid.top);
  expect(top.panel.width).toBeGreaterThanOrEqual(top.grid.width - 1);
  expect((await blocks.nth(0).getByRole("group", { name: "Balance over time (EUR)" }).boundingBox())!.height).toBeGreaterThanOrEqual(220);

  // The value of the chart on today (keyboard) is the total of the head; the Summary filters change nothing.
  const eur = blocks.nth(0);
  const before = await eur.locator(".dash-head").innerText();
  await eur.getByRole("group", { name: "Balance over time (EUR)" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(eur.getByRole("status")).toContainText("1,733.56");
  const summary = page.locator('[data-section="summary"]');
  await pick(summary.getByLabel("Currency"), "USD");
  await pick(summary.getByLabel("Period"), String(year - 1));
  await page.waitForLoadState("networkidle");
  await expect(panel.locator("[data-currency]")).toHaveCount(2);
  expect(await eur.locator(".dash-head").innerText()).toBe(before);
  expect(await blocks.nth(1).innerText()).toContain("$69.00");

  // The legend of the short chart is clickable: it hides a curve for this chart only, the last one stays, and nothing is remembered.
  const savings = eur.getByRole("button", { name: "Savings" });
  await expect(savings).toHaveAttribute("aria-pressed", "true");
  await savings.click();
  await expect(savings).toHaveAttribute("aria-pressed", "false");
  await expect(eur.getByRole("button", { name: /Compte courant/ })).toHaveAttribute("aria-disabled", "true");
  await expect(page).not.toHaveURL(/account=/);
  await page.reload();
  await expect(eur.getByRole("button", { name: "Savings" })).toHaveAttribute("aria-pressed", "true");

  // A phone: 160px chart, no horizontal overflow.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect((await panel.locator("[data-currency]").first().getByRole("group", { name: "Balance over time (EUR)" }).boundingBox())!.height).toBeLessThan(220);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});

test("a long press, Shift+Enter or Shift+click on a name of the legend shows that Account alone, then all of them", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Lou Press", "lou-press@example.com");
  const from = { origin: new URL(page.url()).origin };
  for (const name of ["Main", "Savings", "Cash"]) {
    expect((await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name, currency: "EUR", openingBalance: 1000 }, headers: from })).status()).toBe(201);
  }
  await page.reload();
  const block = page.locator('[data-section="dashboard-balance"] [data-currency="EUR"]');
  const button = (name: string) => block.getByRole("button", { name, exact: true });
  const status = block.getByRole("status");
  const shown = () => block.locator('button[aria-pressed="true"]');

  await mouseLongPress(page, button("Savings"));
  await expect(shown()).toHaveText(["Savings"]);
  await expect(status).toHaveText("Only Savings is shown.");
  await expect(button("Savings")).toHaveAttribute("aria-disabled", "true");
  // Again on the only one shown (its button is aria-disabled): all of them.
  await mouseLongPress(page, button("Savings"));
  await expect(shown()).toHaveCount(3);
  await expect(status).toHaveText("All accounts are shown.");
  // A short click still toggles, and a hidden Account can be asked for alone.
  await button("Cash").click();
  await expect(button("Cash")).toHaveAttribute("aria-pressed", "false");
  await expect(status).toHaveText("");
  await mouseLongPress(page, button("Cash"));
  await expect(shown()).toHaveText(["Cash"]);
  // Released away from the name: no click follows, and the next short click counts.
  await button("Main").hover();
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(shown()).toHaveText(["Main"]);
  await button("Cash").click();
  await expect(shown()).toHaveCount(2);

  // The keyboard and Shift+click, each acting once.
  await button("Savings").press("Shift+Enter");
  await expect(shown()).toHaveText(["Savings"]);
  await button("Savings").press("Shift+Enter");
  await expect(shown()).toHaveCount(3);
  await button("Main").press("Shift+Space");
  await expect(shown()).toHaveText(["Main"]);
  await button("Main").click({ modifiers: ["Shift"], force: true });
  await expect(shown()).toHaveCount(3);
  await button("Main").press("Enter");
  await expect(shown()).toHaveCount(2);
  // Local to the chart: the address does not move.
  await expect(page).not.toHaveURL(/account=/);
  await context.close();
});

test("with a finger: a long press shows one Account, a tap still toggles, a swipe from a name scrolls the page", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Tom Touch", "tom-touch@example.com", true);
  const from = { origin: new URL(page.url()).origin };
  for (const name of ["Main", "Savings"]) {
    expect((await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name, currency: "EUR", openingBalance: 1000 }, headers: from })).status()).toBe(201);
  }
  await page.setViewportSize({ width: 390, height: 500 });
  await page.reload();
  await page.waitForLoadState("networkidle");
  const block = page.locator('[data-section="dashboard-balance"] [data-currency="EUR"]');
  const button = (name: string) => block.getByRole("button", { name, exact: true });
  const shown = () => block.locator('button[aria-pressed="true"]');
  const cdp = await context.newCDPSession(page);

  await touchPress(cdp, button("Savings"));
  await expect(shown()).toHaveText(["Savings"]);
  await touchPress(cdp, button("Main"), { held: 0 });
  await expect(shown()).toHaveCount(2);
  await touchPress(cdp, button("Savings"), { swipe: 200 });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(shown()).toHaveCount(2);
  await context.close();
});

test("without an Account there is no Balance chart", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { context, page } = await signUp(browser, "Nico Nothing", "nico-nothing@example.com");
  await expect(page.getByRole("heading", { name: "Accounts" }).first()).toBeVisible();
  await expect(page.locator('[data-section="dashboard-balance"]')).toHaveCount(0);
  await context.close();
});
