import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

// The Budgets page: menu link, empty state, creation, closed and open rows, revision, turning off, deletion with its
// confirmation, the warning of a category deletion, a foreign workspace and the 390 px layout. Runs after auth.e2e.ts (name order).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 150;

async function signUp(browser: Browser, name: string, email: string, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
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

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status()).toBeLessThan(300);
  return res.json();
}

/** An EUR account, a category with a subcategory, and a 120.00 expense in the category this month. */
async function seed(page: Page, workspaceId: string) {
  const w = `/api/workspaces/${workspaceId}`;
  const account = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
  const category = await post(page, `${w}/categories`, { name: "Groceries" });
  const sub = await post(page, `${w}/categories/${category.id}/subcategories`, { name: "Bread" });
  await post(page, `${w}/operations`, { accountId: account.id, amount: -12000, date: today(), categoryId: category.id, description: "Market" });
  return { w, account, category, sub };
}

async function setAmount(dialog: import("@playwright/test").Locator, digits: string) {
  const field = dialog.locator("#budget-amount");
  await field.click();
  for (let i = 0; i < 10; i++) await field.press("Backspace");
  await field.pressSequentially(digits);
}

const sheet = (page: Page) => page.locator("dialog.sheet");
/** The category selector of the dialog (the one of the operation dialog): open it, choose the row that starts with `name`. */
async function chooseCategory(page: Page, name: string) {
  await sheet(page).getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}

test("empty page, creation, closed and open row, revision, turning off and deletion", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Bea Budget", "bea-budget@example.com");
  try {
    const { w, category } = await seed(page, workspaceId);
    await page.locator("header nav details summary").first().click();
    await page.getByRole("link", { name: /^Budgets/ }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/budgets$`));
    await expect(page.getByRole("heading", { name: "Budgets", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No Budgets" })).toBeVisible();

    // Creation: a monthly Budget on the category, from the current month.
    await page.getByTestId("add-budget").click();
    await expect(sheet(page).getByRole("heading", { name: "New Budget" })).toBeVisible();
    // An empty form: the errors sit under their fields.
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page).getByText("Choose a category.")).toBeVisible();
    await chooseCategory(page, "Groceries");
    await setAmount(sheet(page), "50000");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    const row = page.locator("li.bitem", { hasText: "Groceries" });
    await expect(row).toBeVisible();
    await expect(row).toContainText("spent of €500.00/month");
    await expect(row).toContainText("500.00");
    await expect(row).toContainText("120.00");
    await expect(row.getByRole("img", { name: "24% spent" })).toBeVisible();

    // The remaining shows the API's figure: 500 - 120.
    await expect(row.locator(".br-result")).toHaveText("€380.00 left");

    // Open: the chart of the year and its table of values.
    await row.getByRole("button", { expanded: false }).click();
    await expect(row.getByRole("img", { name: /Budget Groceries, \d{4}: limit and actual spending by month/ })).toBeVisible();
    await expect(row.getByRole("table")).toContainText("Current month");

    // Revision: a new amount from the current month, with the reminder.
    await row.getByRole("button", { name: "Edit the Budget Groceries" }).click();
    await expect(sheet(page).getByRole("heading", { name: "Edit Budget · Groceries" })).toBeVisible();
    await expect(sheet(page).getByText("Current amount")).toBeVisible();
    await expect(sheet(page).getByText("Set at creation: to change it, create a new Budget.")).toBeVisible();
    await setAmount(sheet(page), "40000");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(row).toContainText("400.00");
    const budgets = (await (await page.request.get(`${w}/budgets`)).json()).budgets;
    expect(budgets).toHaveLength(1);
    expect(budgets[0].revisions).toHaveLength(1);
    expect(budgets[0].revisions[0].amount).toBe(40000);

    // A second Budget on the same category and currency is refused under the field.
    await page.getByTestId("add-budget").click();
    await chooseCategory(page, "Groceries");
    await setAmount(sheet(page), "100");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page).getByText("A Budget already exists for this category in EUR.")).toBeVisible();
    await sheet(page).getByRole("button", { name: "Cancel" }).click();

    // Turn off from the confirmation: the Budget moves to the end of the list.
    await page.locator("li.bitem", { hasText: "Groceries" }).getByRole("button", { name: "Edit the Budget Groceries" }).click();
    await sheet(page).getByRole("button", { name: "Delete" }).click();
    const confirm = page.getByRole("dialog", { name: /Delete the Budget/ });
    await expect(confirm.getByText(/erased for good/)).toBeVisible();
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await confirm.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("heading", { name: /^Inactive/ })).toBeVisible();
    await expect(page.locator("li.bitem", { hasText: "Groceries" })).toContainText(/Inactive since/);

    // Delete for good: a Budget with no line this year is edited from its row (it cannot be opened).
    await page.locator("li.bitem", { hasText: "Groceries" }).getByRole("button", { name: "Edit the Budget Groceries" }).first().click();
    await sheet(page).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: /Delete the Budget/ }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("heading", { name: "No Budgets" })).toBeVisible();
    expect((await (await page.request.get(`${w}/budgets`)).json()).budgets).toHaveLength(0);
    expect(category.id).toBeTruthy();
  } finally {
    await context.close();
  }
});

test("a past month is refused, a future month is a revision, and deleting a category warns about its Budgets", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Cy Category", "cy-category@example.com");
  try {
    const { w, category, sub } = await seed(page, workspaceId);
    const made = await post(page, `${w}/budgets`, { categoryId: category.id, currency: "EUR", period: "month", amount: 50000, today: today() });
    await post(page, `${w}/budgets`, { subcategoryId: sub.id, currency: "EUR", period: "year", amount: 120000, today: today() });
    // A subcategory Budget whose category has none is named in full and not indented; under its category's Budget it is nested.
    const fun = await post(page, `${w}/categories`, { name: "Fun" });
    const cinema = await post(page, `${w}/categories/${fun.id}/subcategories`, { name: "Cinema" });
    await post(page, `${w}/budgets`, { subcategoryId: cinema.id, currency: "EUR", period: "month", amount: 2000, today: today() });
    const past = await page.request.patch(`${w}/budgets/${made.id}`, { data: { amount: 1, month: "2000-01", today: today() }, headers: fromApp(page) });
    expect(past.status()).toBe(422);

    await page.goto(`/w/${workspaceId}/budgets`);
    await expect(page.locator("li.bitem", { hasText: /Fun\s*›\s*Cinema/ })).not.toHaveAttribute("data-nested", "");
    await expect(page.locator("li.bitem", { hasText: "Bread" })).toHaveAttribute("data-nested", "");
    const row = page.locator("li.bitem", { hasText: "Groceries" }).first();
    await row.getByRole("button", { expanded: false }).click();
    await row.getByRole("button", { name: "Edit the Budget Groceries" }).click();
    // Never a past month: the first choice is the current month, and the list goes on in the future.
    const month = sheet(page).getByRole("button", { name: /^Month of effect/ });
    await month.click();
    const options = await page.locator(`#${await month.getAttribute("id")}-list [role="option"]`).allTextContents();
    await page.keyboard.press("Escape");
    await expect(page.locator(`#${await month.getAttribute("id")}-list`)).toHaveCount(0);
    expect(options[0]).toContain("current month");
    expect(options.length).toBe(24);
    await pick(sheet(page).getByRole("button", { name: /^Month of effect/ }), { index: 2 });
    await setAmount(sheet(page), "60000");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    const revisions = (await (await page.request.get(`${w}/budgets/${made.id}`)).json()).revisions;
    expect(revisions.map((r: { amount: number }) => r.amount)).toEqual([50000, 60000]);

    // The year selector changes the year of the register.
    const year = new Date().getFullYear();
    await expect(page.locator("output")).toHaveText(String(year));
    await page.getByRole("button", { name: "Next year" }).click();
    await expect(page.locator("output")).toHaveText(String(year + 1));

    // The warning of a category deletion lists the Budgets that go with it.
    await page.goto(`/w/${workspaceId}/categories?c=${category.id}`);
    await page.locator("section.danger button").click();
    const warning = page.getByTestId("category-delete-budgets");
    await expect(warning).toContainText("2 Budgets");
    await expect(warning).toContainText("Groceries");
    await expect(warning).toContainText("Groceries › Bread");
  } finally {
    await context.close();
  }
});

test("another user's workspace is not found, and 390 px has no horizontal scroll with long names", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const a = await signUp(browser, "Di Dee", "di-dee@example.com", { width: 390, height: 800 });
  const b = await signUp(browser, "Ed Else", "ed-else@example.com");
  try {
    await b.page.goto(`/w/${a.workspaceId}/budgets`);
    await expect(b.page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();

    const w = `/api/workspaces/${a.workspaceId}`;
    const account = await post(a.page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 0 });
    const long = "Pharmacie, parapharmacie et soins de la famille";
    const category = await post(a.page, `${w}/categories`, { name: long });
    await post(a.page, `${w}/operations`, { accountId: account.id, amount: -99900, date: today(), categoryId: category.id, description: "Big" });
    await post(a.page, `${w}/budgets`, { categoryId: category.id, currency: "EUR", period: "month", amount: 1000, today: today(), projected: true, accountId: account.id });
    await a.page.goto(`/w/${a.workspaceId}/budgets`);
    const row = a.page.locator("li.bitem").first();
    await expect(row).toContainText("Over by");
    await row.getByRole("button", { expanded: false }).click();
    await expect(row.getByRole("table")).toBeVisible();
    expect(await a.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // The table of values neither scrolls nor loses the state: the Status column is gone, the state sits under the month.
    expect(await row.locator(".tbl-wrap").evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(0);
    await expect(row.getByRole("columnheader", { name: "Status" })).toHaveCount(0);
    await expect(row.locator("tr[data-over] .m-state")).toContainText("Over");
    await row.getByRole("button", { name: /^Edit the Budget/ }).click();
    expect(await a.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await a.context.close();
    await b.context.close();
  }
});

test("the confirmation names a category created in the Budget form", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Cat Budget", "cat-budget@example.com");
  try {
    await seed(page, workspaceId);
    await page.goto(`/w/${workspaceId}/budgets`);
    await page.getByTestId("add-budget").click();
    await sheet(page).getByRole("combobox", { name: "Category" }).fill("Leisure");
    await page.getByRole("option", { name: "Create “Leisure”" }).click();
    await setAmount(sheet(page), "5000");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator(".toast")).toContainText("Budget created: Leisure.");
  } finally {
    await context.close();
  }
});
