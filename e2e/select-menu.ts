import type { Locator } from "@playwright/test";

/**
 * Chooses a row of a `SelectMenu` (the replacement of `selectOption`): opens the list from its button, then clicks the row
 * with this `value` (or the row at `index`).
 */
export async function pick(button: Locator, choice: string | { index: number }) {
  const id = await button.getAttribute("id");
  await button.click();
  const rows = button.page().locator(`#${id}-list [role="option"]`);
  await (typeof choice === "string" ? button.page().locator(`#${id}-list [role="option"][data-value=${JSON.stringify(choice)}]`) : rows.nth(choice.index)).click();
}
