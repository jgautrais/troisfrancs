import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function fresh() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const setupToken = generateSetupToken();
  const app = createApp({
    version: "test",
    webRoot,
    database,
    baseUrl: BASE_URL,
    secret: "test-secret-test-secret-test-secret-0123",
    setupToken,
    access: { allowSignup: true },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const base = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}`;
  const account = async (u: IsolationUser, name: string, currency = "EUR") =>
    (await api(u, "POST", `${base(u)}/accounts`, { name, currency, openingBalance: 0 })).body.id as string;
  const category = async (u: IsolationUser, name: string, swatch = "blue") =>
    (await api(u, "POST", `${base(u)}/categories`, { name, swatch })).body.id as string;
  const subcategory = async (u: IsolationUser, categoryId: string, name: string) =>
    (await api(u, "POST", `${base(u)}/categories/${categoryId}/subcategories`, { name })).body.id as string;
  const op = async (u: IsolationUser, accountId: string, amount: number, date: string, extra: Record<string, unknown> = {}) => {
    const res = await api(u, "POST", `${base(u)}/operations`, { accountId, amount, date, description: "x", ...extra });
    expect(res.status).toBe(201);
  };
  const summary = (u: IsolationUser, query: string) => api(u, "GET", `${base(u)}/summary?${query}`);
  return { f, api, base, account, category, subcategory, op, summary };
}

test("sums exactly per month, category, subcategory and direction, for the asked currency", async () => {
  const { f, account, category, subcategory, op, summary } = await fresh();
  const eur = await account(f.a, "Courant");
  const usd = await account(f.a, "Dollars", "USD");
  const health = await category(f.a, "Santé");
  const dentist = await subcategory(f.a, health, "Dentiste");
  await op(f.a, eur, -1000, "2026-01-05", { categoryId: health, subcategoryId: dentist });
  await op(f.a, eur, -2050, "2026-01-31", { categoryId: health, subcategoryId: dentist, cleared: true });
  await op(f.a, eur, 700, "2026-01-10", { categoryId: health });
  await op(f.a, eur, -300, "2026-03-01");
  await op(f.a, eur, 12345, "2026-12-31");
  await op(f.a, eur, 1, "2025-12-31");
  await op(f.a, eur, 1, "2027-01-01");
  await op(f.a, usd, -999, "2026-01-05");

  const res = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=EUR");
  expect(res.status).toBe(200);
  const key = (r: any) => `${r.month}|${r.categoryId}|${r.subcategoryId}|${r.direction}`;
  const rows = [...res.body.rows].sort((x: any, y: any) => key(x).localeCompare(key(y)));
  expect(rows).toEqual(
    [
      { month: "2026-01", categoryId: health, subcategoryId: dentist, direction: "out", total: 3050 },
      { month: "2026-01", categoryId: health, subcategoryId: null, direction: "in", total: 700 },
      { month: "2026-03", categoryId: null, subcategoryId: null, direction: "out", total: 300 },
      { month: "2026-12", categoryId: null, subcategoryId: null, direction: "in", total: 12345 },
    ].sort((x, y) => key(x).localeCompare(key(y))),
  );
  expect(res.body).toMatchObject({ from: "2026-01-01", to: "2026-12-31", currency: "EUR" });

  const dollars = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=USD");
  expect(dollars.body.rows).toEqual([{ month: "2026-01", categoryId: null, subcategoryId: null, direction: "out", total: 999 }]);
  expect((await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=JPY")).body.rows).toEqual([]);
});

test("accountId restricts the sums to the selected accounts (one, several, all), with from and to, and echoes the selection", async () => {
  const { f, account, op, summary } = await fresh();
  const one = await account(f.a, "Courant");
  const two = await account(f.a, "Livret");
  const three = await account(f.a, "Espèces");
  const usd = await account(f.a, "Dollars", "USD");
  await op(f.a, one, -1000, "2026-01-05");
  await op(f.a, two, -250, "2026-01-06");
  await op(f.a, two, 999_999_999_999, "2026-01-07");
  await op(f.a, three, -7, "2026-01-08");
  await op(f.a, one, -40, "2026-02-01");
  await op(f.a, usd, -5, "2026-01-05");
  const out = (body: any) => body.rows.filter((r: any) => r.month === "2026-01" && r.direction === "out").reduce((n: number, r: any) => n + r.total, 0);
  const jan = "from=2026-01-01&to=2026-01-31&currency=EUR";
  const none = await summary(f.a, jan);
  expect(out(none.body)).toBe(1257);
  expect(none.body.accountIds).toBeNull();
  const only = await summary(f.a, `${jan}&accountId=${two}`);
  expect(out(only.body)).toBe(250);
  expect(only.body.rows.find((r: any) => r.direction === "in").total).toBe(999_999_999_999);
  expect(only.body.accountIds).toEqual([two]);
  const several = await summary(f.a, `${jan}&accountId=${one}&accountId=${three}&accountId=${one}`);
  expect(out(several.body)).toBe(1007);
  expect(several.body.accountIds).toEqual([one, three]);
  const all = await summary(f.a, `${jan}&accountId=${one}&accountId=${two}&accountId=${three}`);
  expect(all.body.rows).toEqual(none.body.rows);
  // Narrowed by the period too.
  expect((await summary(f.a, `from=2026-02-01&to=2026-02-28&currency=EUR&accountId=${one}`)).body.rows).toHaveLength(1);
  expect((await summary(f.a, `from=2026-02-01&to=2026-02-28&currency=EUR&accountId=${two}`)).body.rows).toEqual([]);
  // An account of another currency is ignored: no rows from it.
  expect((await summary(f.a, `${jan}&accountId=${usd}`)).body.rows).toEqual([]);
  const mixed = await summary(f.a, `${jan}&accountId=${usd}&accountId=${three}`);
  expect(out(mixed.body)).toBe(7);
  // The years and currencies are those of the whole workspace, whatever the selection.
  expect(only.body.currencies).toEqual(none.body.currencies);
  expect(only.body.years).toEqual(none.body.years);
});

test("an account that is unknown or of another workspace is a 404, never a 403; an empty or oversized selection is a 400", async () => {
  const { f, account, op, summary } = await fresh();
  const mine = await account(f.a, "Courant");
  await op(f.a, mine, -1, "2026-01-05");
  const theirs = await account(f.b, "B");
  const q = "from=2026-01-01&to=2026-12-31&currency=EUR";
  expect((await summary(f.a, `${q}&accountId=${theirs}`)).status).toBe(404);
  expect((await summary(f.a, `${q}&accountId=${mine}&accountId=${theirs}`)).status).toBe(404);
  expect((await summary(f.a, `${q}&accountId=nope`)).status).toBe(404);
  expect((await summary(f.b, `${q}&accountId=${mine}`)).status).toBe(404);
  expect((await summary(f.a, `${q}&accountId=`)).status).toBe(400);
  const many = Array.from({ length: 101 }, (_, i) => `accountId=a${i}`).join("&");
  expect((await summary(f.a, `${q}&${many}`)).status).toBe(400);
  expect((await summary(f.a, `${q}&accountId=${"x".repeat(65)}`)).status).toBe(400);
});

test("a sum stays exact above what a float keeps", async () => {
  const { f, account, op, summary } = await fresh();
  const acc = await account(f.a, "Courant");
  for (const amount of [999_999_999_999, 999_999_999_999, 3, 1]) await op(f.a, acc, amount, "2026-02-01");
  const res = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=EUR");
  expect(res.body.rows).toEqual([{ month: "2026-02", categoryId: null, subcategoryId: null, direction: "in", total: 1_999_999_999_998 + 4 }]);
});

test("invalid dates, currency and period are refused with a 400", async () => {
  const { f, summary } = await fresh();
  for (const q of [
    "",
    "from=2026-01-01&currency=EUR",
    "to=2026-12-31&currency=EUR",
    "from=2026-02-30&to=2026-12-31&currency=EUR",
    "from=2026-01-01&to=nope&currency=EUR",
    "from=2026-01-01&to=2026-12-31&currency=eur",
    "from=2026-01-01&to=2026-12-31&currency=EURO",
    "from=2026-12-31&to=2026-01-01&currency=EUR",
    "from=2000-01-01&to=2100-12-31&currency=EUR",
  ]) {
    const res = await summary(f.a, q);
    expect([q, res.status]).toEqual([q, 400]);
    expect(res.body).toEqual({ error: "invalid_query" });
  }
});

test("isolation: B and the administrator get the 404 of a missing workspace, never a 403", async () => {
  const { f, account, op } = await fresh();
  await op(f.a, await account(f.a, "Courant"), -1, "2026-01-05");
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/summary?from=2026-01-01&to=2026-12-31&currency=EUR`);
});

test("years lists every year with an operation (any currency), currencies counts operations, the most frequent first", async () => {
  const { f, account, op, summary } = await fresh();
  const eur = await account(f.a, "Courant");
  const usd = await account(f.a, "Dollars", "USD");
  await op(f.a, usd, -1, "2024-05-05");
  await op(f.a, usd, -1, "2024-06-05");
  await op(f.a, usd, -1, "2024-07-05");
  await op(f.a, eur, 5, "2026-01-05");
  await op(f.a, eur, 5, "2022-01-05");
  const res = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=EUR");
  expect(res.body.years).toEqual([2022, 2024, 2026]);
  expect(res.body.currencies).toEqual([
    { currency: "USD", count: 3 },
    { currency: "EUR", count: 2 },
  ]);
});

test("without a currency, the most frequent one answers; an empty workspace has none", async () => {
  const { f, account, op, summary } = await fresh();
  const empty = await summary(f.a, "from=2026-01-01&to=2026-12-31");
  expect(empty.status).toBe(200);
  expect(empty.body).toMatchObject({ currency: null, rows: [], years: [], currencies: [] });
  const eur = await account(f.a, "Courant");
  const usd = await account(f.a, "Dollars", "USD");
  await op(f.a, eur, -100, "2026-01-05");
  await op(f.a, usd, -7, "2026-01-05");
  await op(f.a, usd, -8, "2026-02-05");
  const res = await summary(f.a, "from=2026-01-01&to=2026-12-31");
  expect(res.body.currency).toBe("USD");
  expect(res.body.rows.map((r: any) => r.total).sort()).toEqual([7, 8]);
});
