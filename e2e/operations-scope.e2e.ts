import { expect, test, type Browser, type Page } from "@playwright/test";

// Editing and deleting an occurrence: the banner and the rule editor, the scope step with its counters, the undo of one
// deletion. Runs after auth.e2e.ts (name order). Each test builds its own weekly recurrence around today, so the counts
// do not depend on the date the suite runs on: 3 past occurrences, then one today, then two ahead.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

let nextClient = 190;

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

interface Op { id: string; description: string; amount: number; date: string; scheduleId: string | null; exception?: boolean; cleared: boolean }

const operations = async (page: Page, workspaceId: string) =>
  (await (await page.request.get(`/api/workspaces/${workspaceId}/operations?sort=date&dir=asc&page=1&pageSize=50`)).json()).operations as Op[];

/** A weekly recurrence of 6 occurrences starting 21 days ago: three past, today, two ahead. */
async function weekly(page: Page, workspaceId: string, description: string) {
  const account = await page.request.post(`/api/workspaces/${workspaceId}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 100000 }, headers: fromApp(page) });
  expect(account.status()).toBe(201);
  const accountId = (await account.json()).id as string;
  const made = await page.request.post(`/api/workspaces/${workspaceId}/operations`, {
    data: { accountId, amount: -1000, date: day(-21), description, repeat: { frequency: "week", interval: 1, occurrences: 6 } },
    headers: fromApp(page),
  });
  expect(made.status()).toBe(201);
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  return operations(page, workspaceId);
}

/** The amount field takes keystrokes: erase what is there, then type the digits (minor units). */
async function setAmount(dialog: import("@playwright/test").Locator, digits: string) {
  const field = dialog.locator("#operation-amount");
  await field.click();
  for (let i = 0; i < 8; i++) await field.press("Backspace");
  await field.pressSequentially(digits);
}

const openRow = (page: Page, id: string, name: RegExp) => page.locator(`[data-op="${id}"]`).getByRole("button", { name }).click();

test("an occurrence edited on its own becomes an exception, after the scope step", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Sam Scope", "sam-scope@example.com");
  try {
    const rows = await weekly(page, workspaceId, "Rent");
    const target = rows[5];
    await openRow(page, target.id, /Rent/);
    const dialog = page.locator("dialog.sheet");
    const banner = dialog.getByTestId("repeat-part-of");
    await expect(banner).toContainText("This transaction is part of a recurrence");
    await expect(banner.getByTestId("repeat-part-sentence")).toContainText(/Every week, on \w+, 6 occurrences|Every week, on \w+, until/);
    await expect(banner.getByTestId("repeat-part-sentence")).toContainText("3 upcoming");
    await setAmount(dialog, "1250");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();

    const step = dialog.getByTestId("scope-step");
    await expect(dialog.getByRole("heading", { name: "Apply the changes to" })).toBeVisible();
    await expect(step.getByRole("radio", { name: /This occurrence only/ })).toBeChecked();
    await expect(dialog.getByTestId("scope-statement")).toHaveText("1 occurrence will be changed");
    await step.getByRole("radio", { name: /This occurrence and the following/ }).check({ force: true });
    await expect(dialog.getByTestId("scope-statement")).toHaveText("1 occurrence will be changed");
    await step.getByRole("radio", { name: /This occurrence only/ }).check({ force: true });
    // Back keeps what was typed.
    await dialog.getByRole("button", { name: "Back" }).click();
    await expect(dialog.locator("#operation-amount")).toHaveValue(/12[.,]50/);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Occurrence saved: it no longer follows the recurrence.");
    await expect.poll(async () => (await operations(page, workspaceId)).find((o) => o.id === target.id)?.exception).toBe(true);
    expect((await operations(page, workspaceId)).find((o) => o.id === target.id)?.amount).toBe(-1250);
  } finally {
    await context.close();
  }
});

test("'this occurrence and the following' cuts the recurrence; a deletion of one is undone", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Dana Delete", "dana-delete@example.com");
  try {
    const rows = await weekly(page, workspaceId, "Gym");
    // Edit from the today occurrence: it and the two after it follow the new amount.
    await openRow(page, rows[3].id, /Gym/);
    const dialog = page.locator("dialog.sheet");
    await setAmount(dialog, "3000");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const step = dialog.getByTestId("scope-step");
    await step.getByRole("radio", { name: /This occurrence and the following/ }).check({ force: true });
    await expect(step.locator("label", { hasText: "This occurrence and the following" })).toContainText("3 occurrences");
    await expect(dialog.getByTestId("scope-statement")).toHaveText("3 occurrences will be changed");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Recurrence changed: 3 upcoming occurrences updated.");
    await expect.poll(async () => (await operations(page, workspaceId)).filter((o) => o.amount === -3000).length).toBe(3);
    const after = await operations(page, workspaceId);
    expect(after.filter((o) => o.amount === -1000)).toHaveLength(3);
    expect(new Set(after.map((o) => o.scheduleId)).size).toBe(2);

    // Delete the last occurrence alone, then undo.
    const last = after[5];
    await openRow(page, last.id, /Gym/);
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Delete an occurrence" })).toBeVisible();
    await expect(dialog.getByTestId("scope-statement")).toHaveText("1 occurrence will be deleted");
    await dialog.getByRole("button", { name: "Delete 1 occurrence" }).click();
    await expect(dialog).toBeHidden();
    await expect.poll(async () => (await operations(page, workspaceId)).length).toBe(5);
    await page.locator(".toast").getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => (await operations(page, workspaceId)).length).toBe(6);
    const restored = (await operations(page, workspaceId))[5];
    expect(restored.scheduleId).toBe(last.scheduleId);
    expect(restored.date).toBe(last.date);

    // Delete from the today occurrence on: three occurrences go, no undo.
    await openRow(page, after[3].id, /Gym/);
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await dialog.getByRole("radio", { name: /This occurrence and the following/ }).check({ force: true });
    await expect(dialog.getByRole("button", { name: "Delete 3 occurrences" })).toBeVisible();
    await dialog.getByRole("button", { name: "Delete 3 occurrences" }).click();
    await expect(page.locator(".toast")).toContainText("3 occurrences deleted.");
    await expect(page.locator(".toast").getByRole("button", { name: "Undo" })).toHaveCount(0);
    await expect.poll(async () => (await operations(page, workspaceId)).length).toBe(3);
  } finally {
    await context.close();
  }
});

test("a settled occurrence offers the upcoming ones; the rule editor changes them", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Rory Rule", "rory-rule@example.com");
  try {
    const rows = await weekly(page, workspaceId, "Water");
    await openRow(page, rows[2].id, /Water/);
    const dialog = page.locator("dialog.sheet");
    await setAmount(dialog, "1500");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    const step = dialog.getByTestId("scope-step");
    const upcoming = step.getByRole("radio", { name: /The upcoming occurrences/ });
    await expect(upcoming).toBeEnabled();
    await expect(step.locator("label", { hasText: "The upcoming occurrences" })).toContainText("3 occurrences");
    await expect(step.locator("label", { hasText: "The upcoming occurrences" })).toContainText("This occurrence is already past or cleared");
    await dialog.getByRole("button", { name: "Back" }).click();

    // The rule editor, from the same occurrence.
    await dialog.getByTestId("edit-rule").click();
    await expect(dialog.getByRole("heading", { name: "Edit the recurrence" })).toBeVisible();
    const note = dialog.getByTestId("rule-scope-note");
    await expect(note).toContainText("Scope: the upcoming occurrences");
    await expect(note).toContainText("3 upcoming occurrences, from");
    await expect(note).toContainText("This occurrence is cleared: it does not change.");
    await expect(dialog.getByRole("switch")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);
    await setAmount(dialog, "2000");
    await dialog.getByRole("textbox", { name: "Every" }).fill("2");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".toast")).toContainText("Recurrence changed: 3 upcoming occurrences updated.");
    await expect.poll(async () => (await operations(page, workspaceId)).filter((o) => o.amount === -2000).length).toBeGreaterThan(0);
    const after = await operations(page, workspaceId);
    // The past ones did not change.
    expect(after.slice(0, 3).every((o) => o.amount === -1000)).toBe(true);
    // Every 2 weeks now: the upcoming ones are fourteen days apart.
    const ahead = after.filter((o) => o.amount === -2000);
    const gap = (Date.parse(ahead[1].date) - Date.parse(ahead[0].date)) / 86_400_000;
    expect(gap).toBe(14);
  } finally {
    await context.close();
  }
});
