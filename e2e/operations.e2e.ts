import { expect, test, type APIResponse, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { pick } from "./select-menu";
import { addAccount, chooseCurrency } from "./accounts";

// Transactions of an account (the "operations" of the code): add, edit, clear, delete with undo, the table of an
// account, the lists of the home page, the locked currency, the deletion of an account and the isolation between
// users. Runs after auth.e2e.ts (files run in name order), which creates the administrator of `web-open`; sign-up is
// open there, and each story has its own users. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own address (the browser is on
// a trusted Docker range, so the app believes X-Forwarded-For). The range differs from the one of the accounts file.
let nextClient = 100;
const clientAddress = () => ({ "x-forwarded-for": `198.51.100.${nextClient++}` });

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: clientAddress() });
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

/** The calendar day `offset` days from today, in the time zone of the browser (the app's "today"). */
function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The accounts of a workspace through the API. */
async function accountList(page: Page, workspaceId: string): Promise<{ id: string; name: string }[]> {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=${day()}`);
  expect(res.status()).toBe(200);
  return (await res.json()).accounts;
}

/** The accounts of a workspace through the API, by name. */
async function accountIds(page: Page, workspaceId: string): Promise<Record<string, string>> {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=${day()}`);
  expect(res.status()).toBe(200);
  const accounts = (await res.json()).accounts as { id: string; name: string }[];
  return Object.fromEntries(accounts.map((a) => [a.name, a.id]));
}

type Seed = { accountId: string; amount: number; date: string; description: string; cleared: boolean };

/** Creates transactions through the API (fast set-up of the stories that are not about the dialog). */
async function seed(page: Page, workspaceId: string, rows: Seed[]): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const res = await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: row, headers: fromApp(page) });
    expect(res.status()).toBe(201);
    ids.push((await res.json()).id);
  }
  return ids;
}

const list = async (page: Page, workspaceId: string, query = "") => {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50${query}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { operations: { id: string; description: string; accountId: string }[]; total: number };
};

const rowOf = (page: Page, description: string) => page.locator("[data-op]").filter({ hasText: description });
const headline = (page: Page, which: "balance" | "cleared" | "projected" | "net") => page.locator(`dl [data-balance="${which}"]`);

test.describe.serial("transactions of an account", () => {
  test.setTimeout(60_000 * slow);
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;
  const home = () => page.goto(`/w/${workspaceId}`).then(() => page.waitForLoadState("networkidle"));

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Gina Ledger", "gina@example.com"));
    await addAccount(page, "Main"); // 1,000.00 EUR
  });
  test.afterAll(async () => {
    await context.close();
  });

  test("an empty account offers to add a transaction, which starts negative and moves the balances", async () => {
    await page.locator('[data-account="Main"] a').click();
    await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
    await expect(page.locator('[data-empty="operations"]')).toContainText("No transaction on this account");
    await expect(headline(page, "balance")).toContainText("€1,000.00");

    await page.locator('[data-empty="operations"]').getByRole("button", { name: "Add" }).click();
    const dialog = page.getByRole("dialog", { name: "New transaction" });
    // The sign starts negative: most transactions are expenses.
    await expect(dialog.getByRole("button", { name: "Negative amount" })).toHaveAttribute("aria-pressed", "true");
    // Leaving the empty amount shows no error; it is reported on submit.
    await dialog.getByLabel("Description").focus();
    await expect(dialog.getByText("Enter an amount.")).toHaveCount(0);
    // An empty amount, then an empty description, are refused, the sheet stays open.
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Enter an amount." })).toBeVisible();
    await expect(dialog.locator("#operation-amount")).toBeFocused();
    await dialog.locator("#operation-amount").pressSequentially("1");
    await expect(dialog.getByText("Enter an amount.")).toHaveCount(0);
    await dialog.locator("#operation-amount").press("Backspace");
    await dialog.locator("#operation-amount").pressSequentially("1250");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Enter a payee or a description" })).toBeVisible();
    await dialog.getByLabel("Description").fill("Groceries");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(page.getByRole("status").filter({ hasText: "Transaction saved." })).toBeVisible();
    await expect(rowOf(page, "Groceries")).toContainText(/[−-]€12\.50/);
    // Dated today, so it counts in the balance; not cleared, so not in the cleared balance.
    await expect(headline(page, "balance")).toContainText("€987.50");
    await expect(headline(page, "cleared")).toContainText("€1,000.00");
  });

  test("editing changes a transaction, and clearing it from the table moves the cleared balance", async () => {
    await rowOf(page, "Groceries").getByRole("button", { name: "Groceries" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit transaction" });
    await expect(dialog.getByLabel("Description")).toHaveValue("Groceries");
    await dialog.getByLabel("Description").fill("Groceries and wine");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(rowOf(page, "Groceries and wine")).toBeVisible();

    const box = rowOf(page, "Groceries and wine").getByRole("checkbox");
    await expect(box).not.toBeChecked();
    await box.click();
    await expect(box).toBeChecked();
    await expect(headline(page, "cleared")).toContainText("€987.50");
    await page.reload();
    await expect(rowOf(page, "Groceries and wine").getByRole("checkbox")).toBeChecked();
  });

  test("the home lists gather what is to clear and what was cleared, and clearing moves a row without reloading", async () => {
    const [main] = [(await accountIds(page, workspaceId)).Main];
    await seed(page, workspaceId, [
      { accountId: main, amount: -6000, date: day(-3), description: "Electricity", cleared: false },
      { accountId: main, amount: -50000, date: day(2), description: "Rent", cleared: false },
      { accountId: main, amount: 2000, date: day(-30), description: "Old refund", cleared: false },
      { accountId: main, amount: 200000, date: day(-2), description: "Salary", cleared: true },
      { accountId: main, amount: -900, date: day(20), description: "Far away", cleared: false },
      { accountId: main, amount: -1500, date: day(-4), description: "Phone", cleared: false },
    ]);
    await home();
    const todo = page.locator('[data-section="todo"]');
    const recent = page.locator('[data-section="recent"]');
    // Late ones are included, whatever their age; what is more than 7 days ahead is not.
    for (const d of ["Electricity", "Rent", "Old refund"]) await expect(todo).toContainText(d);
    await expect(todo).not.toContainText("Far away");
    // The late tag sits in the header of the day, not in the rows.
    await expect(todo.locator(".op-day .op-tag-late").first()).toContainText("late");
    await expect(todo.locator(".op-row .op-tag-late")).toHaveCount(0);
    await expect(recent).toContainText("Salary");
    await expect(recent).toContainText("Groceries and wine");
    await expect(recent).not.toContainText("Electricity");

    // Clear "Phone": same page (a marker survives), the row changes section.
    await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
    await todo.getByRole("checkbox", { name: /^Cleared: Phone/ }).click();
    await expect(recent).toContainText("Phone");
    await expect(todo).not.toContainText("Phone");
    // "Rent" is dated ahead: once cleared it fits neither list, and the page says so.
    await todo.getByRole("checkbox", { name: /^Cleared: Rent/ }).click();
    await expect(todo).not.toContainText("Rent");
    await expect(recent).not.toContainText("Rent");
    // Clearing one that is older than 7 days: it leaves the page, and says so.
    await todo.getByRole("checkbox", { name: /^Cleared: Old refund/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Cleared: it no longer appears here." })).toBeVisible();
    await expect(todo).not.toContainText("Old refund");
    await expect(recent).not.toContainText("Old refund");
    expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
    // The server agrees.
    await page.reload();
    await expect(page.locator('[data-section="recent"]')).toContainText("Phone");
    await expect(page.locator('[data-section="todo"]')).not.toContainText("Phone");
  });

  test("a deleted transaction can be restored with Undo", async () => {
    await page.locator('[data-account="Main"] a').click();
    await expect(rowOf(page, "Electricity")).toBeVisible();
    await rowOf(page, "Electricity").getByRole("button", { name: "Electricity" }).click();
    await page.getByRole("dialog", { name: "Edit transaction" }).getByRole("button", { name: "Delete" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Transaction deleted." });
    await expect(toast).toBeVisible();
    await expect(rowOf(page, "Electricity")).toHaveCount(0);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Transaction restored." })).toBeVisible();
    await expect(rowOf(page, "Electricity")).toBeVisible();
    await expect(rowOf(page, "Electricity").getByRole("checkbox")).not.toBeChecked();
  });

  test("the sort and the filters live in the address and survive a reload, and the search ignores accents", async () => {
    const { Main } = await accountIds(page, workspaceId);
    await seed(page, workspaceId, [{ accountId: Main, amount: -350, date: day(-1), description: "Café du coin", cleared: false }]);
    await page.reload();
    await expect(rowOf(page, "Café du coin")).toBeVisible();
    // By default: sorted by date, with the running balance.
    await expect(page.locator('[data-note="no-balance"]')).toHaveCount(0);

    await page.getByLabel("Search").fill("cafe");
    await expect(page).toHaveURL(/q=cafe/);
    await expect(page.locator("[data-op]")).toHaveCount(1);
    await expect(rowOf(page, "Café du coin")).toBeVisible();

    await page.getByLabel("Search").fill("");
    await expect(page).not.toHaveURL(/q=/);
    // The filters are folded behind a button on a narrow screen only: the selects exist either way.
    await pick(page.locator("#filter-cleared"), "no");
    await pick(page.locator("#filter-direction"), "out");
    await pick(page.locator("#filter-sort"), "amount:asc");
    await expect(page).toHaveURL(/cleared=no/);
    await expect(page).toHaveURL(/direction=out/);
    await expect(page).toHaveURL(/sort=amount/);
    // A sorted or filtered table has no running balance.
    await expect(page.locator('[data-note="no-balance"]')).toBeVisible();
    await expect(rowOf(page, "Groceries and wine")).toHaveCount(0); // cleared
    await expect(page.locator("[data-op]").first()).toContainText("Electricity"); // −60.00, the smallest
    await expect(page.locator("[data-op]")).toHaveCount(3); // Electricity, Far away, Café du coin

    // Reloading gives the same view back.
    await page.reload();
    await expect(page.locator("#filter-cleared")).toHaveAttribute("data-value", "no");
    await expect(page.locator("#filter-direction")).toHaveAttribute("data-value", "out");
    await expect(page.locator("#filter-sort")).toHaveAttribute("data-value", "amount:asc");
    await expect(page.locator("[data-op]")).toHaveCount(3);
    await expect(page.locator("[data-op]").first()).toContainText("Electricity");
    // On the account page "Reset" replaces "Clear filters".
    await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
    await page.getByTestId("reset-display").click();
    await expect(page).not.toHaveURL(/cleared=|direction=/);
  });

  test("the account page shows income minus expenses of the period, and Reset restores the default display", async () => {
    // The header carries the figure of the month, in the currency of the account.
    await expect(headline(page, "net")).toContainText(/€/);
    await expect(headline(page, "net")).toContainText("Income − expenses");
    // Nothing differs from the default display yet: the button is only there while something differs.
    const reset = page.getByTestId("reset-display");
    // The previous story reset the display, end date included: it is the default one.
    await expect(reset).toHaveCount(0);
    // A projection, a filter, a sort and an end date: each one shows it.
    await pick(page.locator("#projection"), { index: 1 });
    await expect(reset).toBeVisible();
    await pick(page.locator("#filter-cleared"), "yes");
    await pick(page.locator("#filter-sort"), "amount:asc");
    await page.locator("#filter-to").fill(`${Number(day().slice(0, 4)) + 3}-01-01`);
    await page.locator("#filter-to").dispatchEvent("change");
    await expect(page).toHaveURL(/cleared=yes/);
    // "Clear filters" is not offered on the account page: "Reset" does it all.
    await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
    await reset.click();
    await expect(reset).toHaveCount(0);
    await expect(page.locator("#projection")).toHaveAttribute("data-value", "month");
    await expect(page.locator("#filter-cleared")).toHaveAttribute("data-value", "all");
    await expect(page.locator("#filter-sort")).toHaveAttribute("data-value", "date:desc");
    expect(new URL(page.url()).search).toBe("");
    await expect(page.locator('[data-note="no-balance"]')).toHaveCount(0);
    // The home page shows the net of the month on the card and in the totals per currency.
    await home();
    await expect(page.locator('[data-account="Main"] [data-net="month"]')).toContainText("Income − expenses");
    await expect(page.locator('[data-totals] [data-net="month"]')).toBeVisible();
    await page.locator('[data-account="Main"] a').click();
    await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
    await page.waitForLoadState("networkidle");
  });

  test("a transaction moves to an account of the same currency only", async () => {
    await page.goto(`/w/${workspaceId}`);
    await addAccount(page, "Savings");
    await addAccount(page, "Travel", { currency: "USD" });
    const ids = await accountIds(page, workspaceId);

    await page.locator('[data-account="Main"] a').click();
    await rowOf(page, "Café du coin").getByRole("button", { name: "Café du coin" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit transaction" });
    await expect(dialog.getByText("Only accounts in the same currency are offered.")).toBeVisible();
    const accountField = dialog.getByRole("combobox", { name: "Account" });
    await accountField.click();
    const options = await dialog.getByRole("option").allInnerTexts();
    expect(options.some((o) => o.includes("Savings"))).toBe(true);
    expect(options.some((o) => o.includes("Travel"))).toBe(false);
    // The accent- and case-insensitive search narrows the list; Enter chooses the highlighted account.
    await accountField.fill("SAV");
    await expect(dialog.getByRole("option")).toHaveCount(1);
    await accountField.press("Enter");
    await expect(dialog.locator(".apick-value")).toContainText("Savings");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(rowOf(page, "Café du coin")).toHaveCount(0);
    expect((await list(page, workspaceId, `&accountId=${ids.Savings}`)).operations.map((o) => o.description)).toEqual(["Café du coin"]);

    // The server refuses another currency as well.
    const [target] = (await list(page, workspaceId, `&accountId=${ids.Main}`)).operations;
    const res = await page.request.patch(`/api/workspaces/${workspaceId}/operations/${target.id}`, { data: { accountId: ids.Travel }, headers: fromApp(page) });
    expect(res.status()).toBe(409);
  });

  test("the currency of an account with transactions is locked, with a message", async () => {
    await page.goto(`/w/${workspaceId}/accounts`);
    await page.locator('ul[aria-label="Accounts"]').getByRole("button", { name: /^Main/ }).click();
    const detail = page.locator(".detail-pane");
    // Main has transactions: its currency is shown, with the reason, and cannot be picked.
    await expect(detail.getByText("The currency can no longer be changed")).toBeVisible();
    await expect(detail.getByRole("combobox", { name: "Currency" })).toHaveCount(0);
    await expect(detail.getByTestId("account-currency-locked")).toHaveText("EUR");
    // It sits in normal flow, below its label, inside the Currency section (not drawn over it).
    const labelBox = await detail.getByRole("heading", { name: "Currency" }).boundingBox();
    const valueBox = await detail.getByTestId("account-currency-locked").boundingBox();
    expect(valueBox!.y).toBeGreaterThanOrEqual(labelBox!.y + labelBox!.height);
    // The server refuses it as well.
    const [main] = (await accountList(page, workspaceId)).filter((a) => a.name === "Main");
    const res = await page.request.patch(`/api/workspaces/${workspaceId}/accounts/${main.id}`, { data: { currency: "GBP" }, headers: fromApp(page) });
    expect(res.status()).toBe(409);
    await home();
    await expect(page.locator('[data-account="Main"]')).toContainText("€");
  });

  test("deleting an account deletes its transactions with it", async () => {
    const ids = await accountIds(page, workspaceId);
    const before = await list(page, workspaceId);
    expect(before.operations.some((o) => o.accountId === ids.Main)).toBe(true);
    await page.goto(`/w/${workspaceId}/accounts?a=${ids.Main}`);
    await page.getByRole("button", { name: "Delete “Main”" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("its transactions");
    await dialog.getByLabel(/retype/).fill("main");
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await expect(dialog).toBeHidden();
    await home();
    await expect(page.locator('[data-account="Main"]')).toHaveCount(0);

    const after = await list(page, workspaceId);
    expect(after.operations.map((o) => o.description)).toEqual(["Café du coin"]); // the one moved to Savings
    await expect(page.locator('[data-section="todo"]')).not.toContainText("Electricity");
    await expect(page.locator('[data-section="recent"]')).not.toContainText("Salary");
    await page.goto(`/w/${workspaceId}/accounts/${ids.Main}`);
    await expect(page.getByRole("heading", { name: "Account not found" })).toBeVisible();
  });
});

test("a transaction is edited from the home lists, on desktop and on a 390 px screen", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Hugo Home", "hugo-home@example.com");
  try {
    await addAccount(page, "Main");
    const { Main } = await accountIds(page, workspaceId);
    await seed(page, workspaceId, [
      { accountId: Main, amount: -1200, date: day(-1), description: "Lunch", cleared: false },
      { accountId: Main, amount: -3000, date: day(1), description: "Gym", cleared: false },
      { accountId: Main, amount: -800, date: day(-2), description: "Taxi", cleared: false },
    ]);
    await page.reload();
    await page.waitForLoadState("networkidle");
    const todo = page.locator('[data-section="todo"]');
    const recent = page.locator('[data-section="recent"]');
    const dialog = page.getByRole("dialog", { name: "Edit transaction" });
    const rowIn = (section: typeof todo, description: string) => section.locator("[data-op]").filter({ hasText: description });
    await expect(todo).toContainText("Gym");
    await page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));

    // A click on the row, outside its controls, opens the dialog; saving reloads the lists without a page reload.
    await rowIn(todo, "Lunch").locator(".op-amt").click();
    await expect(dialog.getByLabel("Description")).toHaveValue("Lunch");
    await dialog.getByLabel("Description").fill("Lunch with Ana");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Transaction saved." })).toBeVisible();
    await expect(rowIn(todo, "Lunch with Ana")).toBeVisible();
    await expect(rowIn(todo, "Lunch with Ana")).toHaveAttribute("data-flash", "true");
    expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);

    // The description is a button in the tab order: Enter opens, and the focus comes back on it.
    const link = rowIn(todo, "Lunch with Ana").getByRole("button", { name: "Lunch with Ana" });
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(link).toBeFocused();

    // The pointing box and the account link keep their role and never open the dialog.
    await rowIn(todo, "Taxi").getByRole("checkbox").click();
    await expect(rowIn(recent, "Taxi")).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await rowIn(recent, "Taxi").getByRole("link", { name: "Main" }).click();
    await expect(page).toHaveURL(new RegExp(`/accounts/${Main}$`));
    await expect(dialog).toHaveCount(0);
    await page.goBack();
    await page.waitForLoadState("networkidle");

    // On a phone, a date more than 7 days ahead takes the row out of "À pointer": only the saved toast.
    await page.setViewportSize({ width: 390, height: 844 });
    await rowIn(todo, "Gym").locator(".op-amt").click();
    await expect(dialog.getByLabel("Description")).toHaveValue("Gym");
    await dialog.getByLabel("Date").fill(day(10));
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Transaction saved." })).toBeVisible();
    await expect(todo).not.toContainText("Gym");
    await expect(page.getByRole("status").filter({ hasText: "no longer appears" })).toHaveCount(0);

    // Delete, then Undo: the transaction comes back (with a new identity) and flashes.
    await rowIn(recent, "Taxi").getByRole("button", { name: "Taxi" }).click();
    await dialog.getByRole("button", { name: "Delete" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Transaction deleted." });
    await expect(toast).toBeVisible();
    await expect(recent).not.toContainText("Taxi");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Transaction restored." })).toBeVisible();
    await expect(rowIn(recent, "Taxi")).toHaveAttribute("data-flash", "true");
  } finally {
    await context.close();
  }
});

test("the home page adds a transaction with the Add button and the n shortcut", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { context, page } = await signUp(browser, "Nora Newkey", "nora-newkey@example.com");
  try {
    // No account: no button, and the shortcut offers to create the account first.
    await expect(page.locator('[data-empty="accounts"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(page.getByRole("dialog", { name: "New account" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await addAccount(page, "Zeta");
    await addAccount(page, "Alpha", { digits: "50000" });
    const dialog = page.getByRole("dialog", { name: "New transaction" });
    const balance = (name: string) => page.locator(`[data-account="${name}"]`);
    await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();

    // The shortcut opens the dialog on the first account as listed.
    await page.keyboard.press("n");
    await expect(dialog).toBeVisible();
    // "Alpha" sorts before "Zeta", though "Zeta" was created first.
    await expect(dialog.locator(".apick-value")).toContainText("Alpha");
    // A click on the name of the account (not only on the search input) opens the list.
    await dialog.locator(".apick-name").click();
    await expect(dialog.getByRole("listbox", { name: "Account" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog.getByRole("listbox", { name: "Account" })).toHaveCount(0);
    // The date field carries the action that opens the browser's calendar on a click; with a mouse (the case here) the
    // app's own panel opens instead and the browser's is never asked for (see date-picker.e2e.ts). The browser's own
    // calendar is replaced by a counter: a native popup takes the keys and the clicks that follow, and its timing
    // depends on the machine.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.evaluate(() => {
      const w = window as unknown as { __calendars: number };
      w.__calendars = 0;
      HTMLInputElement.prototype.showPicker = () => void w.__calendars++;
    });
    await dialog.locator("#operation-date").click();
    await expect(dialog.locator("#operation-date")).toHaveAttribute("data-date-picker", "");
    expect(await page.evaluate(() => (window as unknown as { __calendars: number }).__calendars)).toBe(0);
    await expect(page.locator(".dp-panel")).toBeVisible();
    expect(errors).toEqual([]);
    // Escape closes the panel (not the dialog); back to the sheet.
    await page.keyboard.press("Escape");
    await expect(page.locator(".dp-panel")).toHaveCount(0);
    await dialog.getByLabel("Description").click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    // Typing "n" in a field does not open it; with a modifier neither.
    await expect(page.locator("dialog.sheet")).toHaveCount(0);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Description").fill("n");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.keyboard.press("Control+n");
    await expect(dialog).toHaveCount(0);

    // Save into Zeta (the account can be changed in the dialog): its balance moves, Alpha stays. The shortcut is
    // ignored while the page still holds the dialog that just closed: wait for its element to go, then for the new one.
    await expect(page.locator("dialog.sheet")).toHaveCount(0);
    await page.keyboard.press("n");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox", { name: "Account" }).click();
    await dialog.getByRole("option", { name: /Zeta/ }).click();
    await dialog.locator("#operation-amount").pressSequentially("1250");
    await dialog.getByLabel("Description").fill("Coffee beans");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    // The confirmation goes away by itself after a few seconds: look for it first, before the slower waits.
    await expect(page.getByRole("status").filter({ hasText: "Transaction saved." })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(balance("Zeta")).toContainText("€987.50");
    await expect(balance("Alpha")).toContainText("€500.00");
  } finally {
    await context.close();
  }
});

test("a user cannot see or reach the transactions of another", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const secrets = ["Secret payout", "Hidden invoice"];
  const a = await signUp(browser, "Hugo Owner", "hugo@example.com");
  await addAccount(a.page, "Vault");
  const { Vault } = await accountIds(a.page, a.workspaceId);
  const [first] = await seed(a.page, a.workspaceId, [
    { accountId: Vault, amount: -4200, date: day(-1), description: secrets[0], cleared: false },
    { accountId: Vault, amount: 9900, date: day(-1), description: secrets[1], cleared: true },
  ]);
  await a.page.goto(`/w/${a.workspaceId}`);
  await expect(a.page.locator('[data-section="todo"]')).toContainText(secrets[0]);

  const b = await signUp(browser, "Iris Other", "iris@example.com");
  await addAccount(b.page, "Mine");
  const { Mine } = await accountIds(b.page, b.workspaceId);
  const noSecret = (text: string) => secrets.forEach((s) => expect(text).not.toContain(s));

  // B's own pages and API answers hold nothing of A's.
  await b.page.goto(`/w/${b.workspaceId}`);
  await expect(b.page.locator('[data-section="todo"]')).toBeVisible();
  noSecret(await b.page.content());
  noSecret(await (await b.page.request.get(`/api/workspaces/${b.workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50`)).text());
  noSecret(await (await b.page.request.get(`/api/workspaces/${b.workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50&q=secret`)).text());
  await b.page.goto(`/w/${b.workspaceId}/accounts/${Vault}`);
  await expect(b.page.getByRole("heading", { name: "Account not found" })).toBeVisible();
  noSecret(await b.page.content());

  // A's workspace: the page is "not found", and so is every API route, whatever the method.
  await b.page.goto(`/w/${a.workspaceId}/accounts/${Vault}`);
  await expect(b.page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
  noSecret(await b.page.content());
  const headers = fromApp(b.page);
  const url = `/api/workspaces/${a.workspaceId}/operations`;
  const attempts: APIResponse[] = [
    await b.page.request.get(`${url}?sort=date&dir=asc&page=1&pageSize=50`),
    await b.page.request.get(`${url}?accountId=${Vault}&page=1&pageSize=50`),
    await b.page.request.post(url, { data: { accountId: Vault, amount: -100, date: day(), description: "Mine", cleared: false }, headers }),
    await b.page.request.patch(`${url}/${first}`, { data: { description: "Mine now" }, headers }),
    await b.page.request.delete(`${url}/${first}`, { headers }),
    // Through B's own workspace, A's account and transaction are just as unknown.
    await b.page.request.get(`/api/workspaces/${b.workspaceId}/operations?accountId=${Vault}&page=1&pageSize=50`),
    await b.page.request.post(`/api/workspaces/${b.workspaceId}/operations`, { data: { accountId: Vault, amount: -100, date: day(), description: "Mine", cleared: false }, headers }),
    await b.page.request.patch(`/api/workspaces/${b.workspaceId}/operations/${first}`, { data: { description: "Mine now" }, headers }),
    await b.page.request.delete(`/api/workspaces/${b.workspaceId}/operations/${first}`, { headers }),
    await b.page.request.patch(`/api/workspaces/${b.workspaceId}/operations/${first}`, { data: { accountId: Mine }, headers }),
  ];
  for (const res of attempts) {
    expect(res.status()).toBe(404);
    noSecret(await res.text());
  }

  // A still has both transactions, untouched.
  const kept = await list(a.page, a.workspaceId);
  expect(kept.operations.map((o) => o.description).sort()).toEqual([...secrets].sort());
  await a.context.close();
  await b.context.close();
});
