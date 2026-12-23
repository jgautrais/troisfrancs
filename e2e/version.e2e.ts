import { expect, test, type Browser, type Page } from "@playwright/test";

// The version in the footer and in the About section of Settings. Runs after auth.e2e.ts (sign-up is open on `web-open`).
// The browser's answers are faked: the image under test is not a release and never asks GitHub.
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const releases = "https://github.com/jgautrais/troisfrancs/releases";

async function fakeVersions(page: Page) {
  await page.route("**/api/config", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), version: "0.9.2", releaseUrl: `${releases}/tag/v0.9.2` } });
  });
  await page.route("**/api/me/newer-release", (route) => route.fulfill({ json: { release: { version: "0.9.3", url: `${releases}/tag/v0.9.3` } } }));
}

test("a signed-in user sees the newer release, a visitor does not", async ({ browser }: { browser: Browser }) => {
  test.setTimeout(60_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 390, height: 844 }, extraHTTPHeaders: { "x-forwarded-for": "198.51.100.210" } });
  const page = await context.newPage();
  await fakeVersions(page);

  const footer = page.locator("footer");
  const expectLink = async (scope: ReturnType<Page["locator"]>, name: string, href: string) => {
    const link = scope.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", href);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect((await link.boundingBox())!.height, `${name}: tap target`).toBeGreaterThanOrEqual(44);
  };
  const expectFits = async (where: string) =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${where}: sideways scroll`).toBeLessThanOrEqual(0);

  await page.goto("/login");
  await expectLink(footer, "v0.9.2", `${releases}/tag/v0.9.2`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("v0.9.3")).toHaveCount(0);

  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Vera Version");
  await page.getByLabel("Email").fill("vera@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });

  await expectLink(footer, "v0.9.2", `${releases}/tag/v0.9.2`);
  await expectLink(footer, "v0.9.3 available", `${releases}/tag/v0.9.3`);
  await expectFits("home");

  await page.goto("/settings/about");
  const section = page.getByRole("region", { name: "About" });
  await expectLink(section, "v0.9.2", `${releases}/tag/v0.9.2`);
  await expectLink(section, "v0.9.3 available", `${releases}/tag/v0.9.3`);
  await expectLink(footer, "v0.9.3 available", `${releases}/tag/v0.9.3`);
  await expectFits("settings");
  await context.close();
});
