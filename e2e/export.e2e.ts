import { expect, test, type Page } from "@playwright/test";
import { downloadedBy, localDay, post, seed, signUp, slow, workspaceName } from "./export-checks";

// The export buttons: CSV of the view of the Operations page, JSON of a workspace from the Settings. Each test has a
// user of its own (see export-checks.ts).

/** The lines of a CSV file after its header line, sorted: the two sides of a transfer have no order to rely on. */
function csv(text: string) {
  expect(text.startsWith("\uFEFF")).toBe(true);
  expect(text.endsWith("\r\n")).toBe(true);
  const [header, ...rows] = text.slice(1, -2).split("\r\n");
  return { header, rows: rows.sort() };
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("Export CSV downloads the filtered view, in the language of the interface", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Ambre", 40);
  // No account yet: nothing to export.
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Operations", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);

  const { transferId } = await seed(page, workspaceId);
  const name = `${await workspaceName(page, workspaceId)}-transactions-${localDay()}.csv`;
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(4);
  // Clicked at once: the search still waiting for its delay counts.
  await page.getByRole("searchbox").fill("mars");
  const english = await downloadedBy(page, "Export CSV");
  expect(english.name).toBe(name);
  expect(csv(english.text)).toEqual({
    header: "Date,Account,Currency,Amount,Payee,Description,Category,Subcategory,Cleared,Estimated,Transfer",
    rows: [
      "2026-03-01,Courant,EUR,-900.50,,Loyer mars,,,no,no,",
      `2026-03-07,Courant,EUR,-200.00,,Épargne mars,,,no,no,${transferId}`,
      `2026-03-07,Livret,EUR,200.00,,Épargne mars,,,no,no,${transferId}`,
      "2026-03-09,Courant,EUR,1234.56,,Prime mars,,,no,no,",
    ],
  });
  await expect(page).toHaveURL(/operations\?q=mars$/);

  await post(page, "/api/me/locale", { locale: "fr" }, 200);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.locator("[data-op]")).toHaveCount(3);
  const french = await downloadedBy(page, "Exporter en CSV");
  expect(french.name).toBe(name);
  expect(csv(french.text)).toEqual({
    header: "Date;Compte;Devise;Montant;Bénéficiaire;Libellé;Catégorie;Sous-catégorie;Pointée;Estimée;Virement",
    rows: [
      "2026-03-01;Courant;EUR;-900,50;;Loyer mars;;;non;non;",
      `2026-03-07;Courant;EUR;-200,00;;Épargne mars;;;non;non;${transferId}`,
      `2026-03-07;Livret;EUR;200,00;;Épargne mars;;;non;non;${transferId}`,
      "2026-03-09;Courant;EUR;1234,56;;Prime mars;;;non;non;",
    ],
  });
  await context.close();
});

test("Export JSON in the Settings downloads the workspace", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Citrine", 41);
  await seed(page, workspaceId);
  const name = await workspaceName(page, workspaceId);
  await page.goto("/settings/workspaces");
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const file = await downloadedBy(page, "Export JSON");
  expect(file.name).toBe(`${name}-${localDay()}.json`);
  const data = JSON.parse(file.text);
  expect(data.format).toBe("troisfrancs-workspace");
  expect(data.workspace).toMatchObject({ id: workspaceId, name });
  expect(data.operations).toContainEqual(expect.objectContaining({ description: "Loyer mars", amount: -90050, date: "2026-03-01" }));
  await expect(page).toHaveURL(/\/settings\/workspaces$/);
  await context.close();
});

test("a refused export says why, leaves the button usable, and nothing overflows a 320 px screen", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Lapis", 42, 320);
  await seed(page, workspaceId);
  const name = await workspaceName(page, workspaceId);
  let status = 503;
  const refuse = async (url: string) =>
    page.route(url, (route) => (route.request().method() === "HEAD" ? route.fulfill({ status }) : route.continue()));

  await refuse("**/api/workspaces/*/operations/export?*");
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  const exportCsv = page.getByRole("button", { name: "Export CSV" });
  await expect(exportCsv).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => overflow(page), { message: `${width} px` }).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 320, height: 800 });
  await exportCsv.click();
  await expect(page.getByRole("alert")).toHaveText("Too many exports are running. Try again in a moment.");
  await expect(exportCsv).toBeEnabled();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.unroute("**/api/workspaces/*/operations/export?*");
  await downloadedBy(page, "Export CSV");
  await expect(page.getByRole("alert")).toHaveCount(0);

  status = 500;
  await refuse("**/api/workspaces/*/export?*");
  await page.goto("/settings/workspaces");
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const exportJson = page.getByRole("button", { name: "Export JSON" });
  await exportJson.click();
  await expect(page.getByRole("alert")).toHaveText("The export failed. Try again.");
  await expect(exportJson).toBeEnabled();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await context.close();
});
