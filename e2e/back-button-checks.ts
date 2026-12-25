import { expect, test, type Browser, type Page } from "@playwright/test";
import { addTransaction, signOut } from "./navigation";

/**
 * The "back" button of the browser and the amounts, shared by `back-button.e2e.ts` (Chromium),
 * `back-button-firefox.e2e.ts` and `back-button-webkit.e2e.ts` (the browser is chosen per file). Every navigation of
 * the app loads a page, so the history holds several signed-in pages, any of which the browser may have kept whole
 * (its back/forward cache) and put back on screen as it was.
 */
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const password = "a long enough password";
const amount = "1,234.56";

/** What a page held when the browser showed it, recorded before any listener of the app. */
interface Shown {
  path: string;
  persisted: boolean;
  amount: boolean;
}

let engine = "chromium";
let client = 0;

async function start(browser: Browser) {
  const n = client++;
  const context = await browser.newContext({ baseURL: base, locale: "en", extraHTTPHeaders: { "x-forwarded-for": `192.0.2.${n}` } });
  await context.addInitScript((text) => {
    addEventListener("pageshow", (event) => {
      const shown = JSON.parse(sessionStorage.getItem("shown") ?? "[]");
      shown.push({ path: location.pathname, persisted: event.persisted, amount: !!document.body.textContent?.includes(text) });
      sessionStorage.setItem("shown", JSON.stringify(shown));
    });
    // The question "is the session still there" is counted, and held back while the test says so. Done in the page:
    // Playwright no longer sees the requests of a page taken out of the back/forward cache.
    const real = window.fetch;
    window.fetch = async (input, init) => {
      if (input === "/api/me/session") {
        sessionStorage.setItem("asked", String(Number(sessionStorage.getItem("asked")) + 1));
        while (sessionStorage.getItem("hold")) await new Promise((done) => setTimeout(done, 50));
      }
      return real(input, init);
    };
  }, amount);
  const page = await context.newPage();
  // A public page first: the bottom of the history, where going back ends.
  // Waited for by what it shows: Firefox sometimes never reports the network idle on the first page of a context.
  await page.goto("/signup");
  await expect(page.getByRole("button", { name: "Sign up" })).toBeVisible();
  // Signed up without the form, whose page would stay in the history with its call in flight.
  const signedUp = await page.request.post("/api/auth/sign-up/email", {
    headers: { origin: base },
    data: { name: `Back ${n}`, email: `back-${engine}-${n}-${Date.now()}@example.com`, password },
  });
  expect(signedUp.ok()).toBe(true);
  await visit(page, "/");
  const home = new URL(page.url()).pathname;
  expect(home).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
  const created = await page.request.post(`/api/workspaces/${home.split("/").pop()}/accounts`, {
    headers: { origin: base },
    data: { name: "Checking", color: "blue", currency: "EUR", openingBalance: 123456 },
  });
  expect(created.ok()).toBe(true);
  await visit(page, home);
  await expect(page.locator("main")).toContainText(amount);
  return { context, page, home };
}

/** Loads a page and waits for it to be done, so that the browser may keep it when it is left. */
async function visit(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

const documentText = (page: Page) => page.evaluate(() => document.body.textContent ?? "");
const shown = (page: Page): Promise<Shown[]> => page.evaluate(() => JSON.parse(sessionStorage.getItem("shown") ?? "[]"));
const forget = (page: Page) => page.evaluate(() => sessionStorage.removeItem("shown"));

/** "Back" as the User presses it. Playwright's `goBack` waits for a load that a page kept whole never makes. */
const back = (page: Page) => page.evaluate(() => void setTimeout(() => history.back(), 0));

/** What the pages held each time the browser showed them, once there are more than `count` and the last is at `path`. */
async function shownUntil(page: Page, count: number, path: RegExp) {
  let all: Shown[] = [];
  await expect(async () => {
    all = await shown(page);
    expect(all.length).toBeGreaterThan(count);
    expect(all.at(-1)!.path, JSON.stringify(all)).toMatch(path);
  }).toPass({ timeout: 15_000 * slow });
  return all;
}

/** Holds back the question about the session until `release`: what the page shows meanwhile can be looked at. */
async function holdTheQuestion(page: Page) {
  await page.evaluate(() => {
    sessionStorage.removeItem("asked");
    sessionStorage.setItem("hold", "yes");
  });
  return {
    asked: () => page.evaluate(() => Number(sessionStorage.getItem("asked"))),
    release: () => page.evaluate(() => sessionStorage.removeItem("hold")),
  };
}

/** What the browser does, asked of the page itself: the same events as a page kept aside then seen again. */
const putAside = (page: Page) => page.evaluate(() => void dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
const seeAgain = (page: Page) => page.evaluate(() => void dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

async function halfTypedTransaction(page: Page) {
  await addTransaction(page);
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await dialog.getByLabel("Description").fill("Half typed");
  await dialog.locator("#operation-amount").pressSequentially("4321");
  await page.waitForLoadState("networkidle");
  return dialog;
}

/**
 * `keepsPages`: whether this browser, as the tests drive it, has a back/forward cache. Where it has none, only the
 * events it would raise are checked, dispatched by the test.
 */
export function backButtonTests(label: string, tag: string, firstClient: number, keepsPages: boolean) {
  engine = tag;
  client = firstClient;

  test(`${label}: after signing out, going back never shows an amount`, async ({ browser }) => {
    test.setTimeout(120_000 * slow);
    const { context, page, home } = await start(browser);
    const accounts = `${home}/accounts`;
    await visit(page, accounts);
    await expect(page.locator("main")).toContainText(amount);
    await visit(page, "/settings/preferences");
    await signOut(page);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await forget(page);

    const seen: Shown[] = [];
    // The page signed out from, then the two older ones, each sending the User to sign-in again. A browser that
    // replaces the history entry of a page left while loading reaches the bottom of the history sooner.
    for (let press = 0; press < 4; press++) {
      await back(page);
      seen.push(...(await shownUntil(page, 0, /^\/(login|signup)$/)));
      await page.waitForLoadState("networkidle");
      expect(await documentText(page), `press ${press + 1}`).not.toContain(amount);
      if (new URL(page.url()).pathname === "/signup") break;
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
      await forget(page);
    }
    expect(seen.filter((entry) => entry.amount), "amounts on a page put back on screen").toEqual([]);
    if (keepsPages) {
      // The proof that the pages came back whole, and did not load again.
      const whole = seen.filter((entry) => entry.persisted).map((entry) => entry.path);
      expect(whole).toContain(home);
      expect(whole).toContain(accounts);
    }
    test.info().annotations.push({ type: "back-forward cache", description: JSON.stringify(seen) });
    await context.close();
  });

  test(`${label}: going back with the session still there shows the page again, with the form being typed`, async ({ browser }) => {
    test.skip(!keepsPages, "this browser loads the page again when driven by the tests");
    test.setTimeout(90_000 * slow);
    const { context, page, home } = await start(browser);
    const dialog = await halfTypedTransaction(page);
    await visit(page, "/settings/about");
    await forget(page);

    const question = await holdTheQuestion(page);
    await back(page);
    const seen = await shownUntil(page, 0, new RegExp(`^${home}$`));
    expect(seen.at(-1)).toEqual({ path: home, persisted: true, amount: false });
    await expect.poll(question.asked).toBe(1);
    expect(await documentText(page)).not.toContain(amount);
    await question.release();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Description")).toHaveValue("Half typed");
    await expect(dialog.locator("#operation-amount")).toHaveValue("43.21");
    await expect(page.locator("main")).toContainText(amount);
    await context.close();
  });

  test(`${label}: a page put aside is hidden at once, and asks before showing again`, async ({ browser }) => {
    test.setTimeout(90_000 * slow);
    const { context, page } = await start(browser);
    const dialog = await halfTypedTransaction(page);

    const question = await holdTheQuestion(page);
    await putAside(page);
    expect(await documentText(page)).not.toContain(amount);
    await expect(page.locator("dialog")).toHaveCount(0);
    await seeAgain(page);
    await expect.poll(question.asked).toBe(1);
    expect(await documentText(page)).not.toContain(amount);
    await question.release();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Description")).toHaveValue("Half typed");
    expect(await page.evaluate(() => document.querySelectorAll("dialog:modal").length)).toBe(1);

    // Signed out meanwhile.
    await context.clearCookies();
    await putAside(page);
    await seeAgain(page);
    await expect(page).toHaveURL(/\/login\?next=/);
    expect(await documentText(page)).not.toContain(amount);
    await context.close();
  });
}
