import { expect, test, type Page } from "@playwright/test";

// Settings in sections, on a phone and on a computer. Runs after auth.e2e.ts: on `web-open`, sign-up is open and
// grace@example.com was created by the identity provider, so she has no password.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const longName = "Associationdesamisdumarchedequartierbis";
const longEmail = "a-very-long-address-that-does-not-fit-a-phone-screen@a-long-domain-name.example.com";

const fits = async (page: Page, where: string) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${where}: sideways scroll`).toBeLessThanOrEqual(0);

test("on a phone, the list leads to one section at a time and back", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.240" } });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Sam Settings");
  await page.getByLabel("Email").fill(longEmail);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");

  const list = page.getByRole("navigation", { name: "Settings" });
  const back = page.getByRole("main").getByRole("link", { name: "Settings", exact: true });
  await page.goto("/settings");
  await expect(list.getByRole("link")).toHaveText(["Preferences", "Workspaces", "Security", "About"]);
  await expect(list.locator("[aria-current]")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
  await fits(page, "list");

  for (const [title, path] of [["Preferences", "preferences"], ["Workspaces", "workspaces"], ["Security", "security"], ["About", "about"]]) {
    await list.getByRole("link", { name: title }).click();
    await expect(page).toHaveURL(new RegExp(`/settings/${path}$`));
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
    await expect(list).toBeHidden();
    await fits(page, path);
    await page.reload();
    await expect(page.getByRole("heading", { name: title, level: 2 })).toBeVisible();
    // The list is hidden here, its mark stays on the entry (the workspace menu has a link to the same address).
    await expect(page.locator('.settings-list a[aria-current="page"]')).toHaveAttribute("href", `/settings/${path}`);
    if (path === "workspaces") {
      await page.getByRole("button", { name: /^Edit / }).click();
      await page.getByLabel("Name").first().fill(longName);
      await page.getByRole("button", { name: "Rename" }).click();
      await expect(page.locator(`[data-workspace="${longName}"]`)).toBeVisible();
      await fits(page, "renaming a long name");
      await expect(page.getByRole("link", { name: longName })).toBeVisible();
    }
    expect((await back.boundingBox())!.height, "back link: tap target").toBeGreaterThanOrEqual(44);
    await back.click();
    await expect(page).toHaveURL(/\/settings$/);
  }

  // On a computer the same address shows the preferences beside the list.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("heading", { name: "Preferences", level: 2 })).toBeVisible();
  await expect(list.getByRole("link", { name: "Preferences" })).toHaveAttribute("aria-current", "page");
  await expect(back).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/0[1-3]/);

  // The user menu has two entries; the workspace menu leads to the section.
  const menus = page.locator("header nav details");
  await menus.nth(1).locator("summary").click();
  await expect(menus.nth(1).locator("a, button")).toHaveText(["Settings", "Sign out"]);
  await menus.nth(0).locator("summary").click();
  await menus.nth(0).getByRole("link", { name: "Workspaces" }).click();
  await expect(page).toHaveURL(/\/settings\/workspaces$/);
  await menus.nth(0).locator("summary").click();
  await expect(menus.nth(0).getByRole("link", { name: "Workspaces" })).toHaveAttribute("aria-current", "page");
  await context.close();
});

test("a user of the identity provider is told there is no password to change", async ({ browser }) => {
  test.setTimeout(60_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en" });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign in with Dex" }).click();
  await page.locator("input[name='login']").fill("grace@example.com");
  await page.locator("input[name='password']").fill("password");
  await page.locator("button[type='submit']").click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.goto("/settings/security");
  await expect(page.getByText("Signed in as grace@example.com")).toBeVisible();
  await expect(page.getByText("You sign in with single sign-on")).toBeVisible();
  await expect(page.locator("main input")).toHaveCount(0);
  await context.close();
});
