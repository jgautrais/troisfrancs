import { expect, type Browser, type Page } from "@playwright/test";

// Shared by home-pointing.e2e.ts and home-pointing-webkit.e2e.ts: users, data, and the check that a row pointed on a
// phone does not move on screen.
export const slow = process.env.E2E_SLOW ? 4 : 1;
const base = "http://web-open:3000";

const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

/** Each user comes from its own client address (Better Auth limits sign-ups per address): `client` is its last byte. */
export async function signUp(browser: Browser, name: string, client: number, viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport, extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${client}` } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(`home-pointing-${client}@example.com`);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspaceId = page.url().split("/").pop()!;
  return { context, page, workspaceId, api: `/api/workspaces/${workspaceId}` };
}

/** The calendar day `offset` days from today, in the time zone of the browser (the app's "today"). */
export function day(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status(), path).toBe(201);
  return (await res.json()) as { id: string; sourceOperationId?: string };
}

export async function open(page: Page, workspaceId: string) {
  await page.goto(`/w/${workspaceId}`);
  await page.waitForLoadState("networkidle");
}

export const section = (page: Page, key: "todo" | "recent") => page.locator(`[data-section="${key}"]`);
export const rowOf = (page: Page, key: "todo" | "recent", description: string) => section(page, key).locator("[data-op]").filter({ hasText: description });

/**
 * On a phone, the balances and the "≈" note sit above the lists, and confirming the only estimated amount removes the
 * note: the row under the finger stays where it is. Checked with the scroll anchoring of the browser, and without it
 * (WebKit on an iPhone has not always had it).
 */
export async function rowsHoldStillOnAPhone(browser: Browser, engine: string, client: number, anchoring: boolean) {
  const { context, page, workspaceId, api } = await signUp(browser, `Still ${engine}`, client, { width: 390, height: 700 });
  try {
    const account = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 100000 });
    const op = (description: string, date: string, extra: object = {}) =>
      post(page, `${api}/operations`, { accountId: account.id, description, amount: -100, date, cleared: false, ...extra });
    for (let i = 1; i <= 8; i++) await op(`Before ${i}`, day(-10));
    await op("Estimated bill", day(0), { estimated: true });
    for (let i = 1; i <= 8; i++) await op(`After ${i}`, day(3));
    await open(page, workspaceId);
    if (!anchoring) await page.evaluate(() => [document.documentElement, document.body].forEach((el) => (el.style.overflowAnchor = "none")));

    const note = page.locator('[data-note="approximate-balance"]');
    await expect(note).toBeVisible();
    const row = rowOf(page, "todo", "Estimated bill");
    await row.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForLoadState("networkidle");
    const top = async () => (await row.boundingBox())!.y;
    const listTop = () => section(page, "todo").evaluate((el) => el.getBoundingClientRect().top + scrollY);
    const before = await top();
    const listBefore = await listTop();

    await row.getByRole("checkbox").click();
    await page.getByRole("dialog", { name: "Confirm the amount" }).getByRole("button", { name: "Clear", exact: true }).click();
    await expect(note).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    // The check means something only if what sits above the list did change height.
    expect(await listTop(), `${engine}: nothing above the list changed height`).toBeLessThan(listBefore);
    expect(Math.abs((await top()) - before), `${engine}: the row moved`).toBeLessThanOrEqual(1);
  } finally {
    await context.close();
  }
}
