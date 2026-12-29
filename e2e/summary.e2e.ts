import { expect, test, type Browser } from "@playwright/test";
import { pick } from "./select-menu";
import { mouseLongPress } from "./long-press";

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
  await expect(health.locator("td").nth(0).locator("[title]")).toHaveAttribute("title", "€0.40");
  await expect(table.locator('[data-total="in"]')).toContainText("€2,500");
  await expect(table.locator('[data-total="balance"]')).toContainText("€2,499");
  // Months to come carry a text marker, the current one too.
  await expect(table.getByRole("columnheader", { name: /current/ })).toHaveCount(1);
  // A phone width does not widen the page, once its phone layout is in place (it follows the resize by a moment).
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});

test("a figure opens the filtered Operations page; the period and currency are in the address", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Nora Navigate", "nora-nav@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json()).id as string;
  const eur = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const usd = await make("accounts", { name: "Dollars", currency: "USD", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  const post = (accountId: string, data: object) => page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, cleared: false, description: "x", ...data }, headers: from });
  // Two Health expenses in January, one in March; an uncategorised income; an operation of last year and a dollar one.
  for (const date of [`${year}-01-05`, `${year}-01-20`, `${year}-03-02`]) expect((await post(eur, { amount: -1000, date, categoryId: health })).status()).toBe(201);
  expect((await post(eur, { amount: 5000, date: `${year}-01-10` })).status()).toBe(201);
  expect((await post(eur, { amount: -700, date: `${year - 1}-06-10` })).status()).toBe(201);
  expect((await post(usd, { amount: -300, date: `${year}-02-10` })).status()).toBe(201);
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  await expect(table).toBeVisible();
  // The two currencies: the selector shows, the default is the one with most operations (EUR).
  await expect(summary.getByLabel("Currency")).toHaveAttribute("data-value", "EUR");

  // A cell: January, Health, expenses, EUR = the two operations that add up to the figure.
  await table.locator(`[data-row="out:${health}"] td`).nth(0).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/operations\\?.*category=${health}`));
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await page.goBack();
  await expect(table).toBeVisible();
  // Empty cells and the Balance row are not links.
  await expect(table.locator(`[data-row="out:${health}"] td`).nth(1).getByRole("link")).toHaveCount(0);
  await expect(table.locator('[data-total="balance"]').getByRole("link")).toHaveCount(0);
  // A row name is not a link any more (the Total cell opens the period); a category without subcategory is plain text.
  await expect(table.locator(`[data-row="out:${health}"] th`).getByRole("link")).toHaveCount(0);
  await expect(table.locator(`[data-row="out:${health}"] th`).getByRole("button")).toHaveCount(0);
  await table.locator(`[data-row="out:${health}"] td`).nth(12).getByRole("link").click();
  await expect(page.locator("[data-op]")).toHaveCount(3);
  await page.goBack();

  // Period: last year only has one operation; the address keeps it through a reload and the back button.
  await pick(summary.getByLabel("Period"), String(year - 1));
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}$`));
  await expect(table.locator('[data-total="out"]')).toContainText("€7");
  await page.reload();
  await expect(summary.getByLabel("Period")).toHaveAttribute("data-value", String(year - 1));
  await pick(summary.getByLabel("Currency"), "USD");
  await expect(page).toHaveURL(new RegExp(`period=${year - 1}&currency=USD`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}$`));
  await expect(summary.getByLabel("Currency")).toHaveAttribute("data-value", "EUR");
  // An unknown period and currency fall back to the default view.
  await page.goto(`/w/${workspaceId}?period=1999&currency=JPY`);
  await expect(summary.getByLabel("Period")).toHaveAttribute("data-value", String(year));
  await expect(table).toBeVisible();
  await context.close();
});

test("the Summary counts the accounts shown in its chart legend only; the selection is in the address and a figure carries it to the Operations page", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Alma Accounts", "alma-accounts@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json()).id as string;
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const savings = await make("accounts", { name: "Savings", currency: "EUR", openingBalance: 0 });
  const cash = await make("accounts", { name: "Cash", currency: "EUR", openingBalance: 0 });
  const usd = await make("accounts", { name: "Dollars", currency: "USD", openingBalance: 0 });
  const post = (accountId: string, data: object) => page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, cleared: false, description: "x", ...data }, headers: from });
  for (const [accountId, amount] of [[main, -1000], [savings, -2000], [cash, -4000], [usd, -500]] as const) expect((await post(accountId, { amount, date: `${year}-01-10` })).status()).toBe(201);
  // Last year only has an operation of Main, so the selection of Cash alone has nothing there.
  expect((await post(main, { amount: -100, date: `${year - 1}-05-10` })).status()).toBe(201);
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  await expect(table.locator('[data-total="out"]')).toContainText("€70");

  // The chart legend is the account filter: hiding Cash leaves two accounts, the sums follow, so does the address.
  const legend = summary.locator("[data-summary-balance]");
  await expect(legend.getByRole("button")).toHaveText([/Cash/, /Main/, /Savings/]); // the dollar account is of another currency
  await legend.getByRole("button", { name: "Cash" }).click();
  await expect(page).toHaveURL(new RegExp(`\\?account=${main}&account=${savings}$`));
  await expect(table.locator('[data-total="out"]')).toContainText("€30");
  // Back button: no selection again.
  await page.goBack();
  await expect(table.locator('[data-total="out"]')).toContainText("€70");
  await page.goForward();
  await page.reload();
  await expect(table.locator('[data-total="out"]')).toContainText("€30");
  await expect(legend.getByRole("button", { name: "Cash" })).toHaveAttribute("aria-pressed", "false");
  // The Total of the expenses leads to the Operations page with the same two accounts, and the list adds up to it.
  await table.locator('[data-total="out"]').getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/operations\\?.*account=${main}&account=${savings}`));
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await page.goBack();

  // Every account chosen is no selection; an unknown account in the address is dropped; a selection without operation keeps the page.
  await legend.getByRole("button", { name: "Cash" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}$`));
  await page.goto(`/w/${workspaceId}?account=nope&account=${cash}&period=${year - 1}`);
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}&account=${cash}$`));
  await expect(summary.getByText("No operations in this period")).toBeVisible();
  await expect(legend.getByRole("button", { name: "Cash" })).toHaveAttribute("aria-pressed", "true");
  // Changing the currency starts the selection over.
  await pick(summary.getByLabel("Currency"), "USD");
  await expect(page).toHaveURL(new RegExp(`\\?period=${year - 1}&currency=USD$`));
  // A phone width does not widen the page.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/w/${workspaceId}?account=${main}&account=${savings}`);
  await expect(table).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});

test("the Summary shows the transfers crossing the selection as signed net rows, never the inside ones; a cell opens the transfers of that month", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Tess Transfers", "tess-transfers@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json()).id as string;
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const savings = await make("accounts", { name: "Savings", currency: "EUR", openingBalance: 0 });
  const cash = await make("accounts", { name: "Cash", currency: "EUR", openingBalance: 0 });
  const transfer = (sourceAccountId: string, targetAccountId: string, amount: number, date: string) =>
    page.request.post(`/api/workspaces/${workspaceId}/transfers`, { data: { sourceAccountId, targetAccountId, amount, date }, headers: from });
  expect((await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId: main, amount: -1000, date: `${year}-01-05`, description: "x" }, headers: from })).status()).toBe(201);
  expect((await transfer(main, savings, 30000, `${year}-01-10`)).status()).toBe(201);
  expect((await transfer(cash, main, 5000, `${year}-01-12`)).status()).toBe(201);
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  // Every account: no transfer counts, no Transfers section.
  await expect(table.locator('[data-total="out"]')).toContainText("€10");
  await expect(table.locator('[data-total="balance"]')).toContainText("−€10");
  await expect(table.locator('[data-direction="transfer"]')).toHaveCount(0);

  // Main alone: money left towards Savings and came in from Cash; the Balance counts both.
  await page.goto(`/w/${workspaceId}?account=${main}`);
  const section = table.locator('[data-direction="transfer"]');
  await expect(section.locator("tr[data-row]")).toHaveText([/← Cash.*€50/, /→ Savings.*−€300/]); // the order of the accounts list
  await expect(section.locator('[data-total="transfer"]')).toContainText("−€250");
  await expect(table.locator('[data-total="balance"]')).toContainText("−€260");
  // Main and Savings: only the transfer with Cash crosses the border.
  await page.goto(`/w/${workspaceId}?account=${main}&account=${savings}`);
  await expect(section.locator("tr[data-row]")).toHaveText([/← Cash.*€50/]);

  // A cell leads to the transfers touching the selection that month.
  await page.goto(`/w/${workspaceId}?account=${main}`);
  await section.locator('[data-total="transfer"]').getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/operations\\?.*type=transfer.*account=${main}|/operations\\?.*account=${main}.*type=transfer`));
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await context.close();
});

test("an estimated operation marks its cell, its totals and the balance of its month only; the cell opens all the operations of that cell", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Esther Estimate", "esther-est@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json()).id as string;
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 });
  const health = await make("categories", { name: "Health", swatch: "blue" });
  const post = (data: object) => page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId: main, cleared: false, description: "x", ...data }, headers: from });
  // January: one estimated and one exact Health expense; February and December: an exact one (December is a future month).
  expect((await post({ amount: -1000, date: `${year}-01-05`, categoryId: health, estimated: true })).status()).toBe(201);
  expect((await post({ amount: -500, date: `${year}-01-20`, categoryId: health })).status()).toBe(201);
  expect((await post({ amount: -300, date: `${year}-02-02`, categoryId: health })).status()).toBe(201);
  expect((await post({ amount: -200, date: `${year}-12-30`, categoryId: health })).status()).toBe(201);
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  await expect(table).toBeVisible();
  const row = table.locator(`[data-row="out:${health}"]`);
  const marked = (cells: ReturnType<typeof row.locator>, i: number) => expect(cells.nth(i)).toHaveAttribute("data-estimated", "");
  const plain = (cells: ReturnType<typeof row.locator>, i: number) => expect(cells.nth(i)).not.toHaveAttribute("data-estimated", "");
  const cells = row.locator("td");
  // The cell, the Total and the Average of the row, the section total and the balance of January; nothing else.
  await marked(cells, 0);
  await plain(cells, 1);
  await plain(cells, 11);
  await marked(cells, 12);
  await marked(cells, 13);
  const sectionTotal = table.locator('[data-total="out"] td');
  const balance = table.locator('[data-total="balance"] td');
  for (const c of [sectionTotal, balance]) {
    await marked(c, 0);
    await plain(c, 1);
    await plain(c, 11);
    await marked(c, 12);
  }
  await expect(table.locator('[data-total="in"] td[data-estimated]')).toHaveCount(0);
  await expect(cells.nth(0).locator(".sum-est")).toHaveCSS("font-style", "italic");
  await expect(summary.locator('[data-note="estimated-legend"]')).toBeVisible();
  // The sums are the exact ones, the title says why the figure is marked.
  await expect(cells.nth(0).getByRole("link")).toHaveAttribute("title", /€15\.00.*estimated/);
  // The marked cell lists every operation of that cell, the estimated one included, and the total of the page is the cell (shareable address, no estimated filter).
  await cells.nth(0).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/operations\\?.*category=${health}`));
  await expect(page).not.toHaveURL(/est=1/);
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await expect(page.getByTestId("filter-estimated")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('[data-op] .amount[data-estimated]')).toHaveCount(1);
  await page.goBack();
  await cells.nth(1).getByRole("link").click();
  await expect(page).not.toHaveURL(/est=1/);
  await expect(page.locator("[data-op]")).toHaveCount(1);
  await page.goBack();
  await cells.nth(12).getByRole("link").click(); // the Total cell opens the whole period
  await expect(page).not.toHaveURL(/est=1/);
  await expect(page.locator("[data-op]")).toHaveCount(4);
  await context.close();
});

test("a period past the horizon of the recurrences says how far they are computed; the covered ones say nothing", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Hugo Horizon", "hugo-horizon@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (path: string, data: object) => (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json();
  const main = (await make("accounts", { name: "Main", currency: "EUR", openingBalance: 0 })).id as string;
  // A rule with no end: its occurrences stop at the end of next year. One plain operation makes the year after next an offered period.
  const rule = await page.request.post(`/api/workspaces/${workspaceId}/schedules`, { data: { accountId: main, amount: -9000, startDate: `${year}-01-05`, frequency: "month", description: "Rent" }, headers: from });
  expect(rule.status()).toBe(201);
  await make("operations", { accountId: main, amount: -100, date: `${year + 2}-03-10`, description: "Far", cleared: false });
  const summary = page.locator('[data-section="summary"]');
  const note = summary.locator('[data-note="horizon"]');
  // Next year is covered to its last day: no mention.
  await page.goto(`/w/${workspaceId}?period=${year + 1}`);
  await page.waitForLoadState("networkidle");
  await expect(summary.locator("[data-summary-table]")).toBeVisible();
  await expect(note).toHaveCount(0);
  await expect(summary.locator("[data-beyond-horizon]")).toHaveCount(0);
  // The year after: every month is past the horizon (31 December of next year).
  await page.goto(`/w/${workspaceId}?period=${year + 2}`);
  await page.waitForLoadState("networkidle");
  await expect(summary.locator("[data-summary-table]")).toBeVisible();
  await expect(note).toHaveText(`Partial months: recurrences and projected Budgets computed until 31/12/${year + 1}.`);
  await expect(summary.locator("[data-beyond-horizon]")).toHaveCount(12);
  await expect(summary.locator("[data-beyond-horizon]").first()).toBeVisible();
  // Readable on a phone, and the page does not scroll sideways.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(note).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});

test("a long press on a name of the legend makes that account the Summary's selection: table, address and links follow", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Sol Solo", "sol-solo@example.com");
  const from = { origin: new URL(page.url()).origin };
  const year = new Date().getFullYear();
  const make = async (data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data, headers: from })).json()).id as string;
  const main = await make({ name: "Main", currency: "EUR", openingBalance: 0 });
  const savings = await make({ name: "Savings", currency: "EUR", openingBalance: 0 });
  const cash = await make({ name: "Cash", currency: "EUR", openingBalance: 0 });
  for (const [accountId, amount] of [[main, -1000], [savings, -2000], [cash, -4000]] as const) {
    const op = await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, amount, cleared: false, description: "x", date: `${year}-01-10` }, headers: from });
    expect(op.status()).toBe(201);
  }
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const summary = page.locator('[data-section="summary"]');
  const table = summary.locator("[data-summary-table]");
  const chart = summary.locator("[data-summary-balance]");
  const button = (name: string) => chart.getByRole("button", { name, exact: true });

  await mouseLongPress(page, button("Savings"));
  await expect(page).toHaveURL(new RegExp(`\\?account=${savings}$`));
  await expect(table.locator('[data-total="out"]')).toContainText("€20");
  await expect(table.locator('[data-total="out"]').getByRole("link").first()).toHaveAttribute("href", new RegExp(`account=${savings}`));
  await expect(chart.getByRole("status")).toHaveText("Only Savings is shown.");
  await mouseLongPress(page, button("Savings"));
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}$`));
  await expect(table.locator('[data-total="out"]')).toContainText("€70");
  // A hidden account asked for alone; then a short click still toggles.
  await button("Cash").click();
  await expect(button("Cash")).toHaveAttribute("aria-pressed", "false");
  await mouseLongPress(page, button("Cash"));
  await expect(page).toHaveURL(new RegExp(`\\?account=${cash}$`));
  await button("Main").click();
  await expect(page).toHaveURL(new RegExp(`\\?account=${cash}&account=${main}$|\\?account=${main}&account=${cash}$`));
  await button("Main").press("Shift+Enter");
  await expect(page).toHaveURL(new RegExp(`\\?account=${main}$`));
  await context.close();
});

test("the Balance chart of the Summary follows its period, currency and accounts; its legend is the account filter of the whole Summary", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Bea Balance", "bea-balance@example.com");
  const from = { origin: new URL(page.url()).origin };
  const make = async (path: string, data: object) => (await (await page.request.post(`/api/workspaces/${workspaceId}/${path}`, { data, headers: from })).json()).id as string;
  const main = await make("accounts", { name: "Main", currency: "EUR", openingBalance: 100_000 });
  await make("accounts", { name: "Savings", currency: "EUR", openingBalance: 500_000 });
  const dollars = await make("accounts", { name: "Dollars", currency: "USD", openingBalance: 7_000 });
  const year = new Date().getFullYear();
  const post = (accountId: string, amount: number) => page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, cleared: false, description: "x", amount, date: `${year}-01-10` }, headers: from });
  for (const [id, amount] of [[main, -1000], [main, -300], [dollars, -50]] as const) expect((await post(id, amount)).status()).toBe(201);
  const asked = (period: string) => page.waitForRequest((r) => r.url().includes("/balance-series?") && r.url().includes(period));

  const first = asked(`from=${year}-01-01&to=${year}-12-31`);
  await page.goto(`/w/${workspaceId}`);
  await first;
  const summary = page.locator('[data-section="summary"]');
  const chart = summary.locator("[data-summary-balance]");
  const table = summary.locator("[data-summary-table]");
  await expect(chart.getByRole("group", { name: "Balance over time" })).toBeVisible();
  // Above the table, 375 px or 1280 px wide without sideways scrolling.
  const [chartTop, tableTop] = await Promise.all([chart.boundingBox(), table.boundingBox()]);
  expect(chartTop!.y).toBeLessThan(tableTop!.y);
  await expect(chart.getByRole("button", { name: "Main" })).toHaveAttribute("aria-pressed", "true");
  await expect(chart.getByRole("button", { name: "Savings" })).toBeVisible();
  await expect(chart.getByRole("button", { name: "Dollars" })).toHaveCount(0);

  // No "Accounts" selector, no hint: the legend is the filter. Hiding an account filters the table and the address, and asks the chart for nothing.
  await expect(summary.getByRole("combobox", { name: "Accounts", exact: true })).toHaveCount(0);
  await expect(chart.getByText("Click to hide or show an account")).toHaveCount(0);
  const out = await table.locator('[data-total="out"]').innerText();
  const seriesRequests: string[] = [];
  page.on("request", (r) => r.url().includes("/balance-series?") && seriesRequests.push(r.url()));
  await chart.getByRole("button", { name: "Savings" }).click();
  await expect(chart.getByRole("button", { name: "Savings" })).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(new RegExp(`account=${main}`));
  await expect(chart.getByRole("button", { name: "Main" })).toHaveAttribute("aria-disabled", "true");
  await expect(chart.getByText("One account: the total line is the account's line.")).toBeVisible();
  expect(seriesRequests).toEqual([]);
  // The last one shown cannot be hidden.
  await chart.getByRole("button", { name: "Main" }).click({ force: true });
  await expect(chart.getByRole("button", { name: "Main" })).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(new RegExp(`account=${main}`));
  // The table follows the filter: its drill links carry it.
  await expect(table.locator("a[href*='account=']").first()).toHaveAttribute("href", new RegExp(`account=${main}`));
  // A new period keeps the account hidden; the currency starts over.
  await pick(summary.getByLabel("Period"), "12m");
  await expect(page).toHaveURL(/period=12m/);
  await expect(chart.getByRole("button", { name: "Savings" })).toHaveAttribute("aria-pressed", "false");
  // Showing it back leaves no selection: the address is canonical again and the table is the same as at the start.
  await chart.getByRole("button", { name: "Savings" }).click();
  await expect(chart.getByRole("button", { name: "Savings" })).toHaveAttribute("aria-pressed", "true");
  await expect(page).not.toHaveURL(/account=/);
  expect(out.length).toBeGreaterThan(0);
  const dollarsAsked = asked("currency=USD");
  await pick(summary.getByLabel("Currency"), "USD");
  await dollarsAsked;
  await expect(chart.getByRole("button", { name: "Dollars" })).toHaveAttribute("aria-pressed", "true");

  await page.setViewportSize({ width: 375, height: 800 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await context.close();
});
