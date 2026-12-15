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

const TODAY = "2026-12-14";
const YEAR = 2026;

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
  const track = (u: IsolationUser, query = `year=${YEAR}&today=${TODAY}`, id?: string) => api(u, "GET", w(u, `/budgets${id ? `/${id}` : ""}/tracking?${query}`));
  return { f, api, w, cat, sub, acc, op, create, track };
}

const decemberOf = (budgetView: any) => budgetView.months.find((m: any) => m.month === "2026-12");

test("monthly Budget: consumed counts every state, every account of the currency, refunds and subcategories; transfers and other currencies do not", async () => {
  const { f, cat, sub, acc, op, create, track, api, w } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const other = await cat(f.a, "Fun");
  const a1 = await acc(f.a, "A1");
  const a2 = await acc(f.a, "A2");
  const usd = await acc(f.a, "USD", "USD");
  const made = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000 });
  await op(f.a, a1.id, -10000, "2026-12-02", { categoryId: food.id, cleared: true });
  await op(f.a, a2.id, -5000, "2026-12-20", { categoryId: food.id, subcategoryId: bread.id, estimated: true });
  await op(f.a, a1.id, -1000, "2026-12-31", { categoryId: food.id });
  await op(f.a, a1.id, 2500, "2026-12-05", { categoryId: food.id });
  await op(f.a, a1.id, -999, "2026-12-05", { categoryId: other.id });
  await op(f.a, usd.id, -777, "2026-12-05", { categoryId: food.id });
  await op(f.a, a1.id, -4000, "2026-11-30", { categoryId: food.id });
  expect((await api(f.a, "POST", w(f.a, "/transfers"), { sourceAccountId: a1.id, targetAccountId: a2.id, amount: 3000, date: "2026-12-06" })).status).toBe(201);
  const res = await track(f.a);
  expect(res.status).toBe(200);
  expect(res.body.year).toBe(YEAR);
  expect(res.body.horizon).toBe("2027-12-31");
  expect(res.body.budgets).toHaveLength(1);
  const [b] = res.body.budgets;
  expect(b).toMatchObject({ id: made.id, currency: "EUR", period: "month" });
  // The Budget starts this month: no line before.
  expect(b.months.map((m: any) => m.month)).toEqual(["2026-12"]);
  // 10000 + 5000 + 1000 - 2500
  expect(decemberOf(b)).toEqual({ month: "2026-12", amount: 50000, consumed: 13500, remainder: 36500, limit: 50000, used: 13500, over: false, overBy: 0, percent: 27, periodConsumed: 13500, periodRemainder: 36500, reserved: [] });
  const january = (await track(f.a, `year=2027&today=${TODAY}`)).body.budgets[0].months[0];
  expect(january).toEqual({ month: "2027-01", amount: 50000, consumed: 0, remainder: 50000, limit: 50000, used: 0, over: false, overBy: 0, percent: 0, periodConsumed: 0, periodRemainder: 50000, reserved: [] });
});

test("one Budget: the remainder of a category is lowered by its active, projected subcategory Budgets", async () => {
  const { f, cat, sub, acc, op, create, track } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const fruit = await sub(f.a, food.id, "Fruit");
  const a = await acc(f.a, "A");
  const parent = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000 });
  const projected = await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 20000, projected: true, accountId: a.id });
  const measuring = await create(f.a, { subcategoryId: fruit.id, currency: "EUR", period: "month", amount: 10000 });
  await op(f.a, a.id, -5000, "2026-12-03", { categoryId: food.id, subcategoryId: bread.id });
  const one = await track(f.a, `year=${YEAR}&today=${TODAY}`, parent.id);
  expect(one.body.budgets.map((x: any) => x.id)).toEqual([parent.id]);
  expect(decemberOf(one.body.budgets[0])).toMatchObject({ consumed: 5000, remainder: 30000 });
  const all = await track(f.a);
  expect(decemberOf(all.body.budgets.find((x: any) => x.id === projected.id))).toMatchObject({ consumed: 5000, remainder: 15000 });
  expect(decemberOf(all.body.budgets.find((x: any) => x.id === measuring.id))).toMatchObject({ consumed: 0, remainder: 10000 });
});

test("yearly Budget: cumulative sums, envelope, and a remainder counting the whole year consumption", async () => {
  const { f, cat, acc, op, create, track } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  const made = await create(f.a, { categoryId: food.id, currency: "EUR", period: "year", amount: 120000, startMonth: "2026-12" });
  await op(f.a, a.id, -30000, "2026-03-10", { categoryId: food.id });
  await op(f.a, a.id, -10000, "2026-12-10", { categoryId: food.id });
  const res = await track(f.a, `year=${YEAR}&today=${TODAY}`, made.id);
  const [b] = res.body.budgets;
  expect(b.months.map((m: any) => m.month)).toEqual(["2026-12"]);
  expect(b.months[0]).toEqual({ month: "2026-12", amount: 120000, consumed: 10000, remainder: 80000, cumulative: { consumed: 40000, envelope: 120000 }, limit: 120000, used: 40000, over: false, overBy: 0, percent: 33, periodConsumed: 40000, periodRemainder: 80000, reserved: [] });
  // From 2027 it has a line each month, spread over 12 months in the horizon (the year has consumed nothing yet).
  const next = await track(f.a, `year=2027&today=${TODAY}`, made.id);
  expect(next.body.budgets[0].months.map((m: any) => m.remainder)).toEqual(Array(12).fill(10000));
});

test("a Budget with no line in the year is left out of the list, not of its own route; bad parameters", async () => {
  const { f, cat, create, track } = await fresh();
  const food = await cat(f.a);
  const made = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 100, startMonth: "2027-03" });
  expect((await track(f.a)).body.budgets).toEqual([]);
  expect((await track(f.a, `year=${YEAR}&today=${TODAY}`, made.id)).body.budgets[0].months).toEqual([]);
  expect((await track(f.a, `year=2027&today=${TODAY}`)).body.budgets[0].months[0].month).toBe("2027-03");
  const bad = async (query: string) => (({ status, body }) => [status, body.error])(await track(f.a, query));
  expect(await bad(`year=${YEAR}`)).toEqual([400, "invalid_today"]);
  expect(await bad(`year=${YEAR}&today=2026-13-01`)).toEqual([400, "invalid_today"]);
  expect(await bad(`today=${TODAY}`)).toEqual([422, "invalid_year"]);
  expect(await bad(`year=26&today=${TODAY}`)).toEqual([422, "invalid_year"]);
});

test("isolation: the follow-up of another workspace is a 404, a foreign Budget is unknown", async () => {
  const { f, cat, create, track } = await fresh();
  const made = await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 });
  const res = await track(f.b, `year=${YEAR}&today=${TODAY}`, made.id);
  expect([res.status, res.body.error]).toEqual([404, "budget_not_found"]);
  expect((await track(f.b)).body.budgets).toEqual([]);
  const url = (w: string, rest: string) => `/api/workspaces/${w}/budgets${rest}/tracking?year=${YEAR}&today=${TODAY}`;
  await expectWorkspaceIsolated(f, (w) => url(w, ""));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${made.id}`));
});

test("dashboard variant: only the Budgets active now, with their target and the follow-up of the current year, in one request", async () => {
  const { f, cat, acc, op, create, api, w } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const trips = await cat(f.a, "Trips");
  const a = await acc(f.a, "A");
  const live = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000 });
  const yearly = await create(f.a, { categoryId: fun.id, currency: "EUR", period: "year", amount: 120000 });
  const later = await create(f.a, { categoryId: trips.id, currency: "EUR", period: "month", amount: 100, startMonth: "2027-03" });
  const off = await create(f.a, { categoryId: (await cat(f.a, "Gifts")).id, currency: "EUR", period: "month", amount: 100 });
  expect((await api(f.a, "PATCH", w(f.a, `/budgets/${off.id}`), { month: "2026-12", active: false, today: TODAY })).status).toBe(200);
  await op(f.a, a.id, -10000, "2026-12-02", { categoryId: food.id });
  const res = await api(f.a, "GET", w(f.a, `/budgets/dashboard?today=${TODAY}`));
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ year: YEAR, horizon: "2027-12-31" });
  expect(res.body.budgets.map((b: any) => b.id).sort()).toEqual([live.id, yearly.id].sort());
  const food12 = res.body.budgets.find((b: any) => b.id === live.id);
  expect(food12).toMatchObject({ categoryId: food.id, subcategoryId: null, startMonth: "2026-12", revisions: [{ month: "2026-12", amount: 50000, active: true }] });
  expect(decemberOf(food12)).toMatchObject({ month: "2026-12", amount: 50000, consumed: 10000, remainder: 40000, limit: 50000, used: 10000, percent: 20, periodConsumed: 10000, periodRemainder: 40000 });
  expect(later.id).toBeDefined();
});

test("dashboard variant: bad today is a 400, and another workspace sees nothing", async () => {
  const { f, cat, create, api, w } = await fresh();
  await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 });
  const bad = await api(f.a, "GET", w(f.a, "/budgets/dashboard"));
  expect([bad.status, bad.body.error]).toEqual([400, "invalid_today"]);
  expect((await api(f.b, "GET", w(f.b, `/budgets/dashboard?today=${TODAY}`))).body.budgets).toEqual([]);
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/budgets/dashboard?today=${TODAY}`);
});
