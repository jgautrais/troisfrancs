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
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: "test-secret-test-secret-test-secret-0123", setupToken, access: { allowSignup: true } });
  const request = (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const w = (u: IsolationUser, rest = "") => `/api/workspaces/${u.workspaceId}${rest}`;
  const cat = async (u: IsolationUser, name = "Food") => (await api(u, "POST", w(u, "/categories"), { name })).body;
  const sub = async (u: IsolationUser, categoryId: string, name = "Bread") => (await api(u, "POST", w(u, `/categories/${categoryId}/subcategories`), { name })).body;
  const acc = async (u: IsolationUser, name: string, currency = "EUR") => (await api(u, "POST", w(u, "/accounts"), { name, currency, openingBalance: 0 })).body;
  const op = async (u: IsolationUser, accountId: string, amount: number, date: string, extra: Record<string, unknown> = {}) => {
    const res = await api(u, "POST", w(u, "/operations"), { accountId, amount, date, description: "x", ...extra });
    expect(res.status).toBe(201);
  };
  const create = async (u: IsolationUser, body: Record<string, unknown>) => (await api(u, "POST", w(u, "/budgets"), { today: TODAY, ...body })).body;
  const revise = async (u: IsolationUser, id: string, body: Record<string, unknown>) => {
    const res = await api(u, "PATCH", w(u, `/budgets/${id}`), { today: TODAY, ...body });
    expect(res.status).toBe(200);
  };
  /** The projected balance of every account, by name, and whether it is approximate. */
  const projected = async (u: IsolationUser, until: string) => {
    const res = await api(u, "GET", w(u, `/accounts?today=${TODAY}&until=${until}`));
    expect(res.status).toBe(200);
    return Object.fromEntries(res.body.accounts.map((a: any) => [a.name, [a.projectedBalance, a.projectedEstimated]]));
  };
  const series = (u: IsolationUser, query: string) => api(u, "GET", w(u, `/balance-series?${query}`));
  const summary = (u: IsolationUser, query = "from=2026-01-01&to=2027-12-31&currency=EUR") => api(u, "GET", w(u, `/summary?${query}&today=${TODAY}`));
  return { f, api, w, cat, sub, acc, op, create, revise, projected, summary, series };
}

const TODAY = "2026-12-14";
const at = (account: any, date: string) => account.points.find((p: any) => p.date === date);
const byId = (body: any, id: string) => body.series.find((s: any) => s.accountId === id);

test("one point per day, bounds included, starting at the opening balance and flat before the first operation", async () => {
  const { f, api, w, series } = await fresh();
  const a = (await api(f.a, "POST", w(f.a, "/accounts"), { name: "A", currency: "EUR", openingBalance: 1000 })).body;
  const res = await series(f.a, `from=2026-12-01&to=2026-12-05&today=${TODAY}`);
  expect(res.status).toBe(200);
  expect(res.body.from).toBe("2026-12-01");
  expect(res.body.to).toBe("2026-12-05");
  const s = byId(res.body, a.id);
  expect(s.currency).toBe("EUR");
  expect(s.points.map((p: any) => p.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
  expect(s.points.map((p: any) => p.balance)).toEqual([1000, 1000, 1000, 1000, 1000]);
  expect(Object.keys(s.points[0]).sort()).toEqual(["balance", "date", "projected"]);
});

test("the earlier operations are included, then each day adds its sum; estimated, late and transfers count", async () => {
  const { f, api, w, acc, op, series } = await fresh();
  const a = await acc(f.a, "A");
  const b = await acc(f.a, "B");
  await api(f.a, "PATCH", w(f.a, `/accounts/${a.id}`), { openingBalance: 500 });
  await op(f.a, a.id, 100, "2026-11-20");
  await op(f.a, a.id, -30, "2026-12-02", { estimated: true });
  await op(f.a, a.id, -20, "2026-12-02", { cleared: true });
  await op(f.a, a.id, 7, "2026-12-04");
  expect((await api(f.a, "POST", w(f.a, "/transfers"), { sourceAccountId: a.id, targetAccountId: b.id, amount: 60, date: "2026-12-03" })).status).toBe(201);
  const res = await series(f.a, `from=2026-12-01&to=2026-12-05&today=${TODAY}`);
  expect(byId(res.body, a.id).points.map((p: any) => p.balance)).toEqual([600, 550, 490, 497, 497]);
  expect(byId(res.body, b.id).points.map((p: any) => p.balance)).toEqual([0, 0, 60, 60, 60]);
});

test("past days are the Balance, days after today the Projected balance with the Budget remainders on the last day of their month", async () => {
  const { f, cat, acc, op, create, series, api, w } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await op(f.a, a.id, -10000, "2026-12-02", { categoryId: food.id });
  await op(f.a, a.id, 300, "2026-12-20");
  const res = await series(f.a, `from=2026-12-13&to=2027-01-31&today=${TODAY}`);
  const s = byId(res.body, a.id);
  expect(s.points[0]).toEqual({ date: "2026-12-13", balance: -10000, projected: false });
  expect(at(s, "2026-12-14")).toEqual({ date: "2026-12-14", balance: -10000, projected: false });
  expect(at(s, "2026-12-15")).toEqual({ date: "2026-12-15", balance: -10000, projected: true });
  expect(at(s, "2026-12-20").balance).toBe(-9700);
  expect(at(s, "2026-12-30").balance).toBe(-9700);
  // December remainder: 50000 - 10000, the step of the last day.
  expect(at(s, "2026-12-31").balance).toBe(-9700 - 40000);
  expect(at(s, "2027-01-30").balance).toBe(-49700);
  expect(at(s, "2027-01-31").balance).toBe(-99700);
  // Same values as the balances of the accounts endpoint.
  for (const [day, key] of [[TODAY, "balance"], ["2026-12-31", "projectedBalance"], ["2027-01-31", "projectedBalance"]] as const) {
    const list = await api(f.a, "GET", w(f.a, `/accounts?today=${TODAY}&until=${day}`));
    expect(at(s, day).balance).toBe(list.body.accounts[0][key]);
  }
});

test("a Budget that is not projected has no remainder; a remainder dated today weighs from the next day", async () => {
  const { f, cat, acc, create, series } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000 });
  await create(f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 200, projected: true, accountId: a.id });
  const res = await series(f.a, `from=2026-12-30&to=2027-01-02&today=2026-12-31`);
  expect(byId(res.body, a.id).points.map((p: any) => p.balance)).toEqual([0, 0, -200, -200]);
});

test("a window entirely after today starts from the remainders already owed before it", async () => {
  const { f, cat, acc, op, create, series, projected } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await op(f.a, a.id, 300, "2027-01-10");
  const res = await series(f.a, `from=2027-03-01&to=2027-03-05&today=${TODAY}`);
  const s = byId(res.body, a.id);
  expect(s.points[0].projected).toBe(true);
  expect(s.points[0].balance).not.toBe(300);
  expect(s.points[0].balance).toBe((await projected(f.a, "2027-03-01")).A[0]);
  expect(s.points[4].balance).toBe((await projected(f.a, "2027-03-05")).A[0]);
});

test("accounts, currencies and the whole workspace in one request", async () => {
  const { f, acc, op, series } = await fresh();
  const a = await acc(f.a, "A");
  const b = await acc(f.a, "B");
  const usd = await acc(f.a, "U", "USD");
  await op(f.a, a.id, 1, "2026-12-01");
  await op(f.a, b.id, 2, "2026-12-01");
  await op(f.a, usd.id, 4, "2026-12-01");
  const q = `from=2026-12-01&to=2026-12-02&today=${TODAY}`;
  const all = await series(f.a, q);
  expect(all.body.series.map((s: any) => [s.accountId, s.currency]).sort()).toEqual([[a.id, "EUR"], [b.id, "EUR"], [usd.id, "USD"]].sort());
  expect((await series(f.a, `${q}&currency=USD`)).body.series.map((s: any) => s.accountId)).toEqual([usd.id]);
  const two = await series(f.a, `${q}&accountId=${a.id}&accountId=${usd.id}`);
  expect(two.body.series.map((s: any) => s.accountId).sort()).toEqual([a.id, usd.id].sort());
  expect((await series(f.a, `${q}&accountId=${b.id}`)).body.series).toHaveLength(1);
});

test("sums stay exact with large amounts", async () => {
  const { f, acc, op, series } = await fresh();
  const a = await acc(f.a, "A");
  await op(f.a, a.id, 999_999_999_999, "2026-11-01");
  await op(f.a, a.id, 1, "2026-12-01");
  await op(f.a, a.id, 999_999_999_999, "2026-12-01");
  const res = await series(f.a, `from=2026-12-01&to=2026-12-01&today=${TODAY}`);
  expect(res.body.series[0].points[0].balance).toBe(1_999_999_999_999);
});

test("ranges: at most 366 days, valid dates, today required", async () => {
  const { f, acc, series } = await fresh();
  await acc(f.a, "A");
  expect((await series(f.a, `from=2026-01-01&to=2026-12-31&today=${TODAY}`)).status).toBe(200);
  expect((await series(f.a, `from=2025-12-14&to=2026-12-14&today=${TODAY}`)).status).toBe(200);
  expect((await series(f.a, `from=2024-02-29&to=2025-02-28&today=${TODAY}`)).status).toBe(200);
  expect((await series(f.a, `from=2025-12-13&to=2026-12-14&today=${TODAY}`)).status).toBe(400);
  expect((await series(f.a, `from=2026-12-02&to=2026-12-01&today=${TODAY}`)).status).toBe(400);
  expect((await series(f.a, `from=2026-12-0&to=2026-12-01&today=${TODAY}`)).status).toBe(400);
  expect((await series(f.a, `from=2026-12-01&to=2026-12-02`)).status).toBe(400);
  expect((await series(f.a, `from=2026-12-01&to=2026-12-02&today=nope`)).status).toBe(400);
  expect((await series(f.a, `from=2026-12-01&to=2026-12-02&today=${TODAY}&currency=eur`)).status).toBe(400);
});

test("isolation: another workspace and a foreign account are a 404, never a 403", async () => {
  const { f, acc, series } = await fresh();
  await acc(f.a, "A");
  const theirs = await acc(f.b, "B");
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/balance-series?from=2026-12-01&to=2026-12-02&today=${TODAY}`);
  const res = await series(f.a, `from=2026-12-01&to=2026-12-02&today=${TODAY}&accountId=${theirs.id}`);
  expect(res.status).toBe(404);
  // Nothing of the other workspace in the sums.
  expect((await series(f.a, `from=2026-12-01&to=2026-12-02&today=${TODAY}`)).body.series).toHaveLength(1);
});
