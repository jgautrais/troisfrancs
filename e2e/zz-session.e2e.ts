import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { addTransaction } from "./navigation";
import { pick } from "./select-menu";

// The end of a session seen from the browser. Runs after auth.e2e.ts, on `web-open` (sign-up open, provider set up) and
// `web-oidc`; every test has its own user. The browser's clock is driven by the test; a session is ended on the server
// side by taking its cookie away, which the page learns the same way (401).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const password = "a long enough password";
const amount = "1,234.56";

let next = 10;

/** A new user on their home page, which shows the balance of one account. */
async function start(browser: Browser) {
  const n = next++;
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": `203.0.113.${n}` } });
  await context.clock.install();
  const page = await context.newPage();
  const email = `session-${n}-${Date.now()}@example.com`;
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(`Session ${n}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  const home = new URL(page.url()).pathname;
  const created = await page.request.post(`/api/workspaces/${home.split("/").pop()}/accounts`, {
    headers: { origin: base },
    data: { name: "Checking", color: "blue", currency: "EUR", openingBalance: 123456 },
  });
  expect(created.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("main")).toContainText(amount);
  await page.waitForLoadState("networkidle");
  return { context, page, email, home };
}

async function signIn(page: Page, email: string) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

const signInAddress = (back: string) => `${base}/login?next=${encodeURIComponent(back)}`;
const documentText = (page: Page) => page.evaluate(() => document.body.textContent ?? "");

/** Holds the calls to an address until `release`: what the page shows meanwhile can be looked at. */
async function hold(context: BrowserContext, path: string) {
  const held: Route[] = [];
  await context.route(`**${path}`, (route) => void held.push(route));
  return {
    held,
    async release() {
      for (const route of held.splice(0)) await route.continue();
      await context.unroute(`**${path}`);
    },
  };
}

/** The calls to the API made by the pages of a context, from now on. */
function apiCalls(context: BrowserContext) {
  const calls: string[] = [];
  context.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) calls.push(pathname);
  });
  return calls;
}

test("an open page goes back to sign-in by itself, with no amount left, and signing in returns to it", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, email, home } = await start(browser);
  const back = `${home}?from=test`;
  await page.goto(back);
  await expect(page.locator("main")).toContainText(amount);
  await page.waitForLoadState("networkidle");

  await context.clearCookies();
  const asked = await hold(context, "/api/me/session");
  await context.clock.fastForward("09:00:00");
  await expect.poll(() => asked.held.length).toBe(1);
  // Hidden before the server has answered.
  expect(await documentText(page)).not.toContain(amount);
  await asked.release();
  await expect(page).toHaveURL(signInAddress(back));
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect(await documentText(page)).not.toContain(amount);

  await signIn(page, email);
  await expect(page).toHaveURL(`${base}${back}`);
  await expect(page.locator("main")).toContainText(amount);
  await context.close();
});

test("a session still alive at the local deadline shows the page again, with the form being typed", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page } = await start(browser);
  await addTransaction(page);
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.getByLabel("Description").fill("Half typed");
  await dialog.locator("#operation-amount").pressSequentially("4321");
  await page.waitForLoadState("networkidle");

  const asked = await hold(context, "/api/me/session");
  await context.clock.fastForward("09:00:00");
  await expect.poll(() => asked.held.length).toBe(1);
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(await documentText(page)).not.toContain(amount);

  await asked.release();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Description")).toHaveValue("Half typed");
  await expect(dialog.locator("#operation-amount")).toHaveValue("43.21");
  // Modal again, not merely shown.
  expect(await page.evaluate(() => document.querySelectorAll("dialog:modal").length)).toBe(1);
  await expect(page).not.toHaveURL(/\/login/);
  await context.close();
});

test("a call refused while the page is open leads to sign-in, and keeps the page to come back to", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, email } = await start(browser);
  await page.goto("/settings/preferences");
  await expect(page.getByTestId("pref-transfersInNet")).toBeVisible();
  await page.waitForLoadState("networkidle");

  await context.clearCookies();
  await page.getByTestId("pref-transfersInNet").click();
  await expect(page).toHaveURL(signInAddress("/settings/preferences"));
  await signIn(page, email);
  await expect(page).toHaveURL(`${base}/settings/preferences`);
  await context.close();
});

test("a return address outside the app leads to the home page", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, email, home } = await start(browser);
  for (const hostile of ["https://evil.example/", "//evil.example/", "/\\evil.example"]) {
    await context.clearCookies();
    await page.goto(`/login?next=${encodeURIComponent(hostile)}`);
    await signIn(page, email);
    await expect(page, hostile).toHaveURL(`${base}${home}`);
    await page.waitForLoadState("networkidle");
  }
  await context.close();
});

test("a shorter limit is saved at once, a longer one asks for the password", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page } = await start(browser);
  await page.goto("/settings/security");
  const idle = page.locator("#session-idle");
  const passwordField = page.locator('input[name="session-password"]');
  const saved = async () => (await (await page.request.get("/api/me/session")).json()).idle;
  await expect(idle).toHaveText("8 hours");

  await pick(idle, "15m");
  await expect(page.locator(".toast")).toContainText("Preference saved");
  await expect(passwordField).toHaveCount(0);
  await expect.poll(saved).toBe("15m");

  await pick(idle, "8h");
  await expect(idle).toHaveText("8 hours");
  await expect(passwordField).toBeFocused();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(idle).toHaveText("15 minutes");
  await expect(passwordField).toHaveCount(0);

  await pick(idle, "1h");
  await passwordField.fill("not the password");
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByRole("alert")).toContainText("incorrect");
  expect(await saved()).toBe("15m");
  await passwordField.fill(password);
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(passwordField).toHaveCount(0);
  await expect(idle).toHaveText("1 hour");
  await expect.poll(saved).toBe("1h");
  await page.reload();
  await expect(page.locator("#session-idle")).toHaveText("1 hour");
  await context.close();
});

test("the screen for imposed limits, an ended session on saving, and a sign-in to make again", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, email } = await start(browser);

  // Imposed limits (the server's answer is rewritten: this stack imposes none).
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, session: { ...body.session, fixed: true } } });
  });
  await page.goto("/settings/security");
  await expect(page.getByRole("group", { name: "Session", exact: true }).getByRole("definition")).toHaveText(["8 hours", "7 days"]);
  await expect(page.locator("#session-idle, #session-max")).toHaveCount(0);
  await page.unroute("**/api/me");

  // A User without password, signed in too long ago.
  await page.route("**/api/me/session-limits", (route) => route.fulfill({ status: 403, json: { error: "recent_sign_in_required" } }));
  await page.reload();
  await pick(page.locator("#session-max"), "1d");
  await page.getByRole("button", { name: "Sign in again" }).click();
  await expect(page).toHaveURL(signInAddress("/settings/security"));
  await page.unroute("**/api/me/session-limits");
  await signIn(page, email);
  await expect(page).toHaveURL(`${base}/settings/security`);
  await page.waitForLoadState("networkidle");

  // A shorter limit that ends the session on the spot.
  await page.route("**/api/me/session-limits", async (route) => {
    await context.clearCookies();
    await route.fulfill({ json: { idle: "8h", max: "1d", fixed: false, confirm: "password", idleLeftMs: 0, maxLeftMs: 0 } });
  });
  await pick(page.locator("#session-max"), "1d");
  await expect(page).toHaveURL(signInAddress("/settings/security"));
  await context.close();
});

test("activity in one tab keeps the other one signed in", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, home } = await start(browser);
  const other = await context.newPage();
  await other.goto(home);
  await expect(other.locator("main")).toContainText(amount);
  await other.waitForLoadState("networkidle");
  const calls = apiCalls(context);

  await context.clock.fastForward("07:00:00");
  const signalled = page.waitForResponse("**/api/me/activity");
  await page.locator("main h1").click();
  await signalled;
  // Past the other tab's own deadline, not past the one the first tab moved.
  await context.clock.fastForward("02:00:00");
  await expect(other.locator("main")).toContainText(amount);
  await expect(page.locator("main")).toContainText(amount);
  expect(calls).not.toContain("/api/me/session");
  await context.close();
});

test("typing in a form, without any other call to the server, keeps the session alive", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page } = await start(browser);
  await addTransaction(page);
  const field = page.locator("#operation-amount");
  await field.pressSequentially("1");
  await page.waitForLoadState("networkidle");
  const calls = apiCalls(context);

  await context.clock.fastForward("07:00:00");
  const signalled = page.waitForResponse("**/api/me/activity");
  await field.pressSequentially("234");
  expect((await signalled).status()).toBe(200);
  // One signal for all these keys, the next one a minute later at the earliest.
  expect(calls).toEqual(["/api/me/activity"]);
  await context.clock.fastForward("00:05");
  await field.pressSequentially("5");
  expect(calls).toHaveLength(1);
  await context.clock.fastForward("01:30");
  await expect.poll(() => calls.length).toBe(2);
  await context.clock.fastForward("02:00:00");
  await expect(field).toHaveValue("123.45");
  expect(calls.filter((path) => path !== "/api/me/activity")).toEqual([]);
  await context.close();
});

test("open sessions are listed, and the one signed out elsewhere lands on sign-in", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, email } = await start(browser);
  // The same user on a phone, at an IPv6 address: the longest thing a row shows.
  const phone = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width: 390, height: 844 },
    extraHTTPHeaders: { "x-forwarded-for": "2001:db8:abcd:ef12:3456:789a:bcde:f012" },
  });
  const other = await phone.newPage();
  await other.goto("/login");
  await signIn(other, email);
  await expect(other).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await other.goto("/settings/security");
  const onPhone = other.getByRole("group", { name: "Open sessions" });
  await expect(onPhone.getByRole("listitem")).toHaveCount(2);
  await expect(onPhone.getByRole("listitem").first()).toContainText("This session");
  await expect(onPhone.getByRole("listitem").first()).toContainText("2001:0db8:abcd:ef12:0000:0000:0000:0000");
  expect(await other.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), "sideways scroll").toBeLessThanOrEqual(0);
  await other.waitForLoadState("networkidle");

  await page.goto("/settings/security");
  const panel = page.getByRole("group", { name: "Open sessions" });
  const rows = panel.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Chrome on Linux");
  await expect(rows.first()).toContainText("This session");
  await expect(rows.first().getByRole("button")).toHaveCount(0);
  await expect(rows.nth(1)).not.toContainText("This session");
  const everywhere = panel.getByRole("button", { name: "Sign out all other sessions" });
  await expect(everywhere).toBeVisible();

  // A third place, signed out on its own while the list still shows it.
  const third = await browser.newContext({ baseURL: base, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.250", origin: base } });
  expect((await third.request.post("/api/auth/sign-in/email", { data: { email, password } })).ok()).toBe(true);
  await page.reload();
  await expect(rows).toHaveCount(3);
  await page.waitForLoadState("networkidle");
  expect((await third.request.post("/api/auth/sign-out", { data: {} })).ok()).toBe(true);
  const gone = page.waitForResponse((response) => response.request().method() === "DELETE");
  await panel.getByRole("button", { name: /203\.0\.113\.250/ }).click();
  expect((await gone).status()).toBe(404);
  await expect(rows).toHaveCount(2);
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await third.close();

  await panel.getByRole("button", { name: /^Sign out Chrome on Linux, 2001:0db8/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(everywhere).toHaveCount(0);
  await expect(panel.getByRole("heading", { name: "Open sessions" })).toBeFocused();

  // Its next request.
  await other.getByRole("link", { name: "Home", exact: true }).click();
  await expect(other).toHaveURL(/\/login/);
  await expect(other.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await phone.close();
  await context.close();
});

test("the identity provider returns to the page left, and keeps it when it refuses", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const signInOnProvider = async (page: Page, email: string) => {
    await page.getByRole("button", { name: "Sign in with Dex" }).click();
    await page.locator('input[name="login"]').fill(email);
    await page.locator('input[name="password"]').fill("password");
    await page.locator('button[type="submit"]').click();
  };

  const open = await (await browser.newContext({ locale: "en" })).newPage();
  await open.goto(`${base}/settings/about?from=test`);
  await expect(open).toHaveURL(signInAddress("/settings/about?from=test"));
  await signInOnProvider(open, "grace@example.com");
  await expect(open).toHaveURL(`${base}/settings/about?from=test`);
  await open.context().close();

  // Sign-up is closed there: the stranger comes back to sign-in, the page asked for still known.
  const closed = "http://web-oidc:3000";
  // In a browser of its own: the first page, still loading, would go to its own sign-in once its cookies are gone.
  const context = await browser.newContext({ locale: "en" });
  const page = await context.newPage();
  await page.goto(`${closed}/settings/about`);
  await signInOnProvider(page, "grace@example.com");
  await expect(page).toHaveURL(`${closed}/login?next=${encodeURIComponent("/settings/about")}&error=signup_disabled`);
  await expect(page.getByRole("alert")).toContainText("sign-up is closed");
  await signInOnProvider(page, "ada@example.com");
  await expect(page).toHaveURL(`${closed}/settings/about`);
  await context.close();
});
