import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * The calendar panel of the date fields (DESIGN.md, "Dates"), shared by `date-picker.e2e.ts` (Chromium),
 * `date-picker-webkit.e2e.ts` and `date-picker-firefox.e2e.ts` (the browser is chosen per file). Mouse and trackpad
 * (`pointer: fine`) get our panel and never the native calendar (`:open` on the field tells when the browser opened its
 * own); a touch screen keeps the native one.
 */
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });
let client0 = 60;
let engine = "chromium";

async function start(browser: Browser, n: number, touch = false) {
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    ...(touch ? { hasTouch: true, ...(engine === "firefox" ? {} : { isMobile: true }) } : {}),
    extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${client0 + n}` },
  });
  const page = await context.newPage();
  // Counts the times the page asks the browser for its native calendar.
  await page.addInitScript(() => {
    (window as unknown as { nativeOpened: number }).nativeOpened = 0;
    const original = HTMLInputElement.prototype.showPicker;
    if (original) HTMLInputElement.prototype.showPicker = function () { (window as unknown as { nativeOpened: number }).nativeOpened++; return original.call(this); };
  });
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Date Picker");
  await page.getByLabel("Email").fill(`dp-${engine}-${n}@example.com`);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspace = page.url();
  const api = `/api/workspaces/${workspace.split("/").pop()}`;
  const account = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers: fromApp(page) });
  expect(account.status()).toBe(201);
  const accountId = (await account.json()).id as string;
  for (const [description, date] of [["Rent", "2026-12-20"], ["Gas", "2026-11-05"], ["Water", "2026-10-01"]] as const) {
    const op = await page.request.post(`${api}/operations`, { data: { accountId, description, amount: -1000, date, cleared: false }, headers: fromApp(page) });
    expect(op.status()).toBe(201);
  }
  await page.goto(`${workspace}/operations`);
  await page.waitForLoadState("networkidle");
  // The page opens on the 3 transactions only when its default "To" (the end of next month) lies after 2026-12-20.
  await expect(page.locator("[data-op]")).toHaveCount(3);
  return { page, close: () => context.close() };
}

const rows = (page: Page) => page.locator("[data-op]");
const panel = (page: Page) => page.locator(".dp-panel");
const nativeOpened = (page: Page) => page.evaluate(() => (window as unknown as { nativeOpened: number }).nativeOpened);

/** True while the browser's own calendar is open on the field. */
const nativeOpen = (page: Page, id: string) => page.evaluate((fieldId) => document.getElementById(fieldId)!.matches(":open"), id);

export function datePickerTests(label: string, tag: string, firstClient: number) {
  client0 = firstClient;
  engine = tag;

  {
    test(`${label} desktop: opens from the field, navigates months, picks a day, and the list follows`, async ({ browser }) => {
      test.setTimeout(90_000 * slow);
      const { page, close } = await start(browser, 1);
      const from = page.locator("#filter-from");
      await from.fill("2026-12-10");
      await expect(rows(page)).toHaveCount(1); // Rent only
      await from.click();
      await expect(panel(page)).toBeVisible();
      await expect(panel(page).locator(".dp-title")).toHaveText("December 2026");
      // The native calendar never opens, from the field or from the button.
      expect(await nativeOpened(page)).toBe(0);
      expect(await nativeOpen(page, "filter-from")).toBe(false);
      // Monday first, selected day marked.
      await expect(panel(page).getByRole("columnheader").first()).toHaveAccessibleName("Monday");
      await expect(page.locator("#filter-from-day-2026-12-10")).toHaveAttribute("aria-selected", "true");
      // Days of neighbouring months are shown and clickable.
      await expect(page.locator("#filter-from-day-2026-11-30")).toHaveAttribute("data-outside", "");
      await panel(page).getByRole("button", { name: "Previous month" }).click();
      await expect(panel(page).locator(".dp-title")).toHaveText("November 2026");
      await page.locator("#filter-from-day-2026-11-05").click();
      await expect(panel(page)).toHaveCount(0);
      await expect(from).toHaveValue("2026-11-05");
      await expect(rows(page)).toHaveCount(2); // Gas and Rent
      await expect(from).toBeFocused();
      // The button opens it too, and "Today" picks the day of the browser.
      await page.locator("#filter-from").locator("xpath=..").getByRole("button", { name: "Open the calendar" }).click();
      await expect(panel(page)).toBeVisible();
      expect(await nativeOpened(page)).toBe(0);
      expect(await nativeOpen(page, "filter-from")).toBe(false);
      const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
      await expect(panel(page).locator(`[data-day="${today}"]`)).toHaveCount(0); // November is shown
      await panel(page).getByRole("button", { name: "Today" }).click();
      await expect(from).toHaveValue(today);
      await close();
    });

    test(`${label} desktop: keyboard flow of the date picker dialog`, async ({ browser }) => {
      test.setTimeout(90_000 * slow);
      const { page, close } = await start(browser, 2);
      const from = page.locator("#filter-from");
      await page.locator("#filter-to").fill("2030-12-31");
      await from.fill("2026-12-10");
      await from.focus();
      await from.press("Alt+ArrowDown");
      await expect(panel(page)).toBeVisible();
      expect(await nativeOpened(page)).toBe(0);
      expect(await nativeOpen(page, "filter-from")).toBe(false);
      const day = (iso: string) => page.locator(`#filter-from-day-${iso}`);
      await expect(day("2026-12-10")).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(day("2026-12-11")).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(day("2026-12-18")).toBeFocused();
      await page.keyboard.press("PageUp");
      await expect(day("2026-11-18")).toBeFocused();
      await expect(panel(page).locator(".dp-title")).toHaveText("November 2026");
      await page.keyboard.press("Home");
      await expect(day("2026-11-16")).toBeFocused();
      await page.keyboard.press("End");
      await expect(day("2026-11-22")).toBeFocused();
      await page.keyboard.press("Shift+PageDown");
      await expect(day("2027-11-22")).toBeFocused();
      await page.keyboard.press("Shift+PageUp");
      await page.keyboard.press("Home");
      await page.keyboard.press("Enter");
      await expect(panel(page)).toHaveCount(0);
      await expect(from).toHaveValue("2026-11-16");
      await expect(from).toBeFocused();
      await expect(rows(page)).toHaveCount(1); // Rent
      // Escape closes it and gives the focus back to the field, without choosing.
      await from.press("Alt+ArrowDown");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Escape");
      await expect(panel(page)).toHaveCount(0);
      await expect(from).toHaveValue("2026-11-16");
      await expect(from).toBeFocused();
      // Space chooses too.
      await from.press("Alt+ArrowDown");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Space");
      await expect(from).toHaveValue("2026-11-17");
      await close();
    });

    test(`${label} desktop: days outside min and max are disabled`, async ({ browser }) => {
      test.setTimeout(90_000 * slow);
      const { page, close } = await start(browser, 3);
      await page.locator("#filter-from").fill("2026-12-10");
      await page.locator("#filter-to").fill("2026-12-31");
      await expect(rows(page)).toHaveCount(1);
      const to = page.locator("#filter-to");
      await to.click();
      await expect(panel(page)).toBeVisible();
      await expect(page.locator("#filter-to-day-2026-12-09")).toHaveAttribute("aria-disabled", "true");
      await expect(page.locator("#filter-to-day-2026-12-10")).not.toHaveAttribute("aria-disabled");
      // A disabled day does not choose.
      await page.locator("#filter-to-day-2026-12-09").click({ force: true });
      await expect(to).toHaveValue("2026-12-31");
      await expect(panel(page)).toBeVisible();
      // The keyboard stops at the bound.
      await to.press("Alt+ArrowDown");
      await page.keyboard.press("PageUp");
      await expect(page.locator("#filter-to-day-2026-12-10")).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(page.locator("#filter-to-day-2026-12-10")).toBeFocused();
      // The month before the lower bound cannot be shown.
      await expect(panel(page).getByRole("button", { name: "Previous month" })).toBeDisabled();
      await page.keyboard.press("Escape");
      // "From" is bounded by "To".
      const from = page.locator("#filter-from");
      await from.click();
      await expect(page.locator("#filter-from-day-2027-01-01")).toHaveAttribute("aria-disabled", "true");
      await expect(page.locator("#filter-from-day-2026-12-31")).not.toHaveAttribute("aria-disabled");
      await expect(panel(page).getByRole("button", { name: "Next month" })).toBeDisabled();
      await page.keyboard.press("Escape");
      await close();
    });

    test(`${label} desktop: in the transaction dialog the panel opens, Escape closes it before the dialog`, async ({ browser }) => {
      test.setTimeout(90_000 * slow);
      const { page, close } = await start(browser, 4);
      await rows(page).first().getByRole("button", { name: /Rent/ }).click();
      const dialog = page.locator("dialog.sheet");
      await expect(dialog).toBeVisible();
      const date = page.locator("#operation-date");
      await date.click();
      await expect(panel(page)).toBeVisible();
      expect(await nativeOpened(page)).toBe(0);
      expect(await nativeOpen(page, "operation-date")).toBe(false);
      const box = await panel(page).boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(900);
      await page.keyboard.press("Escape");
      await expect(panel(page)).toHaveCount(0);
      await expect(dialog).toBeVisible();
      await date.click();
      await panel(page).locator("[data-day='2026-12-21']").click();
      await expect(date).toHaveValue("2026-12-21");
      await expect(dialog).toBeVisible();
      // The end date of a recurrence cannot be before its first occurrence.
      await dialog.getByTestId("repeat-switch").evaluate((el: HTMLElement) => el.click());
      await page.locator("#recur-end-kind").click();
      await page.locator("#recur-end-kind-list [data-value='date']").click();
      await page.locator("#recur-end-date").click();
      await expect(page.locator("#recur-end-date-day-2026-12-20")).toHaveAttribute("aria-disabled", "true");
      await expect(page.locator("#recur-end-date-day-2026-12-21")).not.toHaveAttribute("aria-disabled");
      await close();
    });
  }

  test(`${label} touch screen: only the native calendar, never the panel`, async ({ browser }) => {
    test.setTimeout(90_000 * slow);
    const { page, close } = await start(browser, 5, true);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches || !matchMedia("(pointer: fine)").matches)).toBe(true);
    await page.getByRole("button", { name: /Filters/ }).click();
    const from = page.locator("#filter-from");
    await from.tap();
    await expect(page.locator(".dp-panel")).toHaveCount(0);
    await expect(page.locator(".date-open")).toHaveCount(0);
    await expect(page.locator(".date-icon")).toHaveCount(2);
    await close();
  });
}
