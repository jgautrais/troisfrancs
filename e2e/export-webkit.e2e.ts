import { expect, test } from "@playwright/test";
import { downloadedBy, seed, signUp, slow, workspaceName } from "./export-checks";

// Both downloads in WebKit: the file named by the server, saved by the browser from a link clicked after the check.
test.use({ browserName: "webkit" });

test("WebKit downloads the CSV and the JSON", async ({ browser }) => {
  test.setTimeout(90_000 * slow);
  const { context, page, workspaceId } = await signUp(browser, "Ivoire", 60, 390);
  await seed(page, workspaceId);
  const name = await workspaceName(page, workspaceId);
  await page.goto(`/w/${workspaceId}/operations`);
  await page.waitForLoadState("networkidle");
  const csv = await downloadedBy(page, "Export CSV");
  expect(csv.name).toMatch(/-transactions-\d{4}-\d{2}-\d{2}\.csv$/);
  expect(csv.text).toContain("Loyer mars");
  await page.goto("/settings/workspaces");
  await page.getByRole("button", { name: `Edit ${name}` }).click();
  const json = await downloadedBy(page, "Export JSON");
  expect(json.name).toMatch(/\d{4}-\d{2}-\d{2}\.json$/);
  expect(JSON.parse(json.text).workspace.id).toBe(workspaceId);
  await context.close();
});
