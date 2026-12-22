import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * The date field in a browser that draws its own calendar button in it (Safari, Firefox): ours is the only icon, the date is
 * not cut, and a touch on the icon reaches the field. Shared by `select-menu-webkit.e2e.ts` and `select-menu-firefox.e2e.ts`
 * (the browser is chosen per file). WEBKIT_SHOTS=1 prints the pictures as base64 lines (SHOT <name> <png>).
 */
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
let base0 = 200;
let engine = "webkit";

async function start(browser: Browser, tag: string, n: number, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${base0 + n}` } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Sel Browser");
  await page.getByLabel("Email").fill(`sel-${tag}-${n}@example.com`);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspace = page.url();
  const api = `/api/workspaces/${workspace.split("/").pop()}`;
  const headers = { origin: new URL(workspace).origin };
  const account = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers });
  const op = await page.request.post(`${api}/operations`, { data: { accountId: (await account.json()).id, description: "Rent", amount: -1000, date: "2026-12-20", cleared: false }, headers });
  expect(op.status()).toBe(201);
  await page.goto(`${workspace}/operations`);
  await page.waitForLoadState("networkidle");
  return { page, close: () => context.close() };
}

async function shot(page: Page, name: string, selector: string) {
  if (process.env.WEBKIT_SHOTS) console.log(`SHOT ${engine}-${name} ${(await page.locator(selector).first().screenshot()).toString("base64")}`);
}

/** The icon of the field is ours only: the native indicator is invisible and covers the field, and the date fits before the icon. */
async function checkDateField(page: Page, id: string) {
  const info = await page.evaluate((fieldId) => {
    const input = document.getElementById(fieldId) as HTMLInputElement;
    const box = input.parentElement!;
    const icon = box.querySelector(".date-icon, .date-open svg")!.getBoundingClientRect();
    const hit = document.elementFromPoint(icon.x + icon.width / 2, icon.y + icon.height / 2);
    const indicator = getComputedStyle(input, "::-webkit-calendar-picker-indicator");
    return { hit: (hit as HTMLElement | null)?.id === fieldId || !!hit?.closest(".date-open") ? fieldId : (hit as HTMLElement | null)?.id, opacity: indicator.opacity, display: indicator.display, width: input.getBoundingClientRect().width, scroll: input.scrollWidth, client: input.clientWidth };
  }, id);
  // Firefox keeps its own calendar button as the only icon: ours is not drawn there.
  if (engine === "firefox") return expect(info.scroll, JSON.stringify(info)).toBeLessThanOrEqual(info.client);
  expect(info.hit, JSON.stringify(info)).toBe(id);
  // The native button of WebKit and Blink is the `::-webkit-calendar-picker-indicator` pseudo-element; Firefox has none to style.
  if (engine === "webkit") expect(Number(info.opacity) === 0 || info.display === "none", JSON.stringify(info)).toBe(true);
  expect(info.scroll, JSON.stringify(info)).toBeLessThanOrEqual(info.client);
}

export function dateFieldTests(label: string, tag: string, firstClient: number) {
  base0 = firstClient;
  engine = tag;
  test(`${label} desktop: one calendar icon in the filters and in the dialog, and the date fits`, async ({ browser }) => {
    test.setTimeout(90_000 * slow);
    const { page, close } = await start(browser, tag, 1, { width: 1280, height: 800 });
    await page.locator("#filter-from").fill("2026-12-20");
    await shot(page, "desktop-filters", ".filters");
    await checkDateField(page, "filter-from");
    await page.locator("[data-op]").first().getByRole("button", { name: /Rent/ }).click();
    const dialog = page.locator("dialog.sheet");
    await expect(dialog).toBeVisible();
    await shot(page, "desktop-dialog", "dialog.sheet");
    await checkDateField(page, "operation-date");
    await close();
  });

  test(`${label} phone: one calendar icon, empty and filled fields have the same width`, async ({ browser }) => {
    test.setTimeout(90_000 * slow);
    const { page, close } = await start(browser, tag, 2, { width: 390, height: 844 });
    await page.getByRole("button", { name: /Filters/ }).click();
    const from = page.locator("#filter-from");
    const empty = Math.round((await from.boundingBox())!.width);
    await shot(page, "phone-empty", ".filters");
    await from.fill("2026-12-20");
    expect(Math.round((await from.boundingBox())!.width)).toBe(empty);
    await shot(page, "phone-filled", ".filters");
    await checkDateField(page, "filter-from");
    await close();
  });
}
