import { expect, test, type Browser, type Page } from "@playwright/test";

// The Recurrences page: the list, the rule editor, stop and delete with their inline confirmation, the empty state, the
// link of the menu and of the occurrence's banner, and the 390 px layout. Runs after auth.e2e.ts (name order).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 230;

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

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

interface Op { id: string; amount: number; date: string; scheduleId: string | null }
const operations = async (page: Page, workspaceId: string) =>
  (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50`)).json()).operations as Op[];

async function account(page: Page, workspaceId: string) {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 100000 }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}

/** A weekly recurrence of 6 occurrences starting 21 days ago: three past, today, two ahead (3 settled, 3 upcoming). */
async function weekly(page: Page, workspaceId: string, accountId: string, description: string) {
  const made = await page.request.post(`/api/workspaces/${workspaceId}/operations`, {
    data: { accountId, amount: -1000, date: day(-21), description, repeat: { frequency: "week", interval: 1, occurrences: 6 } },
    headers: fromApp(page),
  });
  expect(made.status()).toBe(201);
}

async function setAmount(dialog: import("@playwright/test").Locator, digits: string) {
  const field = dialog.locator("#operation-amount");
  await field.click();
  for (let i = 0; i < 8; i++) await field.press("Backspace");
  await field.pressSequentially(digits);
}

const rule = (page: Page, name: string) => page.locator("tr.rule:not([data-ended])", { hasText: name });

test("the empty page, the menu link, and a recurrence added from the page", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Eve Empty", "eve-empty@example.com");
  try {
    await page.locator("header nav details summary").first().click();
    await page.getByRole("link", { name: /^Recurrences/ }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/recurrences$`));
    await expect(page.getByRole("heading", { name: "Recurrences", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "No recurrences" })).toBeVisible();
    await expect(page.getByTestId("add-recurrence")).toHaveCount(0);

    await account(page, workspaceId);
    await page.reload();
    await page.getByTestId("add-recurrence").click();
    const dialog = page.locator("dialog.sheet");
    await expect(dialog.getByText("Every month")).toBeVisible();
    await setAmount(dialog, "75000");
    await dialog.locator("#operation-description").fill("Rent");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText(/Recurrence created: \d+ occurrences\./);
    const row = rule(page, "Rent");
    await expect(row).toBeVisible();
    await expect(row).toContainText("Every month");
    await expect(row).toContainText("no end");
    await expect(page.getByTestId("recurrences-empty")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("edit cuts before the first upcoming occurrence; stop and delete ask first, inline", async ({ browser }) => {
  test.setTimeout(150_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rita Rules", "rita-rules@example.com");
  try {
    await weekly(page, workspaceId, await account(page, workspaceId), "Rent");
    await page.goto(`/w/${workspaceId}/recurrences`);
    await expect(rule(page, "Rent")).toBeVisible();

    // Edit: the three upcoming occurrences follow the new amount, the three settled ones keep theirs.
    await page.getByRole("button", { name: "Edit: Rent" }).click();
    const dialog = page.locator("dialog.sheet");
    await expect(dialog.getByRole("heading", { name: "Edit the recurrence" })).toBeVisible();
    await expect(dialog.getByTestId("rule-scope-note")).toContainText("3 upcoming occurrences");
    await expect(dialog.getByRole("button", { name: "Back to the occurrence" })).toHaveCount(0);
    await setAmount(dialog, "1250");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Recurrence changed: 3 upcoming occurrences updated.");
    await expect.poll(async () => (await operations(page, workspaceId)).filter((o) => o.amount === -1250).length).toBe(3);
    expect((await operations(page, workspaceId)).filter((o) => o.amount === -1000)).toHaveLength(3);
    // The old rule (it keeps the three settled occurrences) is ended now: "Ended", no Edit and no Stop.
    const ended = page.locator("tr.rule[data-ended]", { hasText: "Rent" });
    await expect(ended).toHaveCount(1);
    await expect(ended).toContainText("Ended");
    await expect(ended.getByRole("button", { name: "Edit: Rent" })).toHaveCount(0);
    await expect(ended.getByRole("button", { name: "Stop: Rent" })).toHaveCount(0);

    // Stop: one confirmation at a time, Cancel gives the focus back, the rule stays as "Ended".
    const live = rule(page, "Rent");
    const stop = live.getByRole("button", { name: "Stop: Rent" });
    await stop.click();
    const alert = page.getByRole("alertdialog", { name: "Stop the recurrence" });
    await expect(alert).toContainText("Stop the recurrence: 3 upcoming occurrences will be deleted.");
    await expect(alert.getByRole("button", { name: "Stop", exact: true })).toBeFocused();
    await live.getByRole("button", { name: "Delete: Rent" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(1);
    await expect(page.getByRole("alertdialog", { name: "Delete the recurrence" })).toContainText("Delete the recurrence: 3 upcoming occurrences will be deleted.");
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(live.getByRole("button", { name: "Delete: Rent" })).toBeFocused();
    await stop.click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.locator(".toast")).toContainText("Recurrence stopped: 3 occurrences deleted.");
    // The new rule had nothing settled to keep: it goes altogether; the old one stays.
    await expect(rule(page, "Rent")).toHaveCount(0);
    await expect(page.locator("tr.rule[data-ended]", { hasText: "Rent" })).toHaveCount(1);
    expect(await operations(page, workspaceId)).toHaveLength(3);

    // Delete an ended rule: its settled occurrences stay as ordinary transactions.
    await page.locator("tr.rule[data-ended]", { hasText: "Rent" }).first().getByRole("button", { name: "Delete: Rent" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("there is no upcoming occurrence to delete. 3 past or cleared occurrences stay as ordinary transactions.");
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete the recurrence" }).click();
    await expect(page.locator(".toast")).toContainText("Recurrence deleted");
    await expect(page.locator("tr.rule", { hasText: "Rent" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "No recurrences" })).toBeVisible();
    expect((await operations(page, workspaceId)).length).toBe(3);
    await page.locator("header nav details summary").first().click();
    await expect(page.getByRole("link", { name: /^Recurrences/ })).toHaveAttribute("aria-current", "page");
  } finally {
    await context.close();
  }
});

test("the banner of an occurrence and the toast of a changed rule lead to the page", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Bea Banner", "bea-banner@example.com");
  try {
    await weekly(page, workspaceId, await account(page, workspaceId), "Gym");
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    const rows = await operations(page, workspaceId);
    await page.locator(`[data-op="${rows[5].id}"]`).getByRole("button", { name: /Gym/ }).click();
    const dialog = page.locator("dialog.sheet");
    await expect(dialog.getByTestId("see-all-recurrences")).toHaveAttribute("href", `/w/${workspaceId}/recurrences`);
    await dialog.getByTestId("edit-rule").click();
    await setAmount(dialog, "3000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    const toast = page.locator(".toast");
    await expect(toast).toContainText("Recurrence changed");
    await toast.getByRole("button", { name: "See all recurrences" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${workspaceId}/recurrences$`));
    await expect(rule(page, "Gym")).toBeVisible();
  } finally {
    await context.close();
  }
});

test("on a 390 px screen the page is a list of cards that never scrolls sideways", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Mo Mobile", "mo-mobile@example.com", { width: 390, height: 844 });
  try {
    const accountId = await account(page, workspaceId);
    await weekly(page, workspaceId, accountId, "x".repeat(100));
    await page.goto(`/w/${workspaceId}/recurrences`);
    await expect(page.locator("tr.rule")).toHaveCount(1);
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const card = page.locator("tr.rule");
    // The recurrence icon follows the label, on its first line, not alone under it.
    const text = (await card.locator(".label-text").boundingBox())!;
    const icon = (await card.locator(".recur-icon").boundingBox())!;
    expect(icon.y).toBeLessThan(text.y + text.height / 2);
    await expect(card).toContainText(/Frequency:\s*(Frequency :)?\s*Every week/);
    await expect(card).toContainText(/End:\s*(End :)?\s*until/);
    expect((await card.getByRole("button", { name: /^Delete:/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await card.getByRole("button", { name: /^Stop:/ }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test("at 1280 px each rule is one line: the three actions side by side, a long label cut, the icon after it", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Wide Walter", "wide-walter@example.com");
  try {
    const accountId = await account(page, workspaceId);
    await weekly(page, workspaceId, accountId, "x".repeat(100));
    await weekly(page, workspaceId, accountId, "Rent");
    await page.goto(`/w/${workspaceId}/recurrences`);
    await expect(page.locator("tr.rule")).toHaveCount(2);
    await page.waitForLoadState("networkidle");
    for (const row of await page.locator("tr.rule").all()) {
      const boxes = await Promise.all(["Edit:", "Stop:", "Delete:"].map(async (n) => (await row.getByRole("button", { name: new RegExp(`^${n}`) }).boundingBox())!));
      expect(boxes[1].y).toBeCloseTo(boxes[0].y, 0);
      expect(boxes[2].y).toBeCloseTo(boxes[0].y, 0);
      expect(boxes[0].height).toBeLessThanOrEqual(33);
      expect((await row.boundingBox())!.height).toBeLessThan(62);
      const text = (await row.locator(".label-text").boundingBox())!;
      const icon = (await row.locator(".recur-icon").boundingBox())!;
      expect(icon.x - (text.x + text.width)).toBeLessThan(12);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  } finally {
    await context.close();
  }
});

test("at 1280 px the columns keep their distance: date, label, accounts of a transfer, amount and actions never touch", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Nora Narrow", "nora-narrow@example.com");
  try {
    const api = `/api/workspaces/${workspaceId}`;
    const make = async (name: string) => (await (await page.request.post(`${api}/accounts`, { data: { name, currency: "EUR", openingBalance: 100000 }, headers: fromApp(page) })).json()).id as string;
    const current = await make("Compte courant");
    const savings = await make("Livret A");
    const date = `${new Date().getFullYear()}-12-28`;
    const post = (path: string, data: unknown) => page.request.post(`${api}${path}`, { data, headers: fromApp(page) });
    expect((await post("/operations", { accountId: current, amount: -78000, date, description: "Loyer du mois", repeat: { frequency: "month" } })).status()).toBe(201);
    expect((await post("/transfers", { sourceAccountId: current, targetAccountId: savings, amount: 20000, date, description: "Épargne mensuelle", repeat: { frequency: "month" } })).status()).toBe(201);
    await page.goto(`/w/${workspaceId}/recurrences`);
    await expect(page.locator("tr.rule")).toHaveCount(2);
    await page.waitForLoadState("networkidle");
    for (const row of await page.locator("tr.rule").all()) {
      // Each cell's content fits its cell (nothing cut but the label and the account names, which end with an ellipsis).
      const date = row.locator(".c-date");
      expect(await date.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      // Neighbouring contents leave a gap: date | label, amount | first action.
      const dateText = await date.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().right; });
      const labelLeft = (await row.locator(".label-line").boundingBox())!.x;
      expect(labelLeft - dateText).toBeGreaterThanOrEqual(8);
      const figure = (await row.locator(".c-amount .amount").boundingBox())!;
      const amountRight = figure.x + figure.width;
      const edit = (await row.getByRole("button", { name: /^Edit:/ }).boundingBox())!;
      expect(edit.x - amountRight).toBeGreaterThanOrEqual(8);
    }
    // A transfer shows both accounts whole, each on its own line.
    const transfer = page.locator("tr.rule", { hasText: "Épargne mensuelle" });
    for (const name of ["Compte courant", "Livret A"]) {
      const cell = transfer.locator(".account-name", { hasText: name });
      expect(await cell.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
  } finally {
    await context.close();
  }
});
