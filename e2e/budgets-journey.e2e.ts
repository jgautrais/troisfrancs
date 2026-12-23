import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

// The whole chain of a projected Budget: created from the Budgets page, its consumption and remaining after an operation,
// the "Budget remaining" line in the list of the carrying account, the projected balance and the Summary, a change from a
// future month, the home section, turning off and deletion. The details of the page and of the home section are in
// budgets-page.e2e.ts and budgets-dashboard.e2e.ts. Runs after auth.e2e.ts (name order).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 120;

async function signUp(browser: Browser, name: string, email: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${nextClient++}` } });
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

const sheet = (page: Page) => page.locator("dialog.sheet");
/** The category selector of the dialog (the one of the operation dialog): open it, choose the row that starts with `name`. */
async function chooseCategory(page: Page, name: string) {
  await sheet(page).getByRole("combobox", { name: "Category" }).click();
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}

async function setAmount(dialog: import("@playwright/test").Locator, digits: string) {
  const field = dialog.locator("#budget-amount");
  await field.click();
  for (let i = 0; i < 10; i++) await field.press("Backspace");
  await field.pressSequentially(digits);
}

test("a projected Budget from creation to deletion: page, list line, projected balance, Summary, home section", async ({ browser }) => {
  test.setTimeout(240_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Jo Journey", "jo-journey@example.com");
  try {
    const w = `/api/workspaces/${workspaceId}`;
    const account = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    const category = await post(page, `${w}/categories`, { name: "Groceries" });
    await page.goto(`/w/${workspaceId}/budgets`);

    // Creation: monthly, included in the projected balance, carried by the only account.
    await page.getByTestId("add-budget").click();
    await chooseCategory(page, "Groceries");
    await setAmount(sheet(page), "50000");
    await sheet(page).getByText("Include in projected balance").click();
    await expect(sheet(page).getByLabel("Carrying account")).toBeVisible();
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    const row = page.locator("li.bitem", { hasText: "Groceries" });
    await expect(row).toContainText("500.00");
    await expect(row.locator(".br-result")).toHaveText("€500.00 left");

    // An operation in the category: the consumption and the remaining follow.
    await post(page, `${w}/operations`, { accountId: account.id, amount: -12000, date: today(), categoryId: category.id, description: "Market" });
    await page.reload();
    await expect(row).toContainText("120.00");
    await expect(row.locator(".br-result")).toHaveText("€380.00 left");

    // The list of the carrying account shows the line, and its projected balance counts it ("≈").
    await page.goto(`/w/${workspaceId}/accounts/${account.id}`);
    await page.waitForLoadState("networkidle");
    const line = page.locator("[data-budget-line]");
    // One line per month up to the end of next month (the list's default end).
    await expect(line).toHaveCount(2);
    await expect(line.filter({ hasText: "380.00 remaining" })).toHaveCount(1); // the current month; next month's is back to 500.00
    await expect(line.filter({ hasText: "500.00 remaining of" })).toHaveCount(1);
    await expect(page.locator('[data-balance="projected"] .amount')).toContainText("≈");
    await expect(page.locator('[data-note="approximate-balance"]')).toContainText("Budgets");

    // The Summary marks the cell that includes the remaining.
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    const summary = page.locator('[data-section="summary"]');
    await expect(summary.locator("td[data-budget]").first()).toBeVisible();
    // The cell stays a link to the list; its name says what the figure holds.
    await expect(summary.locator("td[data-budget] a").first()).toHaveAccessibleName(/^Groceries, .+: .+, includes a Budget remaining$/);
    await expect(summary.locator('[data-note="budget-legend"]')).toBeVisible();
    // The home section shows the card, right after the accounts.
    const section = page.locator('[data-section="budgets"]');
    await expect(section.locator("li.bitem", { hasText: "Groceries" })).toContainText("120.00");

    // A new amount from a future month is a revision; the current month keeps its amount.
    await page.goto(`/w/${workspaceId}/budgets`);
    await row.getByRole("button", { expanded: false }).click();
    await row.getByRole("button", { name: "Edit the Budget Groceries" }).click();
    await pick(sheet(page).getByRole("button", { name: /^Month of effect/ }), { index: 2 });
    await setAmount(sheet(page), "60000");
    await sheet(page).getByRole("button", { name: "Save" }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect.poll(async () => ((await (await page.request.get(`${w}/budgets`)).json()).budgets[0].revisions as { amount: number }[]).map((r) => r.amount)).toEqual([50000, 60000]);
    await expect(row.locator(".br-result")).toHaveText("€380.00 left");

    // Turned off: the home section says none is active, the Budget stays at the end of the page.
    await row.getByRole("button", { name: "Edit the Budget Groceries" }).click();
    await sheet(page).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: /Delete the Budget/ }).getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("heading", { name: /^Inactive/ })).toBeVisible();
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    await expect(page.locator('[data-section="budgets"]')).toContainText("No active Budgets");
    await expect(page.locator('[data-section="budgets"] li.bitem')).toHaveCount(0);

    // Deleted for good, after the confirmation.
    await page.goto(`/w/${workspaceId}/budgets`);
    await page.locator("li.bitem", { hasText: "Groceries" }).getByRole("button", { name: "Edit the Budget Groceries" }).first().click();
    await sheet(page).getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog", { name: /Delete the Budget/ }).getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("heading", { name: "No Budgets" })).toBeVisible();
    expect((await (await page.request.get(`${w}/budgets`)).json()).budgets).toHaveLength(0);
  } finally {
    await context.close();
  }
});
