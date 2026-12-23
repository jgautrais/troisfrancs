import { expect, test, type Browser } from "@playwright/test";

// The two header menus (workspace switcher and user menu) close on a press outside, on Escape and when the focus
// leaves them, and opening one closes the other. Runs after auth.e2e.ts (sign-up is open on `web-open`).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;

for (const [label, viewport, touch, address] of [
  ["1099 px", { width: 1099, height: 800 }, false, "198.51.100.210"],
  ["390 px", { width: 390, height: 844 }, true, "198.51.100.211"],
] as const) {
  test(`header menus: dismiss and mutual exclusion, ${label}`, async ({ browser }: { browser: Browser }) => {
    test.setTimeout(60_000 * slow);
    const context = await browser.newContext({ baseURL: base, locale: "en", viewport, hasTouch: touch, extraHTTPHeaders: { "x-forwarded-for": address } });
    const page = await context.newPage();
    await page.goto("/signup");
    await page.getByLabel("Display name").fill(`Menu ${label}`);
    await page.getByLabel("Email").fill(`menus-${touch ? "phone" : "desktop"}@example.com`);
    await page.getByLabel("Password").fill("a long enough password");
    await page.getByRole("button", { name: "Sign up" }).click();
    await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
    await page.waitForLoadState("networkidle");

    const user = page.locator("header nav details").nth(1);
    const switcher = page.locator("header nav details").nth(0);
    const outside = async () => {
      // A point of the page body, away from the header.
      if (touch) await page.touchscreen.tap(20, 700);
      else await page.mouse.click(20, 700);
    };

    // Press outside closes the user menu.
    await user.locator("summary").click();
    await expect(user).toHaveJSProperty("open", true);
    await outside();
    await expect(user).toHaveJSProperty("open", false);

    // Escape closes it and puts the focus back on the name.
    await user.locator("summary").click();
    await expect(user.getByRole("link", { name: "Settings" })).toBeVisible();
    await user.getByRole("link", { name: "Settings" }).focus();
    await page.keyboard.press("Escape");
    await expect(user).toHaveJSProperty("open", false);
    await expect(user.locator("summary")).toBeFocused();

    // Tabbing out closes it.
    await user.locator("summary").click();
    await user.getByRole("button", { name: "Sign out" }).focus();
    await page.keyboard.press("Tab");
    await expect(user).toHaveJSProperty("open", false);

    // The workspace switcher keeps its behaviour: outside press, Escape.
    await switcher.locator("summary").click();
    await expect(switcher).toHaveJSProperty("open", true);
    // The button takes the room left in the navigation, and its panel is exactly as wide as the button; each entry has its drawn mark.
    const boxes = await page.evaluate(() => {
      const details = document.querySelectorAll("header nav details");
      const button = details[0].querySelector("summary")!.getBoundingClientRect();
      const panel = details[0].querySelector("summary + div")!.getBoundingClientRect();
      return { buttonLeft: button.left, buttonRight: button.right, panelLeft: panel.left, panelRight: panel.right, userLeft: details[1].getBoundingClientRect().left };
    });
    expect(Math.abs(boxes.panelLeft - boxes.buttonLeft), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
    expect(Math.abs(boxes.panelRight - boxes.buttonRight), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
    expect(Math.abs(boxes.userLeft - boxes.buttonRight), JSON.stringify(boxes)).toBeLessThanOrEqual(1);
    await expect(switcher.locator("a.menu-link svg.menu-icon[aria-hidden='true']")).toHaveCount(7);
    // "Accounts" comes first in the Manage group, before Transactions.
    await expect(switcher.locator("a.menu-link").first()).toContainText("Accounts");
    await expect(switcher.locator("a.menu-link", { hasText: "→" })).toHaveCount(0);
    await outside();
    await expect(switcher).toHaveJSProperty("open", false);
    await switcher.locator("summary").click();
    await switcher.locator("a[data-item]").first().focus();
    await page.keyboard.press("Escape");
    await expect(switcher).toHaveJSProperty("open", false);
    await expect(switcher.locator("summary")).toBeFocused();

    // Opening one closes the other.
    // (On a phone the open user panel covers the switcher's name, so this direction toggles it without a pointer.)
    await user.locator("summary").click();
    await switcher.locator("summary").evaluate((el) => (el as HTMLElement).click());
    await expect(switcher).toHaveJSProperty("open", true);
    await expect(user).toHaveJSProperty("open", false);
    await user.locator("summary").click();
    await expect(user).toHaveJSProperty("open", true);
    await expect(switcher).toHaveJSProperty("open", false);

    // Two menus opened within one task: the one opened last stays open, whatever the order.
    for (const [first, second] of [[0, 1], [1, 0]]) {
      await page.evaluate(() => document.querySelectorAll("header nav details").forEach((el) => ((el as HTMLDetailsElement).open = false)));
      await expect(user).toHaveJSProperty("open", false);
      await expect(switcher).toHaveJSProperty("open", false);
      await page.evaluate(([i, j]) => {
        const menus = document.querySelectorAll("header nav details");
        (menus[i].querySelector("summary") as HTMLElement).click();
        (menus[j].querySelector("summary") as HTMLElement).click();
      }, [first, second]);
      await expect(page.locator("header nav details").nth(second)).toHaveJSProperty("open", true);
      await expect(page.locator("header nav details").nth(first)).toHaveJSProperty("open", false);
    }
    await context.close();
  });
}
