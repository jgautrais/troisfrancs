import { expect, test, type Browser } from "@playwright/test";

// The dashboard lists (to clear, recently cleared) share one row template: an operation without a Category must not move its amount.
// Each list's amounts (the day total and the rows) end on the same right edge, desktop and 375 px, with no sideways scroll.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

test("the dashboard lists end every amount on one right edge, with or without a Category", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(120_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.204" } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Amy Amount");
  await page.getByLabel("Email").fill("amy-amount@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspaceId = page.url().split("/").pop()!;
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/workspaces/${workspaceId}`;
  const accountId = (await (await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers })).json()).id;
  const categoryId = (await (await page.request.post(`${api}/categories`, { data: { name: "Courses", swatch: "olive" }, headers })).json()).id;
  // Not cleared: the first day of the month, never after today, so "To clear" lists them. Cleared: today, so "Recently cleared" lists them.
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const first = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  const todayDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const op = async (description: string, amount: number, date: string, extra: { categoryId?: string; cleared?: boolean } = {}) => {
    const status = (await page.request.post(`${api}/operations`, { data: { accountId, amount, date, description, cleared: extra.cleared ?? false, ...extra }, headers })).status();
    expect(status).toBe(201);
  };
  await op("Voyage", -900000, first);
  await op("Travaux", -500000, first);
  await op("Le Bistrot du Coin", -4200, first, { categoryId });
  await op("EDF", -1234567, first, { categoryId });
  await op("Remboursement", -1000, todayDate, { cleared: true });
  await op("Pharmacie", -2550, todayDate, { cleared: true, categoryId });

  // The right edge of the text of each amount (the amount is right-aligned in its cell), and of the day total above it.
  const measure = (section: string) => page.evaluate((key) => {
    const el = document.querySelector<HTMLElement>(`[data-section="${key}"]`);
    if (!el) return null;
    // The right edge of the drawn text: the visible span of an amount (the screen-reader copy beside it is not drawn).
    const right = (cell: Element) => (cell.querySelector("[aria-hidden='true']") ?? cell).getBoundingClientRect().right;
    const rows = [...el.querySelectorAll<HTMLElement>(".op-row")].map((row) => ({
      description: row.querySelector(".op-text")?.textContent?.trim() ?? "",
      hasCategory: !!row.querySelector(".op-cat .cmark"),
      right: right(row.querySelector(".op-amt")!),
      cell: Math.round(row.querySelector(".op-amt")!.getBoundingClientRect().right),
    }));
    const totals = [...el.querySelectorAll<HTMLElement>(".op-day [role='cell']")].map((cell) => right(cell));
    return { rows, totals, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  }, section);

  const check = async () => {
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
    for (const key of ["todo", "recent"]) {
      const m = await measure(key);
      const detail = JSON.stringify(m);
      expect(m, detail).not.toBeNull();
      expect(m!.rows.length, detail).toBeGreaterThan(0);
      expect(m!.overflow, detail).toBeLessThanOrEqual(1);
      // Every row, with or without a Category, and the day total (when there is one) end on the same edge, 1 px at most.
      const edge = m!.totals.length > 0 ? m!.totals[0] : m!.rows[0].right;
      for (const row of m!.rows) expect(Math.abs(row.right - edge), `${key} ${row.description} ${detail}`).toBeLessThanOrEqual(1);
      if (key === "todo") expect(m!.rows.some((r) => !r.hasCategory), detail).toBe(true);
    }
  };

  await check();
  await page.setViewportSize({ width: 375, height: 812 });
  await check();
  await context.close();
});
