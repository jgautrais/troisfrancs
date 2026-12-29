import { expect, test, type Browser, type Page } from "@playwright/test";
import { chooseWorkspace, menuLink, sideMenu, workspaceList, workspaceSelector } from "./navigation";

// The side menu of a wide screen: its order, the folded state of the device, changing workspace, the thresholds of the
// home page. Runs after auth.e2e.ts (sign-up is open on `web-open`).
const base = "http://web-open:3000";
const slow = process.env.E2E_SLOW ? 4 : 1;
const fromApp = (page: Page) => ({ origin: new URL(page.url()).origin });
const password = "a long enough password";

async function start(browser: Browser, address: string) {
  const context = await browser.newContext({ baseURL: base, locale: "en", viewport: { width: 1280, height: 800 }, extraHTTPHeaders: { "x-forwarded-for": address } });
  const page = await context.newPage();
  return { context, page };
}

const columns = (page: Page) => page.locator(".home-grid").evaluate((e) => getComputedStyle(e).gridTemplateColumns.split(" ").length);
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the side menu: order, folding kept by the device, workspace changes that keep the page", async ({ browser }) => {
  test.setTimeout(180_000 * slow);
  const { context, page } = await start(browser, "198.51.100.250");
  await page.goto("/signup");
  await page.getByLabel("Display name").fill("Sid Menu");
  await page.getByLabel("Email").fill("sid@example.com");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  const first = page.url().split("/").pop()!;
  const api = `/api/workspaces/${first}`;
  const account = await page.request.post(`${api}/accounts`, { data: { name: "Main", currency: "EUR", openingBalance: 0 }, headers: fromApp(page) });
  expect(account.status()).toBe(201);
  const accountId = (await account.json()).id as string;
  const made = await page.request.post("/api/workspaces", { data: { name: "Zoo" }, headers: fromApp(page) });
  expect(made.status()).toBe(201);
  const body = await made.json();
  const other = (body.id ?? body.workspace.id) as string;
  await page.reload();
  await page.waitForLoadState("networkidle");

  // No header, the menu from top to bottom, no greeting line above the title.
  await expect(page.locator("header")).toHaveCount(0);
  const menu = sideMenu(page);
  await expect(menu.locator("a, button, summary").filter({ visible: true })).toHaveText(
    [/troisfrancs/, "", /Workspace ?Personnel/, /Add a transaction/, "Home", "Operations", /^Accounts/, "", /Main/, /^Recurrences/, /^Budgets/, /^Categories/, /^Payees/, "Settings", "Sign out"],
  );
  await expect(page.locator("main .section-no")).toHaveCount(0);
  await expect(menuLink(page, "Home")).toHaveAttribute("aria-current", "page");

  // `n` and the button of the menu open the same dialog.
  const dialog = page.getByRole("dialog", { name: "New transaction" });
  await menu.getByRole("button", { name: "Add a transaction" }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The dialog just closed leaves the document a moment later; the key is ignored until then.
  await expect(page.locator("dialog.sheet")).toHaveCount(0);
  await page.keyboard.press("n");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");

  // Home: one column at 1280px with the menu open, two from 1340px.
  expect(await columns(page)).toBe(1);
  await page.setViewportSize({ width: 1340, height: 800 });
  expect(await columns(page)).toBe(2);
  await page.setViewportSize({ width: 1099, height: 800 });
  await expect(page.locator("header")).toHaveCount(1);
  await expect(page.locator("#side-menu")).toHaveCount(0);
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(page.locator("header")).toHaveCount(0);

  // Folded: names unchanged, shown beside the icon on hover and focus, Escape hides them.
  await menu.getByRole("button", { name: "Collapse the menu" }).click();
  const unfold = menu.getByRole("button", { name: "Expand the menu" });
  await expect(unfold).toHaveAttribute("aria-expanded", "false");
  await expect(menuLink(page, /^Budgets/)).toBeVisible();
  await menuLink(page, "Operations").hover();
  await expect(page.locator(".side-tip")).toHaveText("Operations");
  await menuLink(page, /^Budgets/).focus();
  await expect(page.locator(".side-tip")).toHaveText("Budgets");
  await page.keyboard.press("Escape");
  await expect(page.locator(".side-tip")).toHaveCount(0);
  await page.setViewportSize({ width: 1160, height: 800 });
  expect(await columns(page)).toBe(2);
  await page.reload();
  await expect(unfold).toBeVisible();
  await page.goto(`/w/${first}/budgets`);
  await expect(unfold).toBeVisible();

  // Another browser of the same user sees it open.
  const elsewhere = await start(browser, "198.51.100.251");
  await elsewhere.page.goto("/login");
  await elsewhere.page.getByLabel("Email").fill("sid@example.com");
  await elsewhere.page.getByLabel("Password").fill(password);
  await elsewhere.page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(sideMenu(elsewhere.page).getByRole("button", { name: "Collapse the menu" })).toBeVisible();
  await elsewhere.context.close();

  // No sideways scroll on any page, folded or open.
  const paths = ["", "/operations", "/accounts", `/accounts/${accountId}`, "/recurrences", "/budgets", "/categories", "/payees"].map((p) => `/w/${first}${p}`);
  paths.push("/settings", "/settings/workspaces", "/settings/security", "/settings/about");
  for (const folded of [true, false]) {
    if (!folded) await unfold.click();
    for (const path of paths) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      for (const width of [1100, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(() => overflow(page), { message: `${path} at ${width}px, folded ${folded}` }).toBeLessThanOrEqual(0);
      }
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // Choosing another workspace keeps the page, without its parameters; one account leads to the accounts.
  for (const [from, to] of [
    ["", ""], ["/operations?cleared=no", "/operations"], ["/recurrences", "/recurrences"], ["/budgets", "/budgets"],
    ["/categories", "/categories"], ["/payees", "/payees"], [`/accounts/${accountId}`, "/accounts"], ["/accounts", "/accounts"],
  ]) {
    await page.goto(`/w/${first}${from}`);
    await page.waitForLoadState("networkidle");
    await chooseWorkspace(page, "Zoo");
    await expect(page, from).toHaveURL(new RegExp(`/w/${other}${to}$`));
    await expect(workspaceSelector(page)).toContainText("Zoo");
  }

  // The current one only closes the list; the arrows walk it.
  await page.goto(`/w/${first}/operations?cleared=no`);
  await page.waitForLoadState("networkidle");
  await chooseWorkspace(page, "Personnel");
  await expect(workspaceList(page)).toBeHidden();
  await expect(page).toHaveURL(/operations\?cleared=no$/);
  await workspaceSelector(page).focus();
  await page.keyboard.press("ArrowDown");
  await expect(workspaceList(page).getByRole("link", { name: "Personnel" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(workspaceList(page).getByRole("link", { name: "Zoo" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(workspaceSelector(page)).toBeFocused();

  // On Settings the page stays; the choice is shown and remembered; a rename shows without a reload.
  await page.goto("/settings/workspaces");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
  await chooseWorkspace(page, "Zoo");
  await expect(page).toHaveURL(/\/settings\/workspaces$/);
  await expect(workspaceSelector(page)).toContainText("Zoo");
  await expect(menuLink(page, "Home")).toHaveAttribute("href", `/w/${other}`);
  await page.getByRole("button", { name: "Edit Zoo" }).click();
  await page.getByLabel("Name").first().fill("Zoology");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(workspaceSelector(page)).toContainText("Zoology");
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
  await page.goto("/");
  await expect(page).toHaveURL(new RegExp(`/w/${other}$`));

  // A workspace that is not found: no selector, no page entry, no add; Settings and sign out stay.
  await page.goto("/w/ZZZZZZZZZZZZ");
  await expect(page.getByRole("heading", { name: "Workspace not found" })).toBeVisible();
  await expect(workspaceSelector(page)).toHaveCount(0);
  await expect(sideMenu(page).getByRole("button", { name: "Add a transaction" })).toBeDisabled();
  await expect(sideMenu(page).getByRole("link")).toHaveText([/troisfrancs/, "Settings"]);
  await expect(sideMenu(page).getByRole("button", { name: "Sign out" })).toBeVisible();
  await context.close();
});
