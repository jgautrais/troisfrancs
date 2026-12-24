import { expect, test, type APIResponse, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { addAccount } from "./accounts";
import { addTransaction } from "./navigation";

// Payees: the management page (create, rename, delete with the announced counts), the payee in the lists and its
// search, the restore of a deleted transaction whose payee is gone, and the isolation between users. The selector of
// the transaction dialog and the payee filter are in payees-picker.e2e.ts. Runs after auth.e2e.ts (files run in name
// order), which creates the administrator of `web-open`; sign-up is open there and each story has its own users. Keep
// each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own address (the browser is on
// a trusted Docker range, so the app believes X-Forwarded-For). The range differs from the one of the other files.
let nextClient = 190;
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

async function firstAccountId(page: Page, workspaceId: string): Promise<string> {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=${day()}`);
  expect(res.status()).toBe(200);
  return (await res.json()).accounts[0].id;
}

async function apiPayee(page: Page, workspaceId: string, name: string): Promise<string> {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/payees`, { data: { name }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  return (await res.json()).id;
}

async function apiOperation(
  page: Page,
  workspaceId: string,
  row: { accountId: string; amount: number; payeeId?: string; description?: string; date?: string; repeat?: { frequency: string; interval: number; occurrences: number } },
): Promise<string> {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/operations`, {
    data: { date: day(-1), cleared: false, ...row },
    headers: fromApp(page),
  });
  expect(res.status()).toBe(201);
  return (await res.json()).id;
}

const rowOf = (page: Page, text: string) => page.locator("[data-op]").filter({ hasText: text });
const payeeRow = (page: Page, name: string) => page.locator("[data-payee]").filter({ hasText: name });
/** The right pane of the page: the selected payee. */
const detail = (page: Page) => page.locator(".detail-pane");

test.describe.serial("the payees page and the payee on transactions", () => {
  test.setTimeout(60_000 * slow);
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;
  let accountId: string;
  const payeesPage = () => page.goto(`/w/${workspaceId}/payees`).then(() => page.waitForLoadState("networkidle"));

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Pablo Payee", "pablo@example.com"));
    await addAccount(page, "Main");
    accountId = await firstAccountId(page, workspaceId);
  });
  test.afterAll(async () => {
    await context.close();
  });

  test("the page creates a payee, then refuses when the name is taken", async () => {
    await page.goto(`/w/${workspaceId}/payees`);
    await expect(page.getByRole("heading", { name: "Payees", level: 1 })).toBeVisible();
    await expect(page.getByText("They appear here as soon as you create one")).toBeVisible();
    await page.locator("#payee-new").fill("Bakery");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(payeeRow(page, "Bakery")).toContainText("0");
    await expect(page.locator("#payee-new")).toHaveValue("");
    await page.locator("#payee-new").fill("bakery");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "This payee already exists." })).toBeVisible();
    await expect(page.locator("[data-payee]")).toHaveCount(1);
  });

  test("the first payee is selected by default, the address names the selected one, a stale id is ignored", async () => {
    const candle = await apiPayee(page, workspaceId, "Candle");
    await payeesPage();
    // On a wide screen the first payee in the list stands in, and the address says so.
    await expect(page).toHaveURL(/\/payees\?p=/);
    await expect(detail(page).getByRole("heading", { name: "Bakery" })).toBeVisible();
    await payeeRow(page, "Candle").click();
    await expect(page).toHaveURL(new RegExp(`/payees\\?p=${candle}$`));
    await expect(detail(page).getByRole("heading", { name: "Candle" })).toBeVisible();
    await expect(payeeRow(page, "Candle")).toHaveAttribute("aria-current", "true");
    // The address alone selects it, and an id that names nothing is dropped.
    await page.goto(`/w/${workspaceId}/payees?p=${candle}`);
    await expect(detail(page).getByRole("heading", { name: "Candle" })).toBeVisible();
    await page.goto(`/w/${workspaceId}/payees?p=gone`);
    await expect(detail(page).getByRole("heading", { name: "Bakery" })).toBeVisible();
    await expect(page).not.toHaveURL(/gone/);
    await expect(page.locator("#payee-new")).toBeVisible();
  });

  test("a payee shows in the account list and in the sections of the home page, and the search finds it", async () => {
    const bakery = (await (await page.request.get(`/api/workspaces/${workspaceId}/payees`)).json()).payees[0].id as string;
    await apiOperation(page, workspaceId, { accountId, amount: -450, payeeId: bakery, description: "Bread" });
    await apiOperation(page, workspaceId, { accountId, amount: -300, payeeId: bakery });
    await apiOperation(page, workspaceId, { accountId, amount: -900, description: "Rent" });
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-section="todo"]')).toContainText(/Bakery\s*·\s*Bread/);
    await page.locator('[data-account="Main"] a').click();
    await expect(rowOf(page, "Bread")).toContainText(/Bakery\s*·\s*Bread/);
    await expect(rowOf(page, "Rent")).not.toContainText("·");
    await page.getByLabel("Search").fill("BAKERY");
    await expect(page).toHaveURL(/q=BAKERY/);
    await expect(page.locator("[data-op]")).toHaveCount(2);
    await expect(rowOf(page, "Rent")).toHaveCount(0);
    await page.getByLabel("Search").fill("");
  });

  test("the count of the detail opens the transactions of the payee", async () => {
    await payeesPage();
    await payeeRow(page, "Bakery").click();
    await expect(page).toHaveURL(/\/payees\?p=/);
    await detail(page).getByRole("link", { name: "2 transactions" }).click();
    await expect(page).toHaveURL(/\/operations\?.*payee=/);
    await expect(page).toHaveURL(/to=(&|$)/);
    await expect(page.locator("[data-op]")).toHaveCount(2);
  });

  test("a payee is renamed, and a name already taken is refused", async () => {
    await apiPayee(page, workspaceId, "Zinc");
    await payeesPage();
    await payeeRow(page, "Bakery").click();
    const pane = detail(page);
    await expect(pane).toContainText("2 transactions");
    await pane.getByLabel("Rename").fill("zinc");
    await pane.getByRole("button", { name: "Save" }).click();
    await expect(pane.getByRole("alert").filter({ hasText: "This payee already exists." })).toBeVisible();
    await pane.getByLabel("Rename").fill("Boulangerie");
    await pane.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".toast")).toContainText("Payee renamed.");
    await expect(pane.getByRole("heading", { name: "Boulangerie" })).toBeVisible();
    await expect(payeeRow(page, "Boulangerie")).toContainText("2");
    await expect(page.locator("[data-payee]").filter({ hasText: "Bakery" })).toHaveCount(0);
    await page.getByPlaceholder("Search payees").fill("boulang");
    await expect(page.locator("[data-payee]")).toHaveCount(1);
  });

  test("deleting a payee announces the counts, then its transactions have no payee and the nameless ones keep the name", async () => {
    await payeesPage();
    await payeeRow(page, "Boulangerie").click();
    await detail(page).getByRole("button", { name: "Delete", exact: true }).click();
    const confirm = page.getByRole("dialog", { name: "Delete “Boulangerie”?" });
    await expect(confirm).toContainText("2 transactions will no longer have a payee.");
    await expect(confirm).toContainText("The one without a description will keep “Boulangerie” as its description.");
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(page.locator("[data-payee]").filter({ hasText: "Boulangerie" })).toHaveCount(0);
    const res = await page.request.get(`/api/workspaces/${workspaceId}/operations?page=1&pageSize=50`);
    const ops = (await res.json()).operations as { description: string | null; payeeName: string | null }[];
    expect(ops).toHaveLength(3);
    expect(ops.every((o) => !o.payeeName)).toBe(true);
    expect(ops.map((o) => o.description).sort()).toEqual(["Boulangerie", "Bread", "Rent"]);
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-section="todo"]')).toContainText("Boulangerie");
  });

  test("undoing the deletion of a transaction whose payee is gone restores it without the payee", async () => {
    const gone = await apiPayee(page, workspaceId, "Ghost");
    await apiOperation(page, workspaceId, { accountId, amount: -700, payeeId: gone });
    await page.locator('[data-account="Main"] a').click();
    await rowOf(page, "Ghost").getByRole("button", { name: /Ghost/ }).click();
    await page.getByRole("dialog", { name: "Edit transaction" }).getByRole("button", { name: "Delete" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Transaction deleted." });
    await expect(toast).toBeVisible();
    const res = await page.request.delete(`/api/workspaces/${workspaceId}/payees/${gone}`, { headers: fromApp(page) });
    expect(res.status()).toBeLessThan(300);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Transaction restored without its payee" })).toBeVisible();
    await expect(rowOf(page, "Ghost")).toBeVisible();
    const ops = (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?page=1&pageSize=50`)).json()).operations as { description: string | null; payeeName: string | null }[];
    expect(ops.find((o) => o.description === "Ghost")).toMatchObject({ payeeName: null });
  });
});

test("a payee that a recurrence without description needs is not deleted, and the window says what to do", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rita Repeat", "rita@example.com");
  await addAccount(page, "Main");
  const accountId = await firstAccountId(page, workspaceId);
  const landlord = await apiPayee(page, workspaceId, "Landlord");
  const api = `/api/workspaces/${workspaceId}`;
  const weekly = (date: string) =>
    apiOperation(page, workspaceId, { accountId, amount: -500, payeeId: landlord, date, repeat: { frequency: "week", interval: 1, occurrences: 4 } });
  const schedules = async () =>
    (await (await page.request.get(`${api}/schedules?today=${day()}`)).json()) as { id: string; description: string | null; payeeId: string | null; nextDate: string | null }[];
  const describe = async (id: string) => {
    const res = await page.request.patch(`${api}/schedules/${id}`, { data: { description: "Rent", today: day() }, headers: fromApp(page) });
    expect(res.status()).toBe(200);
  };
  const openDeletion = async (on: Page, button: string, title: string) => {
    await on.goto(`/w/${workspaceId}/payees?p=${landlord}`);
    await detail(on).getByRole("button", { name: button, exact: true }).click();
    const confirm = on.getByRole("dialog", { name: title });
    await confirm.getByRole("button", { name: button, exact: true }).click();
    return confirm;
  };
  const refusal =
    "At least one recurrence without a description uses this payee. Give each one a description or another payee, or delete those that have ended.";

  await weekly(day(1));
  const [rule] = await schedules();
  const confirm = await openDeletion(page, "Delete", "Delete “Landlord”?");
  await expect(confirm.getByRole("alert")).toHaveText(refusal);
  await expect(confirm).not.toContainText("no longer have a payee");
  await expect(confirm).not.toContainText("as their description");
  await expect(confirm.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
  await expect(confirm.getByRole("button", { name: "Close" })).toBeFocused();
  expect(await schedules()).toMatchObject([{ id: rule.id, description: null, payeeId: landlord }]);
  const ops = (await (await page.request.get(`${api}/operations?page=1&pageSize=50`)).json()).operations as { payeeName: string | null }[];
  expect(ops.map((o) => o.payeeName)).toEqual(Array(4).fill("Landlord"));

  // Closing gives the focus back, and the window starts over when opened again.
  await confirm.getByRole("button", { name: "Close" }).click();
  await expect(confirm).toBeHidden();
  const opener = detail(page).getByRole("button", { name: "Delete", exact: true });
  await expect(opener).toBeFocused();
  await opener.click();
  await expect(confirm).toContainText("4 transactions will no longer have a payee.");
  await expect(confirm.getByRole("alert")).toHaveCount(0);
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();

  const french = await browser.newContext({ baseURL: base, locale: "fr-FR", storageState: await context.storageState(), extraHTTPHeaders: clientAddress() });
  const inFrench = await openDeletion(await french.newPage(), "Supprimer", "Supprimer « Landlord » ?");
  await expect(inFrench.getByRole("alert")).toHaveText(
    "Au moins une récurrence sans libellé utilise ce bénéficiaire. Donnez à chacune un libellé ou un autre bénéficiaire, ou supprimez celles qui sont terminées.",
  );
  await expect(inFrench).not.toContainText("de bénéficiaire.");
  await expect(inFrench.getByRole("button", { name: "Fermer" })).toBeFocused();
  await french.close();

  // A second recurrence, already under way: editing it leaves its past part ended and still without a description.
  await weekly(day(-10));
  await describe(rule.id);
  const started = (await schedules()).find((s) => s.description === null)!;
  await describe(started.id);
  const past = (await schedules()).filter((s) => s.description === null);
  expect(past).toMatchObject([{ id: started.id, nextDate: null }]);
  await expect((await openDeletion(page, "Delete", "Delete “Landlord”?")).getByRole("alert")).toHaveText(refusal);
  expect((await page.request.delete(`${api}/schedules/${past[0].id}?today=${day()}`, { headers: fromApp(page) })).status()).toBe(200);
  await expect(await openDeletion(page, "Delete", "Delete “Landlord”?")).toBeHidden();
  await expect(payeeRow(page, "Landlord")).toHaveCount(0);
  await context.close();
});

test("a user sees no payee of another user, in the page, the selector or the API", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const a = await signUp(browser, "Alma Owner", "alma@example.com");
  const secret = "Zeta Secret Payee";
  const secretId = await apiPayee(a.page, a.workspaceId, secret);
  await addAccount(a.page, "Vault");
  await apiOperation(a.page, a.workspaceId, { accountId: await firstAccountId(a.page, a.workspaceId), amount: -100, payeeId: secretId });

  const b = await signUp(browser, "Bruno Other", "bruno@example.com");
  await addAccount(b.page, "Mine");
  const noSecret = (text: string) => expect(text).not.toContain(secret);

  // B's own page, selector and API answers hold nothing of A's.
  await b.page.goto(`/w/${b.workspaceId}/payees`);
  await expect(b.page.getByText("They appear here as soon as you create one")).toBeVisible();
  noSecret(await b.page.content());
  await b.page.goto(`/w/${b.workspaceId}`);
  await b.page.locator('[data-account="Mine"] a').click();
  await addTransaction(b.page);
  const dialog = b.page.getByRole("dialog", { name: "New transaction" });
  await dialog.getByRole("combobox", { name: "Payee" }).click();
  await b.page.keyboard.type("zeta");
  await expect(dialog.getByRole("option", { name: /Create “zeta”/ })).toBeVisible();
  noSecret(await b.page.content());
  await b.page.keyboard.press("Escape");
  noSecret(await (await b.page.request.get(`/api/workspaces/${b.workspaceId}/payees`)).text());
  noSecret(await (await b.page.request.get(`/api/workspaces/${b.workspaceId}/operations?page=1&pageSize=50&q=zeta`)).text());

  // A's workspace: the page is "not found", and so is every API route, whatever the method.
  await b.page.goto(`/w/${a.workspaceId}/payees`);
  await expect(b.page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
  noSecret(await b.page.content());
  const headers = fromApp(b.page);
  const url = `/api/workspaces/${a.workspaceId}/payees`;
  const attempts: APIResponse[] = [
    await b.page.request.get(url),
    await b.page.request.post(url, { data: { name: "Mine" }, headers }),
    await b.page.request.patch(`${url}/${secretId}`, { data: { name: "Mine now" }, headers }),
    await b.page.request.delete(`${url}/${secretId}`, { headers }),
    // Through B's own workspace, A's payee is just as unknown.
    await b.page.request.patch(`/api/workspaces/${b.workspaceId}/payees/${secretId}`, { data: { name: "Mine now" }, headers }),
    await b.page.request.delete(`/api/workspaces/${b.workspaceId}/payees/${secretId}`, { headers }),
  ];
  for (const res of attempts) {
    expect(res.status()).toBe(404);
    noSecret(await res.text());
  }
  const borrowed = await b.page.request.post(`/api/workspaces/${b.workspaceId}/operations`, {
    data: { accountId: await firstAccountId(b.page, b.workspaceId), amount: -100, date: day(), payeeId: secretId, cleared: false },
    headers,
  });
  expect(borrowed.ok()).toBe(false);
  noSecret(await borrowed.text());

  // A still has its payee, untouched.
  const kept = (await (await a.page.request.get(`/api/workspaces/${a.workspaceId}/payees`)).json()).payees as { name: string }[];
  expect(kept.map((p) => p.name)).toEqual([secret]);
  await a.context.close();
  await b.context.close();
});
