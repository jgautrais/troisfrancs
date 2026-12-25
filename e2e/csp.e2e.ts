import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { addTransaction } from "./navigation";
import { pick } from "./select-menu";

// The Content-Security-Policy on the real build: the pages, charts and dialogs run without a single violation. Runs
// after auth.e2e.ts (files run in name order), on `web-open` (sign-up open, identity provider set up).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const password = "a long enough password";

/** Every refusal of the policy, as the page reports it and as the browser logs it. */
async function watchPolicy(context: BrowserContext) {
  const violations: string[] = [];
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => console.error(`Content Security Policy violation: ${event.violatedDirective} ${event.blockedURI}`));
  });
  context.on("console", (message) => {
    if (/Content.Security.Policy/i.test(message.text())) violations.push(`${message.page()?.url()}: ${message.text()}`);
  });
  return violations;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
}

test("the pages, the charts and the dialogs break no rule of the policy", async ({ browser }) => {
  test.setTimeout(180_000 * slow);
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": "192.0.2.100" } });
  const violations = await watchPolicy(context);
  const page = await context.newPage();
  const signUpPage = await page.goto("/signup");
  expect(signUpPage!.headers()["content-security-policy"]).toContain("script-src 'self';");
  await page.getByLabel("Display name").fill("Policy");
  await page.getByLabel("Email").fill(`policy-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await settled(page);
  const home = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Create an account" }).click();
  await expect(page.getByRole("dialog", { name: "New account" })).toBeVisible();
  await page.keyboard.press("Escape");
  const api = `/api/workspaces/${home.split("/").pop()}`;
  const post = async (path: string, data: object) => {
    const res = await page.request.post(`${api}/${path}`, { data, headers: { origin: base } });
    expect(res.status(), path).toBeLessThan(300);
    return (await res.json()).id as string;
  };
  const account = await post("accounts", { name: "Checking", color: "blue", currency: "EUR", openingBalance: 123456 });
  const category = await post("categories", { name: "Health", swatch: "blue" });
  await post("operations", { accountId: account, amount: 300_000, date: today(), description: "Salary", cleared: false });
  await post("operations", { accountId: account, amount: -2000, date: today(), description: "Doctor", categoryId: category, cleared: false });
  await post("budgets", { categoryId: category, currency: "EUR", period: "month", amount: 10000, today: today() });

  // Dashboard: balance charts, budgets, summary and its two charts.
  await page.goto(home);
  await settled(page);
  const summary = page.locator('[data-section="summary"]');
  await expect(page.locator('[data-section="dashboard-balance"] [data-currency]')).toBeVisible();
  await expect(page.locator('[data-section="budgets"] li.bitem')).toBeVisible();
  await page.locator('[data-section="budgets"] li.bitem button').first().click();
  await summary.getByRole("tab", { name: "Flow" }).click();
  await expect(summary.locator("[data-summary-flow] [data-node]").first()).toBeVisible();
  await summary.getByRole("tab", { name: "Balance" }).click();
  await pick(summary.getByLabel("Period"), String(new Date().getFullYear()));
  await settled(page);

  // The other pages.
  for (const path of [`${home}/accounts/${account}`, `${home}/accounts`, `${home}/categories`, `${home}/payees`, `${home}/recurrences`, `${home}/budgets`, `${home}/operations`, "/settings", "/settings/preferences", "/settings/workspaces", "/settings/security", "/settings/about"]) {
    await page.goto(path);
    await settled(page);
    await expect(page.locator("main h1, main h2").first(), path).toBeVisible();
  }

  // Dialogs: a new transaction, with its lists and its calendar; a budget.
  await page.goto(`${home}/operations`);
  await settled(page);
  await addTransaction(page);
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.locator("#operation-amount").pressSequentially("4321");
  await dialog.locator("#operation-date").click();
  await expect(page.locator(".dp-panel")).toBeVisible();
  await page.keyboard.press("Escape");
  await dialog.getByTestId("repeat-switch").evaluate((el: HTMLElement) => el.click());
  await expect(dialog.locator("#recur-end-kind")).toBeVisible();
  await page.goto(`${home}/budgets`);
  await settled(page);
  await page.getByTestId("add-budget").click();
  await expect(page.getByRole("dialog", { name: "New Budget" })).toBeVisible();
  await settled(page);

  expect(violations).toEqual([]);

  // The check is not blind: a script written into the page is refused, and reported.
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.injected = true";
    document.body.append(script);
  });
  await expect.poll(() => violations.join()).toContain("script-src");
  expect(await page.evaluate(() => (window as unknown as { injected?: boolean }).injected)).toBeUndefined();
  await context.close();
});

test("signing in through the identity provider breaks no rule of the policy", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const context = await browser.newContext({ locale: "en" });
  const violations = await watchPolicy(context);
  const page = await context.newPage();
  await page.goto(`${base}/settings/about`);
  await page.getByRole("button", { name: "Sign in with Dex" }).click();
  await page.locator('input[name="login"]').fill("grace@example.com");
  await page.locator('input[name="password"]').fill("password");
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(`${base}/settings/about`);
  await settled(page);
  expect(violations).toEqual([]);
  await context.close();
});
