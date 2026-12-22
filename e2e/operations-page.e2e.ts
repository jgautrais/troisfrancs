import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

// The Operations page of a workspace (`/w/<id>/operations`): the transactions of every account, opened from the
// workspace menu, with an Account column, an Account filter and a Currency filter kept in the address. Runs after
// auth.e2e.ts (files run in name order), which creates the administrator of `web-open`; sign-up is open there.
// Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own address. The range differs
// from the ones of the other files.
let nextClient = 40;

async function signUp(browser: Browser, name: string, email: string, width = 1280) {
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width, height: 900 },
    extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` },
  });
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

async function post(page: Page, path: string, data: object, status = 201) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status(), path).toBe(status);
  return (await res.json()) as { id: string };
}

/** Two accounts in euros, one in dollars, a category with a subcategory, and six transactions across them. */
async function seedPortfolio(page: Page, workspaceId: string) {
  const api = `/api/workspaces/${workspaceId}`;
  const courant = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 });
  const livret = await post(page, `${api}/accounts`, { name: "Livret", currency: "EUR", openingBalance: 0 });
  const voyage = await post(page, `${api}/accounts`, { name: "Voyage", currency: "USD", openingBalance: 0 });
  const sante = await post(page, `${api}/categories`, { name: "Santé" });
  const pharmacie = await post(page, `${api}/categories/${sante.id}/subcategories`, { name: "Pharmacie" });
  const op = (accountId: string, description: string, amount: number, date: string, filing: object = {}) =>
    post(page, `${api}/operations`, { accountId, description, amount, date, cleared: false, ...filing });
  await op(courant.id, "Loyer", -90000, "2026-03-01");
  await op(courant.id, "Ordonnance", -1500, "2026-03-02", { categoryId: sante.id, subcategoryId: pharmacie.id });
  await op(courant.id, "Médecin", -2500, "2026-03-03", { categoryId: sante.id });
  await op(livret.id, "Intérêts", 1200, "2026-03-04");
  await op(voyage.id, "Hotel", -30000, "2026-03-05");
  await op(voyage.id, "Remboursement", 5000, "2026-03-06");
  return { courant, livret, voyage, sante, pharmacie };
}

const descriptions = (page: Page) => page.locator("[data-op] .jr-link").allInnerTexts();

test("the Operations page opens from the workspace menu and lists every account, with filters kept in the address", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Opale", "opale-ops@example.com");
  const { courant } = await seedPortfolio(page, workspaceId);
  await page.reload();
  await page.waitForLoadState("networkidle");

  // Through the menu, with the keyboard: the entry is a link of the arrow-key order like the others.
  await page.locator("header nav details summary").first().focus();
  await page.keyboard.press("Enter");
  const entry = page.getByRole("link", { name: /^Operations/ });
  await expect(entry).toBeVisible();
  await expect(entry).toHaveAttribute("data-item", "");
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/operations$`));
  await expect(page.getByRole("heading", { name: "Operations", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");

  // The menu marks the current page: Operations here, Accounts on the page of one account.
  const menu = page.locator("header nav details").first();
  await menu.locator("summary").click();
  await expect(menu.getByRole("link", { name: /^Operations/ })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByRole("link", { name: /^Accounts/ })).not.toHaveAttribute("aria-current", /.*/);
  await page.keyboard.press("Escape");
  await page.goto(`/w/${workspaceId}/accounts/${courant.id}`);
  await page.waitForLoadState("networkidle");
  await menu.locator("summary").click();
  await expect(menu.getByRole("link", { name: /^Accounts/ })).toHaveAttribute("aria-current", "page");
  await expect(menu.getByRole("link", { name: /^Operations/ })).not.toHaveAttribute("aria-current", /.*/);
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");

  // Every account, an Account column, no running balance.
  await expect(page.locator("[data-op]")).toHaveCount(6);
  await expect(page.getByRole("columnheader", { name: "Account" })).toBeVisible();
  await expect(page.locator("[data-op]").filter({ hasText: "Hotel" }).locator(".jr-acc")).toHaveText("Voyage");
  await expect(page.getByRole("columnheader", { name: "Balance" })).toHaveCount(0);
  await expect(page.locator(".jr-bal")).toHaveCount(0);

  // Account filter, in the address.
  // A searchable picker, not a native select: type a part of the name, the list narrows, Enter chooses.
  const account = page.getByRole("combobox", { name: "Account", exact: true });
  await account.click();
  const accountList = page.getByRole("listbox", { name: "Filter by account" });
  await expect(accountList.getByRole("option")).toHaveText([/All accounts/, /Courant/, /Livret/, /Voyage/]);
  await expect(accountList.locator(".dot")).toHaveCount(3); // one colour dot per account
  await account.fill("livr");
  await expect(accountList.getByRole("option")).toHaveText([/Livret/]);
  await account.press("Enter");
  // The filter takes several accounts: the list stays open for the next one, Escape closes it.
  await account.press("Escape");
  await expect(page).toHaveURL(/\?account=[0-9A-Za-z]{12}$/);
  await expect(page.locator("[data-op]")).toHaveCount(1);
  expect(await descriptions(page)).toEqual(["Intérêts"]);

  // The currency filter: only the accounts of the currency stay in the account filter, an account of another one goes.
  await pick(page.getByLabel("Currency"), "USD");
  await expect(page).toHaveURL(/\?currency=USD$/);
  await expect(page.locator("[data-op]")).toHaveCount(2);
  expect((await descriptions(page)).sort()).toEqual(["Hotel", "Remboursement"]);
  await account.click();
  await expect(accountList.getByRole("option")).toHaveText([/All accounts/, /Voyage/]);
  await account.press("Escape");

  // Back button, and a reload, return to the previous view.
  await page.goBack();
  await expect(page).toHaveURL(/\?account=/);
  await page.goForward();
  await page.reload();
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await expect(page.getByLabel("Currency")).toHaveAttribute("data-value", "USD");

  // Clearing the filters leaves everything, every date included: the address says so, and keeps it on a reload.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.locator("[data-op]")).toHaveCount(6);
  await expect(page).toHaveURL(/operations\?to=$/);
  await context.close();
});

test("the Account filter takes several accounts, kept in the address, removable one by one", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Mira", "mira-multi@example.com");
  const { courant, livret } = await seedPortfolio(page, workspaceId);
  await page.goto(`/w/${workspaceId}/operations?account=${courant.id}&account=${livret.id}&account=zzzzzzzzzzzz`);
  await page.waitForLoadState("networkidle");
  // The two known accounts count (an unknown one in the address is dropped); the dollar account does not.
  await expect(page.locator("[data-op]")).toHaveCount(4);
  await expect(page).toHaveURL(new RegExp(`\\?account=${courant.id}&account=${livret.id}$`));
  const account = page.getByRole("combobox", { name: "Account", exact: true });
  await expect(page.getByRole("button", { name: "Remove: Courant" })).toBeVisible();
  await page.getByRole("button", { name: "Remove: Courant" }).click();
  await expect(page).toHaveURL(new RegExp(`\\?account=${livret.id}$`));
  await expect(page.locator("[data-op]")).toHaveCount(1);
  // Add one through the list, with the keyboard; the list stays open, the second choice is checked.
  await account.click();
  const list = page.getByRole("listbox", { name: "Filter by account" });
  await expect(list).toHaveAttribute("aria-multiselectable", "true");
  await list.getByRole("option", { name: /Voyage/ }).click();
  await expect(list.getByRole("option", { name: /Voyage/ })).toHaveAttribute("aria-selected", "true");
  await expect(list.getByRole("option", { name: /Livret/ })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`\\?account=${livret.id}&account=[0-9A-Za-z]{12}$`));
  await expect(page.locator("[data-op]")).toHaveCount(3);
  // "All accounts" empties the selection.
  await list.getByRole("option", { name: /All accounts/ }).click();
  await expect(page).toHaveURL(/operations(\?to=)?$/);
  await expect(page.locator("[data-op]")).toHaveCount(6);
  await context.close();
});

test("the subcategory filter offers `No subcategory`, in the address, and the Account page is unchanged", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Perle", "perle-ops@example.com");
  const { courant, sante } = await seedPortfolio(page, workspaceId);
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");

  const category = page.getByRole("combobox", { name: "Category" });
  await category.click();
  await page.getByRole("option", { name: /^Santé/ }).click();
  await category.click();
  await page.getByRole("option", { name: /^No subcategory/ }).click();
  await expect(page).toHaveURL(new RegExp(`\\?category=${sante.id}&subcategory=none$`));
  await expect(page.locator("[data-op]")).toHaveCount(1);
  expect(await descriptions(page)).toEqual(["Médecin"]);

  // A link with it works as is, and `category=none` still means no category.
  await page.goto(`/w/${workspaceId}/operations?category=none`);
  await expect(page.locator("[data-op]")).toHaveCount(4);

  // The page of one account: its balance column is still there, and it has no Account column nor currency filter.
  await page.goto(`/w/${workspaceId}/accounts/${courant.id}`);
  await expect(page.getByRole("columnheader", { name: "Balance" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Account" })).toHaveCount(0);
  await expect(page.getByLabel("Currency")).toHaveCount(0);
  await expect(page.locator("[data-op]")).toHaveCount(3);
  await context.close();
});

test("the currency filter is hidden when the workspace has one currency, and the page fits a 390 px screen", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Quartz", "quartz-ops@example.com", 390);
  const api = `/api/workspaces/${workspaceId}`;
  const a = await post(page, `${api}/accounts`, { name: "Compte nommé de façon très très longue", currency: "EUR", openingBalance: 0 });
  const b = await post(page, `${api}/accounts`, { name: "Second", currency: "EUR", openingBalance: 0 });
  for (const [i, account] of [a, b].entries()) {
    await post(page, `${api}/operations`, { accountId: account.id, description: `Un libellé très long pour vérifier que la page ne déborde pas ${i}`, amount: -1000 - i, date: "2026-03-01", cleared: false });
  }
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await page.getByRole("button", { name: "Filters" }).click();
  await expect(page.getByLabel("Account", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Currency")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await context.close();
});

test("the workspace menu counts categories and payees on the Operations page even when the accounts fail to load", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Jade", "jade-ops@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  await post(page, `${api}/categories`, { name: "Santé" });
  await post(page, `${api}/payees`, { name: "Pharmacie du coin" });
  await page.route(`**${api}/accounts*`, (route) => route.abort());
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.locator("header nav details summary").first().click();
  await expect(page.getByLabel("1 categories")).toBeVisible();
  await expect(page.getByLabel("1 payees")).toBeVisible();
  await context.close();
});

test("on the Operations page and the Account page every cell sits under its column header, whatever the row holds", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Onyx", "onyx-ops@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  const courant = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 });
  const sante = await post(page, `${api}/categories`, { name: "Santé" });
  const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const op = (description: string, amount: number, date: string, filing: object = {}) =>
    post(page, `${api}/operations`, { accountId: courant.id, description, amount, date, cleared: false, ...filing });
  // A late row, future rows with and without category, a plain row; amounts of very different widths.
  await op("Retard", -14300, iso(-3), { categoryId: sante.id });
  await op("À venir", 45000, iso(5));
  await op("À venir catégorisé", -2200000, iso(6), { categoryId: sante.id });
  await op("Passé", -500, iso(-40), { categoryId: sante.id });

  // Left edge of each cell against its header (the amount: right edge), then the same on every row.
  async function expectAligned(columns: [string, string][], where: string) {
    for (const [head, body] of columns) {
      const h = (await page.locator(`.jr-head ${head}`).boundingBox())!;
      const cells = await page.locator(`[data-op] ${body}`).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => ({ x: Math.round(b.x), right: Math.round(b.right) })));
      expect(cells.length, `${where} ${body}`).toBe(4);
      const edge = body === ".jr-amt" ? "right" : "x";
      const want = Math.round(edge === "right" ? h.x + h.width : h.x);
      for (const c of cells) expect(Math.abs(c[edge] - want), `${where}: ${body} ${edge} ${c[edge]} against header ${want}`).toBeLessThanOrEqual(12);
      for (const c of cells) expect(c[edge], `${where}: ${body} moves between rows`).toBe(cells[0][edge]);
    }
  }
  async function expectTags(where: string) {
    // The pointing tag stays inside the description cell and ends at the same place on every row.
    const tags = await page.locator("[data-op] .jr-desc .jr-tag").evaluateAll((els) => els.map((e) => ({ tag: Math.round(e.getBoundingClientRect().right), desc: Math.round(e.closest(".jr-desc")!.getBoundingClientRect().right) })));
    expect(tags.length, `${where} tags`).toBeGreaterThan(1);
    for (const t of tags) expect(t.tag, `${where}: tag inside description`).toBeLessThanOrEqual(t.desc);
    for (const t of tags) expect(t.tag, `${where}: tag moves between rows`).toBe(tags[0].tag);
  }

  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(4);
  await expectAligned([[".col-category", ".jr-cat"], [".col-account", ".jr-acc"], [".col-amount", ".jr-amt"]], "operations, by day");
  await pick(page.getByLabel("Sort by"), "amount:desc"); // a flat list: dates and tags in the rows
  await expect(page.locator("[data-op] .jr-date")).toHaveCount(4);
  await expectAligned([[".col-category", ".jr-cat"], [".col-account", ".jr-acc"], [".col-amount", ".jr-amt"]], "operations, flat");
  await expectTags("operations, flat");

  await page.goto(`/w/${workspaceId}/accounts/${courant.id}?sort=amount&dir=desc`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(4);
  await expectAligned([[".col-category", ".jr-cat"], [".col-amount", ".jr-amt"]], "account");
  await context.close();
});

/** Transfer between two accounts, through the API; returns its id and the ids of its two sides. */
async function transfer(page: Page, workspaceId: string, body: { sourceAccountId: string; targetAccountId: string; amount: number; date: string; description?: string; cleared?: boolean }) {
  return (await post(page, `/api/workspaces/${workspaceId}/transfers`, body)) as unknown as { id: string; sourceOperationId: string; targetOperationId: string };
}

test("a transfer is one neutral row on the Operations page, one signed row on the page of an account", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Topaze", "topaze-ops@example.com");
  const { courant, livret } = await seedPortfolio(page, workspaceId);
  const t = await transfer(page, workspaceId, { sourceAccountId: courant.id, targetAccountId: livret.id, amount: 20000, date: "2026-03-07", description: "Épargne mars" });
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");

  // One row for the pair: "Courant → Livret", unsigned amount, one pointing box, dash for the category.
  await expect(page.locator("[data-op]")).toHaveCount(7);
  const row = page.locator(`[data-op="${t.sourceOperationId}"]`);
  await expect(page.locator(`[data-op="${t.targetOperationId}"]`)).toHaveCount(0);
  await expect(row).toContainText("Épargne mars");
  await expect(row.locator(".jr-acc")).toContainText("Courant → Livret");
  await expect(row.locator(".jr-amt .amount")).toHaveAttribute("data-tone", "neutral");
  await expect(row.locator(".jr-amt")).not.toContainText("−");
  await expect(row.getByRole("checkbox")).toHaveCount(1);

  // The pointing box changes both sides.
  await row.getByRole("checkbox").click();
  await expect(row.getByRole("checkbox")).toBeChecked();
  const sides = async () => (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?accountId=${courant.id}&accountId=${livret.id}&direction=in&type=transfer`)).json()).operations;
  // The box is ticked before the request ends: poll the server.
  await expect.poll(async () => (await sides())[0]?.cleared).toBe(true);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.locator(`[data-op="${t.sourceOperationId}"]`).getByRole("checkbox")).toBeChecked();

  // The page of an account shows its side, signed and named after the other account.
  await page.goto(`/w/${workspaceId}/accounts/${courant.id}`);
  await page.waitForLoadState("networkidle");
  const side = page.locator(`[data-op="${t.sourceOperationId}"]`);
  await expect(side).toContainText("Transfer to Livret");
  await expect(side.locator(".jr-amt")).toContainText("−");
  await page.goto(`/w/${workspaceId}/accounts/${livret.id}`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator(`[data-op="${t.targetOperationId}"]`)).toContainText("Transfer from Courant");
  await expect(page.locator(`[data-op="${t.targetOperationId}"] .jr-amt`)).not.toContainText("−");
  await context.close();
});

test("deleting a transfer from the list removes both sides, and Undo brings the whole transfer back", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rubis", "rubis-ops@example.com");
  const { courant, livret } = await seedPortfolio(page, workspaceId);
  const t = await transfer(page, workspaceId, { sourceAccountId: courant.id, targetAccountId: livret.id, amount: 20000, date: "2026-03-07", description: "Épargne mars" });
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(7);
  await page.locator(`[data-op="${t.sourceOperationId}"]`).focus();
  await page.keyboard.press("Delete");
  await expect(page.getByText("Transfer deleted.")).toBeVisible();
  await expect(page.locator("[data-op]")).toHaveCount(6);
  const count = async (id: string) => (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?accountId=${id}&type=transfer`)).json()).total;
  expect([await count(courant.id), await count(livret.id)]).toEqual([0, 0]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Transfer restored.")).toBeVisible();
  await expect(page.locator("[data-op]")).toHaveCount(7);
  expect([await count(courant.id), await count(livret.id)]).toEqual([1, 1]);
  await expect(page.locator("[data-op]").filter({ hasText: "Épargne mars" }).locator(".jr-acc")).toContainText("Courant → Livret");
  await context.close();
});

test("the Type filter is in the address, a category filter never lists a transfer, and the page fits 390 px", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Agate", "agate-ops@example.com", 390);
  const { courant, livret } = await seedPortfolio(page, workspaceId);
  await transfer(page, workspaceId, { sourceAccountId: courant.id, targetAccountId: livret.id, amount: 20000, date: "2026-03-07", description: "Un virement avec un libellé vraiment très très long pour la largeur du téléphone" });
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: "Filters" }).click();
  await pick(page.locator("#filter-type"), "transfer");
  await expect(page).toHaveURL(/\?type=transfer$/);
  await expect(page.locator("[data-op]")).toHaveCount(1);
  await pick(page.locator("#filter-type"), "operation");
  await expect(page).toHaveURL(/\?type=operation$/);
  await expect(page.locator("[data-op]")).toHaveCount(6);
  await page.goBack();
  await expect(page).toHaveURL(/\?type=transfer$/);
  await expect(page.locator("[data-op]")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // "No category" lists the operations without one, never the transfer.
  await page.goto(`/w/${workspaceId}/operations?category=none`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(4);
  await expect(page.locator("[data-op]").filter({ hasText: "Un virement" })).toHaveCount(0);
  await context.close();
});

test("a transfer is one row with one pointing box in the home lists, and its accounts read in full on a desktop table", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Beryl", "beryl-ops@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  const courant = await post(page, `${api}/accounts`, { name: "Compte courant", currency: "EUR", openingBalance: 0 });
  const livret = await post(page, `${api}/accounts`, { name: "Livret A de Jérémy", currency: "EUR", openingBalance: 0 });
  const t = await transfer(page, workspaceId, { sourceAccountId: courant.id, targetAccountId: livret.id, amount: 20000, date: "2026-03-07", description: "Épargne mars" });

  // Operations page, 1280 px: the target is whole, on its own line under the source.
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  const target = page.locator(`[data-op="${t.sourceOperationId}"] .jr-acc > span`).nth(1);
  await expect(target).toHaveText("→ Livret A de Jérémy");
  expect(await target.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

  // Home: one merged row in "À pointer", counted once, neutral, and pointing it points both sides.
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
  const todo = page.locator('[data-section="todo"]');
  await expect(todo.locator("[data-op]")).toHaveCount(1);
  await expect(page.locator(`[data-op="${t.targetOperationId}"]`)).toHaveCount(0);
  const row = todo.locator(`[data-op="${t.sourceOperationId}"]`);
  await expect(row).toContainText("Épargne mars");
  await expect(row.locator(".op-acct")).toContainText("Compte courant → Livret A de Jérémy");
  await expect(row.locator(".op-amt .amount")).toHaveAttribute("data-tone", "neutral");
  await expect(row.getByRole("checkbox")).toHaveCount(1);
  await row.getByRole("checkbox").click();
  const pointed = async (id: string) => (await (await page.request.get(`${api}/operations?accountId=${id}&type=transfer&cleared=yes`)).json()).total;
  await expect.poll(async () => [await pointed(courant.id), await pointed(livret.id)]).toEqual([1, 1]);
  await expect(page.locator('[data-section="recent"] [data-op]')).toHaveCount(0); // March is older than 7 days: it leaves the page
  await context.close();
});

test("the Operations page opens with To set to the end of next month, which can be changed or cleared, and a dated address keeps its date, and so does an account page", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dora", "dora-default-to@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  const account = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 });
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const now = new Date();
  const lastOfNext = new Date(now.getFullYear(), now.getMonth() + 2, 0);
  const firstAfter = new Date(now.getFullYear(), now.getMonth() + 2, 1);
  const op = (description: string, date: string) => post(page, `${api}/operations`, { accountId: account.id, description, amount: -1000, date, cleared: false });
  await op("Soon", iso(now));
  await op("Last day", iso(lastOfNext));
  await op("Later", iso(firstAfter));
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  // The default shows in the field, counts as a filter, and stays out of the address.
  await expect(page.locator("#filter-to")).toHaveValue(iso(lastOfNext));
  await expect(page.getByRole("button", { name: "Clear filters" }).first()).toBeVisible();
  await expect(page).toHaveURL(/operations$/);
  expect(await descriptions(page)).toEqual(["Soon", "Last day"].reverse());
  // The page keeps its look: grouped by day, with the day headers and totals (an upper date never cuts a day in two).
  await expect(page.locator(".jr-day")).toHaveCount(2);
  await expect(page.locator("[data-op] .jr-date")).toHaveCount(0);
  // Another filter flattens it, as before.
  await pick(page.locator("#filter-cleared"), "no");
  await expect(page.locator(".jr-day")).toHaveCount(0);
  await pick(page.locator("#filter-cleared"), "all");
  await expect(page.locator(".jr-day")).toHaveCount(2);
  // Changing it goes in the address.
  await page.locator("#filter-to").fill(iso(firstAfter));
  await expect(page).toHaveURL(new RegExp(`to=${iso(firstAfter)}$`));
  await expect(page.locator("[data-op]")).toHaveCount(3);
  // Clearing it means every date, and holds on a reload.
  await page.locator("#filter-to").fill("");
  await expect(page).toHaveURL(/operations\?to=$/);
  await expect(page.locator("[data-op]")).toHaveCount(3);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#filter-to")).toHaveValue("");
  await expect(page.locator("[data-op]")).toHaveCount(3);
  // An address with a date keeps it.
  await page.goto(`/w/${workspaceId}/operations?to=${iso(now)}`);
  await expect(page.locator("#filter-to")).toHaveValue(iso(now));
  await expect(page.locator("[data-op]")).toHaveCount(1);
  // The account page has the same default, still grouped by day and still showing the running balance; clearing it shows every date.
  await page.goto(`/w/${workspaceId}/accounts/${account.id}`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#filter-to")).toHaveValue(iso(lastOfNext));
  await expect(page).toHaveURL(/accounts\/[^?]+$/);
  await expect(page.locator("[data-op]")).toHaveCount(2);
  await expect(page.locator(".jr-day")).toHaveCount(2);
  await expect(page.getByRole("columnheader", { name: "Balance" })).toBeVisible();
  await page.locator("#filter-to").fill("");
  await expect(page).toHaveURL(/accounts\/[^?]+\?to=$/);
  await expect(page.locator("[data-op]")).toHaveCount(3);
  await context.close();
});
