import { expect, test, type Browser, type Page } from "@playwright/test";

// Estimated amounts: the box of the dialog (transaction and transfer), the italics and the spoken word in the lists,
// the "Estimated" filter kept in the address, the "≈" of the projected balance, and the pointing that asks for the real
// amount. Runs after auth.e2e.ts (files run in name order), which creates the administrator of `web-open`.
// Keep each test short (see profile.e2e.ts).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });

// Each user comes from its own client address (Better Auth limits sign-ups per address); the range differs from the others.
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

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { data, headers: fromApp(page) });
  expect(res.status(), path).toBe(201);
  return (await res.json()) as { id: string; sourceOperationId?: string; targetOperationId?: string };
}

const row = (page: Page, text: string) => page.locator("[data-op]").filter({ hasText: text });

test("an estimated transaction is italic and spoken as estimated, filtered by the address, and pointing it confirms the amount", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Esther", "esther-estimated@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  const courant = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 100000 });
  const op = (description: string, amount: number, date: string, extra: object = {}) => post(page, `${api}/operations`, { accountId: courant.id, description, amount, date, cleared: false, ...extra });
  const electricity = await op("Électricité", -6200, "2026-03-02", { estimated: true });
  await op("Loyer", -90000, "2026-03-01");
  await page.goto(`/w/${workspaceId}/accounts/${courant.id}`);
  await page.waitForLoadState("networkidle");

  // Italic and the estimated colour on the estimated amount only, the word for screen readers, the legend.
  const estimatedAmount = row(page, "Électricité").locator(".jr-amt .amount");
  await expect(estimatedAmount).toHaveAttribute("data-estimated", "");
  await expect(estimatedAmount).toHaveCSS("font-style", "italic");
  await expect(estimatedAmount.locator(".sr-only")).toContainText("estimated");
  await expect(row(page, "Loyer").locator(".jr-amt .amount")).not.toHaveAttribute("data-estimated", "");
  await expect(row(page, "Électricité").getByRole("checkbox")).toHaveAccessibleName(/Cleared: Électricité, estimated/);
  await expect(page.locator('[data-note="estimated-legend"]')).toBeVisible();

  // The projected balance counts it: "≈" before it, a note, and nothing before Balance or Cleared balance.
  await expect(page.locator('[data-balance="projected"] .amount')).toContainText("≈");
  await expect(page.locator('[data-note="approximate-balance"]')).toContainText("estimated amounts");
  await expect(page.locator('[data-balance="balance"] .amount')).not.toContainText("≈");
  await expect(page.locator('[data-balance="cleared"] .amount')).not.toContainText("≈");

  // The filter is a switch kept in the address.
  const chip = page.getByTestId("filter-estimated");
  await expect(chip).toHaveAttribute("aria-pressed", "false");
  await chip.click();
  await expect(page).toHaveURL(/\?est=1$/);
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-op]")).toHaveCount(1);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("filter-estimated")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-op]")).toHaveCount(1);

  // Pointing opens the confirmation; Cancel leaves the transaction as it was.
  await row(page, "Électricité").getByRole("checkbox").click();
  const confirm = page.getByRole("dialog", { name: "Confirm the amount" });
  await expect(confirm).toBeVisible();
  await expect(confirm.locator("#confirm-amount")).toBeFocused();
  await expect(confirm.locator("#confirm-amount")).toHaveValue(/62[.,]00/);
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toBeHidden();
  await expect(row(page, "Électricité").getByRole("checkbox")).not.toBeChecked();

  // Correct the amount, then clear: the new amount is stored, the mark is gone.
  await row(page, "Électricité").getByRole("checkbox").click();
  await confirm.locator("#confirm-amount").press("Backspace");
  await confirm.locator("#confirm-amount").press("Backspace");
  await confirm.locator("#confirm-amount").press("Backspace");
  await confirm.locator("#confirm-amount").press("Backspace");
  await confirm.locator("#confirm-amount").pressSequentially("5890");
  await confirm.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect(page.locator(".toast").filter({ hasText: "Cleared: amount confirmed." })).toBeVisible();
  await expect
    .poll(async () => {
      const stored = await (await page.request.get(`${api}/operations?accountId=${courant.id}`)).json();
      const found = stored.operations.find((o: { id: string }) => o.id === electricity.id);
      return [found.amount, found.cleared, found.estimated];
    })
    .toEqual([-5890, true, false]);

  // Nothing estimated is left: the filtered list is empty with its own message, and the "≈" is gone.
  await expect(page.locator('[data-empty="filtered"]')).toContainText("No estimated transactions");
  await expect(page.locator('[data-balance="projected"] .amount')).not.toContainText("≈");
  await expect(page.locator('[data-note="approximate-balance"]')).toHaveCount(0);
  await context.close();
});

test("the dialog records an estimated transaction and an estimated transfer, and ticking Cleared on one asks to check the amount", async ({ browser }) => {
  test.setTimeout(120_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Elias", "elias-estimated@example.com");
  const api = `/api/workspaces/${workspaceId}`;
  const courant = await post(page, `${api}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 });
  const livret = await post(page, `${api}/accounts`, { name: "Livret", currency: "EUR", openingBalance: 0 });
  await page.goto(`/w/${workspaceId}/accounts/${courant.id}`);
  await page.waitForLoadState("networkidle");

  // A transaction with the box ticked.
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.locator("#operation-amount").pressSequentially("4500");
  await dialog.getByLabel("Description").fill("Courses");
  await expect(dialog.getByRole("checkbox", { name: "Estimated" })).not.toBeChecked();
  await dialog.getByRole("checkbox", { name: "Estimated" }).check();
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, "Courses").locator(".jr-amt .amount")).toHaveAttribute("data-estimated", "");

  // Editing: ticking Cleared on an estimated transaction shows the note and puts the focus on the amount.
  await row(page, "Courses").getByRole("button", { name: "Courses" }).click();
  const edit = page.getByRole("dialog", { name: "Edit transaction" });
  await expect(edit.getByRole("checkbox", { name: "Estimated" })).toBeChecked();
  await edit.getByRole("checkbox", { name: "Cleared" }).check();
  await expect(edit.getByTestId("estimated-point-note")).toContainText("Estimated amount");
  await expect(edit.locator("#operation-amount")).toBeFocused();
  // The note opens the body, above the boxes.
  const noteY = (await edit.getByTestId("estimated-point-note").boundingBox())!.y;
  expect(noteY).toBeLessThan((await edit.locator("#operation-amount").boundingBox())!.y);
  // On a 390 px screen the footer keeps Delete, Cancel and Save on one line, and the two boxes line up.
  await page.setViewportSize({ width: 390, height: 844 });
  const foot = await Promise.all(["Delete", "Cancel", "Save"].map(async (name) => (await edit.getByRole("button", { name, exact: true }).boundingBox())!));
  expect(new Set(foot.map((b) => Math.round(b.y))).size).toBe(1);
  expect(foot[2].x + foot[2].width).toBeLessThanOrEqual(390);
  const boxes = await Promise.all(["Cleared", "Estimated"].map(async (name) => (await edit.getByRole("checkbox", { name }).boundingBox())!));
  expect(Math.round(boxes[0].x)).toBe(Math.round(boxes[1].x));
  await page.setViewportSize({ width: 1280, height: 720 });
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(edit).toBeHidden();
  await expect
    .poll(async () => {
      const stored = (await (await page.request.get(`${api}/operations?accountId=${courant.id}`)).json()).operations;
      return [stored[0].cleared, stored[0].estimated];
    })
    .toEqual([true, false]);

  // A transfer is estimated as a whole: both sides.
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  const transfer = page.getByRole("dialog");
  await transfer.getByText("Transfer", { exact: true }).click();
  await transfer.locator("#operation-amount").pressSequentially("20000");
  await transfer.getByRole("combobox", { name: "To account" }).click();
  await transfer.getByRole("option", { name: /Livret/ }).click();
  await transfer.getByRole("checkbox", { name: "Estimated" }).check();
  await transfer.getByRole("button", { name: "Add", exact: true }).click();
  await expect(transfer).toBeHidden();
  const sides = async () => {
    const side = async (id: string) => ((await (await page.request.get(`${api}/operations?accountId=${id}&type=transfer`)).json()).operations as { estimated: boolean; cleared: boolean }[]).map((o) => [o.cleared, o.estimated]);
    return [...(await side(courant.id)), ...(await side(livret.id))];
  };
  await expect.poll(sides).toEqual([[false, true], [false, true]]);
  // Pointing the transfer asks for its amount, without a sign, and confirms both sides.
  await page.getByTestId("filter-estimated").click();
  await row(page, "Transfer").getByRole("checkbox").click();
  const confirm = page.getByRole("dialog", { name: "Confirm the amount" });
  await expect(confirm.getByRole("button", { name: "Negative amount" })).toHaveCount(0);
  await confirm.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(confirm).toBeHidden();
  await expect.poll(sides).toEqual([[true, false], [true, false]]);
  await context.close();
});
