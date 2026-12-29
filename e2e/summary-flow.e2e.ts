import { expect, test, type Browser, type Page } from "@playwright/test";
import { mouseLongPress } from "./long-press";
import { pick } from "./select-menu";
import { sideMenu } from "./navigation";

// The Money flow chart of the Summary (tab "Flow"): the tab and the month in the address, the figures of the table, the two forms
// of the chart, the filters, the empty state. Runs after auth.e2e.ts (files run in name order); each story has its own user.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
let nextClient = 150;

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

const api = (page: Page, workspaceId: string) => {
  const headers = { origin: new URL(page.url()).origin };
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers })).json()).id as string;
  const post = async (accountId: string, data: object) => expect((await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, cleared: false, description: "x", ...data }, headers })).status()).toBe(201);
  const transfer = async (sourceAccountId: string, targetAccountId: string, amount: number, date: string) =>
    expect((await page.request.post(`/api/workspaces/${workspaceId}/transfers`, { data: { sourceAccountId, targetAccountId, amount, date }, headers })).status()).toBe(201);
  return { make, post, transfer };
};

test("the Flow tab and its month are in the address and use the table's data; the month selector follows the period; no operation gives the empty message", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Flo Flow", "flo-flow@example.com");
  const { make, post } = api(page, workspaceId);
  const year = new Date().getFullYear();
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  await post(main, { amount: 300_000, date: `${year}-01-03` });
  await post(main, { amount: -1000, date: `${year}-01-05`, categoryId: health });
  await post(main, { amount: -1000, date: `${year}-01-20`, categoryId: health });
  await post(main, { amount: -1000, date: `${year}-03-02`, categoryId: health });
  await post(main, { amount: -700, date: `${year - 1}-06-10` });
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  await expect(table).toBeVisible();

  // Balance is the default tab; "Flow" puts ?chart=flow in the address, and asks for nothing more than the table did.
  await expect(summary.getByRole("tablist", { name: "Chart" })).toBeVisible();
  await expect(summary.getByRole("tab", { name: "Balance" })).toHaveAttribute("aria-selected", "true");
  await expect(summary.locator("[data-summary-flow]")).toHaveCount(0);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/summary?") && asked.push(r.url()));
  await summary.getByRole("tab", { name: "Flow" }).click();
  await expect(page).toHaveURL(/\?chart=flow$/);
  const flow = summary.locator("[data-summary-flow]");
  await expect(flow.locator(`[data-node="out:${health}"]`)).toBeVisible();
  await expect(summary.getByRole("tabpanel")).toHaveAttribute("data-chart-panel", "flow");
  // Left and Right move between the tabs.
  await summary.getByRole("tab", { name: "Flow" }).press("ArrowLeft");
  await expect(summary.getByRole("tab", { name: "Balance" })).toHaveAttribute("aria-selected", "true");
  await expect(page).not.toHaveURL(/chart=/);
  await summary.getByRole("tab", { name: "Balance" }).press("ArrowRight");
  await expect(page).toHaveURL(/\?chart=flow$/);

  // The month selector: the arrows, the choice, the address; the ribbons of a month are the month's cell of the table.
  const select = flow.getByRole("combobox", { name: "Month", exact: true });
  const previous = flow.getByRole("button", { name: "Previous month" });
  const next = flow.getByRole("button", { name: "Next month" });
  await expect(select).toHaveValue("");
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(page).toHaveURL(new RegExp(`\\?chart=flow&flow=${year}-01$`));
  await expect(select).toHaveValue(`${year}-01`);
  await expect(previous).toBeEnabled();
  // Health in January: the same figure as the cell of the table.
  await expect(table.locator(`[data-row="out:${health}"] td`).nth(0)).toHaveText("€20");
  await expect(flow.locator(`[data-node="out:${health}"]`)).toHaveAttribute("aria-label", /^Health, €20,/);
  await next.click();
  await expect(select).toHaveValue(`${year}-02`);
  await previous.click();
  await previous.click();
  await expect(select).toHaveValue("");
  await expect(page).toHaveURL(/\?chart=flow$/);
  await select.selectOption(`${year}-12`);
  await expect(next).toBeDisabled();
  expect(asked).toEqual([]);

  // A month with no operation: the message replaces the chart; tabs and selector stay.
  await select.selectOption(`${year}-05`);
  await expect(flow.locator("[data-empty='flow']")).toHaveText("No operations in this period");
  await expect(flow.locator("[data-node]")).toHaveCount(0);
  await expect(summary.getByRole("tab", { name: "Flow" })).toBeVisible();
  await expect(select).toBeVisible();

  // A reload and the back button keep the tab and the month.
  await page.reload();
  await expect(select).toHaveValue(`${year}-05`);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`flow=${year}-12$`));

  // A period without the month: the whole period again, and the address loses `flow`.
  await pick(summary.getByLabel("Period"), String(year - 1));
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}&chart=flow$`));
  await expect(select).toHaveValue("");
  await expect(flow.locator('[data-node="out:none"]')).toBeVisible();
  await context.close();
});

test("the Flow chart takes the desktop form from 760px and the drill-down under it, without sideways scrolling", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Wid Width", "wid-width@example.com");
  const { make, post } = api(page, workspaceId);
  const year = new Date().getFullYear();
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  await post(main, { amount: 300_000, date: `${year}-01-03` });
  await post(main, { amount: -1000, date: `${year}-01-05`, categoryId: health });
  await page.goto(`/w/${workspaceId}?chart=flow`);
  await page.waitForLoadState("networkidle");
  const flow = page.locator("[data-summary-flow]");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  for (const [width, wide] of [[1280, true], [760, true], [759, false], [375, false]] as const) {
    await page.setViewportSize({ width, height: 900 });
    if (wide) {
      await expect(flow.locator("[data-node]").first()).toBeVisible();
      await expect(flow.locator(".fd")).toHaveCount(0);
    } else {
      await expect(flow.locator(".fd")).toBeVisible();
      await expect(flow.locator("[data-node]")).toHaveCount(0);
    }
    await expect.poll(fits).toBe(true);
  }
  // The month selector also fits a phone.
  await expect(flow.getByRole("combobox", { name: "Month", exact: true })).toBeVisible();
  await context.close();
});

test("the Flow chart follows the currency and the accounts of the Summary; transfers to accounts left out are nodes; a node opens the operations", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Tia Transfers", "tia-flow-transfers@example.com");
  const { make, post, transfer } = api(page, workspaceId);
  const year = new Date().getFullYear();
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const savings = await make("accounts", { name: "Savings", currency: "EUR", openingBalance: 0 });
  const dollars = await make("accounts", { name: "Dollars", currency: "USD", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  await post(main, { amount: 300_000, date: `${year}-01-03` });
  await post(main, { amount: -1000, date: `${year}-01-05`, categoryId: health });
  await post(main, { amount: -1000, date: `${year}-01-20`, categoryId: health });
  await post(savings, { amount: -50_000, date: `${year}-01-25` });
  await post(dollars, { amount: -3000, date: `${year}-02-10` });
  await transfer(main, savings, 30_000, `${year}-01-10`);
  await page.goto(`/w/${workspaceId}?chart=flow`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const flow = summary.locator("[data-summary-flow]");
  const legend = flow.getByRole("list", { name: "Accounts counted" });

  // No selection: the transfer is inside the selection, no transfer node.
  await expect(flow.locator(`[data-node="out:${health}"]`)).toBeVisible();
  await expect(flow.locator('[data-node^="transfer-"]')).toHaveCount(0);

  // Main alone: the transfer to Savings is a node "→ Savings" and the rest is "Saved".
  await legend.getByRole("button", { name: "Savings" }).click();
  await expect(page).toHaveURL(new RegExp(`account=${main}`));
  await expect(flow.locator(`[data-node="transfer-out:${savings}"]`)).toHaveAttribute("aria-label", /→ Savings/);
  await expect(flow.locator('[data-node="saved"]')).toBeVisible();
  // Savings alone: the transfer from Main comes in and the expense is paid from savings.
  await legend.getByRole("button", { name: "Savings" }).click();
  await legend.getByRole("button", { name: "Main" }).click();
  await expect(page).toHaveURL(new RegExp(`account=${savings}`));
  await expect(flow.locator(`[data-node="transfer-in:${main}"]`)).toHaveAttribute("aria-label", /← Main/);
  await expect(flow.locator('[data-node="drawn"]')).toBeVisible();
  await legend.getByRole("button", { name: "Main" }).click();
  await expect(page).not.toHaveURL(/account=/);

  // A long press on a name shows that account alone, and again shows them all.
  await mouseLongPress(page, legend.getByRole("button", { name: "Savings" }));
  await expect(page).toHaveURL(new RegExp(`account=${savings}`));
  await expect(flow.locator('[data-node="drawn"]')).toBeVisible();
  await expect(flow.getByRole("status")).toHaveText("Only Savings is shown.");
  await mouseLongPress(page, legend.getByRole("button", { name: "Savings" }));
  await expect(page).not.toHaveURL(/account=/);
  await expect(flow.getByRole("status")).toHaveText("All accounts are shown.");

  // The currency is the Summary's: dollars only.
  await pick(summary.getByLabel("Currency"), "USD");
  await expect(page).toHaveURL(/currency=USD/);
  await expect(flow.locator('[data-node="out:none"]')).toHaveAttribute("aria-label", /^No category, \$30,/);
  await expect(flow.locator(`[data-node="out:${health}"]`)).toHaveCount(0);
  await pick(summary.getByLabel("Currency"), "EUR");
  await expect(page).not.toHaveURL(/currency=/);

  // A node leads to the filtered Operations page.
  await flow.locator(`[data-node="out:${health}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/operations\\?.*category=${health}`));
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await context.close();
});

test("the flow icon of a month header opens the Flow tab on that month and brings the chart into view; the name keeps its link", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Ico Icon", "ico-icon@example.com");
  const { make, post } = api(page, workspaceId);
  const year = new Date().getFullYear();
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  await post(main, { amount: 300_000, date: `${year}-01-03` });
  await post(main, { amount: -1000, date: `${year}-03-05`, categoryId: health });
  await page.setViewportSize({ width: 1280, height: 500 });
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const icon = (n: string) => summary.locator(`[data-flow-icon="${year}-${n}"]`);
  const month = summary.getByRole("combobox", { name: "Month", exact: true });
  await expect(icon("03")).toBeVisible();
  const box = await icon("03").boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expect(icon("03")).toHaveAttribute("aria-label", /^Show March \d{4} in Money flow$/);
  // The icon sits to the right of the month name, on its row, whatever the month (the current month has a tag under its name).
  const besideName = async (n: string) => {
    const name = await summary.locator(`th[data-col="${year}-${n}"] a`).boundingBox();
    const button = await icon(n).boundingBox();
    expect(button!.x).toBeGreaterThanOrEqual(name!.x + name!.width - 8);
    expect(Math.abs(button!.y + button!.height / 2 - (name!.y + name!.height / 2))).toBeLessThan(12);
  };
  for (const n of ["01", "03", "12"]) await besideName(n);
  // With the side menu folded, twelve months, Total and Average fit the card from 1440px; narrower, the table scrolls in its box, never the page.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 500 });
  await sideMenu(page).getByRole("button", { name: "Collapse the menu" }).click();
  await expect.poll(() => summary.locator("[data-summary-table]").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await sideMenu(page).getByRole("button", { name: "Expand the menu" }).click();
  await page.setViewportSize({ width: 1280, height: 500 });

  // From the Balance tab; on the whole period nothing is marked.
  await icon("03").click();
  await expect(page).toHaveURL(new RegExp(`\\?chart=flow&flow=${year}-03$`));
  await expect(summary.getByRole("tab", { name: "Flow" })).toHaveAttribute("aria-selected", "true");
  await expect(month).toHaveValue(`${year}-03`);
  await expect(month).toBeFocused();
  await expect(summary.locator("[data-summary-flow]")).toBeInViewport();
  // The whole column of the month is marked, nothing else.
  await expect(summary.locator("[data-flow-on]").first()).toBeVisible();
  const columns = await summary.locator("th[data-flow-on]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.col));
  expect(columns).toEqual([`${year}-03`]);
  expect(await summary.locator("tbody td[data-flow-on]").count()).toBeGreaterThan(3);

  // From the Flow tab, on another month: the same result. The keyboard works too.
  await page.evaluate(() => window.scrollTo(0, 0));
  await icon("01").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`\\?chart=flow&flow=${year}-01$`));
  await expect(month).toHaveValue(`${year}-01`);
  await expect(month).toBeFocused();
  expect(await summary.locator("th[data-flow-on]").count()).toBe(1);
  await month.selectOption("");
  await expect(summary.locator("[data-flow-on]")).toHaveCount(0);

  // The name of the month still leads to the operations of that month.
  await summary.locator(`th[data-col="${year}-03"] a`).click();
  await expect(page).toHaveURL(new RegExp(`/operations\\?.*${year}-03`));

  // On a phone the icon keeps its 44px zone and the page does not scroll sideways.
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(`/w/${workspaceId}?chart=flow&flow=${year}-03`);
  await page.waitForLoadState("networkidle");
  const phone = summary.locator("[data-flow-icon]:visible").first();
  await expect(phone).toBeVisible();
  const size = await phone.boundingBox();
  expect(size!.width).toBeGreaterThanOrEqual(44);
  expect(size!.height).toBeGreaterThanOrEqual(44);
  const phoneName = await summary.locator("th[data-flow-on] a").boundingBox();
  const phoneButton = await summary.locator("th[data-flow-on] [data-flow-icon]").boundingBox();
  expect(phoneButton!.x).toBeGreaterThanOrEqual(phoneName!.x + phoneName!.width - 8);
  expect(Math.abs(phoneButton!.y + phoneButton!.height / 2 - (phoneName!.y + phoneName!.height / 2))).toBeLessThan(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});
