import { readFile } from "node:fs/promises";
import { expect, type Browser, type Page } from "@playwright/test";

// Shared by export.e2e.ts (Chromium) and export-webkit.e2e.ts: a user of its own with a few transactions, and the
// reading of a downloaded file. On `web-open` (sign-up open), after auth.e2e.ts, which creates its administrator.
const base = "http://web-open:3000";
export const slow = process.env.E2E_SLOW ? 4 : 1;

export const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** `client`: its own forwarded address, Better Auth allows 3 sign-ups per 10 s per address. */
export async function signUp(browser: Browser, name: string, client: number, width = 1280) {
  const context = await browser.newContext({
    baseURL: base,
    locale: "en",
    viewport: { width, height: 900 },
    extraHTTPHeaders: { "x-forwarded-for": `192.0.2.${client}` },
  });
  const page = await context.newPage();
  await page.goto("/signup");
  await page.getByLabel("Display name").fill(name);
  await page.getByLabel("Email").fill(`${name.toLowerCase()}-export@example.com`);
  await page.getByLabel("Password").fill("a long enough password");
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9A-Za-z]{12}$/, { timeout: 15_000 * slow });
  await page.waitForLoadState("networkidle");
  return { context, page, workspaceId: page.url().split("/").pop()! };
}

export async function post(page: Page, path: string, data: object, status = 201) {
  const res = await page.request.post(path, { data, headers: { origin: new URL(page.url()).origin } });
  expect(res.status(), path).toBe(status);
  return res;
}

/** Two accounts, two transactions of March, one of April, and a transfer of March between the accounts. */
export async function seed(page: Page, workspaceId: string) {
  const api = `/api/workspaces/${workspaceId}`;
  const create = async (path: string, data: object) => (await (await post(page, `${api}/${path}`, data)).json()) as { id: string };
  const courant = await create("accounts", { name: "Courant", currency: "EUR", openingBalance: 0 });
  const livret = await create("accounts", { name: "Livret", currency: "EUR", openingBalance: 0 });
  const op = (description: string, amount: number, date: string) => create("operations", { accountId: courant.id, description, amount, date, cleared: false });
  await op("Loyer mars", -90050, "2026-03-01");
  await op("Courses avril", -4200, "2026-04-02");
  await op("Prime mars", 123456, "2026-03-09");
  const transfer = await create("transfers", { sourceAccountId: courant.id, targetAccountId: livret.id, amount: 20000, date: "2026-03-07", description: "Épargne mars" });
  return { transferId: transfer.id };
}

/** Clicks and reads what the browser downloads: the name the server gave and the text of the file. */
export async function downloadedBy(page: Page, button: string) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: button, exact: true }).click()]);
  return { name: download.suggestedFilename(), text: await readFile(await download.path(), "utf8") };
}

export async function workspaceName(page: Page, workspaceId: string) {
  const list = await (await page.request.get("/api/workspaces")).json();
  return list.workspaces.find((w: { id: string }) => w.id === workspaceId).name as string;
}
