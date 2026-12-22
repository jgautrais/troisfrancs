import { expect, test, type Browser, type Page } from "@playwright/test";

// A Budget row never overlaps itself: in a narrow card (a dashboard half panel, a tablet, a phone) the name wraps between words only,
// the result and the sentence of the figures never run under it, and on a phone "Projected" is its icon alone on the sentence line. Runs after auth.e2e.ts (name order).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status()).toBeLessThan(300);
  return res.json();
}

test("a Budget row keeps its name, its result and its figures apart at every width", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.230" } });
  const page = await context.newPage();
  try {
    await page.goto("/signup");
    await page.getByLabel("Display name").fill("Lay Out");
    await page.getByLabel("Email").fill("lay-out@example.com");
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
    await page.waitForLoadState("networkidle");
    const workspaceId = page.url().split("/").pop()!;
    const w = `/api/workspaces/${workspaceId}`;
    const acct = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    const travel = await post(page, `${w}/categories`, { name: "Déplacement" });
    const gas = await post(page, `${w}/categories/${travel.id}/subcategories`, { name: "Gasoil" });
    const food = await post(page, `${w}/categories`, { name: "Courant" });
    const eat = await post(page, `${w}/categories/${food.id}/subcategories`, { name: "Nourriture" });
    const long = await post(page, `${w}/categories`, { name: "Abonnements et assurances de la maison" });
    const home = await post(page, `${w}/categories`, { name: "Logement" });
    await post(page, `${w}/operations`, { accountId: acct.id, amount: -102870, date: today(), categoryId: home.id, description: "Loyer" });
    await post(page, `${w}/operations`, { accountId: acct.id, amount: -95000, date: today(), categoryId: long.id, description: "Assurance" });
    await post(page, `${w}/budgets`, { categoryId: home.id, currency: "EUR", period: "month", amount: 110000, projected: true, accountId: acct.id, today: today() });
    await post(page, `${w}/operations`, { accountId: acct.id, amount: -3000, date: today(), categoryId: travel.id, subcategoryId: gas.id, description: "Plein" });
    await post(page, `${w}/budgets`, { subcategoryId: gas.id, currency: "EUR", period: "year", amount: 120000, projected: true, accountId: acct.id, today: today() });
    await post(page, `${w}/budgets`, { subcategoryId: eat.id, currency: "EUR", period: "month", amount: 40000, today: today() });
    await post(page, `${w}/budgets`, { categoryId: long.id, currency: "EUR", period: "year", amount: 90000, projected: true, accountId: acct.id, today: today() });

    // Every row of the dashboard (and of the Budgets page), at each width: no word cut across two lines, nothing on the name.
    const measure = () => page.evaluate(() => {
      const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
      const problems: string[] = [];
      for (const item of document.querySelectorAll<HTMLElement>("li.bitem")) {
        const label = item.querySelector(".br-name")?.textContent?.replace(/\s+/g, " ").trim() ?? "?";
        const name = item.querySelector<HTMLElement>(".br-name")!;
        // The words of the visible name: each one stays on one line.
        const walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
        const words: DOMRect[] = [];
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if ((node.parentElement as HTMLElement).closest(".sr-only")) continue;
          for (const match of (node.textContent ?? "").matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(node, match.index!);
            range.setEnd(node, match.index! + match[0].length);
            if (range.getClientRects().length > 1) problems.push(`${label}: "${match[0]}" is cut across two lines`);
            words.push(range.getBoundingClientRect());
          }
        }
        const result = item.querySelector<HTMLElement>(".br-result");
        const sentence = item.querySelector<HTMLElement>(".br-sentence")!;
        const meter = item.querySelector<HTMLElement>(".meter");
        const others = [result, sentence, meter].filter((el): el is HTMLElement => !!el);
        for (const word of words) for (const el of others) if (hit(word, el.getBoundingClientRect())) problems.push(`${label}: a word of the name overlaps ${el.className}`);
        // The row stays inside its section.
        const card = item.closest("section")?.getBoundingClientRect();
        for (const el of [name, ...others]) if (card && el.getBoundingClientRect().right > card.right + 0.5) problems.push(`${label}: ${el.className} sticks out of the row`);
      }
      return { count: document.querySelectorAll("li.bitem").length, problems, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });

    for (const [path, widths] of [[`/w/${workspaceId}`, [1440, 1280, 1100, 1024, 900, 768, 600, 390, 375, 360, 320]], [`/w/${workspaceId}/budgets`, [1440, 1280, 768, 390, 375, 320]]] as const) {
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        await expect(page.locator("li.bitem").first()).toBeVisible({ timeout: 15_000 * slow });
        const out = await measure();
        const detail = `${path} at ${width}px: ${JSON.stringify(out)}`;
        expect(out.count, detail).toBe(4);
        expect(out.problems, detail).toEqual([]);
        expect(out.overflow, detail).toBeLessThanOrEqual(0);
      }
    }

    // The overrun is said in words, and the bar names the limit it passed.
    const over = page.locator("li.bitem", { hasText: "Abonnements" });
    await expect(over.locator(".br-result")).toHaveText("▲Over by €50.00");
    await expect(over.getByRole("img", { name: "Over the limit of €900.00" })).toBeVisible();

    // "Projected": the word on a wide screen; on a phone the icon alone at the end of the sentence line, the word kept for screen readers.
    const rent = page.locator("li.bitem", { hasText: "Logement" });
    const projected = async () => rent.evaluate((item) => {
      const box = (selector: string) => item.querySelector(selector)!.getBoundingClientRect();
      const figures = item.querySelector<HTMLElement>(".br-figures")!;
      const icon = box(".br-proj .budget-icon");
      return {
        wordWidth: box(".br-proj-word").width,
        lines: Math.round(figures.getBoundingClientRect().height / parseFloat(getComputedStyle(figures).lineHeight)),
        sameLine: icon.top < box(".br-figures").bottom && icon.bottom > box(".br-figures").top,
      };
    });
    for (const [path, width] of [[`/w/${workspaceId}`, 390], [`/w/${workspaceId}/budgets`, 390], [`/w/${workspaceId}/budgets`, 1440]] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await expect(rent).toBeVisible({ timeout: 15_000 * slow });
      const out = await projected();
      const detail = `${path} at ${width}px: ${JSON.stringify(out)}`;
      expect(out.lines, detail).toBe(1);
      expect(out.sameLine, detail).toBe(true);
      if (width === 390) expect(out.wordWidth, detail).toBeLessThanOrEqual(1);
      else expect(out.wordWidth, detail).toBeGreaterThan(20);
      await expect(rent.locator(".br-proj")).toHaveAttribute("title", "Projected");
      await expect(rent.locator(".br-proj")).toHaveText("Projected");
    }
  } finally {
    await context.close();
  }
});

// The disclosure triangle of a Budget row is centred on its colour dot and on the first line of its name, closed and open,
// on the Budgets page and on the card of the home page, on a wide screen and on a phone (as in the Summary, responsive.e2e.ts).
test("the triangle of a Budget row is centred on the dot and on the first line of the name", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(180_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 900 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.231" } });
  const page = await context.newPage();
  try {
    await page.goto("/signup");
    await page.getByLabel("Display name").fill("Tri Angle");
    await page.getByLabel("Email").fill("tri-angle@example.com");
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
    await page.waitForLoadState("networkidle");
    const workspaceId = page.url().split("/").pop()!;
    const w = `/api/workspaces/${workspaceId}`;
    const acct = await post(page, `${w}/accounts`, { name: "Main", currency: "EUR", openingBalance: 100000 });
    const short = await post(page, `${w}/categories`, { name: "Courses" });
    const long = await post(page, `${w}/categories`, { name: "Abonnements et assurances de la maison familiale" });
    for (const cat of [short, long]) {
      await post(page, `${w}/operations`, { accountId: acct.id, amount: -3000, date: today(), categoryId: cat.id, description: "x" });
      await post(page, `${w}/budgets`, { categoryId: cat.id, currency: "EUR", period: "month", amount: 40000, today: today() });
    }

    const measure = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("li.bitem")].map((item) => {
      const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
      const name = item.querySelector<HTMLElement>(".br-name")!;
      const range = document.createRange();
      const first = document.createTreeWalker(name, NodeFilter.SHOW_TEXT).nextNode()!;
      range.selectNodeContents(first);
      const line = range.getClientRects()[0]!;
      const triangle = item.querySelector<HTMLElement>(".disclosure")!.getBoundingClientRect();
      const dot = item.querySelector<HTMLElement>(".dot")!.getBoundingClientRect();
      return { label: name.textContent!.trim().slice(0, 20), toDot: Math.abs(mid(triangle) - mid(dot)), toText: Math.abs(mid(triangle) - mid(line)), width: triangle.width };
    }));

    for (const path of [`/w/${workspaceId}`, `/w/${workspaceId}/budgets`]) {
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        const items = page.locator("li.bitem");
        await expect(items).toHaveCount(2, { timeout: 15_000 * slow });
        for (const open of [false, true]) {
          if (open) for (const toggle of await page.locator("li.bitem button[aria-expanded]").all()) await toggle.click();
          const rows = await measure();
          const detail = `${path} at ${width}px, ${open ? "open" : "closed"}: ${JSON.stringify(rows)}`;
          expect(rows, detail).toHaveLength(2);
          for (const row of rows) {
            expect(row.toDot, detail).toBeLessThanOrEqual(1);
            expect(row.toText, detail).toBeLessThanOrEqual(2);
          }
          // Closed: the triangle points right (0.4rem wide); open: down (0.5rem wide).
          for (const row of rows) expect(row.width, detail).toBeCloseTo(open ? 8 : 6.4, 0);
        }
      }
    }
  } finally {
    await context.close();
  }
});
