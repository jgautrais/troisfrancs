import { expect, test, type Browser, type Locator } from "@playwright/test";

// Layout on a phone (390 px wide): the page never scrolls sideways, even with a long user name and the four cells of
// the header. Runs after auth.e2e.ts (sign-up is open on `web-open`); keep it short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

test("on a 390 px screen the header and the main pages do not overflow sideways", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(60_000 * slow);
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.200" },
  });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Hortense Montgolfier-Delacroix");
  await page.getByLabel("Email").fill("hortense@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const home = page.url();

  await page.getByRole("button", { name: "Create an account" }).click();
  const dialog = page.getByRole("dialog", { name: "New account" });
  // The creation dialog fits the screen: no sideways scroll, no button outside it.
  await expect(dialog.getByLabel("Name")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "account dialog: sideways scroll").toBeLessThanOrEqual(0);
  const outside = await dialog.getByRole("button").evaluateAll((buttons) => buttons.filter((b) => b.getBoundingClientRect().x < 0 || b.getBoundingClientRect().right > 390).length);
  expect(outside, "account dialog: buttons outside the screen").toBe(0);
  await dialog.getByLabel("Name").fill("Main");
  await dialog.getByRole("button", { name: "Create the account" }).click();
  await expect(page.locator('[data-account="Main"]')).toBeVisible();

  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  // What sticks out, for the failure message.
  const culprits = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth && !e.closest("details:not([open]) > :not(summary)"))
        .slice(0, 6)
        .map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").slice(0, 40)} ${Math.round(e.getBoundingClientRect().right)}`)
        .join(" | "),
    );
  const expectFits = async (where: string) => {
    await page.waitForLoadState("networkidle");
    expect(await overflow(), `${where}: ${await culprits()}`).toBeLessThanOrEqual(0);
    // Every cell of the header stays inside the screen.
    const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll("header > a, header nav > a, header nav summary")].map((e) => e.getBoundingClientRect().right)));
    expect(right, `${where}: header`).toBeLessThanOrEqual(390);
  };

  await expectFits("home");
  // No "Categories" cell in the header (on a phone it would wrap onto an extra line): the workspace menu holds the link.
  await expect(page.locator("header nav > a", { hasText: "Categories" })).toHaveCount(0);
  const headerHeight = (await page.locator("header").boundingBox())!.height;
  await page.locator("header nav details summary").first().click();
  await expect(page.getByRole("link", { name: /^Categories/ })).toBeVisible();
  await page.keyboard.press("Escape");
  const wide = await page.context().newPage();
  await wide.setViewportSize({ width: 1280, height: 800 });
  await wide.goto(home);
  expect((await wide.locator("header").boundingBox())!.height, "desktop header is a single row").toBeLessThan(headerHeight);
  await wide.close();
  // One line on a phone, even with a long workspace name: the label sits above the name, which is cut with an ellipsis.
  const renamed = await page.request.patch(`/api/workspaces/${home.split("/").pop()}`, {
    data: { name: "Famille Montgolfier-Delacroix (joint)" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(renamed.status()).toBe(200);
  const stacked = async (where: string) => {
    await page.waitForLoadState("networkidle");
    const tops = await page.evaluate(() => [...document.querySelectorAll("header nav > a, header nav summary")].filter((e) => (e as HTMLElement).offsetParent).map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size, `${where}: header cells share one line ${tops}`).toBe(1);
    const label = (await page.locator("header nav details summary .label").first().boundingBox())!;
    const name = (await page.locator("header nav details summary [data-ws-name]").first().boundingBox())!;
    expect(name.y, `${where}: name under label`).toBeGreaterThanOrEqual(label.y + label.height - 1);
    await expectFits(where);
  };
  // With a modal dialog open: the page does not scroll sideways and no button of the dialog sticks out of the screen sideways (a tall dialog scrolls inside itself).
  const expectDialogFits = async (where: string, dialog: Locator) => {
    await expectFits(where);
    const boxes = await dialog.getByRole("button").evaluateAll((buttons) =>
      buttons.map((b) => {
        const { x, y, width, height } = b.getBoundingClientRect();
        return { name: (b.textContent ?? "").trim(), x, y, width, height };
      }),
    );
    expect(boxes.length, `${where}: buttons found`).toBeGreaterThan(0);
    for (const b of boxes) {
      expect(b.x >= 0 && b.x + b.width <= 390, `${where}: button "${b.name}" ${JSON.stringify(b)}`).toBe(true);
    }
  };
  await page.reload();
  await expect(page.getByText("Hello")).toBeVisible();
  await stacked("home, long workspace name");
  await page.locator('[data-account="Main"] a').click();
  await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
  await expectFits("account");

  // The accounts and payees pages: the list, then the detail with a back button (a phone shows one of the two).
  const workspacePath = new URL(home).pathname;
  const origin = { origin: new URL(page.url()).origin };
  await page.goto(`${workspacePath}/accounts`);
  await expect(page.getByRole("heading", { name: "Accounts", level: 1 })).toBeVisible();
  await expectFits("accounts list");
  await expect(page).not.toHaveURL(/\?a=/);
  await expect(page.locator(".detail-pane")).toBeHidden();
  await page.locator('ul[aria-label="Accounts"]').getByRole("button", { name: /^Main/ }).click();
  await expect(page).toHaveURL(/\/accounts\?a=/);
  await expect(page.getByRole("heading", { name: "Main", level: 2 })).toBeVisible();
  await expect(page.locator(".list-pane")).toBeHidden();
  await expectFits("account detail");
  await page.getByRole("button", { name: "Delete “Main”" }).click();
  await expectDialogFits("account delete dialog", page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "‹ Back to accounts" }).click();
  await expect(page).not.toHaveURL(/\?a=/);
  await expect(page.locator(".list-pane")).toBeVisible();
  const payee = await page.request.post(`/api/workspaces/${workspacePath.split("/").pop()}/payees`, { data: { name: "Boulangerie de la place du marché aux fleurs" }, headers: origin });
  expect(payee.status()).toBe(201);
  await page.goto(`${workspacePath}/payees`);
  await expect(page.getByRole("heading", { name: "Payees", level: 1 })).toBeVisible();
  await expectFits("payees list");
  await expect(page).not.toHaveURL(/\?p=/);
  await expect(page.locator(".detail-pane")).toBeHidden();
  await page.locator("[data-payee]").first().click();
  await expect(page).toHaveURL(/\/payees\?p=/);
  await expect(page.getByRole("heading", { name: /^Boulangerie/, level: 2 })).toBeVisible();
  await expect(page.locator(".list-pane")).toBeHidden();
  await expectFits("payee detail");
  await page.getByRole("button", { name: "‹ Back to payees" }).click();
  await expect(page).not.toHaveURL(/\?p=/);
  await expect(page.locator("[data-payee]").first()).toBeVisible();
  await page.goto(`${workspacePath}/categories`);
  await expect(page.getByRole("heading", { name: "Categories", level: 1 })).toBeVisible();
  await expectFits("categories");
  const voyages = await page.request.post(`/api/workspaces/${home.split("/").pop()}/categories`, {
    data: { name: "Voyages" },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(voyages.status()).toBe(201);
  await page.reload();
  await page.getByRole("button", { name: /^Voyages/ }).click();
  await page.getByRole("button", { name: "Delete “Voyages”" }).click();
  await expectDialogFits("category delete dialog", page.locator("dialog.confirm"));
  await page.keyboard.press("Escape");

  // The edit dialog in French (the longest labels): its three buttons stay inside the sheet, none is cut off.
  const accounts = (await (await page.request.get(`/api/workspaces/${home.split("/").pop()}/accounts?today=2026-01-01`)).json()).accounts as { id: string }[];
  const created = await page.request.post(`/api/workspaces/${home.split("/").pop()}/operations`, {
    data: { accountId: accounts[0].id, amount: -1250, date: "2026-01-01", description: "Edit me", cleared: false },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(created.status()).toBe(201);
  // The page of all the operations, with one row and its account column on a phone.
  await page.goto(`${new URL(home).pathname}/operations`);
  await expect(page.getByRole("heading", { name: "Operations", level: 1 })).toBeVisible();
  await expect(page.locator("[data-op]")).toHaveCount(1);
  await expectFits("operations");
  const french = await browser.newContext({ baseURL: base, locale: "fr", viewport: { width: 390, height: 844 }, storageState: await context.storageState() });
  const fr = await french.newPage();
  await fr.goto(`${new URL(home).pathname}/accounts/${accounts[0].id}`);
  await fr.locator("[data-op]").filter({ hasText: "Edit me" }).click();
  const sheet = fr.getByRole("dialog", { name: "Modifier la transaction" });
  await expect(sheet).toBeVisible();
  for (const name of ["Supprimer", "Annuler", "Enregistrer"]) {
    const box = await sheet.getByRole("button", { name, exact: true }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, `button ${name}: ${JSON.stringify(box)}`).toBe(true);
  }
  expect(await fr.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "edit dialog: sideways overflow").toBeLessThanOrEqual(0);
  // The transfer mode in French (a second account is needed for a target): the switch, the two account fields and the
  // buttons stay inside the sheet, and the cells of the switch are 44 px high.
  await fr.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await fr.getByRole("button", { name: "Ajouter une transaction" }).click();
  const transfer = fr.locator("dialog.sheet");
  await transfer.locator(".mode-option", { hasText: "Virement" }).click();
  await expect(transfer.getByRole("heading", { name: "Nouveau virement" })).toBeVisible();
  for (const name of ["Annuler", "Ajouter"]) {
    const box = await transfer.getByRole("button", { name, exact: true }).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390, `transfer button ${name}: ${JSON.stringify(box)}`).toBe(true);
  }
  for (const cell of await transfer.locator(".mode-option").all()) expect((await cell.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await fr.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "transfer dialog: sideways overflow").toBeLessThanOrEqual(0);
  await french.close();
  await context.close();
});

test("on a 390 px screen the Summary shows three months and the Total, with sticky name column and month row", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(90_000 * slow);
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.201" },
  });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Mona Mobile");
  await page.getByLabel("Email").fill("mona-mobile@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspaceId = page.url().split("/").pop()!;
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/workspaces/${workspaceId}`;
  const account = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers });
  const accountId = (await account.json()).id;
  // Twenty categories: the table is taller than the screen. The first has subcategories (a chevron).
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const date = `${year}-${String(month + 1).padStart(2, "0")}-01`;
  for (let i = 0; i < 20; i++) {
    const category = await page.request.post(`${api}/categories`, { data: { name: `Category ${String(i).padStart(2, "0")} with a rather long name`, swatch: "blue" }, headers });
    const categoryId = (await category.json()).id;
    let subcategoryId: string | undefined;
    if (i === 0) {
      const sub = await page.request.post(`${api}/categories/${categoryId}/subcategories`, { data: { name: "Sub" }, headers });
      subcategoryId = (await sub.json()).id;
    }
    const op = await page.request.post(`${api}/operations`, { data: { accountId, amount: -1250 - i, date, description: "x", cleared: false, estimated: i === 1, categoryId, subcategoryId }, headers });
    expect(op.status()).toBe(201);
  }
  await page.reload();
  const box = page.locator("[data-summary-table]");
  await expect(box).toBeVisible();
  await page.waitForLoadState("networkidle");

  // The page does not scroll sideways; the container does. An estimated cell holds a screen-reader-only span (absolutely
  // positioned): the container must be its containing block, or it sits outside the scroll area and widens the page
  // (iOS then zooms the page out). Measured against clientWidth: innerWidth grows with the content on an emulated phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "page overflow").toBeLessThanOrEqual(0);
  expect(await box.evaluate((e) => e.scrollWidth > e.clientWidth), "the container scrolls").toBe(true);

  // Default window: the month before, the current one and the month after (clamped to the year), then the Total.
  const start = Math.min(Math.max(month - 1, 0), 9);
  const expected = [start, start + 1, start + 2].map((i) => new Date(Date.UTC(year, i, 1)).toLocaleString("en", { month: "short", timeZone: "UTC" }).toLowerCase());
  const visible = async () =>
    box.evaluate((e) => {
      const area = e.getBoundingClientRect();
      const name = e.querySelector("thead th.sum-name")!.getBoundingClientRect();
      return [...e.querySelectorAll<HTMLElement>("thead th")]
        .filter((th) => {
          const r = th.getBoundingClientRect();
          return !th.classList.contains("sum-name") && r.left >= name.right - 1 && r.right <= area.right + 1 && r.left >= area.left;
        })
        .map((th) => (th.textContent ?? "").trim().toLowerCase());
  });
  const seen = await visible();
  expect(seen.map((t) => t.slice(0, 3)), `visible columns: ${seen} ${JSON.stringify(await box.evaluate((e) => ({ left: e.scrollLeft, w: e.clientWidth, cols: [...e.querySelectorAll("thead th")].map((th) => Math.round(th.getBoundingClientRect().width)) })))}`).toEqual([...expected, "tot"]);

  // The first column stays while the months scroll sideways. The box has no height of its own: it never scrolls vertically, the page does.
  const position = async () =>
    box.evaluate((e) => {
      const first = e.querySelector<HTMLElement>("tbody tr[data-row] th.sum-name")!.getBoundingClientRect();
      const head = e.querySelector<HTMLElement>("thead th.sum-name")!.getBoundingClientRect();
      return { x: Math.round(first.left), headY: Math.round(head.top) };
    });
  const before = await position();
  await box.evaluate((e) => { e.scrollLeft = 0; });
  const origin = await position();
  await box.evaluate((e) => { e.scrollLeft = 200; });
  const after = await position();
  expect(after.x, "first column x").toBe(origin.x);
  expect(after.headY, "month row y").toBe(origin.headY);
  expect(await box.evaluate((e) => e.scrollHeight <= e.clientHeight), "no inner vertical scroll").toBe(true);
  expect(await box.evaluate((e) => e.getBoundingClientRect().height > window.innerHeight), "the table is taller than the screen").toBe(true);
  expect(before.x).toBe(origin.x);
  // Months out of the window are reachable: scrolled to the start, January is visible.
  await box.evaluate((e) => { e.scrollLeft = 0; });
  expect((await visible()).map((t) => t.slice(0, 3))[0]).toBe("jan");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "page overflow after scrolling").toBeLessThanOrEqual(0);

  // Touch targets: 44 px at least, in both directions.
  const sizes = await box.evaluate((e) => {
    const of = (el: Element) => { const r = el.getBoundingClientRect(); return { what: `${el.tagName}.${el.className}`, w: Math.round(r.width), h: Math.round(r.height) }; };
    return [...e.querySelectorAll("button, tbody th.sum-name, tbody tr")].map(of);
  });
  expect(sizes.length).toBeGreaterThan(20);
  // The name button of a category covers its cell: 44 px wide and high (DESIGN.md, Summary on a phone).
  for (const s of sizes.filter((x) => x.what.startsWith("BUTTON"))) expect(s.w >= 44 && s.h >= 44, JSON.stringify(s)).toBe(true);
  for (const s of sizes.filter((x) => !x.what.startsWith("BUTTON"))) expect(s.h >= 44, JSON.stringify(s)).toBe(true);

  // Above the breakpoint nothing moves: the table starts at the left edge.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(() => box.evaluate((e) => e.scrollLeft)).toBe(0);
  await context.close();
});

// The first column of the Summary: the arrow, the dot and the first line of the name sit on one line, every name of a level starts at the same
// place, a long name wraps instead of becoming "...", and the column keeps its width (6.5rem on a phone).
test("the Summary names column aligns the arrow, the dot and the name, and never cuts a long name down to an ellipsis", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(90_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.203" } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Cleo Column");
  await page.getByLabel("Email").fill("cleo-column@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const workspaceId = page.url().split("/").pop()!;
  const headers = { origin: new URL(page.url()).origin };
  const api = `/api/workspaces/${workspaceId}`;
  const accountId = (await (await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers })).json()).id;
  const date = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-01`;
  const long = "Logement et charges locatives";
  const ids: Record<string, string> = {};
  const post = async (name: string, swatch: string, sub?: string) => {
    const categoryId = (await (await page.request.post(`${api}/categories`, { data: { name, swatch }, headers })).json()).id;
    ids[name] = categoryId;
    let subcategoryId: string | undefined;
    if (sub) subcategoryId = (await (await page.request.post(`${api}/categories/${categoryId}/subcategories`, { data: { name: sub }, headers })).json()).id;
    expect((await page.request.post(`${api}/operations`, { data: { accountId, amount: -1000, date, description: "x", cleared: false, categoryId, subcategoryId }, headers })).status()).toBe(201);
  };
  await post(long, "blue", "Petits travaux");
  await post("Courses", "olive", "Marché");
  await post("Santé", "plum");
  // Uncategorised expense: a row without dot.
  expect((await page.request.post(`${api}/operations`, { data: { accountId, amount: -500, date, description: "x", cleared: false }, headers })).status()).toBe(201);
  await page.reload();
  const box = page.locator("[data-summary-table]");
  await expect(box).toBeVisible();
  await page.waitForLoadState("networkidle");
  for (const name of [long, "Courses"]) await box.getByRole("button", { name: new RegExp(`Expand .*${name}`) }).click();

  const measure = () =>
    box.evaluate((e, names: string[]) => {
      const first = (el: Element) => { const n = el.firstChild!; const r = document.createRange(); r.selectNodeContents(n); const q = r.getClientRects()[0]; return { x: q.left, mid: (q.top + q.bottom) / 2, right: q.right }; };
      const info = (tr: Element | null) => {
        if (!tr) return null;
        const label = tr.querySelector<HTMLElement>(".sum-label")!;
        const glyph = tr.querySelector(".disclosure");
        const dot = tr.querySelector<HTMLElement>(".dot");
        const text = first(label);
        const gr = glyph?.getBoundingClientRect();
        return {
          text: label.textContent, title: label.getAttribute("title"), labelX: Math.round(label.getBoundingClientRect().left),
          glyphGap: gr ? Math.abs((gr.top + gr.bottom) / 2 - text.mid) : null,
          dotGap: dot ? Math.abs((dot.getBoundingClientRect().top + dot.getBoundingClientRect().bottom) / 2 - text.mid) : null,
          // The arrow is centred on the dot itself (the same vertical centre, 1 px at most).
          glyphDotGap: gr && dot ? Math.abs((gr.top + gr.bottom) / 2 - (dot.getBoundingClientRect().top + dot.getBoundingClientRect().bottom) / 2) : null,
          dotColor: dot ? getComputedStyle(dot).backgroundColor : null, hasDot: !!dot,
          cellRight: Math.round(tr.querySelector("th")!.getBoundingClientRect().right), textRight: Math.round(text.right), rowHeight: Math.round(tr.getBoundingClientRect().height),
          thWidth: Math.round(tr.querySelector("th")!.getBoundingClientRect().width),
        };
      };
      const probe = (key: string) => { const p = document.createElement("i"); p.style.backgroundColor = `var(--swatch-${key})`; document.body.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; };
      const rows = Object.fromEntries(names.map((n) => [n, info(e.querySelector(`tr[data-row="${n}"]`))]));
      return { rows, blue: probe("blue"), olive: probe("olive"), plum: probe("plum"), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, [`out:${ids[long]}`, `out:${ids["Courses"]}`, `out:${ids["Santé"]}`, "out:null", `out:${ids[long]}/none`]);
  // One click anywhere on the name cell expands the category, another collapses it; no link is left in the names column.
  const longRow = box.locator(`tr[data-row="out:${ids[long]}"]`);
  const toggle = longRow.locator("th button");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await longRow.locator(".sum-label").click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(box.locator("tr.sum-sub")).toHaveCount(1); // only the sub row of "Courses" is left
  await longRow.locator(".dot").click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(box.locator("tbody th.sum-name a")).toHaveCount(0);
  const check = async (phone: boolean) => {
    const sel = [`out:${ids[long]}`, `out:${ids["Courses"]}`, `out:${ids["Santé"]}`, "out:null"];
    const m = await measure();
    const detail = JSON.stringify(m);
    const [chevronLong, chevronCourses, plain, none] = sel.map((k) => m.rows[k]!);
    // The arrow and the first line of the name are on one line (2 px at most).
    expect(chevronLong.glyphGap!, detail).toBeLessThanOrEqual(2);
    expect(chevronCourses.glyphGap!, detail).toBeLessThanOrEqual(2);
    // Same start with or without an arrow, and for the uncategorised row.
    expect(new Set([chevronLong.labelX, chevronCourses.labelX, plain.labelX, none.labelX]).size, detail).toBe(1);
    // A long name starts with its beginning, wraps (phone) or is cut after its start (desktop), and is exposed in full.
    expect(chevronLong.text).toBe(long);
    expect(chevronLong.title).toBe(long);
    if (phone) expect(chevronLong.textRight, detail).toBeLessThanOrEqual(chevronLong.cellRight);
    // Colour of the dots: the category, its subcategory (the parent's); none on "no category".
    expect(chevronLong.dotColor).toBe(m.blue);
    expect(chevronCourses.dotColor).toBe(m.olive);
    expect(plain.dotColor).toBe(m.plum);
    expect(none.hasDot, detail).toBe(false);
    expect(chevronLong.dotGap!, detail).toBeLessThanOrEqual(2);
    expect(chevronLong.glyphDotGap!, detail).toBeLessThanOrEqual(1);
    expect(chevronCourses.glyphDotGap!, detail).toBeLessThanOrEqual(1);
    // Rows of a single line keep their height; the column keeps its width.
    if (phone) expect(plain.rowHeight, detail).toBe(45); // 44 px and the 1 px rule, as before
    if (phone) expect(plain.thWidth, detail).toBe(104);
    expect(m.overflow, detail).toBeLessThanOrEqual(0);
    return m;
  };
  await check(true);
  // Subcategories: the parent's dot, one start for all of them.
  const subs = await box.evaluate((e) => [...e.querySelectorAll("tr.sum-sub")].map((tr) => ({ x: Math.round(tr.querySelector(".sum-label")!.getBoundingClientRect().left), dot: getComputedStyle(tr.querySelector(".dot")!).backgroundColor })));
  expect(subs).toHaveLength(2);
  expect(new Set(subs.map((x) => x.x)).size).toBe(1);
  expect(subs[0].dot).not.toBe(subs[1].dot);
  const before = await box.evaluate((e) => e.scrollWidth);
  await page.setViewportSize({ width: 1280, height: 800 });
  await check(false);
  expect(before).toBeGreaterThan(0);
  await context.close();
});

// iOS Safari widens the layout viewport (the page zooms out) when something in the page is wider than the screen, and
// zooms in on a field whose text is under 16 px. Emulated phone (touch, mobile viewport) at 375 and 320 px.
for (const width of [375, 320]) {
  test(`on a ${width} px phone the operation dialog does not widen the page and its fields are 16 px`, async ({ browser }: { browser: Browser }) => {
    test.setTimeout(90_000 * slow);
    const context = await browser.newContext({
      baseURL: base,
      locale: "en",
      viewport: { width, height: 667 },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      extraHTTPHeaders: { "x-forwarded-for": `198.51.100.${width === 375 ? 210 : 211}` },
    });
    const page = await context.newPage();
    await page.goto("/signup");
    await page.getByLabel("Display name").fill("Ivan Phone");
    await page.getByLabel("Email").fill(`ivan-${width}@example.com`);
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
    await page.waitForLoadState("networkidle");
    const api = `/api/workspaces/${page.url().split("/").pop()}`;
    const headers = { origin: new URL(page.url()).origin };
    expect((await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers })).status()).toBe(201);
    expect((await page.request.post(`${api}/accounts`, { data: { name: "Savings", currency: "EUR", openingBalance: 0 }, headers })).status()).toBe(201);
    await page.reload();
    await page.locator('[data-account="Main"] a').click();
    await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add a transaction" }).click();
    const sheet = page.locator("dialog.sheet");
    await expect(sheet).toBeVisible();

    const measure = (where: string) =>
      page.evaluate((w) => {
        const wide = [...document.querySelectorAll("body *")]
          .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && e.getClientRects().length > 0)
          .slice(0, 6)
          .map((e) => `${e.tagName.toLowerCase()}.${String(e.getAttribute("class") ?? "").slice(0, 30)} right=${Math.round(e.getBoundingClientRect().right)}`);
        const small = [...document.querySelectorAll("dialog input, dialog .sel-button, dialog textarea")]
          .filter((e) => (e as HTMLInputElement).type !== "checkbox" && (e as HTMLInputElement).type !== "radio" && (e as HTMLElement).getClientRects().length > 0)
          .map((e) => ({ id: e.id || e.getAttribute("class"), size: parseFloat(getComputedStyle(e).fontSize) }))
          .filter((f) => f.size < 16);
        return { where: w, over: document.documentElement.scrollWidth - window.innerWidth, scrollWidth: document.documentElement.scrollWidth, inner: window.innerWidth, scale: window.visualViewport?.scale, wide, small };
      }, where);
    const check = async (where: string) => {
      const r = await measure(where);
      expect(r.over, `${where}: ${JSON.stringify(r)}`).toBeLessThanOrEqual(0);
      expect(r.small, `${where}: fields under 16px ${JSON.stringify(r)}`).toEqual([]);
    };
    await check("transaction");
    await sheet.getByTestId("repeat-switch").evaluate((e: HTMLInputElement) => e.click());
    await check("transaction with repeat");
    await sheet.getByTestId("repeat-switch").evaluate((e: HTMLInputElement) => e.click());
    await sheet.locator(".mode-option", { hasText: "Transfer" }).click();
    await check("transfer");
    // The workspace menu: no box while closed (checked above), and open it stays on the screen.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await page.locator("summary", { hasText: "Workspace" }).click();
    const menu = page.locator("details[open] > div").first();
    await expect(menu).toBeVisible();
    const menuBox = (await menu.boundingBox())!;
    expect(menuBox.x >= 0 && menuBox.x + menuBox.width <= width, `workspace menu: ${JSON.stringify(menuBox)}`).toBe(true);
    await check("workspace menu open");
    await context.close();
  });
}

// The floating add button (preference `addButton`, on by default): phones only, on the home page, an account page
// and the Operations page, hidden while the dialog is open and without account.
test("the floating add button replaces the header one on a phone, follows the preference and hides behind the dialog", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(90_000 * slow);
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    extraHTTPHeaders: { "x-forwarded-for": "198.51.100.220" },
  });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Fanny Float");
  await page.getByLabel("Email").fill("fanny-fab@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const home = page.url();
  const api = `/api/workspaces/${home.split("/").pop()}`;
  const headers = { origin: new URL(home).origin };
  const fab = page.getByRole("button", { name: "Add a transaction" });
  const header = page.getByRole("button", { name: "Add", exact: true });
  const fits = async (where: string) => {
    await page.waitForLoadState("networkidle");
    const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(scroll, `${where}: scrollWidth`).toBeLessThanOrEqual(client);
  };

  // Without an account: neither button, once the page has loaded.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(fab).toHaveCount(0);
  await expect(header).toHaveCount(0);

  const created = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers });
  expect(created.status()).toBe(201);
  const accountId = (await created.json()).id;
  expect((await page.request.post(`${api}/accounts`, { data: { name: "Savings", currency: "EUR", openingBalance: 0 }, headers })).status()).toBe(201);
  for (let i = 0; i < 25; i++) {
    expect((await page.request.post(`${api}/operations`, { data: { accountId, cleared: false, amount: -100 - i, date: "2026-01-15", description: `Line ${i}` }, headers })).status()).toBe(201);
  }
  await page.reload();
  await expect(fab).toBeVisible();
  await expect(header).toHaveCount(0);
  const box = (await fab.boundingBox())!;
  expect(Math.round(box.width)).toBe(56);
  expect(Math.round(box.height)).toBe(56);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
  expect(box.y + box.height).toBeLessThanOrEqual(844 - 8);
  expect(box.x, "bottom right").toBeGreaterThan(195);
  expect(await fab.evaluate((e) => getComputedStyle(e).borderTopLeftRadius)).toBe(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--radius").trim()));
  await fits("home");

  // Account page (the account is preset in the dialog) and Operations page.
  await page.locator('[data-account="Main"] a').click();
  await expect(page.getByRole("heading", { name: "Main" })).toBeVisible();
  await expect(fab).toBeVisible();
  await expect(header).toHaveCount(0);
  await fits("account");
  await fab.click();
  const sheet = page.locator("dialog.sheet");
  await expect(sheet).toBeVisible();
  await expect(fab).toBeHidden();
  // The account of the page is preset: a transaction saved from here lands on it.
  await sheet.locator("#operation-amount").pressSequentially("500");
  await sheet.getByLabel("Description").fill("From the floating button");
  await sheet.getByRole("button", { name: "Add", exact: true }).click();
  await expect(sheet).toBeHidden();
  const saved = await (await page.request.get(`${api}/operations?accountId=${accountId}&q=floating`)).json();
  expect(saved.total).toBe(1);
  // The confirmation toast sits above the button.
  const toast = page.locator(".toast");
  await expect(toast).toBeVisible();
  expect((await toast.boundingBox())!.y + (await toast.boundingBox())!.height).toBeLessThanOrEqual((await fab.boundingBox())!.y);
  await expect(fab).toBeVisible();
  // `n` still opens the dialog.
  await page.keyboard.press("n");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");

  await page.goto(`${home}/operations`);
  await expect(fab).toBeVisible();
  await fits("operations");
  // The last row can be scrolled clear of the button.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = (await page.locator("main").boundingBox())!;
  expect(last.y + last.height, "main ends above the button").toBeLessThanOrEqual((await fab.boundingBox())!.y);

  // Preference off: header button, no floating one; the setting follows the account.
  expect((await page.request.patch("/api/me/preferences", { data: { addButton: false }, headers })).status()).toBe(200);
  await page.reload();
  await expect(header).toBeVisible();
  await expect(fab).toHaveCount(0);

  // Wide screen with the preference on: header button only.
  expect((await page.request.patch("/api/me/preferences", { data: { addButton: true }, headers })).status()).toBe(200);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.reload();
  await expect(header).toBeVisible();
  await expect(fab).toBeHidden();
  await context.close();
});
