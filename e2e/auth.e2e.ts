import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const admin = { name: "Ada Lovelace", email: "ada@example.com", password: "correct horse battery" };

function setupToken(logFile = "/logs/app.log") {
  const match = readFileSync(logFile, "utf8").match(/Open \S+\/setup and enter: (\S+)/);
  if (!match) throw new Error(`No setup token in ${logFile}`);
  return match[1];
}

test("setup, sign in, home, sign out", async ({ page }) => {
  // An empty instance sends every page to the setup form.
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);
  await expect(page.getByRole("heading", { name: "Create the administrator account" })).toBeVisible();

  // A wrong code is refused, the code from the logs is accepted.
  await page.getByLabel("Display name").fill(admin.name);
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password").fill(admin.password);
  await page.getByLabel("Setup code").fill("WRONGCODE123");
  await page.getByRole("button", { name: "Create the account" }).click();
  await expect(page.getByRole("alert")).toContainText("not valid");

  await page.getByLabel("Setup code").fill(setupToken());
  await page.getByRole("button", { name: "Create the account" }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Sign in and land on the home page.
  await page.getByLabel("Email").fill(admin.email);
  await page.getByLabel("Password").fill(admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  await expect(page.getByRole("heading", { name: `Hello ${admin.name}` })).toBeVisible();

  // Sign out: back to the sign-in page, and the home page is protected again.
  await page.getByText(admin.name, { exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);

  // The setup page is closed now that an account exists.
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/login$/);

  // By default sign-up is closed: no link, the page goes back to sign-in, the API refuses.
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);
  await page.goto("/signup");
  await expect(page).toHaveURL(/\/login$/);
  const res = await page.request.post("/api/auth/sign-up/email", {
    data: { name: "Eve", email: "eve@example.com", password: "another long password" },
  });
  expect(res.status()).toBe(403);
});

async function createAdmin(page: Page, base: string, logFile: string) {
  const res = await page.request.post(`${base}/api/setup`, {
    data: { ...admin, token: setupToken(logFile) },
    headers: { origin: base },
  });
  expect(res.ok()).toBe(true);
}

test("with sign-up open, a new user creates an account and signs in", async ({ page }) => {
  const base = "http://web-open:3000";
  await createAdmin(page, base, "/logs/open.log");

  await page.goto(`${base}/login`);
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(/\/signup$/);

  await page.getByLabel("Display name").fill("Linus Local");
  await page.getByLabel("Email").fill("linus@example.com");
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Sign up" }).click();
  // The browser refuses a password under 10 characters before anything is sent.
  await expect(page).toHaveURL(/\/signup$/);

  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/);
  await expect(page.getByRole("heading", { name: "Hello Linus Local" })).toBeVisible();

  // Signing in again works with the same password.
  await page.getByText("Linus Local", { exact: true }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email").fill("linus@example.com");
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Hello Linus Local" })).toBeVisible();
});

test("with password sign-in off, the form is gone and the API refuses", async ({ page }) => {
  const base = "http://web-nopass:3000";
  await createAdmin(page, base, "/logs/nopass.log");

  await page.goto(`${base}/login`);
  await expect(page.getByText("Password sign-in is turned off")).toBeVisible();
  await expect(page.getByLabel("Password")).toHaveCount(0);
  const res = await page.request.post(`${base}/api/auth/sign-in/email`, {
    data: { email: admin.email, password: admin.password },
  });
  expect(res.status()).toBe(403);
});

/** Signs in on the identity provider's own page (Dex). */
async function signInOnProvider(page: Page, email: string) {
  await page.locator('input[name="login"]').fill(email);
  await page.locator('input[name="password"]').fill("password");
  await page.locator('button[type="submit"]').click();
}

test("with sign-up open, the first sign-in through the provider creates the account", async ({ page }) => {
  const base = "http://web-open:3000";
  await page.goto(`${base}/login`);
  await page.getByRole("button", { name: "Sign in with Dex" }).click();
  await signInOnProvider(page, "grace@example.com");
  await expect(page).toHaveURL(new RegExp(`^${base}/w/[0-9A-Za-z]{12}$`));
  // The name comes from the provider; the email is the identity.
  await expect(page.getByRole("heading", { name: /^Hello / })).toBeVisible();
  const me = await page.request.get(`${base}/api/me`);
  expect((await me.json()).user.email).toBe("grace@example.com");
});

test("with password sign-in off and sign-up closed, the provider attaches a known email and refuses a stranger", async ({ page }) => {
  const base = "http://web-oidc:3000";
  await createAdmin(page, base, "/logs/oidc.log");

  // Only the provider button: no password form, no sign-up link.
  await page.goto(`${base}/login`);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create an account" })).toHaveCount(0);

  // A stranger is refused with a clear message and gets no account.
  await page.getByRole("button", { name: "Sign in with Dex" }).click();
  await signInOnProvider(page, "grace@example.com");
  await expect(page).toHaveURL(/\/login\?error=signup_disabled/);
  await expect(page.getByRole("alert")).toContainText("sign-up is closed");
  expect((await page.request.get(`${base}/api/me`)).status()).toBe(401);

  // The administrator's email is verified by the provider: same account, no duplicate.
  await page.getByRole("button", { name: "Sign in with Dex" }).click();
  await signInOnProvider(page, admin.email);
  await expect(page).toHaveURL(new RegExp(`^${base}/w/[0-9A-Za-z]{12}$`));
  const me = await page.request.get(`${base}/api/me`);
  const user = (await me.json()).user;
  expect(user.email).toBe(admin.email);
  expect(user.role).toBe("admin");
});

test("without a provider there is no button", async ({ page }) => {
  await page.goto("http://web-nopass:3000/login");
  await expect(page.getByText("Password sign-in is turned off")).toBeVisible();
  await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
});
