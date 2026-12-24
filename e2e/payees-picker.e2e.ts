import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { addAccount } from "./accounts";
import { addTransaction } from "./navigation";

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
    await addTransaction(page);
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

test("a payee brings its default category to the form, and never replaces one chosen or stored", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Fay Fill", "fay-fill@example.com");
  try {
    await addAccount(page, "Main");
    const api = `/api/workspaces/${workspaceId}`;
    const post = async (path: string, data: object) => {
      const res = await page.request.post(`${api}${path}`, { data, headers: fromApp(page) });
      expect(res.status()).toBe(201);
      return res.json();
    };
    for (const name of ["Food", "Home", "Gifts"]) await post("/categories", { name });
    for (const name of ["Bakery", "Landlord", "Kiosk"]) await post("/payees", { name });
    const tree = (await (await page.request.get(`${api}/categories`)).json()).categories as { id: string; name: string }[];
    await post(`/categories/${tree.find((c) => c.name === "Food")!.id}/subcategories`, { name: "Bread" });

    // The default is set on the payee page, saved at once, and still there after a reload.
    await page.goto(`/w/${workspaceId}/payees`);
    const field = page.getByRole("combobox", { name: "Default category" });
    const setDefault = async (payee: string, typed: string, option: RegExp) => {
      await page.locator("[data-payee]").filter({ hasText: payee }).click();
      await field.click();
      await page.keyboard.type(typed);
      const saved = page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/payees/"));
      await page.getByRole("option", { name: option }).click();
      expect((await saved).status()).toBe(200);
      await expect(page.locator(".toast")).toContainText("Default category saved.");
    };
    await setDefault("Bakery", "Bread", /^Food\s*›?\s*Bread$/);
    await setDefault("Landlord", "Home", /^Home$/);
    await page.reload();
    await page.locator("[data-payee]").filter({ hasText: "Bakery" }).click();
    await expect(page.getByRole("button", { name: /^Remove the category: Food › Bread/ })).toBeVisible();

    await page.goto(`/w/${workspaceId}`);
    await page.locator('[data-account="Main"] a').click();
    const dialog = page.locator("dialog.sheet");
    const notice = dialog.getByTestId("category-notice");
    const chosen = (name: string) => dialog.getByRole("button", { name: `Remove the category: ${name}`, exact: true });
    const noCategory = dialog.getByRole("button", { name: /^Remove the category/ });
    const choosePayee = async (name: string) => {
      await picker(dialog).click();
      await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
    };
    const chooseCategory = async (name: string) => {
      await dialog.getByRole("combobox", { name: "Category" }).click();
      await page.keyboard.type(name);
      await dialog.getByRole("option", { name: new RegExp(`^${name}$`) }).click();
    };

    await addTransaction(page);
    await dialog.locator("#operation-amount").pressSequentially("350");
    await expect(notice).toHaveText("");
    await choosePayee("Bakery");
    await expect(chosen("Food › Bread")).toBeVisible();
    await expect(notice).toHaveText("Category filled in: Food › Bread");
    await choosePayee("Landlord");
    await expect(chosen("Home")).toBeVisible();
    await expect(notice).toHaveText("Category filled in: Home");
    await choosePayee("Kiosk");
    await expect(noCategory).toHaveCount(0);
    await expect(notice).toHaveText("Category cleared");
    await choosePayee("Bakery");
    await dialog.getByRole("button", { name: "Remove the payee: Bakery" }).click();
    await expect(noCategory).toHaveCount(0);
    // Chosen by hand, even the value the payee had filled: kept from then on.
    await choosePayee("Bakery");
    await chooseCategory("Gifts");
    await choosePayee("Landlord");
    await expect(chosen("Gifts")).toBeVisible();
    await expect(notice).toHaveText("");
    // Cleared by hand: empty for this payee, filled again by another one.
    await chosen("Gifts").click();
    await choosePayee("Landlord");
    await expect(noCategory).toHaveCount(0);
    await choosePayee("Bakery");
    await expect(chosen("Food › Bread")).toBeVisible();
    await chooseCategory("Gifts");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();

    // Editing: the stored category stays whatever the payee.
    await page.locator("[data-op]").filter({ hasText: "Bakery" }).click();
    await expect(chosen("Gifts")).toBeVisible();
    await choosePayee("Landlord");
    await expect(chosen("Gifts")).toBeVisible();
    await expect(notice).toHaveText("");
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();

    // A recurrence, from its page; then the rule editor and back leave the fill as it was.
    await page.goto(`/w/${workspaceId}/recurrences`);
    await page.getByTestId("add-recurrence").click();
    await dialog.locator("#operation-amount").pressSequentially("90000");
    await choosePayee("Landlord");
    await expect(chosen("Home")).toBeVisible();
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    const [rule] = await (await page.request.get(`${api}/schedules?today=${day()}`)).json();
    expect(rule.categoryId).toBe(tree.find((c) => c.name === "Home")!.id);

    // The rule editor shows the stored category of the recurrence; back on the occurrence, the fill still follows the payee.
    await page.getByTestId("add-recurrence").click();
    await dialog.locator("#operation-amount").pressSequentially("1200");
    await choosePayee("Kiosk");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.goto(`/w/${workspaceId}`);
    await page.locator('[data-account="Main"] a').click();
    await page.locator("[data-op]").filter({ hasText: "Kiosk" }).first().click();
    await choosePayee("Bakery");
    await expect(chosen("Food › Bread")).toBeVisible();
    await dialog.getByTestId("edit-rule").click();
    await expect(noCategory).toHaveCount(0);
    await dialog.getByRole("button", { name: "Back to the occurrence" }).click();
    await expect(chosen("Food › Bread")).toBeVisible();
    await choosePayee("Landlord");
    await expect(chosen("Home")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("a category filled without its tree is still announced, once", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Hal Held", "hal-held@example.com");
  try {
    await addAccount(page, "Main");
    const api = `/api/workspaces/${workspaceId}`;
    const post = async (path: string, data: object) => (await page.request.post(`${api}${path}`, { data, headers: fromApp(page) })).json();
    const food = await post("/categories", { name: "Food" });
    const payee = await post("/payees", { name: "Bakery" });
    expect((await page.request.patch(`${api}/payees/${payee.id}`, { data: { defaultCategoryId: food.id }, headers: fromApp(page) })).status()).toBe(200);

    const dialog = page.locator("dialog.sheet");
    const notice = dialog.getByTestId("category-notice");
    // The form of a new recurrence opens without waiting for the tree: it asks for it itself.
    const choose = async () => {
      await page.getByTestId("add-recurrence").click();
      await picker(dialog).click();
      await dialog.getByRole("option", { name: /^Bakery/ }).click();
    };
    const categoriesUrl = "**/categories";

    // The tree is slow: nothing is said until it names the category.
    const held: Route[] = [];
    await page.route(categoriesUrl, (route) => void held.push(route));
    await page.goto(`/w/${workspaceId}/recurrences`);
    await choose();
    await expect(picker(dialog)).toHaveValue("Bakery");
    await expect(notice).toHaveText("");
    for (const route of held) await route.continue();
    await page.unroute(categoriesUrl);
    await expect(notice).toHaveText("Category filled in: Food");

    // The tree cannot be loaded: the selector shows nothing, so the fill is said without the name.
    await page.route(categoriesUrl, (route) => route.fulfill({ status: 500, json: { error: "boom" } }));
    await page.goto(`/w/${workspaceId}/recurrences`);
    await choose();
    await expect(dialog.getByRole("combobox", { name: "Category" })).toBeDisabled();
    await expect(notice).toHaveText("Category filled");
  } finally {
    await context.close();
  }
});

test("the form offers the category as the default of its payee, or not again, and writes the answer with the save", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Odile Offer", "odile-offer@example.com");
  try {
    await addAccount(page, "Main");
    const api = `/api/workspaces/${workspaceId}`;
    const post = async (path: string, data: object) => {
      const res = await page.request.post(`${api}${path}`, { data, headers: fromApp(page) });
      expect(res.status()).toBe(201);
      return res.json();
    };
    const food = await post("/categories", { name: "Food" });
    await post(`/categories/${food.id}/subcategories`, { name: "Bread" });
    await post("/categories", { name: "Home" });
    const long = "Cooperative ".repeat(9).slice(0, 100).trim();
    for (const name of ["Bakery", "Market", "Kiosk", "Landlord", long]) await post("/payees", { name });
    const stored = async (name: string) =>
      ((await (await page.request.get(`${api}/payees`)).json()).payees as { name: string; defaultCategoryId: string | null; defaultCategoryOffer: boolean }[]).find((p) => p.name === name)!;

    const dialog = page.locator("dialog.sheet");
    const offer = dialog.getByTestId("payee-offer");
    const notice = dialog.getByTestId("category-notice");
    const accept = (payee: string, category: string) => offer.getByRole("button", { name: `Always file ${payee} under ${category}`, exact: true });
    const mute = (payee: string) => offer.getByRole("button", { name: `Don't suggest again: default category for ${payee}`, exact: true });
    const change = (payee: string) => offer.getByRole("button", { name: `Change the answer for ${payee}`, exact: true });
    const choosePayee = async (name: string) => {
      await picker(dialog).click();
      await dialog.getByRole("option", { name: new RegExp(`^${name}`) }).first().click();
    };
    const chooseCategory = async (typed: string, option: RegExp) => {
      const remove = dialog.getByRole("button", { name: /^Remove the category/ });
      if (await remove.count()) await remove.click();
      await dialog.getByRole("combobox", { name: "Category" }).click();
      await page.keyboard.type(typed);
      await dialog.getByRole("option", { name: option }).click();
    };
    const bread = /^Food\s*›?\s*Bread$/;
    const open = async () => {
      await addTransaction(page);
      await dialog.locator("#operation-amount").pressSequentially("350");
    };
    const save = async () => {
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await expect(dialog).toBeHidden();
    };

    // Offered once both are there; accepting waits for the save, and can be taken back.
    await open();
    await choosePayee("Bakery");
    await expect(offer).toHaveCount(0);
    await chooseCategory("Bread", bread);
    await expect(notice).toHaveText("Suggestion: always file Bakery under Food › Bread");
    await accept("Bakery", "Food › Bread").click();
    await expect(offer).toContainText("Bakery will be filed under Food › Bread");
    await expect(notice).toHaveText("Bakery will be filed under Food › Bread");
    await expect(change("Bakery")).toBeFocused();
    await expect(dialog).toBeVisible();
    await change("Bakery").click();
    await expect(accept("Bakery", "Food › Bread")).toBeFocused();
    // Another category drops the answer.
    await accept("Bakery", "Food › Bread").click();
    await chooseCategory("Home", /^Home$/);
    await expect(accept("Bakery", "Home")).toBeVisible();
    await chooseCategory("Bread", bread);
    await accept("Bakery", "Food › Bread").click();
    expect((await stored("Bakery")).defaultCategoryId).toBeNull();
    await save();
    await expect(page.locator(".toast")).toContainText("Transaction saved.");
    expect((await stored("Bakery")).defaultCategoryId).toBe(food.id);

    // The next one knows it: the category fills, and nothing is offered. An edit offers nothing either.
    await open();
    await choosePayee("Bakery");
    await expect(dialog.getByRole("button", { name: "Remove the category: Food › Bread", exact: true })).toBeVisible();
    await expect(offer).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();

    // Not again: kept with the save, whatever the category does meanwhile.
    await open();
    await choosePayee("Market");
    await chooseCategory("Home", /^Home$/);
    await mute("Market").click();
    await expect(offer).toContainText("No more suggestions for Market");
    await chooseCategory("Bread", bread);
    await expect(offer).toContainText("No more suggestions for Market");
    await save();
    expect(await stored("Market")).toMatchObject({ defaultCategoryOffer: false, defaultCategoryId: null });
    await open();
    await choosePayee("Market");
    await chooseCategory("Home", /^Home$/);
    await expect(dialog.getByRole("button", { name: "Remove the category: Home", exact: true })).toBeVisible();
    await expect(offer).toHaveCount(0);
    // Cancelling writes nothing.
    await choosePayee("Kiosk");
    await accept("Kiosk", "Home").click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    expect((await stored("Kiosk")).defaultCategoryId).toBeNull();

    await page.locator('[data-account="Main"] a').click();
    await page.locator("[data-op]").filter({ hasText: "Market" }).first().click();
    await choosePayee("Kiosk");
    await expect(dialog.getByRole("button", { name: /^Remove the category/ })).toBeVisible();
    await expect(offer).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();

    // The answer alone fails: the transaction stays, and the message says what was not saved.
    await page.route("**/payees/*", (route) => (route.request().method() === "PATCH" ? route.fulfill({ status: 500, json: { error: "boom" } }) : route.continue()));
    await open();
    await choosePayee("Kiosk");
    await chooseCategory("Home", /^Home$/);
    await accept("Kiosk", "Home").click();
    await save();
    await expect(page.locator(".toast")).toContainText("Transaction saved, but not the default category of Kiosk.");
    await expect(page.locator("[data-op]").filter({ hasText: "Kiosk" })).toHaveCount(1);
    await page.unroute("**/payees/*");

    // A new recurrence offers it too, and the next one on the same page fills it in.
    await page.goto(`/w/${workspaceId}/recurrences`);
    const addRecurrence = async () => {
      await page.getByTestId("add-recurrence").click();
      await dialog.locator("#operation-amount").pressSequentially("90000");
      await choosePayee("Landlord");
    };
    await addRecurrence();
    await chooseCategory("Home", /^Home$/);
    await accept("Landlord", "Home").click();
    await save();
    await addRecurrence();
    await expect(dialog.getByRole("button", { name: "Remove the category: Home", exact: true })).toBeVisible();
    await expect(offer).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();

    // On a phone, a long name wraps without widening the page, and the offer is brought into view.
    await page.setViewportSize({ width: 390, height: 640 });
    await page.goto(`/w/${workspaceId}`);
    await page.locator("nav.bottom-bar").getByRole("button", { name: "Add a transaction" }).click();
    await choosePayee(long);
    await chooseCategory("Bread", bread);
    await expect(accept(long, "Food › Bread")).toBeInViewport({ ratio: 1 });
    await expect(mute(long)).toBeInViewport({ ratio: 1 });
    const overflow = () => dialog.locator(".sheet-body").evaluate((el) => [el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth]);
    expect(await overflow()).toEqual([0, 0]);
    await accept(long, "Food › Bread").click();
    await expect(change(long)).toBeInViewport();
    expect(await overflow()).toEqual([0, 0]);
  } finally {
    await context.close();
  }
});
