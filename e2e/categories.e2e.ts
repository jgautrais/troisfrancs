import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

// Categories and subcategories: the management page, the selector of the transaction dialog (search on both levels,
// creation on the fly), the mark and the filters of the lists, deletions and their counters, the undo of a deletion
// whose category is gone, and the isolation between two users. Runs after auth.e2e.ts (files run in name order), which
// creates the administrator of `web-open`; sign-up is open there and each story has its own users. Keep each test
// short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Better Auth allows 3 sign-ups per 10 s per client address: each user comes from its own address (the browser is on
// a trusted Docker range, so the app believes X-Forwarded-For). The range differs from the one of the other files.
let nextClient = 150;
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

type Sub = { id: string; name: string };
type Cat = { id: string; name: string; swatch: string; operationCount: number; subcategories: Sub[] };

async function tree(page: Page, workspaceId: string): Promise<Cat[]> {
  const res = await page.request.get(`/api/workspaces/${workspaceId}/categories`);
  expect(res.status()).toBe(200);
  return (await res.json()).categories;
}
const catId = async (page: Page, workspaceId: string, name: string) => (await tree(page, workspaceId)).find((c) => c.name === name)!.id;
const subId = async (page: Page, workspaceId: string, cat: string, name: string) =>
  (await tree(page, workspaceId)).find((c) => c.name === cat)!.subcategories.find((s) => s.name === name)!.id;

async function seed(page: Page, workspaceId: string, row: Record<string, unknown>) {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: row, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}

const rowOf = (page: Page, description: string) => page.locator("[data-op]").filter({ hasText: description });
const markOf = (page: Page, description: string) => rowOf(page, description).locator(".cmark");
const newDialog = (page: Page) => page.getByRole("dialog", { name: "New transaction" });
const picker = (dialog: ReturnType<Page["getByRole"]>) => dialog.getByRole("combobox", { name: "Category" });

async function openNew(page: Page, amount: string, description: string) {
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  const dialog = newDialog(page);
  await dialog.locator("#operation-amount").pressSequentially(amount);
  await dialog.getByLabel("Description").fill(description);
  return dialog;
}

async function goToCategories(page: Page) {
  // The header has no link to the page: it is in the workspace menu, under its Manage group.
  await page.locator("header nav details").first().locator("summary").click();
  await page.locator("header nav details").first().getByRole("link", { name: /^Categories/ }).click();
  await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();
}

// The Category filter: a token field (the box holds the token and the search input) and its list of options.
const facet = (page: Page) => page.locator(".tfilter-box").filter({ has: page.locator("#filter-category") });
async function chooseFacet(page: Page, row: string | RegExp) {
  await page.locator("#filter-category").click();
  await page.getByRole("option", { name: typeof row === "string" ? new RegExp(`^${row}`) : row }).click();
}

test.describe.serial("categories of a workspace", () => {
  test.setTimeout(60_000 * slow);
  let context: BrowserContext;
  let page: Page;
  let workspaceId: string;
  const account = () => page.goto(`/w/${workspaceId}`).then(() => page.locator('[data-account="Main"] a').click());

  test.beforeAll(async ({ browser }) => {
    ({ context, page, workspaceId } = await signUp(browser, "Cleo Sorter", "cleo@example.com"));
    await addAccount(page, "Main");
  });
  test.afterAll(async () => {
    await context.close();
  });

  test("the management page creates a category and a subcategory, and refuses a name already taken", async () => {
    await goToCategories(page);
    const addCategory = page.locator("form").filter({ has: page.getByLabel("New category", { exact: true }) }).getByRole("button", { name: "Add", exact: true });
    await page.getByLabel("New category", { exact: true }).fill("Santé");
    await addCategory.click();
    await expect(page.getByRole("status").filter({ hasText: "Category “Santé” created." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Santé" })).toBeVisible();

    await page.getByLabel("New subcategory").fill("Pharmacie");
    await page.getByRole("region", { name: "Subcategory" }).getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("list", { name: "Subcategories of Santé" })).toContainText("Pharmacie");

    // The same name without its accent and in capitals is the same name: the page says so, and the server answers 409.
    await page.getByLabel("New category", { exact: true }).fill("SANTE");
    await addCategory.click();
    await expect(page.getByRole("alert").filter({ hasText: "This name already exists." })).toBeVisible();
    const res = await page.request.post(`/api/workspaces/${workspaceId}/categories`, { data: { name: "sante" }, headers: fromApp(page) });
    expect(res.status()).toBe(409);
    expect((await tree(page, workspaceId)).map((c) => c.name)).toEqual(["Santé"]);
  });

  test("the selector creates a category on the fly, and the transaction takes it", async () => {
    await account();
    const dialog = await openNew(page, "4520", "Supermarket");
    await picker(dialog).fill("Courses");
    await dialog.getByRole("option", { name: "Create “Courses”" }).click();
    await expect(dialog.locator(".cpick-token")).toContainText("Courses");
    // Created as soon as the row is chosen: the workspace has it before the dialog is saved.
    expect((await tree(page, workspaceId)).map((c) => c.name)).toContain("Courses");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(markOf(page, "Supermarket")).toHaveAttribute("title", "Courses");
    // The counter of the workspace menu follows a creation made from the selector (Santé and Courses).
    await expect(page.getByLabel("2 categories", { exact: true })).toHaveCount(1);
  });

  test("the selector creates a subcategory under the chosen category, or under the one typed before the separator", async () => {
    let dialog = await openNew(page, "6000", "Osteopath");
    await picker(dialog).fill("sante");
    await picker(dialog).press("Enter");
    await expect(dialog.locator(".cpick-token")).toContainText("Santé");
    await picker(dialog).fill("Ostéo");
    await dialog.getByRole("option", { name: "Create “Ostéo” under Santé" }).click();
    await expect(dialog.locator(".cpick-token")).toContainText("Santé › Ostéo");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(markOf(page, "Osteopath")).toHaveAttribute("title", "Santé › Ostéo");

    dialog = await openNew(page, "3000", "Dentist");
    await picker(dialog).fill("Santé › Dentiste");
    await dialog.getByRole("option", { name: "Create “Dentiste” under Santé" }).click();
    await expect(dialog.locator(".cpick-token")).toContainText("Santé › Dentiste");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(markOf(page, "Dentist")).toHaveAttribute("title", "Santé › Dentiste");

    // "Y › X" with no Y: one row creates both levels, and the subcategory is not lost.
    dialog = await openNew(page, "1200", "Cinema");
    await picker(dialog).fill("Loisirs › Cinéma");
    await expect(dialog.getByRole("option", { name: "Create “Loisirs › Cinéma”" })).toBeVisible();
    await dialog.getByRole("option", { name: "Create “Loisirs › Cinéma”" }).click();
    await expect(dialog.locator(".cpick-token")).toContainText("Loisirs › Cinéma");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(markOf(page, "Cinema")).toHaveAttribute("title", "Loisirs › Cinéma");
    await expect(page.getByLabel("3 categories", { exact: true })).toHaveCount(1);
  });

  test("the search covers both levels and ignores accents and capitals", async () => {
    const dialog = await openNew(page, "100", "Search only");
    await picker(dialog).fill("OSTEO");
    await expect(dialog.getByRole("option", { name: /Santé\s*›?\s*Ostéo/ })).toBeVisible();
    await picker(dialog).fill("pharm");
    await expect(dialog.getByRole("option", { name: /Santé\s*›?\s*Pharmacie/ })).toBeVisible();
    await picker(dialog).fill("sante › d");
    await expect(dialog.getByRole("option", { name: /Santé\s*›?\s*Dentiste/ })).toBeVisible();
    await expect(dialog.getByRole("option", { name: /Ostéo/ })).toHaveCount(0);
    // Closing the form without saving keeps what was created and creates nothing else.
    await picker(dialog).press("Escape");
    await picker(dialog).press("Escape");
    await expect(dialog).toBeHidden();
    await expect(rowOf(page, "Search only")).toHaveCount(0);
  });

  test("changing the category empties the subcategory", async () => {
    await rowOf(page, "Osteopath").getByRole("button", { name: "Osteopath" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit transaction" });
    await expect(dialog.locator(".cpick-token")).toContainText("Santé › Ostéo");
    await picker(dialog).fill("cour");
    await picker(dialog).press("Enter");
    await expect(dialog.locator(".cpick-token")).toHaveText(/Courses/);
    await expect(dialog.locator(".cpick-token")).not.toContainText("Ostéo");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(dialog).toBeHidden();
    await expect(markOf(page, "Osteopath")).toHaveAttribute("title", "Courses");
  });

  test("the category, no-category and subcategory filters live in the address and survive a reload", async () => {
    const [santé, pharmacie] = [await catId(page, workspaceId, "Santé"), await subId(page, workspaceId, "Santé", "Pharmacie")];
    const courses = await catId(page, workspaceId, "Courses");
    await seed(page, workspaceId, { accountId: await accountOf(), amount: -800, date: day(), description: "Aspirin", cleared: false, categoryId: santé, subcategoryId: pharmacie });
    await seed(page, workspaceId, { accountId: await accountOf(), amount: -1200, date: day(), description: "Cash", cleared: false });
    await seed(page, workspaceId, { accountId: await accountOf(), amount: -2500, date: day(-1), description: "Bakery", cleared: true, categoryId: courses });
    await account();

    await chooseFacet(page, "Santé");
    await expect(page).toHaveURL(/category=[^&]+/);
    for (const d of ["Aspirin", "Dentist"]) await expect(rowOf(page, d)).toBeVisible();
    for (const d of ["Supermarket", "Cash"]) await expect(rowOf(page, d)).toHaveCount(0);
    await page.reload();
    await expect(rowOf(page, "Dentist")).toBeVisible();
    await expect(rowOf(page, "Supermarket")).toHaveCount(0);
    await expect(facet(page)).toContainText("Santé");

    await chooseFacet(page, "Pharmacie");
    await expect(page).toHaveURL(/subcategory=/);
    await expect(rowOf(page, "Aspirin")).toBeVisible();
    await expect(rowOf(page, "Dentist")).toHaveCount(0);
    await page.reload();
    await expect(rowOf(page, "Aspirin")).toBeVisible();
    await expect(rowOf(page, "Dentist")).toHaveCount(0);

    await chooseFacet(page, "No category");
    await expect(page).toHaveURL(/category=none/);
    await expect(rowOf(page, "Cash")).toBeVisible();
    await expect(rowOf(page, "Aspirin")).toHaveCount(0);
    await page.reload();
    await expect(rowOf(page, "Cash")).toBeVisible();
    await expect(rowOf(page, "Supermarket")).toHaveCount(0);
    await chooseFacet(page, "All categories");
    await expect(rowOf(page, "Supermarket")).toBeVisible();
    await expect(page).not.toHaveURL(/category=/);
  });

  test("the counters of the management page open the transactions they count, future ones included", async () => {
    const [santé, pharmacie] = [await catId(page, workspaceId, "Santé"), await subId(page, workspaceId, "Santé", "Pharmacie")];
    const future = await seed(page, workspaceId, { accountId: await accountOf(), amount: -900, date: day(400), description: "Far future", cleared: false, categoryId: santé, subcategoryId: pharmacie });
    const nodes = await tree(page, workspaceId);
    const node = nodes.find((c) => c.name === "Santé")!;
    const uncategorized = (await (await page.request.get(`/api/workspaces/${workspaceId}/categories`)).json()).uncategorizedCount as number;
    expect(node.operationCount).toBeGreaterThan(1);

    await page.goto(`/w/${workspaceId}/categories?c=${santé}`);
    // The list counts subcategories ("0" included; Santé has three); "No category" has no count and is a link.
    await expect(page.getByRole("button", { name: /^Santé/ })).toContainText("3 subcategories");
    const none = page.getByRole("link", { name: /^No category/ });
    await expect(none).toHaveAttribute("href", /category=none/);
    await expect(none.locator(".count")).toHaveCount(0);

    // The count of the category: its list shows the same number of transactions, the far future one too.
    await page.getByRole("link", { name: `${node.operationCount} transactions` }).click();
    await expect(page).toHaveURL(new RegExp(`category=${santé}`));
    await expect(rowOf(page, "Far future")).toBeVisible();
    await expect(page.locator("[data-op]")).toHaveCount(node.operationCount);

    // The count of a subcategory, and "No category".
    await page.goBack();
    const sub = node.subcategories.find((x) => x.name === "Pharmacie")!;
    await page.getByRole("list", { name: "Subcategories of Santé" }).getByRole("link", { name: /Pharmacie/ }).click();
    await expect(page).toHaveURL(new RegExp(`subcategory=${sub.id}`));
    await expect(rowOf(page, "Far future")).toBeVisible();
    await expect(rowOf(page, "Dentist")).toHaveCount(0);
    await page.goBack();
    await page.getByRole("link", { name: /^No category/ }).click();
    await expect(page.locator("[data-op]")).toHaveCount(uncategorized);
    // The counts of the next stories are the ones before this one.
    const removed = await page.request.delete(`/api/workspaces/${workspaceId}/operations/${future}`, { headers: fromApp(page) });
    expect(removed.status()).toBeLessThan(300);
  });

  async function accountOf() {
    const res = await page.request.get(`/api/workspaces/${workspaceId}/accounts?today=${day()}`);
    return ((await res.json()).accounts as { id: string; name: string }[]).find((a) => a.name === "Main")!.id;
  }

  test("the home lists carry the mark of the category", async () => {
    await page.goto(`/w/${workspaceId}`);
    await expect(page.locator('[data-section="todo"]')).toContainText("Category: Santé › Pharmacie");
    await expect(page.locator('[data-section="recent"]')).toContainText("Bakery");
    await expect(page.locator('[data-section="recent"]')).toContainText("Category: Courses");
  });

  test("deleting a subcategory announces its transactions and keeps the category", async () => {
    await goToCategories(page);
    await page.getByRole("button", { name: /^Santé/ }).click();
    await page.getByRole("button", { name: "Delete: Pharmacie" }).click();
    const confirm = page.locator("dialog.confirm");
    await expect(confirm).toContainText("1 transaction will lose its subcategory and keep its category.");
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "“Pharmacie” deleted." })).toBeVisible();
    await expect(page.getByRole("list", { name: "Subcategories of Santé" })).not.toContainText("Pharmacie");
    await account();
    await expect(markOf(page, "Aspirin")).toHaveAttribute("title", "Santé");
  });

  test("deleting a category announces its transactions, which then have no category", async () => {
    const voyages = (await (await page.request.post(`/api/workspaces/${workspaceId}/categories`, { data: { name: "Voyages" }, headers: fromApp(page) })).json()).id;
    for (const description of ["Train", "Hotel"]) await seed(page, workspaceId, { accountId: await accountOf(), amount: -9000, date: day(), description, cleared: false, categoryId: voyages });
    await goToCategories(page);
    await page.getByRole("button", { name: /^Voyages/ }).click();
    await page.getByRole("button", { name: "Delete “Voyages”" }).click();
    const confirm = page.locator("dialog.confirm");
    await expect(confirm).toContainText("2 transactions will lose their category.");
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "“Voyages” deleted." })).toBeVisible();
    await account();
    for (const d of ["Train", "Hotel"]) {
      await expect(rowOf(page, d)).toBeVisible();
      await expect(markOf(page, d)).toHaveCount(0);
    }
  });

  test("undoing the deletion of a transaction whose category is gone restores it without a category", async () => {
    const gone = (await (await page.request.post(`/api/workspaces/${workspaceId}/categories`, { data: { name: "Gifts" }, headers: fromApp(page) })).json()).id;
    await seed(page, workspaceId, { accountId: await accountOf(), amount: -3500, date: day(), description: "Present", cleared: false, categoryId: gone });
    await account();
    await rowOf(page, "Present").getByRole("button", { name: "Present" }).click();
    await page.getByRole("dialog", { name: "Edit transaction" }).getByRole("button", { name: "Delete" }).click();
    const toast = page.getByRole("status").filter({ hasText: "Transaction deleted." });
    await expect(toast).toBeVisible();
    expect((await page.request.delete(`/api/workspaces/${workspaceId}/categories/${gone}`, { headers: fromApp(page) })).status()).toBe(200);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Transaction restored without its category, which no longer exists." })).toBeVisible();
    await expect(rowOf(page, "Present")).toBeVisible();
    await expect(markOf(page, "Present")).toHaveCount(0);
  });
});

test("a user sees nothing of the categories of another, in the pages or in the API", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const a = await signUp(browser, "Alma Owner", "alma-cat@example.com");
  const b = await signUp(browser, "Bruno Other", "bruno-cat@example.com");
  try {
    const names = ["Secret Santé", "Secret Courses"];
    const ids: string[] = [];
    for (const name of names) {
      const res = await a.page.request.post(`/api/workspaces/${a.workspaceId}/categories`, { data: { name }, headers: fromApp(a.page) });
      expect(res.status()).toBe(201);
      ids.push((await res.json()).id);
    }
    const sub = await a.page.request.post(`/api/workspaces/${a.workspaceId}/categories/${ids[0]}/subcategories`, { data: { name: "Secret Ostéo" }, headers: fromApp(a.page) });
    expect(sub.status()).toBe(201);
    const subIdA = (await sub.json()).id as string;

    // The API: A's routes answer 404 to B, and B's own overview holds nothing of A.
    const cat = `/api/workspaces/${a.workspaceId}/categories`;
    for (const res of [
      await b.page.request.get(cat),
      await b.page.request.post(cat, { data: { name: "Intruder" }, headers: fromApp(b.page) }),
      await b.page.request.patch(`${cat}/${ids[0]}`, { data: { name: "Hacked" }, headers: fromApp(b.page) }),
      await b.page.request.delete(`${cat}/${ids[0]}`, { headers: fromApp(b.page) }),
      await b.page.request.delete(`${cat}/${ids[0]}/subcategories/${subIdA}`, { headers: fromApp(b.page) }),
      await b.page.request.get(`/api/workspaces/${a.workspaceId}/operations?categoryId=${ids[0]}`),
    ]) expect(res.status()).toBe(404);
    const own = await b.page.request.get(`/api/workspaces/${b.workspaceId}/categories`);
    expect(own.status()).toBe(200);
    expect(await own.text()).not.toContain("Secret");
    // B cannot file a transaction under A's category either.
    await addAccount(b.page, "Main");
    const accounts = await b.page.request.get(`/api/workspaces/${b.workspaceId}/accounts?today=${day()}`);
    const accountId = (await accounts.json()).accounts[0].id;
    const filed = await b.page.request.post(`/api/workspaces/${b.workspaceId}/operations`, {
      data: { accountId, amount: -100, date: day(), description: "Sneaky", cleared: false, categoryId: ids[0] },
      headers: fromApp(b.page),
    });
    expect(filed.status()).toBeGreaterThanOrEqual(400);

    // The pages: A's management page is "not found" for B, and B's own page and selector list nothing of A.
    await b.page.goto(`/w/${a.workspaceId}/categories`);
    await expect(b.page.locator("body")).not.toContainText("Secret");
    await b.page.goto(`/w/${b.workspaceId}/categories`);
    await expect(b.page.getByRole("heading", { name: "No categories" })).toBeVisible();
    await expect(b.page.locator("body")).not.toContainText("Secret");
    await b.page.goto(`/w/${b.workspaceId}`);
    await b.page.locator('[data-account="Main"] a').click();
    await b.page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = newDialog(b.page);
    await picker(dialog).fill("Secret");
    await expect(dialog.getByRole("option", { name: /Create “Secret”/ })).toBeVisible();
    await expect(dialog.locator(".cpick-list")).not.toContainText("Secret Santé");
    await expect(dialog.locator(".cpick-list")).not.toContainText("Secret Courses");
    await expect(dialog.locator(".cpick-list")).not.toContainText("Ostéo");
    // B's own category (created by typing) stays out of A's workspace.
    const aTree = await a.page.request.get(cat);
    expect((await aTree.json()).categories.map((c: Cat) => c.name).sort()).toEqual(names.slice().sort());
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("a chosen category keeps its field on one line on a 390 px screen, a long name is cut", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Peage", "peage-cat@example.com");
  try {
    await addAccount(page, "Main");
    await page.locator('[data-account="Main"] a').click();
    const api = `/api/workspaces/${workspaceId}`;
    const create = async (url: string, name: string) =>
      (await (await page.request.post(`${api}${url}`, { data: { name }, headers: fromApp(page) })).json()).id as string;
    const move = await create("/categories", "Déplacement");
    await create(`/categories/${move}/subcategories`, "Péage");
    await create(`/categories/${move}/subcategories`, "Une sous-catégorie au nom vraiment très très long pour tester");
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of ["Péage", "Une sous-catégorie"]) {
      const dialog = await openNew(page, "1250", "Autoroute");
      await picker(dialog).click();
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
      await expect(dialog.locator(".cpick-token")).toBeVisible();
      const field = await dialog.locator(".cpick-field[data-chosen]").boundingBox();
      const label = await dialog.getByLabel("Description").boundingBox();
      expect(Math.abs(field!.height - label!.height)).toBeLessThanOrEqual(3);
      expect(field!.height).toBeLessThanOrEqual(2.75 * 16 + 2);
      expect(await dialog.locator(".cpick-field[data-chosen] .cpick-input").getAttribute("placeholder")).toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
    }
  } finally {
    await context.close();
  }
});
