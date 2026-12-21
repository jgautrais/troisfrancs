import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, type IsolationUser } from "./isolation";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const TODAY = "2026-12-14";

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
  const summary = (u: IsolationUser, query = "from=2026-01-01&to=2027-12-31&currency=EUR") => api(u, "GET", w(u, `/summary?${query}&today=${TODAY}`));
  return { f, api, w, cat, sub, acc, op, create, revise, projected, summary };
}


const cell = (rows: any[], month: string, categoryId: string | null, subcategoryId: string | null = null) => rows.find((r) => r.month === month && r.categoryId === categoryId && r.subcategoryId === subcategoryId && r.direction === "out");

test("projected balance: the remainder of a Projected Budget weighs on its account from the last day of its month, and is approximate", async () => {
  const { f, cat, acc, op, create, projected } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "Carrying");
  await acc(f.a, "Other");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await op(f.a, a.id, -10000, "2026-12-02", { categoryId: food.id });
  // The current month is not over on the 30th: nothing yet, and the balance is exact.
  expect(await projected(f.a, "2026-12-30")).toEqual({ Carrying: [-10000, false], Other: [0, false] });
  // On its last day the December remainder (50000 - 10000) counts; the other account is untouched.
  expect(await projected(f.a, "2026-12-31")).toEqual({ Carrying: [-50000, true], Other: [0, false] });
  // January brings a whole Budget, and so on up to the horizon (December 2027: 13 months).
  expect((await projected(f.a, "2027-01-31")).Carrying).toEqual([-100000, true]);
  expect((await projected(f.a, "2027-12-31")).Carrying).toEqual([-40000 - 12 * 50000 - 10000, true]);
});

test("projected balance: a spent Budget has no remainder and no approximation; yearly is spread, the extra minor units on the first month", async () => {
  const { f, cat, acc, op, create, projected } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await op(f.a, a.id, -1500, "2026-12-02", { categoryId: food.id });
  expect(await projected(f.a, "2026-12-31")).toEqual({ A: [-1500, false] });
  await create(f.a, { categoryId: fun.id, currency: "EUR", period: "year", amount: 100001, startMonth: "2027-01", projected: true, accountId: a.id });
  // 100001 over 12 months: 8333 each, the extra 5 on January.
  const jan = (await projected(f.a, "2027-01-31")).A;
  expect(jan[0]).toBe(-1500 - 1000 - 8338);
  expect((await projected(f.a, "2027-02-28")).A[0]).toBe(jan[0] - 1000 - 8333);
});

test("projected balance: not projected, inactive months and a deleted carrying account contribute nothing", async () => {
  const { f, api, w, cat, acc, create, revise, projected } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const rent = await cat(f.a, "Rent");
  const a = await acc(f.a, "A");
  const gone = await acc(f.a, "Gone");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000 });
  const paused = await create(f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 2000, projected: true, accountId: a.id });
  await revise(f.a, paused.id, { active: false, month: "2027-01" });
  await revise(f.a, paused.id, { active: true, month: "2027-03" });
  await create(f.a, { categoryId: rent.id, currency: "EUR", period: "month", amount: 4000, projected: true, accountId: gone.id });
  // December of the paused one counts, January and February do not, March does.
  expect((await projected(f.a, "2026-12-31")).A).toEqual([-2000, true]);
  expect((await projected(f.a, "2027-02-28")).A).toEqual([-2000, true]);
  expect((await projected(f.a, "2027-03-31")).A[0]).toBe(-4000);
  expect((await projected(f.a, "2026-12-31")).Gone).toEqual([-4000, true]);
  const deleted = await api(f.a, "DELETE", w(f.a, `/accounts/${gone.id}`), { name: "Gone", today: TODAY });
  expect(deleted.status).toBe(200);
  const after = await projected(f.a, "2027-06-30");
  expect(after.Gone).toBeUndefined();
  // The account that was carrying nothing else is not touched by the orphaned Budget.
  expect(after.A[0]).toBe(-5 * 2000);
});

test("projected balance: a category Budget and a Projected subcategory Budget are not counted twice", async () => {
  const { f, cat, sub, acc, op, create, projected } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 20000, projected: true, accountId: a.id });
  await op(f.a, a.id, -5000, "2026-12-03", { categoryId: food.id, subcategoryId: bread.id });
  // Bread: 15000 left; Food: 50000 - 5000 - 15000 = 30000; together 45000 = Food's amount minus what was spent.
  expect(await projected(f.a, "2026-12-31")).toEqual({ A: [-5000 - 45000, true] });
});

test("Summary: the remainder joins the cell of its category or subcategory, total exact, with the part that comes from Budgets", async () => {
  const { f, cat, sub, acc, op, create, summary } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const fun = await cat(f.a, "Fun");
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 20000, projected: true, accountId: a.id });
  await op(f.a, a.id, -5000, "2026-12-03", { categoryId: food.id, subcategoryId: bread.id, estimated: true });
  await op(f.a, a.id, -700, "2026-12-04", { categoryId: fun.id });
  await op(f.a, a.id, -300, "2026-11-04", { categoryId: food.id });
  const { status, body } = await summary(f.a);
  expect(status).toBe(200);
  // Bread: 5000 spent + 15000 remainder; Food (no subcategory): the 30000 of the category Budget, with no operation.
  expect(cell(body.rows, "2026-12", food.id, bread.id)).toEqual({ month: "2026-12", categoryId: food.id, subcategoryId: bread.id, direction: "out", total: 20000, estimated: 1, remainder: 15000, planned: 15000 });
  expect(cell(body.rows, "2026-12", food.id)).toMatchObject({ total: 30000, estimated: 0, remainder: 30000 });
  // Other cells: no remainder, exact sums as before. Past months have none.
  expect(cell(body.rows, "2026-12", fun.id)).toEqual({ month: "2026-12", categoryId: fun.id, subcategoryId: null, direction: "out", total: 700, estimated: 0 });
  expect(cell(body.rows, "2026-11", food.id)).not.toHaveProperty("remainder");
  // January 2027 is a whole Budget each.
  expect(cell(body.rows, "2027-01", food.id)).toMatchObject({ total: 30000, remainder: 30000 });
  expect(cell(body.rows, "2027-01", food.id, bread.id)).toMatchObject({ total: 20000, remainder: 20000 });
  // Nothing is added to the income side.
  expect(body.rows.filter((r: any) => r.direction === "in")).toEqual([]);
});

test("Summary: only the months that end inside the period, the selected accounts and the currency count; non-projected Budgets add nothing", async () => {
  const { f, cat, acc, create, summary } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const a = await acc(f.a, "A");
  const b = await acc(f.a, "B");
  const usd = await acc(f.a, "U", "USD");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await create(f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 2000 });
  await create(f.a, { categoryId: food.id, currency: "USD", period: "month", amount: 7000, projected: true, accountId: usd.id });
  // A period over: no remainder.
  expect((await summary(f.a, "from=2026-01-01&to=2026-11-30&currency=EUR")).body.rows).toEqual([]);
  // A period ending mid-December does not reach the December remainder (dated the 31st).
  expect((await summary(f.a, "from=2026-12-01&to=2026-12-30&currency=EUR")).body.rows).toEqual([]);
  expect(cell((await summary(f.a, "from=2026-12-01&to=2026-12-31&currency=EUR")).body.rows, "2026-12", food.id)).toMatchObject({ total: 1000, remainder: 1000 });
  // The selection: the carrying account, or another one.
  expect((await summary(f.a, `from=2026-12-01&to=2026-12-31&currency=EUR&accountId=${a.id}`)).body.rows).toHaveLength(1);
  expect((await summary(f.a, `from=2026-12-01&to=2026-12-31&currency=EUR&accountId=${b.id}`)).body.rows).toEqual([]);
  // The currency: each table holds its own.
  expect(cell((await summary(f.a, "from=2026-12-01&to=2026-12-31&currency=USD")).body.rows, "2026-12", food.id)).toMatchObject({ total: 7000, remainder: 7000 });
});

test("Summary: the horizon notice also covers a Projected Budget; today is validated", async () => {
  const { f, cat, acc, create, revise, summary } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  expect((await summary(f.a)).body.recurrenceHorizon).toBeNull();
  const made = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000 });
  expect((await summary(f.a)).body.recurrenceHorizon).toBeNull();
  await revise(f.a, made.id, { projected: true, accountId: a.id });
  expect((await summary(f.a)).body.recurrenceHorizon).toBe("2027-12-31");
  await revise(f.a, made.id, { active: false, month: "2027-01" });
  expect((await summary(f.a)).body.recurrenceHorizon).toBeNull();
  expect((await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=EUR&today=nope")).status).toBe(400);
});

test("Summary: the horizon notice follows the revision in force at the horizon, not the last one", async () => {
  const { f, cat, acc, create, revise, summary } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  const made = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  // Turned off after the horizon (December 2027): the Budget is still projected at the horizon.
  await revise(f.a, made.id, { active: false, month: "2028-03" });
  expect((await summary(f.a)).body.recurrenceHorizon).toBe("2027-12-31");
  // A projected revision that only starts after the horizon does not count.
  const later = await create(f.a, { categoryId: (await cat(f.a, "Fun")).id, currency: "EUR", period: "month", amount: 500, startMonth: "2026-12" });
  await revise(f.a, later.id, { projected: true, accountId: a.id, month: "2028-03" });
  await revise(f.a, made.id, { active: false, month: "2027-06" });
  expect((await summary(f.a)).body.recurrenceHorizon).toBeNull();
});
