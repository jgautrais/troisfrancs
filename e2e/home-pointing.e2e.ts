import { expect, test, type Page } from "@playwright/test";
import { day, open, post, rowOf, rowsHoldStillOnAPhone, section, signUp, slow } from "./home-pointing-checks";
import { addTransaction } from "./navigation";

// Pointing from the home page: a row keeps its section and its place until the page is opened again or the day
// changes. Runs after auth.e2e.ts (files run in name order), which creates the administrator of `web-open`.
// Keep each test short (see profile.e2e.ts).

const ids = (page: Page, key: "todo" | "recent") => section(page, key).locator("[data-op]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-op")!));
const count = (page: Page, key: "todo" | "recent") => section(page, key).locator("[data-count]");
const box = (page: Page, key: "todo" | "recent", description: string) => rowOf(page, key, description).getByRole("checkbox");

async function operations(page: Page, api: string, query: string) {
  const res = await page.request.get(`${api}/operations?${query}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as { operations: { id: string; description: string; cleared: boolean }[]; total: number };
}

/** A user with one account, and a way to add transactions to it. */
async function start(page: Page, api: string) {
  const account = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 100000 });
  const op = (description: string, amount: number, date: string, cleared = false) =>
    post(page, `${api}/operations`, { accountId: account.id, description, amount, date, cleared });
  return { account, op };
}

test("several quick pointings move no row, a second click cancels, and the next visit sorts them", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId, api } = await signUp(browser, "Quentin", 1);
  const { op } = await start(page, api);
  await op("Alpha", -1000, day(-2));
  await op("Bravo", -2000, day(-2));
  await op("Charlie", -3000, day(-1));
  await op("Delta", -4000, day(5));
  await op("Old", -500, day(-30));
  await op("Planned", -700, day(30), true);
  await open(page, workspaceId);
  const todoBefore = await ids(page, "todo");
  const recentBefore = await ids(page, "recent");
  await expect(rowOf(page, "recent", "Planned")).toBeVisible();
  const cleared = page.locator('[data-account="Courant"] [data-cleared]');
  // 1,000.00 opening, minus "Planned", cleared whatever its date.
  await expect(cleared).toContainText("Cleared balance");
  await expect(cleared).toContainText("€993.00");

  // Saves are held back: the boxes and the counts answer at once all the same.
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const sent: string[] = [];
  await page.route(/\/operations\/[^/?]+$/, async (route) => {
    if (route.request().method() === "PATCH") {
      sent.push(route.request().postData()!);
      await gate;
    }
    await route.continue();
  });
  const tops = () => section(page, "todo").locator("[data-op]").evaluateAll((rows) => rows.map((r) => r.getBoundingClientRect().top + scrollY));
  const places = await tops();
  for (const d of ["Old", "Alpha", "Bravo", "Delta"]) await box(page, "todo", d).click();
  await box(page, "todo", "Bravo").click(); // changed their mind
  for (const d of ["Old", "Alpha", "Delta"]) await expect(box(page, "todo", d)).toBeChecked();
  await expect(box(page, "todo", "Bravo")).not.toBeChecked();
  await expect(count(page, "todo")).toHaveText("2");
  await expect(count(page, "recent")).toHaveText("3"); // Alpha, Delta and Planned: "Old" is too old for it
  expect(await ids(page, "todo")).toEqual(todoBefore);
  expect(await ids(page, "recent")).toEqual(recentBefore);
  await expect(rowOf(page, "todo", "Alpha")).toHaveAttribute("data-moved", "true");
  await expect(rowOf(page, "todo", "Bravo")).toHaveAttribute("data-moved", "false");

  release();
  await expect.poll(async () => (await operations(page, api, "cleared=yes")).operations.map((o) => o.description).sort()).toEqual(["Alpha", "Delta", "Old", "Planned"]);
  // Bravo was sent twice, one after the other, and ends not cleared.
  await expect.poll(() => sent.length).toBe(5);
  await expect(cleared).toContainText("€938.00");
  expect(await ids(page, "todo")).toEqual(todoBefore);
  expect(await tops()).toEqual(places);
  await expect(page.getByRole("status").filter({ hasText: "no longer appears" })).toHaveCount(0);

  await page.unrouteAll({ behavior: "wait" });
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(section(page, "todo").locator("[data-op]")).toHaveCount(2);
  for (const d of ["Alpha", "Delta", "Planned"]) await expect(rowOf(page, "recent", d)).toBeVisible();
  await expect(page.locator("[data-op]").filter({ hasText: "Old" })).toHaveCount(0);
  await context.close();
});

test("a pointing that cannot be saved is put back, with a message", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId, api } = await signUp(browser, "Rosa", 2);
  const { op } = await start(page, api);
  await op("Rent", -50000, day(-1));
  await open(page, workspaceId);
  await page.route(/\/operations\/[^/?]+$/, (route) => (route.request().method() === "PATCH" ? route.abort() : route.continue()));
  await box(page, "todo", "Rent").click();
  await expect(page.getByRole("status").filter({ hasText: "The change could not be saved." })).toBeVisible();
  await expect(box(page, "todo", "Rent")).not.toBeChecked();
  await expect(rowOf(page, "todo", "Rent")).toHaveAttribute("data-moved", "false");
  await expect(count(page, "todo")).toHaveText("1");
  await expect(count(page, "recent")).toHaveText("0");
  expect((await operations(page, api, "cleared=yes")).total).toBe(0);
  await context.close();
});

test("lists longer than 20 rows keep their counts, with no gap and no double, before and after an addition", async ({ browser }) => {
  test.setTimeout(180_000 * slow);
  const { context, page, workspaceId, api } = await signUp(browser, "Selma", 3);
  const { op } = await start(page, api);
  await op("Very old", -100, day(-40));
  for (let i = 0; i < 25; i++) await op(`Open ${i}`, -100, day(i < 10 ? -6 : i < 20 ? -4 : -2));
  for (let i = 0; i < 22; i++) await op(`Done ${i}`, -100, day(i < 11 ? -3 : -1), true);
  await open(page, workspaceId);
  await expect(count(page, "todo")).toHaveText("20 of 26");
  await expect(count(page, "recent")).toHaveText("20 of 22");
  const before = await ids(page, "todo");

  const rows = section(page, "todo").locator("[data-op]");
  for (const i of [0, 7, 19]) await rows.nth(i).getByRole("checkbox").click();
  const kept = [before[0], before[7], before[19]];
  await expect(count(page, "todo")).toHaveText("17 of 23");
  await expect(count(page, "recent")).toHaveText("20 of 24");
  expect(await ids(page, "todo")).toEqual(before);
  await expect.poll(async () => (await operations(page, api, "cleared=yes")).total).toBe(25);

  // Added with the button of the application: the lists are read again, the pointed rows stay where they were.
  await addTransaction(page);
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.locator("#operation-amount").pressSequentially("100");
  await dialog.locator("#operation-description").fill("Just added");
  await dialog.getByLabel("Date").fill(day(1));
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(count(page, "todo")).toHaveText("20 of 24");
  const answered = (await operations(page, api, `cleared=no&to=${day(7)}&sort=date&dir=asc&page=1&pageSize=20`)).operations.map((o) => o.id);
  const after = await ids(page, "todo");
  expect(new Set(after).size).toBe(after.length);
  expect([...after].sort()).toEqual([...answered, ...kept].sort());
  // The rows that were there keep their order, the kept ones among them.
  expect(after.filter((id) => before.includes(id))).toEqual(before.filter((id) => after.includes(id)));
  for (const id of kept) await expect(section(page, "todo").locator(`[data-op="${id}"]`).getByRole("checkbox")).toBeChecked();
  const all = [...after, ...(await ids(page, "recent"))];
  expect(new Set(all).size).toBe(all.length);
  await context.close();
});

test("a pointed row stays in place when its transfer is edited, and leaves when it is deleted", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId, api } = await signUp(browser, "Tom", 4);
  const { account, op } = await start(page, api);
  const savings = await post(page, `${api}/accounts`, { name: "Livret", currency: "EUR", openingBalance: 0 });
  // Older than 7 days: once pointed, neither list answers it.
  await post(page, `${api}/transfers`, { sourceAccountId: account.id, targetAccountId: savings.id, amount: 20000, date: day(-20), description: "Savings", cleared: false });
  await op("Water", -900, day(-1));
  await open(page, workspaceId);
  await box(page, "todo", "Savings").click();
  await expect.poll(async () => (await operations(page, api, "cleared=yes")).total).toBeGreaterThan(0);
  const order = await ids(page, "todo");

  const dialog = page.getByRole("dialog");
  await rowOf(page, "todo", "Savings").getByRole("button", { name: "Savings" }).click();
  await dialog.locator("#operation-description").fill("Savings March");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(rowOf(page, "todo", "Savings March")).toBeVisible();
  await expect(box(page, "todo", "Savings March")).toBeChecked();
  expect(await ids(page, "todo")).toEqual(order);
  await expect(section(page, "recent").locator("[data-op]")).toHaveCount(0);

  await rowOf(page, "todo", "Savings March").getByRole("button", { name: "Savings March" }).click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(rowOf(page, "todo", "Savings March")).toHaveCount(0);
  await expect(section(page, "todo").locator("[data-op]")).toHaveCount(1);
  await expect(count(page, "todo")).toHaveText("1");
  await context.close();
});

test("when the day changes, the rows move to where they belong", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId, api } = await signUp(browser, "Ursule", 5);
  const { op } = await start(page, api);
  await op("Pointed tonight", -100, day(-1));
  await op("A week old", -200, day(-7), true);
  await op("In eight days", -300, day(8));
  const lateEvening = new Date();
  lateEvening.setHours(23, 50, 0, 0);
  await page.clock.setFixedTime(lateEvening);
  await open(page, workspaceId);
  await expect(rowOf(page, "recent", "A week old")).toBeVisible();
  await expect(page.locator("[data-op]").filter({ hasText: "In eight days" })).toHaveCount(0);
  await box(page, "todo", "Pointed tonight").click();
  await expect.poll(async () => (await operations(page, api, "cleared=yes")).total).toBe(2);
  await expect(rowOf(page, "todo", "Pointed tonight")).toBeVisible();

  // Past midnight, the window gets the focus back.
  await page.clock.setFixedTime(new Date(lateEvening.getTime() + 20 * 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(rowOf(page, "recent", "Pointed tonight")).toBeVisible();
  await expect(rowOf(page, "todo", "Pointed tonight")).toHaveCount(0);
  await expect(rowOf(page, "todo", "In eight days")).toBeVisible();
  await expect(page.locator("[data-op]").filter({ hasText: "A week old" })).toHaveCount(0);
  await context.close();
});

for (const anchoring of [true, false]) {
  test(`a row pointed on a phone does not move, ${anchoring ? "with" : "without"} scroll anchoring`, async ({ browser }) => {
    test.setTimeout(120_000 * slow);
    await rowsHoldStillOnAPhone(browser, "Chromium", anchoring ? 6 : 7, anchoring);
  });
}
