import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { addButton, barMenu, barWorkspace, bottomBar, menuSheet, sideMenu, workspaceSheet } from "./navigation";

// The navigation below 1100px: the header, the bar fixed at the bottom and its two sheets, and what the bar must not
// cover. Runs after auth.e2e.ts (sign-up is open on `web-open`).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

async function signUp(browser: Browser, name: string, email: string, address: string, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": address } });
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

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status(), path).toBe(201);
  return (await res.json()) as { id: string };
}

const top = async (locator: Locator) => (await locator.boundingBox())!.y;
const bottom = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return box.y + box.height;
};
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const scrollDown = (page: Page) => page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));

/** The footer, at the end of a page scrolled to the bottom, reads above the bar. */
async function expectClear(page: Page, where: string) {
  await page.waitForLoadState("networkidle");
  await scrollDown(page);
  await expect.poll(async () => (await bottom(page.locator("footer"))) - (await top(bottomBar(page))), { message: `${where}: footer above the bar` }).toBeLessThanOrEqual(0.5);
  expect(await bottom(page.locator("main > *").last()), `${where}: last content above the bar`).toBeLessThanOrEqual(await top(bottomBar(page)));
  expect(await overflow(page), `${where}: sideways scroll`).toBeLessThanOrEqual(0);
}

test("below 1100px a header and a bottom bar stand for the side menu; its sheets lead everywhere", async ({ browser }) => {
  test.setTimeout(180_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Bea Bar", "bea-bar@example.com", "198.51.100.230");
  try {
    const home = `/w/${workspaceId}`;
    const api = `/api/workspaces/${workspaceId}`;
    expect(await page.locator('meta[name="viewport"]').getAttribute("content")).toContain("viewport-fit=cover");

    // Without an Account the add button is there and leads to the creation of one.
    await expect(addButton(page)).toBeEnabled();
    await addButton(page).click();
    await expect(page.getByRole("dialog", { name: "New account" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(addButton(page)).toBeFocused();

    const main = await post(page, `${api}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    await post(page, `${api}/accounts`, { name: "Savings", currency: "EUR", openingBalance: 0 });
    for (let i = 0; i < 30; i++) {
      await post(page, `${api}/operations`, { accountId: main.id, cleared: false, amount: -100 - i, date: "2026-01-15", description: `Line ${i}` });
    }
    const zoo = await post(page, "/api/workspaces", { name: "Zoo" });
    await page.reload();
    await page.waitForLoadState("networkidle");

    const cells = bottomBar(page).locator(":scope > *");
    for (const width of [390, 768, 1099]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator("header").getByRole("link", { name: "Trois Francs" })).toBeVisible();
      await expect(page.locator("#side-menu")).toHaveCount(0);
      await expect(cells).toHaveCount(4);
      for (const cell of await cells.all()) {
        const box = (await cell.boundingBox())!;
        expect(Math.min(box.width, box.height), `${width}px: target`).toBeGreaterThanOrEqual(44);
      }
      expect(await bottom(bottomBar(page)), `${width}px: at the bottom edge`).toBe(844);
    }
    await page.setViewportSize({ width: 1100, height: 844 });
    await expect(page.locator("#side-menu")).toBeVisible();
    await expect(bottomBar(page)).toHaveCount(0);
    await expect(page.locator("header")).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sideMenu(page)).toHaveCount(1);

    // The header scrolls with the page.
    await scrollDown(page);
    expect(await top(page.locator("header"))).toBeLessThan(0);
    await page.evaluate(() => window.scrollTo(0, 0));

    const homeLink = bottomBar(page).getByRole("link", { name: "Home" });
    await expect(homeLink).toHaveAttribute("aria-current", "page");
    await expect(barMenu(page)).not.toHaveAttribute("aria-current", /.*/);
    await expect(barWorkspace(page)).toHaveAccessibleName(/^Workspace +Personnel$/);
    // No add button in the header of a page any more, floating or not.
    await expect(page.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add a transaction" })).toHaveCount(1);

    // The Menu sheet: Operations first, then the pages with their counts, then what concerns the User.
    const menu = menuSheet(page);
    await barMenu(page).click();
    await expect(menu.locator("a, .body button")).toHaveText([/^Operations\s*$/, /^Accounts\s*2$/, /^Recurrences\s*0$/, /^Budgets\s*0$/, /^Categories\s*\d+$/, /^Payees\s*0$/, /^Settings\s*$/, /^Sign out\s*$/]);
    // The focus stays in the sheet.
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest("dialog"))).toBe(true);
    }
    // Escape, the close button and the backdrop close it; the focus goes back to the bar.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(barMenu(page)).toBeFocused();
    await barMenu(page).click();
    await menu.getByRole("button", { name: "Close" }).click();
    await expect(menu).toHaveCount(0);
    await expect(barMenu(page)).toBeFocused();
    await barMenu(page).click();
    await page.mouse.click(20, 20);
    await expect(menu).toHaveCount(0);
    await expect(barMenu(page)).toBeFocused();

    // Operations is two taps away, and Menu is then the current cell.
    await barMenu(page).click();
    await menu.getByRole("link", { name: "Operations" }).click();
    await expect(page.getByRole("heading", { name: "Operations", level: 1 })).toBeVisible();
    await expect(barMenu(page)).toHaveAttribute("aria-current", "page");
    await expect(homeLink).not.toHaveAttribute("aria-current", /.*/);
    await expect(page.locator("[data-op]")).toHaveCount(30);
    await expectClear(page, "operations");

    // The toast after an addition is above the bar, on a phone and on a tablet.
    for (const width of [390, 900]) {
      await page.setViewportSize({ width, height: 844 });
      await addButton(page).click();
      const dialog = page.getByRole("dialog", { name: "New transaction" });
      await dialog.locator("#operation-amount").pressSequentially("500");
      await dialog.getByLabel("Description").fill(`At ${width}`);
      await dialog.getByRole("button", { name: "Add", exact: true }).click();
      await expect(dialog).toBeHidden();
      const toast = page.locator(".toast");
      await expect(toast).toContainText("Transaction saved.");
      expect(await bottom(toast), `${width}px: toast above the bar`).toBeLessThanOrEqual(await top(bottomBar(page)));
    }
    // With an action too.
    await page.locator("[data-op]").first().getByRole("button", { name: /^At / }).click();
    await page.getByRole("dialog", { name: "Edit transaction" }).getByRole("button", { name: "Delete", exact: true }).click();
    const undo = page.locator(".toast").filter({ has: page.getByRole("button", { name: "Undo" }) });
    await expect(undo).toBeVisible();
    expect(await bottom(undo), "toast with an action above the bar").toBeLessThanOrEqual(await top(bottomBar(page)));
    await page.setViewportSize({ width: 390, height: 844 });

    // A filter low on the screen opens its list upwards, clear of the bar.
    await page.setViewportSize({ width: 900, height: 600 });
    await page.goto(`${home}/operations`);
    const filter = page.getByRole("combobox", { name: "Account", exact: true });
    await expect(filter).toBeVisible();
    const filterTop = await top(filter);
    await page.evaluate((space) => (document.body.style.paddingTop = `${space}px`), Math.max(0, 440 - filterTop));
    await filter.click();
    const filterPanel = page.locator(".tfilter-panel");
    await expect(filterPanel).toBeVisible();
    expect(await bottom(filterPanel), "filter list above its field").toBeLessThanOrEqual(await top(filter));
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 390, height: 844 });

    // The page of an Account belongs to Menu, and its Account is preselected.
    await page.goto(`${home}/accounts/${main.id}`);
    await expect(barMenu(page)).toHaveAttribute("aria-current", "page");
    await addButton(page).click();
    await expect(page.getByRole("dialog", { name: "New transaction" }).locator(".apick-value")).toContainText("Main");
    await page.keyboard.press("Escape");

    for (const path of ["", "/accounts", "/recurrences", "/budgets", "/categories", "/payees"]) {
      await page.goto(`${home}${path}`);
      await expectClear(page, path || "home");
    }
    await page.goto("/settings/preferences");
    await expect(barMenu(page)).toHaveAttribute("aria-current", "page");
    await expect(barWorkspace(page)).toHaveAccessibleName(/Personnel/);
    await expect(addButton(page)).toBeEnabled();
    await expectClear(page, "settings");

    // Changing Workspace keeps the page; on Settings it stays put.
    await barWorkspace(page).click();
    await expect(workspaceSheet(page).getByRole("link")).toHaveText([/Personnel/, /Zoo/]);
    await expect(workspaceSheet(page).getByRole("link", { name: "Personnel" })).toHaveAttribute("aria-current", "true");
    await workspaceSheet(page).getByRole("link", { name: "Zoo" }).click();
    await expect(workspaceSheet(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings\/preferences$/);
    await expect(barWorkspace(page)).toHaveAccessibleName(/Zoo/);
    await expect(barWorkspace(page)).toBeFocused();
    await page.goto(`${home}/budgets`);
    await barWorkspace(page).click();
    await workspaceSheet(page).getByRole("link", { name: "Zoo" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${zoo.id}/budgets$`));

    // A name of 40 characters: the four cells hold at 320px, the name is cut and said in full.
    const long = "Famille Montgolfier-Delacroix et voisins";
    expect(long).toHaveLength(40);
    expect((await page.request.patch(`/api/workspaces/${zoo.id}`, { data: { name: long }, headers: fromApp(page) })).status()).toBe(200);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(barWorkspace(page)).toHaveAccessibleName(new RegExp(`^Workspace +${long}$`));
    for (const cell of await cells.all()) {
      const box = (await cell.boundingBox())!;
      expect(box.x >= 0 && box.x + box.width <= 320 && box.width >= 44, JSON.stringify(box)).toBe(true);
    }
    expect(await barWorkspace(page).locator(".text").evaluate((el) => el.scrollWidth > el.clientWidth), "cut with an ellipsis").toBe(true);
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // A Workspace that is not found: nothing to add, only Settings and sign out in the menu.
    await page.goto("/w/ZZZZZZZZZZZZ");
    await expect(page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
    await expect(barWorkspace(page)).toHaveAccessibleName("Choose a workspace");
    await expect(addButton(page)).toBeDisabled();
    // Choosing a Workspace from there leads to its home page.
    await barWorkspace(page).click();
    await workspaceSheet(page).getByRole("link", { name: "Personnel" }).click();
    await expect(page).toHaveURL(new RegExp(`${home}$`));
    await page.goto("/w/ZZZZZZZZZZZZ");
    await barMenu(page).click();
    await expect(menuSheet(page).locator("a, .body button")).toHaveText(["Settings", "Sign out"]);
    await menuSheet(page).getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(bottomBar(page)).toHaveCount(0);
  } finally {
    await context.close();
  }
});
