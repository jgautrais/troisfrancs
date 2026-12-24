import { expect, test, type Browser, type Page } from "@playwright/test";
import { addTransaction, chooseWorkspace, menuLink, sideMenu } from "./navigation";

// The accounts listed in the side menu: rows and current mark, folding, height and scroll rules, and balances that follow
// every change without a page load. Runs after auth.e2e.ts (sign-up is open on `web-open`).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

async function signUp(browser: Browser, name: string, email: string, address: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-forwarded-for": address } });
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

async function post(page: Page, path: string, data: object): Promise<string> {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}

const account = (page: Page, workspaceId: string, name: string, openingBalance: number, currency = "EUR") =>
  post(page, `/api/workspaces/${workspaceId}/accounts`, { name, currency, openingBalance });

const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const listed = (page: Page) => sideMenu(page).getByRole("list", { name: "List of accounts" });
const rowOf = (page: Page, name: string) => listed(page).getByRole("link").filter({ has: page.getByTitle(name, { exact: true }) });
const chevron = (page: Page) => sideMenu(page).getByRole("button", { name: "List of accounts" });
const frame = (page: Page) => sideMenu(page).locator(".frame");
const money = (cents: number, symbol = "€") =>
  new RegExp(`${symbol}${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }).replace(".", "\\.")}`);

async function type(field: import("@playwright/test").Locator, digits: string) {
  await field.click();
  for (let i = 0; i < 8; i++) await field.press("Backspace");
  await field.pressSequentially(digits);
}

test("the accounts in the menu: rows, current mark, folding, height and scroll rules", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Lena List", "lena-list@example.com", "198.51.100.252");
  try {
    // No account: the entry alone.
    await expect(menuLink(page, /^Accounts/)).toBeVisible();
    await expect(chevron(page)).toHaveCount(0);
    const savings = await account(page, workspaceId, "Savings", 50000);
    await account(page, workspaceId, "Main", 100000);
    await page.reload();
    await expect(listed(page).getByRole("link")).toHaveText([/Main.*€1,000\.00/, /Savings.*€500\.00/]);

    // On the page of an account its row is marked, not the entry; folded, the entry is.
    await rowOf(page, "Savings").click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/accounts/${savings}$`));
    await expect(rowOf(page, "Savings")).toHaveAttribute("aria-current", "page");
    await expect(menuLink(page, /^Accounts/)).not.toHaveAttribute("aria-current", "page");
    await expect(chevron(page)).toHaveAttribute("aria-expanded", "true");
    await chevron(page).click();
    await expect(chevron(page)).toHaveAttribute("aria-expanded", "false");
    await expect(listed(page)).toBeHidden();
    await expect(menuLink(page, /^Accounts/)).toHaveAttribute("aria-current", "page");
    await page.reload();
    await expect(chevron(page)).toHaveAttribute("aria-expanded", "false");
    await expect(listed(page)).toBeHidden();
    await chevron(page).click();
    await menuLink(page, /^Accounts/).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/accounts$`));

    // The menu folded to its icons has no list.
    await sideMenu(page).getByRole("button", { name: "Collapse the menu" }).click();
    await expect(chevron(page)).toHaveCount(0);
    await expect(listed(page)).toHaveCount(0);
    await sideMenu(page).getByRole("button", { name: "Expand the menu" }).click();

    // Twelve accounts at 800px high: the pages after Accounts stay in view, the list scrolls alone.
    for (let i = 3; i <= 11; i++) await account(page, workspaceId, `Spare ${String(i).padStart(2, "0")}`, 100);
    const last = await account(page, workspaceId, "Zulu", 100);
    await page.goto(`/w/${workspaceId}`);
    await expect(listed(page).getByRole("link")).toHaveCount(12);
    for (const name of [/^Recurrences/, /^Budgets/, /^Categories/, /^Payees/]) await expect(menuLink(page, name)).toBeInViewport({ ratio: 1 });
    const pages = sideMenu(page).locator(".pages");
    expect(await pages.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
    expect(await listed(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(0);
    await expect(frame(page)).toHaveAttribute("data-below", "");
    await expect(frame(page)).not.toHaveAttribute("data-above", "");
    await listed(page).evaluate((e) => (e.scrollTop = 40));
    await expect(frame(page)).toHaveAttribute("data-above", "");
    await expect(frame(page)).toHaveAttribute("data-below", "");
    await listed(page).evaluate((e) => (e.scrollTop = e.scrollHeight));
    await expect(frame(page)).not.toHaveAttribute("data-below", "");
    await expect(frame(page)).toHaveAttribute("data-above", "");

    // Arriving on an account further down shows its row; the page does not move. The keyboard reaches every row.
    await page.goto(`/w/${workspaceId}/accounts/${last}`);
    await expect(rowOf(page, "Zulu")).toBeInViewport({ ratio: 0.95 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await rowOf(page, "Main").focus();
    await expect(rowOf(page, "Main")).toBeInViewport({ ratio: 1 });

    // A window too low for three rows and the entries: the pages zone scrolls, the list keeps three rows.
    await page.setViewportSize({ width: 1280, height: 540 });
    expect(await listed(page).evaluate((e) => e.clientHeight)).toBeGreaterThanOrEqual(3 * 36);
    expect(await pages.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(0);
    await page.setViewportSize({ width: 1280, height: 800 });

    // Fifty accounts, a long name, seven digits, a negative balance, another currency: nothing sticks out, amounts whole.
    const long = "An account with a very long name xxxxxxx";
    await account(page, workspaceId, long, -123456789);
    await account(page, workspaceId, "Aardvark", 987654321, "CHF");
    for (let i = 15; i <= 50; i++) await account(page, workspaceId, `Bulk ${i}`, 0);
    await page.reload();
    await expect(listed(page).getByRole("link")).toHaveCount(50);
    await expect(rowOf(page, long)).toContainText("1,234,567.89");
    await expect(rowOf(page, "Aardvark")).toContainText(/CHF\s9,876,543\.21/);
    for (const zone of [sideMenu(page), pages, listed(page)]) expect(await zone.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    for (const amount of await listed(page).locator(".amount").all()) expect(await amount.evaluate((e) => e.getBoundingClientRect().right <= e.closest("ul")!.getBoundingClientRect().right)).toBe(true);
  } finally {
    await context.close();
  }
});

test("the balances of the menu follow every change without a page load", async ({ browser }) => {
  test.setTimeout(240_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Fanny Follow", "fanny-follow@example.com", "198.51.100.253");
  try {
    const api = `/api/workspaces/${workspaceId}`;
    const main = await account(page, workspaceId, "Main", 100000);
    await account(page, workspaceId, "Savings", 0);
    await post(page, `${api}/operations`, { accountId: main, amount: -1000, date: day(), description: "Alpha", cleared: false });
    await post(page, `${api}/operations`, { accountId: main, amount: -2000, date: day(-10), description: "Old", cleared: false });
    const made = await page.request.post("/api/workspaces", { data: { name: "Zoo" }, headers: fromApp(page) });
    expect(made.status()).toBe(201);
    const body = await made.json();
    const zoo = (body.id ?? body.workspace.id) as string;
    await account(page, zoo, "Elsewhere", 4200);
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");

    // Set on each page once loaded: still there after an action, the document was not loaded again.
    const mark = async () => {
      await page.waitForLoadState("networkidle");
      await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
    };
    const go = async (link: import("@playwright/test").Locator, address: RegExp) => {
      await link.click();
      await expect(page).toHaveURL(address);
      await mark();
    };
    await mark();

    let total = 97000;
    const mainRow = rowOf(page, "Main");
    const shows = async () => {
      await expect(mainRow).toContainText(money(total));
      expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
    };
    // A transaction added behind the back of the page: it shows only if the action that follows reads the balances again.
    const unseen = async () => {
      await post(page, `${api}/operations`, { accountId: main, amount: 100, date: day(), description: "Unseen", cleared: false });
      total += 100;
    };
    await shows();
    const row = (text: string) => page.locator("[data-op]").filter({ hasText: text });
    const dialog = page.locator("dialog.sheet");

    // Home: clearing a late row, then the Undo of its message.
    await unseen();
    await row("Old").getByRole("checkbox").click();
    await shows();
    await unseen();
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    await shows();

    // Operations: clearing and unclearing.
    await go(menuLink(page, "Operations"), /\/operations$/);
    for (let i = 0; i < 2; i++) {
      await expect(row("Alpha")).toBeVisible();
      await unseen();
      await row("Alpha").getByRole("checkbox").click();
      await shows();
    }

    // The counts follow a write of the page too.
    await expect(menuLink(page, /^Payees/)).toContainText("0");
    await post(page, `${api}/payees`, { name: "Unseen payee" });
    await row("Alpha").getByRole("checkbox").click();
    await expect(menuLink(page, /^Payees/)).toContainText("1");

    // The page of the account: add, edit, delete, restore.
    await go(mainRow, /\/accounts\/[^/]+$/);
    await addTransaction(page);
    await type(dialog.locator("#operation-amount"), "500");
    await dialog.getByLabel("Description").fill("Bread");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    total -= 500;
    await shows();
    await row("Bread").getByRole("button", { name: "Bread" }).click();
    await type(dialog.locator("#operation-amount"), "700");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    total -= 200;
    await shows();
    await row("Bread").getByRole("button", { name: "Bread" }).click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    total += 700;
    await shows();
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    total -= 700;
    await shows();

    // A transfer moves both accounts.
    await addTransaction(page);
    await dialog.locator(".mode-option", { hasText: "Transfer" }).click();
    await type(dialog.locator("#operation-amount"), "2500");
    await dialog.getByRole("combobox", { name: "To account" }).click();
    await dialog.getByRole("option", { name: /Savings/ }).click();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    total -= 2500;
    await shows();
    await expect(rowOf(page, "Savings")).toContainText("€25.00");

    // A recurrence: created (its first occurrence is today), then deleted.
    await go(menuLink(page, /^Recurrences/), /\/recurrences$/);
    await page.getByTestId("add-recurrence").click();
    await type(dialog.locator("#operation-amount"), "300");
    await dialog.locator("#operation-description").fill("Rent");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    total -= 300;
    await shows();
    await unseen();
    await page.getByRole("button", { name: "Delete: Rent" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete the recurrence" }).click();
    total += 300;
    await shows();

    // Accounts: created, renamed, recoloured, currency and opening balance changed, deleted.
    await go(menuLink(page, /^Accounts/), /\/accounts(\?.*)?$/);
    await page.getByLabel("New account", { exact: true }).fill("Cash");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(rowOf(page, "Cash")).toContainText("€0.00");
    const pane = page.locator(".detail-pane");
    await pane.getByLabel("Account name").fill("Wallet");
    await pane.getByRole("button", { name: "Save" }).first().click();
    await expect(rowOf(page, "Wallet")).toBeVisible();
    const dot = () => rowOf(page, "Wallet").locator(".dot").evaluate((e) => getComputedStyle(e).backgroundColor);
    const before = await dot();
    await pane.locator("label.swatch-option", { hasText: "Plum" }).click();
    await expect.poll(dot).not.toBe(before);
    await pane.getByRole("combobox", { name: "Currency" }).fill("GBP");
    await pane.getByRole("combobox", { name: "Currency" }).press("Enter");
    await expect(rowOf(page, "Wallet")).toContainText("£0.00");
    await pane.getByLabel("Opening balance").pressSequentially("98765");
    await pane.getByRole("button", { name: "Save" }).last().click();
    await expect(rowOf(page, "Wallet")).toContainText("£987.65");
    await pane.getByRole("button", { name: "Delete “Wallet”" }).click();
    await page.getByRole("dialog").getByLabel(/retype/).fill("wallet");
    await page.getByRole("dialog").getByRole("button", { name: "Delete permanently" }).click();
    await expect(rowOf(page, "Wallet")).toHaveCount(0);
    await shows();

    // Another workspace chosen on Settings: its accounts replace those of the first.
    await go(sideMenu(page).getByRole("link", { name: "Settings" }), /\/settings$/);
    await chooseWorkspace(page, "Zoo");
    await expect(listed(page).getByRole("link")).toHaveText([/Elsewhere.*€42\.00/]);
    expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
  } finally {
    await context.close();
  }
});
