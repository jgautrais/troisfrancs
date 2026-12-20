import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addAccount, chooseCurrency } from "./accounts";

// Financial accounts of a workspace. Runs after auth.e2e.ts (files run in name order), which creates the
// administrator of `web-open`; sign-up is open there: each story has its own users
// and does not depend on the other files. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address. Each user comes from its own address (the browser
// is on a trusted Docker range, so the app believes X-Forwarded-For), or the 3rd quick sign-up is refused.
let nextClient = 10;
const clientAddress = () => ({ "x-forwarded-for": `198.51.100.${nextClient++}` });

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: clientAddress() });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * (process.env.E2E_SLOW ? 4 : 1) });
  await page.waitForLoadState("networkidle");
  return { context, page, workspaceId: page.url().split("/").pop()! };
}

/** Opens the creation dialog of the empty home page (the way to the first account). */
async function openCreate(page: Page) {
  await page.getByRole("button", { name: "Create an account" }).click();
  const dialog = page.getByRole("dialog", { name: "New account" });
  await expect(dialog.getByLabel("Name")).toBeVisible();
  return dialog;
}

const accountsPage = (page: Page, workspaceId: string) => page.goto(`/w/${workspaceId}/accounts`).then(() => page.waitForLoadState("networkidle"));
/** The right pane of the accounts page: the selected account. */
const detail = (page: Page) => page.locator(".detail-pane");
const listRow = (page: Page, name: string) => page.locator(`ul[aria-label="Accounts"] [data-account="${name}"]`);

test.describe.serial("accounts of a workspace", () => {
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Carol Counter", "carol@example.com"));
  });
  test.afterAll(async () => {
    await context.close();
  });

  test("an empty workspace offers to create an account, which then appears", async () => {
    await expect(page.locator('[data-empty="accounts"]')).toContainText("no account yet");
    await expect(page.locator("[data-totals]")).toHaveCount(0);

    const dialog = await openCreate(page);
    // The first account takes EUR and the first colour.
    await expect(dialog.getByRole("radio", { name: "Blue" })).toBeChecked();
    // Empty name: refused, nothing created.
    await dialog.getByRole("button", { name: "Create the account" }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Enter a name" })).toBeVisible();
    await dialog.getByLabel("Name").fill("Checking");
    // Digits enter from the right: 1 2 3 4 5 6 reads 1,234.56.
    const balance = dialog.getByLabel("Opening balance");
    await balance.pressSequentially("123456");
    await expect(balance).toHaveValue("1,234.56");
    await dialog.getByRole("button", { name: "Create the account" }).click();
    await expect(dialog).toBeHidden();

    await expect(page.locator('[data-empty="accounts"]')).toHaveCount(0);
    await expect(page.locator('[data-account="Checking"]')).toContainText("€1,234.56");
    // It survives a reload: it comes from the server.
    await page.reload();
    await expect(page.locator('[data-account="Checking"]')).toContainText("€1,234.56");
  });

  test("a negative account and a yen account, which refuses decimals", async () => {
    await addAccount(page, "Card", { digits: "5000", negative: true });
    await expect(page.locator('[data-account="Card"]')).toContainText(/[−-]€50\.00/);

    await accountsPage(page, workspaceId);
    await page.getByLabel("New account", { exact: true }).fill("Cash");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await listRow(page, "Cash").click();
    const pane = detail(page);
    await chooseCurrency(pane, "JPY");
    await expect(page.locator(".toast")).toContainText("Currency changed.");
    const balance = pane.getByLabel("Opening balance");
    // Whole yen: no decimal mark in the field.
    await balance.pressSequentially("1500");
    await expect(balance).toHaveValue("1,500");
    // A pasted decimal is refused, and the amount stays as it was.
    // (The clipboard is not available on plain HTTP: send the event a paste produces.)
    await balance.evaluate((el) => el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromPaste", data: "12.5", bubbles: true, cancelable: true })));
    await expect(pane).toContainText("no decimals");
    await expect(balance).toHaveValue("1,500");
    // The sign button works as well as the key.
    await pane.getByRole("button", { name: "Negative amount" }).click();
    await expect(pane.getByRole("button", { name: "Negative amount" })).toHaveAttribute("aria-pressed", "true");
    await pane.getByRole("button", { name: "Negative amount" }).click();
    await pane.getByRole("button", { name: "Save" }).last().click();
    await expect(page.locator(".toast")).toContainText("Opening balance saved.");
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-account="Cash"]')).toContainText("¥1,500");
  });

  test("totals are kept by currency, never mixed", async () => {
    await addAccount(page, "Travel", { currency: "USD", digits: "200000" });
    const totals = page.locator("[data-totals]");
    // EUR: 1,234.56 − 50.00; USD and JPY each on their own.
    await expect(totals).toContainText("€1,184.56");
    await expect(totals).toContainText("$2,000.00");
    await expect(totals).toContainText("¥1,500");
    // A name already used, whatever the case, is refused.
    await accountsPage(page, workspaceId);
    await page.getByLabel("New account", { exact: true }).fill("checking");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "already have an account with this name" })).toBeVisible();
    await expect(page.locator("[data-account]")).toHaveCount(4);
  });

  test("the home page no longer edits accounts: it only links to the accounts page", async () => {
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-account="Checking"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Add an account|Edit )/ })).toHaveCount(0);
    await page.getByRole("link", { name: "Manage the accounts" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/accounts$`));
    await expect(page.getByRole("heading", { name: "Accounts", level: 1 })).toBeVisible();
  });

  test("renaming an account and rereading its number in another currency", async () => {
    await accountsPage(page, workspaceId);
    await listRow(page, "Checking").click();
    const pane = detail(page);
    await expect(pane.getByLabel("Account name")).toHaveValue("Checking");
    await expect(pane.getByLabel("Opening balance")).toHaveValue("1,234.56");
    await pane.getByLabel("Account name").fill("Main");
    await pane.getByRole("button", { name: "Save" }).first().click();
    await expect(page.locator(".toast")).toContainText("Account renamed.");
    await expect(listRow(page, "Main")).toBeVisible();
    await expect(listRow(page, "Checking")).toHaveCount(0);
    // Same number, new currency.
    await chooseCurrency(pane, "GBP");
    await expect(page.locator(".toast")).toContainText("Currency changed.");
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-account="Checking"]')).toHaveCount(0);
    await expect(page.locator('[data-account="Main"]')).toContainText("£1,234.56");
    await expect(page.locator("[data-totals]")).toContainText("£1,234.56");
    await expect(page.locator("[data-totals]")).toContainText("−€50.00");
  });

  test("deleting asks to retype the name", async () => {
    await accountsPage(page, workspaceId);
    await listRow(page, "Travel").click();
    await detail(page).getByRole("button", { name: "Delete “Travel”" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("permanent");
    const confirm = dialog.getByRole("button", { name: "Delete permanently" });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/retype/).fill("Trave");
    await expect(confirm).toBeDisabled();
    await expect(dialog.locator(".typed-name")).toHaveText("Travel");
    await expect(dialog.locator(".typed-name")).toHaveCSS("text-transform", "none");
    await dialog.getByLabel(/retype/).fill(" tRAVEL ");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("“Travel” deleted.");
    await expect(listRow(page, "Travel")).toHaveCount(0);
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-account="Travel"]')).toHaveCount(0);
    await expect(page.locator("[data-totals]")).not.toContainText("$");
  });
});

test("a user cannot see or reach the accounts of another", async ({ browser }) => {
  test.setTimeout(60_000);
  const secrets = ["Secret ledger", "Offshore savings"];
  const a = await signUp(browser, "Dave Owner", "dave@example.com");
  for (const name of secrets) await addAccount(a.page, name, { digits: "12345" });
  const listed = await a.page.request.get(`/api/workspaces/${a.workspaceId}/accounts?today=2026-06-15`);
  expect(listed.status()).toBe(200);
  const accounts = (await listed.json()).accounts as { id: string }[];
  expect(accounts).toHaveLength(2);

  const b = await signUp(browser, "Erin Other", "erin@example.com");
  // B's own workspace shows none of A's accounts, in the page or in the API.
  const html = await b.page.content();
  await expect(b.page.locator('[data-empty="accounts"]')).toBeVisible();
  for (const name of secrets) expect(html).not.toContain(name);
  const own = await (await b.page.request.get(`/api/workspaces/${b.workspaceId}/accounts?today=2026-06-15`)).text();
  for (const name of secrets) expect(own).not.toContain(name);

  // A's workspace: the page is "not found", the API answers 404 to every method, with no name in it.
  await b.page.goto(`/w/${a.workspaceId}`);
  await expect(b.page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
  const notFound = await b.page.content();
  for (const name of secrets) expect(notFound).not.toContain(name);
  const url = `/api/workspaces/${a.workspaceId}/accounts`;
  const headers = fromApp(b.page);
  const attempts = [
    await b.page.request.get(url),
    await b.page.request.post(url, { data: { name: "Mine", color: "blue", currency: "EUR", openingBalance: 0 }, headers }),
    await b.page.request.patch(`${url}/${accounts[0].id}`, { data: { name: "Mine now" }, headers }),
    await b.page.request.delete(`${url}/${accounts[0].id}`, { data: { name: secrets[0] }, headers }),
    // Through B's own workspace, A's account id is just as unknown.
    await b.page.request.patch(`/api/workspaces/${b.workspaceId}/accounts/${accounts[0].id}`, { data: { name: "Mine now" }, headers }),
    await b.page.request.delete(`/api/workspaces/${b.workspaceId}/accounts/${accounts[0].id}`, { data: { name: secrets[0] }, headers }),
  ];
  for (const res of attempts) {
    expect(res.status()).toBe(404);
    const text = await res.text();
    for (const name of secrets) expect(text).not.toContain(name);
  }

  // A still has both accounts, untouched.
  await a.page.reload();
  for (const name of secrets) await expect(a.page.locator(`[data-account="${name}"]`)).toBeVisible();
  await a.context.close();
  await b.context.close();
});

test("Enter in the currency search does not submit, and a network failure shows an error and frees the button", async ({ browser }) => {
  test.setTimeout(60_000);
  const { context, page } = await signUp(browser, "Frank Network", "frank@example.com");
  try {
    const dialog = await openCreate(page);
    await dialog.getByLabel("Name").fill("Net test");
    // No match in the list: Enter still must not submit the form (no account created, no validation message).
    const search = dialog.getByRole("combobox", { name: "Currency" });
    await search.fill("zzzz");
    await search.press("Enter");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".alert")).toHaveCount(0);
    await expect(page.locator('[data-account="Net test"]')).toHaveCount(0);
    await search.fill("");

    await page.route("**/api/workspaces/*/accounts", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    const submit = dialog.getByRole("button", { name: "Create the account" });
    await submit.click();
    await expect(dialog.locator(".alert")).toContainText("Something went wrong");
    await expect(submit).toBeEnabled();
    await page.unroute("**/api/workspaces/*/accounts");
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-account="Net test"]')).toBeVisible();
  } finally {
    await context.close();
  }
});
