import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

// Payees: the selector of the transaction dialog (search, creation on the fly, the existing name offered instead of
// "Create"), a payee without description, the rule "a payee or a description", and the payee filter in the address. Runs after auth.e2e.ts (files run in name order), which
// creates the administrator of `web-open`; sign-up is open there and each story has its own users. Keep each test
// short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own address (the browser is on
// a trusted Docker range, so the app believes X-Forwarded-For). The range differs from the one of the other files.
let nextClient = 170;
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

function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function addAccount(page: Page, name: string) {
  await page.getByRole("button", { name: /^(Create an account|Add an account)$/ }).click();
  const dialog = page.getByRole("dialog", { name: "New account" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Opening balance").pressSequentially("100000");
  await dialog.getByRole("button", { name: "Create the account" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(`[data-account="${name}"]`)).toBeVisible();
}


const newDialog = (page: Page) => page.getByRole("dialog", { name: "New transaction" });
const picker = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("combobox", { name: "Payee" });

test.describe.serial("payees on transactions", () => {
  test.setTimeout(60_000 * slow);
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Paula Payee", "paula@example.com"));
    await addAccount(page, "Main");
    await page.locator('[data-account="Main"] a').click();
  });
  test.afterAll(async () => {
    await context.close();
  });

  async function openNew(amount: string) {
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = newDialog(page);
    await dialog.locator("#operation-amount").pressSequentially(amount);
    return dialog;
  }

  test("a payee alone is enough, created from the selector and chosen at once", async () => {
    const dialog = await openNew("350");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "Enter a payee or a description" })).toBeVisible();
    await picker(dialog).click();
    await page.keyboard.type("Café du coin");
    await dialog.getByRole("option", { name: /Create “Café du coin”/ }).click();
    await expect(picker(dialog)).toHaveValue("Café du coin");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-op]").filter({ hasText: "Café du coin" })).toBeVisible();
    const res = await page.request.get(`/api/workspaces/${workspaceId}/operations?page=1&pageSize=50`);
    expect((await res.json()).operations[0]).toMatchObject({ payeeName: "Café du coin", description: null });
    // The count of the menu follows the creation, without leaving the page.
    await expect(page.locator('a[href$="/payees"] span[aria-label]')).toHaveAttribute("aria-label", "1 payees");
  });

  test("an existing name is offered instead of \"Create\", accents and case ignored", async () => {
    const dialog = await openNew("100");
    await picker(dialog).click();
    await page.keyboard.type("cafe du COIN");
    await expect(dialog.getByRole("option", { name: /Café du coin/ })).toBeVisible();
    await expect(dialog.getByRole("option", { name: /Create/ })).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(picker(dialog)).toHaveValue("Café du coin");
    await dialog.getByLabel("Description").fill("Lunch");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("[data-op]").filter({ hasText: "Café du coin" })).toHaveCount(2);
  });

  test("a name the database sees as the same is offered instead of \"Create\" (ø is o)", async () => {
    const created = await page.request.post(`/api/workspaces/${workspaceId}/payees`, { data: { name: "Bjørn" }, headers: fromApp(page) });
    expect(created.status()).toBe(201);
    await page.reload();
    await page.waitForLoadState("networkidle");
    const dialog = await openNew("100");
    await picker(dialog).click();
    await page.keyboard.type("bjorn");
    await expect(dialog.getByRole("option", { name: /Bjørn/ })).toBeVisible();
    await expect(dialog.getByRole("option", { name: /Create/ })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();
  });

  test("the payee filter lives in the address and survives a reload", async () => {
    await page.request.post(`/api/workspaces/${workspaceId}/operations`, {
      data: { accountId: (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?page=1&pageSize=1`)).json()).operations[0].accountId, amount: -500, date: day(), description: "Cash", cleared: false },
      headers: fromApp(page),
    });
    await page.reload();
    await page.locator("#filter-payee").click();
    await page.getByRole("option", { name: /^Café du coin/ }).click();
    await expect(page).toHaveURL(/payee=[^&]+/);
    await expect(page.locator("[data-op]")).toHaveCount(2);
    await page.reload();
    await expect(page.locator("[data-op]")).toHaveCount(2);
    await page.locator("#filter-payee").click();
    // "No payee" shows its count like the payees do (only the cash operation has none).
    await expect(page.getByRole("option", { name: /^No payee\s*1$/ })).toBeVisible();
    await page.getByRole("option", { name: /^No payee/ }).click();
    await expect(page).toHaveURL(/payee=none/);
    await expect(page.locator("[data-op]").filter({ hasText: "Cash" })).toBeVisible();
    await page.goto(page.url().split("?")[0] + "?payee=nope");
    await expect(page.locator("[data-op]")).toHaveCount(3);
    await expect(page).not.toHaveURL(/payee=/);
  });
});
