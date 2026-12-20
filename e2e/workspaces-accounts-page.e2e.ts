import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addAccount } from "./accounts";

// The accounts management page (`/w/<id>/accounts`): master/detail like the categories, selection in the address (`?a=`),
// creation from the name alone, the sections of the detail, the limit. Runs after auth.e2e.ts (files run in name order),
// which creates the administrator of `web-open`; the story has its own user.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": "198.51.100.230" } });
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

type Row = { id: string; name: string; color: string; currency: string; openingBalance: number };
const accountsApi = async (page: Page, workspaceId: string): Promise<Row[]> => {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=2026-06-15`);
  expect(res.status()).toBe(200);
  return (await res.json()).accounts;
};
const detail = (page: Page) => page.locator(".detail-pane");
const listRow = (page: Page, name: string) => page.locator(`ul[aria-label="Accounts"] [data-account="${name}"]`);

test.describe.serial("the accounts page", () => {
  test.setTimeout(60_000 * slow);
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;
  const open = (search = "") => page.goto(`/w/${workspaceId}/accounts${search}`).then(() => page.waitForLoadState("networkidle"));

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Manon Manager", "manon-accounts@example.com"));
    await addAccount(page, "Alpha", { digits: "12345" });
    await addAccount(page, "Zebra", { currency: "CHF", digits: "50000" });
  });
  test.afterAll(async () => {
    await context.close();
  });

  test("the menu lists Accounts first, with the number of accounts", async () => {
    await page.goto(`/w/${workspaceId}`);
    await page.locator("header nav details summary").first().click();
    const first = page.locator("header nav details").first().locator("a.menu-link").first();
    await expect(first).toContainText("Accounts");
    await expect(first.locator("svg.menu-icon")).toHaveCount(1);
    await expect(first.getByLabel("2 accounts")).toBeVisible();
    await first.click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/accounts$|/w/${workspaceId}/accounts\\?a=`));
    await expect(page.getByRole("heading", { name: "Accounts", level: 1 })).toBeVisible();
  });

  test("the list shows the colour, name, currency and balance in alphabetical order, with the counter; the first is selected", async () => {
    await open();
    const rows = page.locator('ul[aria-label="Accounts"] [data-account]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Alpha");
    await expect(rows.nth(0)).toContainText("EUR");
    await expect(rows.nth(0)).toContainText("€123.45");
    await expect(rows.nth(1)).toContainText("Zebra");
    await expect(rows.nth(1)).toContainText("CHF");
    await expect(page.getByText("2/50", { exact: true })).toBeVisible();
    // No search field: the list is short.
    await expect(page.getByRole("searchbox")).toHaveCount(0);
    // The first account stands in, and the address says so.
    const alpha = (await accountsApi(page, workspaceId)).find((a) => a.name === "Alpha")!;
    await expect(page).toHaveURL(new RegExp(`/accounts\\?a=${alpha.id}$`));
    await expect(detail(page).getByRole("heading", { name: "Alpha" })).toBeVisible();
    await expect(rows.nth(0)).toHaveAttribute("aria-current", "true");
    await expect(detail(page).getByRole("link", { name: "See the transactions" })).toHaveAttribute("href", `/w/${workspaceId}/accounts/${alpha.id}`);
  });

  test("the address names the selected account, and a stale id is ignored", async () => {
    const zebra = (await accountsApi(page, workspaceId)).find((a) => a.name === "Zebra")!;
    await open(`?a=${zebra.id}`);
    await expect(detail(page).getByRole("heading", { name: "Zebra" })).toBeVisible();
    await listRow(page, "Alpha").click();
    await expect(page).toHaveURL(/\?a=/);
    await expect(detail(page).getByRole("heading", { name: "Alpha" })).toBeVisible();
    await open("?a=gone");
    await expect(detail(page).getByRole("heading", { name: "Alpha" })).toBeVisible();
    await expect(page).not.toHaveURL(/gone/);
    // The page of one account is unchanged.
    await detail(page).getByRole("link", { name: "See the transactions" }).click();
    await expect(page.getByRole("heading", { name: "Alpha", level: 1 })).toBeVisible();
  });

  test("an account is created from its name alone: first free colour, last currency, opening balance 0, and it is selected", async () => {
    await open();
    const create = page.getByLabel("New account", { exact: true });
    await create.fill("alpha");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already have an account with this name" })).toBeVisible();
    await create.fill("Middle");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.locator(".toast")).toContainText("Account “Middle” created.");
    await expect(create).toHaveValue("");
    await expect(detail(page).getByRole("heading", { name: "Middle" })).toBeVisible();
    await expect(page.getByText("3/50", { exact: true })).toBeVisible();
    const middle = (await accountsApi(page, workspaceId)).find((a) => a.name === "Middle")!;
    // Alpha took the first colour (blue) and Zebra the next (teal): the third takes the next free one, and the currency of the last account created (CHF).
    expect(middle).toMatchObject({ color: "ochre", currency: "CHF", openingBalance: 0 });
    await expect(page).toHaveURL(new RegExp(`\\?a=${middle.id}$`));
    await expect(detail(page).getByLabel("Opening balance")).toHaveValue("0.00");
  });

  test("name, colour, currency and opening balance are each saved from the detail", async () => {
    await open();
    await listRow(page, "Middle").click();
    const pane = detail(page);
    await pane.getByLabel("Account name").fill("Center");
    await pane.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator(".toast")).toContainText("Account renamed.");
    await expect(listRow(page, "Center")).toBeVisible();
    await expect(pane.getByRole("heading", { name: "Center" })).toBeVisible();

    await pane.locator("label.swatch-option", { hasText: "Plum" }).click();
    await expect(page.locator(".toast")).toContainText("Colour changed.");

    // No transaction yet: the currency is a list, saved as soon as one is chosen.
    await pane.getByRole("combobox", { name: "Currency" }).fill("GBP");
    await pane.getByRole("combobox", { name: "Currency" }).press("Enter");
    await expect(page.locator(".toast")).toContainText("Currency changed.");
    await expect(listRow(page, "Center")).toContainText("GBP");

    const balance = pane.getByLabel("Opening balance");
    await balance.pressSequentially("98765");
    await pane.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator(".toast")).toContainText("Opening balance saved.");
    await expect(listRow(page, "Center")).toContainText("£987.65");

    await expect.poll(async () => (await accountsApi(page, workspaceId)).find((a) => a.name === "Center")).toMatchObject({ color: "plum", currency: "GBP", openingBalance: 98765 });
    // The home page follows.
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-account="Center"]')).toContainText("£987.65");
  });

  test("the currency is locked, with a note, once the account has a transaction", async () => {
    const alpha = (await accountsApi(page, workspaceId)).find((a) => a.name === "Alpha")!;
    const res = await page.request.post(`/api/workspaces/${workspaceId}/operations`, {
      data: { accountId: alpha.id, amount: -250, date: "2026-06-10", description: "Coffee", cleared: false },
      headers: fromApp(page),
    });
    expect(res.status()).toBe(201);
    await open(`?a=${alpha.id}`);
    await expect(detail(page).getByText("The currency can no longer be changed")).toBeVisible();
    await expect(detail(page).getByRole("combobox", { name: "Currency" })).toHaveCount(0);
    // The name and the opening balance stay editable.
    await expect(detail(page).getByLabel("Account name")).toBeEditable();
  });

  test("deleting asks to retype the name, selects another account, and the menu count follows", async () => {
    await open();
    await listRow(page, "Center").click();
    await detail(page).getByRole("button", { name: "Delete “Center”" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("permanent");
    const confirm = dialog.getByRole("button", { name: "Delete permanently" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/retype/).fill("center");
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("“Center” deleted.");
    await expect(listRow(page, "Center")).toHaveCount(0);
    await expect(page.getByText("2/50", { exact: true })).toBeVisible();
    // Another account is selected (the next one, else the previous one).
    await expect(page).toHaveURL(/\?a=/);
    await expect(detail(page).locator("h2")).toBeVisible();
    await page.locator("header nav details summary").first().click();
    await expect(page.getByLabel("2 accounts")).toBeVisible();
  });

  test("the limit of 50 accounts is shown and enforced", async () => {
    for (let i = 3; i <= 50; i++) {
      const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: `Bulk ${String(i).padStart(2, "0")}`, openingBalance: 0 }, headers: fromApp(page) });
      expect(res.status()).toBe(201);
    }
    await open();
    await expect(page.getByText("50/50", { exact: true })).toBeVisible();
    await expect(page.getByText("Limit of 50 accounts reached")).toBeVisible();
    await expect(page.getByLabel("New account", { exact: true })).toHaveCount(0);
    const refused = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "One too many", openingBalance: 0 }, headers: fromApp(page) });
    expect(refused.status()).toBe(409);
  });
});
