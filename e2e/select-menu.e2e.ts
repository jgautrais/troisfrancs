import { expect, test, type Browser, type Page } from "@playwright/test";
import { pick } from "./select-menu";

// The select menu that replaces the native selects (DESIGN.md, "Select menu"), checked on the filters of the Operations
// page: keyboard, closing, the bottom sheet on a phone, and the date field in the same box. Runs after auth.e2e.ts
// (files run in name order); the user has its own client address.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
// Better Auth allows 3 sign-ups per 10 s per client address: each user (n) has its own.

async function start(browser: Browser, n: number, viewport?: { width: number; height: number }): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${240 + n}` } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Sel Menu");
  await page.getByLabel("Email").fill(`sel-menu-${n}@example.com`);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspace = page.url();
  const api = `/api/workspaces/${workspace.split("/").pop()}`;
  const account = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers: { origin: new URL(workspace).origin } });
  expect(account.status()).toBe(201);
  // Every filter of the bar: two accounts in two currencies, a category and a payee.
  const headers = { origin: new URL(workspace).origin };
  expect((await page.request.post(`${api}/accounts`, { data: { name: "Trip", currency: "USD", openingBalance: 0 }, headers })).status()).toBe(201);
  expect((await page.request.post(`${api}/categories`, { data: { name: "Health" }, headers })).status()).toBe(201);
  expect((await page.request.post(`${api}/payees`, { data: { name: "Bakery" }, headers })).status()).toBe(201);
  // A list with no transaction at all shows its empty state, not the filters.
  const op = await page.request.post(`${api}/operations`, { data: { accountId: (await account.json()).id, description: "Rent", amount: -1000, date: "2026-03-01", cleared: false }, headers: { origin: new URL(workspace).origin } });
  expect(op.status()).toBe(201);
  await page.goto(`${workspace}/operations`);
  await page.waitForLoadState("networkidle");
  return { page, close: () => context.close() };
}

test("a select menu opens on the keyboard, moves, chooses and gives the focus back", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 1);
  const menu = page.locator("#filter-direction");
  const list = page.locator("#filter-direction-list");
  await expect(menu).toHaveAttribute("aria-haspopup", "listbox");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(menu).toHaveAccessibleName(/^Direction\s+All$/);

  await menu.focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await expect(list).toBeFocused();
  await expect(list.getByRole("option", { name: "All" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("data-value", "in");
  await expect(page).toHaveURL(/direction=in/);

  // Home and End, Escape leaves the value alone.
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("data-value", "in");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect(menu).toHaveAttribute("data-value", "all");

  // The first letter, open or closed.
  await page.keyboard.press("e");
  await expect(menu).toHaveAttribute("data-value", "out");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(1100); // the letters typed within a second make one search
  await page.keyboard.press("i");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveAttribute("data-value", "in");
  await close();
});

test("a press outside closes the list, and a menu is chosen by a click", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 2);
  const menu = page.locator("#filter-cleared");
  await menu.click();
  await expect(page.locator("#filter-cleared-list")).toBeVisible();
  await page.locator("h1").first().click();
  await expect(page.locator("#filter-cleared-list")).toHaveCount(0);
  await pick(menu, "no");
  await expect(menu).toHaveAttribute("data-value", "no");
  await expect(menu).toContainText("Not cleared");
  await close();
});

test("the select menus and the date fields share one box", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 3);
  const box = async (selector: string) => (await page.locator(selector).boundingBox())!;
  const menu = await box("#filter-cleared");
  const from = await box("#filter-from");
  expect(Math.round(from.height)).toBe(Math.round(menu.height));
  expect(Math.round(menu.height)).toBe(40);
  // No native select is left on the page.
  await expect(page.locator("select")).toHaveCount(0);
  await expect(page.locator(".date-box .date-icon, .date-box .date-open")).toHaveCount(2);
  await close();
});

test("on a phone the list is a bottom sheet and nothing scrolls sideways", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 4, { width: 390, height: 780 });
  await page.getByRole("button", { name: /Filters/ }).click();
  const menu = page.locator("#filter-direction");
  await menu.click();
  const sheet = page.getByRole("dialog", { name: "Direction" });
  await expect(sheet).toBeVisible();
  const area = (await sheet.boundingBox())!;
  expect(Math.round(area.x + area.width)).toBe(390);
  await expect(sheet.getByRole("option", { name: "All" })).toHaveAttribute("aria-selected", "true");
  await sheet.getByRole("option", { name: "Expenses" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(menu).toHaveAttribute("data-value", "out");
  await menu.click();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(menu).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await close();
});

test("an empty date field keeps its width, and the calendar icon is part of the field", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 8, { width: 390, height: 844 });
  await page.getByRole("button", { name: /Filters/ }).click();
  const from = page.locator("#filter-from");
  const widthOf = async () => Math.round((await page.locator("#filter-from").boundingBox())!.width);
  const empty = await widthOf();
  await from.fill("2026-03-01");
  await expect(from).toHaveValue("2026-03-01");
  expect(await widthOf()).toBe(empty);
  expect(empty).toBeGreaterThan(120);
  const hit = await page.evaluate(() => {
    const icon = document.querySelector("#filter-from")!.parentElement!.querySelector(".date-icon, .date-open svg")!.getBoundingClientRect();
    const at = document.elementFromPoint(icon.x + icon.width / 2, icon.y + icon.height / 2);
    // The field itself, or with a mouse the button of the calendar that sits over it.
    return at?.id === "filter-from" || !!at?.closest(".date-open");
  });
  expect(hit).toBe(true);
  await close();
});

for (const [width, n] of [[1280, 5], [390, 6]] as const) {
  test(`the filter bar has one box height and aligned labels at ${width} px`, async ({ browser }) => {
    test.setTimeout(60_000 * slow);
    const { page, close } = await start(browser, n, { width, height: 900 });
    if (width < 760) await page.getByRole("button", { name: /Filters/ }).click();
    const fields = await page.evaluate(() =>
      [...document.querySelectorAll(".filters .field-small")]
        .map((field) => {
          const label = field.querySelector(".label")!.getBoundingClientRect();
          const box = field.querySelector(".tfilter-box, .sel-button, .date-input")!.getBoundingClientRect();
          return { id: field.querySelector("[id]")?.id ?? "", labelTop: Math.round(label.top), boxHeight: Math.round(box.height), boxBottom: Math.round(box.bottom) };
        })
        .concat([...document.querySelectorAll(".filters > .btn")].map((b) => ({ id: b.textContent!.trim(), labelTop: 0, boxHeight: Math.round(b.getBoundingClientRect().height), boxBottom: Math.round(b.getBoundingClientRect().bottom) }))),
    );
    expect(fields.length).toBeGreaterThanOrEqual(8);
    for (const f of fields) expect(f.boxHeight, JSON.stringify(f)).toBe(40);
    // Fields sharing a row (same bottom edge) have their labels at the same height.
    for (const f of fields.filter((g) => g.labelTop > 0)) {
      const row = fields.filter((g) => g.labelTop > 0 && Math.abs(g.boxBottom - f.boxBottom) <= 1);
      expect(new Set(row.map((g) => g.labelTop)).size, JSON.stringify(row)).toBe(1);
    }
    await close();
  });
}

test("the list of a select menu is as wide as its longest row, inside the screen", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 7);
  await page.locator("#filter-sort").click();
  const panel = page.locator(".sel-panel");
  await expect(panel).toBeVisible();
  const clipped = await panel.locator(".sel-name").evaluateAll((names) => names.filter((n) => n.scrollWidth > n.clientWidth));
  expect(clipped.length).toBe(0);
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1280);
  await close();
});

test("in the transaction dialog the Date and Account boxes stay level, even when the repeat label takes two lines", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const { page, close } = await start(browser, 9, { width: 1280, height: 900 });
  await page.locator("[data-op]").first().getByRole("button", { name: /Rent/ }).click();
  const dialog = page.locator("dialog.sheet");
  await expect(dialog).toBeVisible();
  const boxes = () =>
    page.evaluate(() => {
      const r = (e: Element | null) => e!.getBoundingClientRect();
      const date = r(document.querySelector("#operation-date")!.parentElement);
      const account = r(document.querySelector("#operation-account")!.closest(".cpick")!.querySelector(".cpick-field"));
      const label = r(document.querySelector('label[for="operation-date"]'));
      return { dateTop: Math.round(date.top), accountTop: Math.round(account.top), dateBottom: Math.round(date.bottom), accountBottom: Math.round(account.bottom), lines: Math.round(label.height) };
    });
  const before = await boxes();
  expect(before.dateTop, JSON.stringify(before)).toBe(before.accountTop);
  await dialog.getByRole("switch", { name: "Repeat" }).check({ force: true });
  await expect(dialog.getByText("Date of the first occurrence")).toBeVisible();
  const after = await boxes();
  expect(after.dateTop, JSON.stringify(after)).toBe(after.accountTop);
  expect(after.dateBottom, JSON.stringify(after)).toBe(after.accountBottom);
  await close();
});
