import { expect, test, type Browser, type Page } from "@playwright/test";

// The "Repeat" switch of the transaction dialog: the rule block, its sentence and errors, a new recurring transaction,
// an existing one that becomes the first occurrence, and the icon of the occurrences in the list. Runs after auth.e2e.ts
// (files run in name order), which creates the administrator of `web-open`. Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Each user comes from its own client address (Better Auth limits sign-ups per address); the range differs from the others.
let nextClient = 170;

async function signUp(browser: Browser, name: string, email: string, viewport = { width: 1280, height: 720 }) {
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

async function addAccount(page: Page, workspaceId: string, name: string) {
  const res = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name, currency: "EUR", openingBalance: 100000 }, headers: fromApp(page) });
  expect(res.status()).toBe(201);
  return (await res.json()).id as string;
}

const operations = async (page: Page, workspaceId: string) =>
  (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50`)).json()).operations as { id: string; description: string; scheduleId: string | null; estimated?: boolean; date: string }[];

test("the rule block shows the sentence, the hint and the errors", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rita Repeat", "rita-repeat@example.com");
  try {
    await addAccount(page, workspaceId, "Main");
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = page.locator("dialog.sheet");
    await dialog.getByLabel("Date", { exact: true }).fill("2026-03-31");

    const toggle = dialog.getByRole("switch", { name: "Repeat" });
    await expect(toggle).not.toBeChecked();
    await expect(dialog.getByRole("group", { name: "Rule" })).toHaveCount(0);
    await toggle.check({ force: true });
    await expect(dialog.getByLabel("Date of the first occurrence")).toHaveValue("2026-03-31");
    const sentence = dialog.getByTestId("repeat-sentence");
    await expect(sentence).toHaveText("Every month, on day 31 (last day of shorter months), no end");
    await expect(dialog.getByTestId("repeat-hint")).toContainText("Occurrences are created up to");

    await dialog.getByLabel("Frequency").selectOption("week");
    await dialog.getByRole("textbox", { name: "Every" }).fill("2");
    await expect(sentence).toHaveText("Every 2 weeks, on Tuesday, no end");
    await dialog.getByLabel("End", { exact: true }).selectOption("count");
    await dialog.getByLabel("Number of occurrences").fill("3");
    await expect(sentence).toHaveText("Every 2 weeks, on Tuesday, 3 occurrences");
    await expect(dialog.getByTestId("repeat-hint")).toContainText("3 occurrences, the last on 28/04/2026.");

    // Errors appear after the field was left, and block the save.
    await dialog.getByRole("textbox", { name: "Every" }).fill("0");
    await dialog.getByLabel("Number of occurrences").focus();
    await expect(dialog.getByRole("alert").filter({ hasText: "The interval must be a whole number of at least 1." })).toBeVisible();
    await expect(sentence).toHaveText("Every week, on Tuesday, 3 occurrences");
    await dialog.locator("#operation-amount").pressSequentially("1000");
    await dialog.getByLabel("Description").fill("Check");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Every" })).toBeFocused();
    await dialog.getByLabel("End", { exact: true }).selectOption("date");
    await dialog.getByLabel("Last date").fill("2026-03-01");
    await dialog.getByRole("textbox", { name: "Every" }).fill("1");
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("alert").filter({ hasText: "The end date cannot be before the start date." })).toBeVisible();
    await expect(dialog.getByLabel("Last date")).toBeFocused();
    expect(await operations(page, workspaceId)).toHaveLength(0);
  } finally {
    await context.close();
  }
});

test("a new recurring transaction creates its occurrences, marked in the list", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rene Repeat", "rene-repeat@example.com");
  try {
    await addAccount(page, workspaceId, "Main");
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Add", exact: true }).first().click();
    const dialog = page.locator("dialog.sheet");
    await dialog.locator("#operation-amount").pressSequentially("1250");
    await dialog.getByLabel("Description").fill("Rent");
    await dialog.getByRole("switch", { name: "Repeat" }).check({ force: true });
    await dialog.getByLabel("End", { exact: true }).selectOption("count");
    await dialog.getByLabel("Number of occurrences").fill("4");
    await dialog.getByLabel("Estimated (default of the occurrences)").check();
    // On a 390 px screen the long label wraps and its box still lines up with the Cleared box.
    await page.setViewportSize({ width: 390, height: 844 });
    const boxes = await Promise.all(["Cleared", "Estimated (default of the occurrences)"].map(async (name) => (await dialog.getByRole("checkbox", { name }).boundingBox())!));
    expect(Math.round(boxes[0].x)).toBe(Math.round(boxes[1].x));
    await page.setViewportSize({ width: 1280, height: 720 });
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Recurrence created: 4 occurrences." })).toBeVisible();

    await expect.poll(async () => (await operations(page, workspaceId)).length).toBe(4);
    const rows = await operations(page, workspaceId);
    expect(new Set(rows.map((r) => r.scheduleId)).size).toBe(1);
    expect(rows.every((r) => r.scheduleId && r.estimated === true)).toBe(true);
    // The Operations page stops at the end of next month: the third and fourth monthly occurrences show once the To date is cleared.
    await expect(page.locator("[data-op]").filter({ hasText: "Rent" })).toHaveCount(2);
    await page.getByRole("button", { name: "Clear filters" }).first().click();
    await expect(page.locator("[data-op]").filter({ hasText: "Rent" })).toHaveCount(4);
    await expect(page.locator("[data-op] [data-testid=recur-icon]")).toHaveCount(4);
    await expect(page.locator("[data-op]").first().getByText(", recurrence")).toBeAttached();

    // An occurrence says it is one, and cannot be repeated again.
    await page.locator("[data-op]").first().getByRole("button", { name: /Rent/ }).click();
    const edit = page.locator("dialog.sheet");
    await expect(edit.getByTestId("repeat-part-of")).toContainText("This transaction is part of a recurrence");
    await expect(edit.getByRole("switch")).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("an existing transaction becomes the first occurrence of a recurrence", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Ella Existing", "ella-existing@example.com", { width: 390, height: 844 });
  try {
    const accountId = await addAccount(page, workspaceId, "Main");
    const res = await page.request.post(`/api/workspaces/${workspaceId}/operations`, { data: { accountId, amount: -4500, date: "2026-12-05", description: "Gym" }, headers: fromApp(page) });
    expect(res.status()).toBe(201);
    await page.goto(`/w/${workspaceId}/operations`);
    await page.waitForLoadState("networkidle");
    await page.locator("[data-op]").first().getByRole("button", { name: /Gym/ }).click();
    const dialog = page.locator("dialog.sheet");
    await expect(dialog.getByRole("switch", { name: "Repeat" })).not.toBeChecked();
    await dialog.getByRole("switch", { name: "Repeat" }).check({ force: true });
    await expect(dialog.getByText("This transaction becomes the first occurrence of the recurrence.")).toBeVisible();
    await dialog.getByLabel("End", { exact: true }).selectOption("count");
    await dialog.getByLabel("Number of occurrences").fill("3");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "Recurrence created: 3 occurrences." })).toBeVisible();
    await expect.poll(async () => (await operations(page, workspaceId)).filter((o) => o.scheduleId).length).toBe(3);
    const rows = await operations(page, workspaceId);
    expect(rows).toHaveLength(3);
    expect(rows[0].date).toBe("2026-12-05");
    expect(rows[0].id).toBeTruthy();
    // The page does not scroll sideways with the icon in a row.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    await context.close();
  }
});
