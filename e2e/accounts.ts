import { expect, type Page } from "@playwright/test";

// Account creation shared by the end-to-end files. The first account of a workspace is created from the empty home
// page, in the creation dialog; the following ones from the accounts page (name in the list, the rest in the detail).

/** The id of the workspace the page is in. */
export const workspaceIdOf = (page: Page) => /\/w\/([^/?#]+)/.exec(new URL(page.url()).pathname)![1];

/** Picks a currency in the search field of a currency list (a dialog or the detail of an account). */
export async function chooseCurrency(scope: { getByRole: Page["getByRole"] }, code: string) {
  await scope.getByRole("combobox", { name: "Currency" }).fill(code);
  await scope.getByRole("combobox", { name: "Currency" }).press("Enter");
  await expect(scope.getByRole("option", { name: new RegExp(code) }).first()).toHaveAttribute("aria-selected", "true");
}

export interface AccountOptions {
  currency?: string;
  /** Digits entered in the opening balance field ("100000" reads 1,000.00, the default); "" keeps 0. */
  digits?: string;
  negative?: boolean;
}

/** Creates an account and ends on the home page, which shows it. */
export async function addAccount(page: Page, name: string, opts: AccountOptions = {}) {
  const digits = opts.digits ?? "100000";
  const workspaceId = workspaceIdOf(page);
  const first = page.getByRole("button", { name: "Create an account" });
  if (await first.isVisible()) {
    await first.click();
    const dialog = page.getByRole("dialog", { name: "New account" });
    await dialog.getByLabel("Name").fill(name);
    if (opts.currency) await chooseCurrency(dialog, opts.currency);
    const balance = dialog.getByLabel("Opening balance");
    if (digits) await balance.pressSequentially(digits);
    if (opts.negative) await balance.press("-");
    await dialog.getByRole("button", { name: "Create the account" }).click();
    await expect(dialog).toBeHidden();
  } else {
    await page.goto(`/w/${workspaceId}/accounts`);
    await page.getByLabel("New account", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const row = page.locator(`ul[aria-label="Accounts"] [data-account="${name}"]`);
    await expect(row).toBeVisible();
    await row.click();
    const detail = page.locator(".detail-pane");
    if (opts.currency) {
      await chooseCurrency(detail, opts.currency);
      await expect(page.locator(".toast")).toContainText("Currency changed.");
    }
    if (digits) {
      const balance = detail.getByLabel("Opening balance");
      await balance.pressSequentially(digits);
      if (opts.negative) await balance.press("-");
      await detail.getByRole("button", { name: "Save" }).last().click();
      await expect(page.locator(".toast")).toContainText("Opening balance saved.");
    }
    await page.goto(`/w/${workspaceId}`);
    await page.waitForLoadState("networkidle");
  }
  await expect(page.locator(`[data-account="${name}"]`)).toBeVisible();
}
