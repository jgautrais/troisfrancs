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
  const list = async (u: IsolationUser, query = "") => {
    const res = await api(u, "GET", w(u, `/operations?today=${TODAY}${query.includes("sort=") ? "" : "&sort=date"}${query.includes("dir=") ? "" : "&dir=desc"}${query.includes("to=") ? "" : "&to=2027-12-31"}${query}`));
    expect(res.status).toBe(200);
    return res.body;
  };
  const summary = (u: IsolationUser, query = "from=2026-01-01&to=2027-12-31&currency=EUR") => api(u, "GET", w(u, `/summary?${query}&today=${TODAY}`));
  return { f, api, w, cat, sub, acc, op, create, revise, projected, summary, list };
}



const keys = (page: any) => page.budgetLines.map((l: any) => `${l.date}|${l.accountName}|${l.remainder}|${l.limit}`);

test("a Projected Budget lists one line per month from the current one to the horizon, dated the last day, on its account only", async () => {
  const { f, cat, acc, op, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "Carrying");
  const b = await acc(f.a, "Other");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await op(f.a, a.id, -10000, "2026-12-02", { categoryId: food.id });
  const page = await list(f.a, "&pageSize=50");
  expect(keys(page).slice(0, 2)).toEqual(["2027-12-31|Carrying|50000|50000", "2027-11-30|Carrying|50000|50000"]);
  expect(page.budgetLines).toHaveLength(13);
  expect(page.total).toBe(14);
  expect(page.budgetLines.at(-1)).toMatchObject({ date: "2026-12-31", remainder: 40000, limit: 50000, period: "month", categoryName: "Food", subcategoryId: null, id: expect.stringMatching(/^budget:/) });
  expect(page.operations).toHaveLength(1);
  // Account filters: the carrying one, then another one.
  expect((await list(f.a, `&accountId=${a.id}`)).budgetLines).toHaveLength(13);
  expect((await list(f.a, `&accountId=${b.id}`)).budgetLines).toHaveLength(0);
  // Without `today` there is no line; a bad one is refused.
  expect((await f.as(f.a, `/api/workspaces/${f.a.workspaceId}/operations`)).status).toBe(200);
  expect((await f.as(f.a, `/api/workspaces/${f.a.workspaceId}/operations?today=nope`)).status).toBe(400);
});

test("no line for a month that is over, a Budget that is not projected, inactive or a period that does not reach the month end", async () => {
  const { f, cat, acc, create, revise, list } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: false });
  expect((await list(f.a)).budgetLines).toHaveLength(0);
  const b = await create(f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  expect((await list(f.a, "&from=2026-01-01&to=2026-12-30")).budgetLines).toHaveLength(0);
  expect((await list(f.a, "&from=2026-12-31&to=2026-12-31")).budgetLines).toHaveLength(1);
  expect((await list(f.a, "&from=2027-01-01&to=2027-02-27")).budgetLines.map((l: any) => l.month)).toEqual(["2027-01"]);
  await revise(f.a, b.id, { month: "2027-03", active: false });
  expect((await list(f.a)).budgetLines.map((l: any) => l.month)).toEqual(["2027-02", "2027-01", "2026-12"]);
});

test("filters: category (a subcategory Budget belongs to it), subcategory, currency, and the ones a line cannot match", async () => {
  const { f, cat, sub, acc, create, list } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const a = await acc(f.a, "A");
  const usd = await acc(f.a, "Dollars", "USD");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 300, projected: true, accountId: a.id });
  await create(f.a, { categoryId: food.id, currency: "USD", period: "month", amount: 700, projected: true, accountId: usd.id });
  const month = "&from=2026-12-01&to=2026-12-31";
  const count = async (q: string) => (await list(f.a, month + q)).budgetLines.length;
  expect(await count("")).toBe(3);
  expect(await count(`&categoryId=${food.id}`)).toBe(3);
  expect(await count(`&categoryId=${food.id}&subcategoryId=${bread.id}`)).toBe(1);
  expect(await count(`&categoryId=${food.id}&subcategoryId=none`)).toBe(2);
  expect(await count("&categoryId=none")).toBe(0);
  expect(await count("&currency=USD")).toBe(1);
  expect(await count("&direction=out")).toBe(3);
  expect(await count("&direction=in")).toBe(0);
  expect(await count("&cleared=yes")).toBe(0);
  expect(await count("&cleared=no")).toBe(0);
  expect(await count("&estimated=true")).toBe(0);
  expect(await count("&type=transfer")).toBe(0);
  expect(await count("&q=food")).toBe(0);
  expect(await count("&payeeId=none")).toBe(0);
  expect((await list(f.a, month + `&categoryId=${food.id}&subcategoryId=${bread.id}`)).budgetLines[0]).toMatchObject({ categoryName: "Food", subcategoryName: "Bread", remainder: 300 });
});

test("the lines count in the total and the pagination: every operation and line shows once, in order, whatever the page size", async () => {
  const { f, cat, acc, op, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  for (const date of ["2026-12-10", "2026-12-31", "2027-01-05", "2027-01-31", "2027-02-15", "2027-03-01", "2026-11-01"]) await op(f.a, a.id, -100, date, { description: date });
  for (const dir of ["desc", "asc"]) {
    const expected: string[] = [];
    const all = await list(f.a, `&dir=${dir}&pageSize=50&page=1`);
    expect(all.total).toBe(7 + 13);
    // Whole order from one page: rows and lines merged by `at`.
    const merged = (page: any) => {
      const out: string[] = [];
      const rows = page.operations.map((o: any) => o.date);
      const lines = page.budgetLines;
      let i = 0;
      for (let k = 0; k <= rows.length; k++) {
        while (i < lines.length && lines[i].at === k) out.push(`L${lines[i++].date}`);
        if (k < rows.length) out.push(rows[k]);
      }
      return out;
    };
    expected.push(...merged(all));
    expect(expected).toHaveLength(20);
    // A line comes before the operations of its day, whatever the direction.
    expect(expected.indexOf("L2026-12-31")).toBeLessThan(expected.indexOf("2026-12-31"));
    for (const size of [1, 3, 7, 50]) {
      const got: string[] = [];
      for (let page = 1; page <= Math.ceil(20 / size); page++) got.push(...merged(await list(f.a, `&dir=${dir}&pageSize=${size}&page=${page}`)));
      expect(got).toEqual(expected);
    }
  }
  // Another sort: the lines follow every operation, by date.
  const byAmount = await list(f.a, "&sort=amount&dir=asc&pageSize=50");
  expect(byAmount.budgetLines.every((l: any) => l.at === 7)).toBe(true);
});

test("the day sum counts the line, and is empty when the day mixes accounts", async () => {
  const { f, cat, acc, op, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  const b = await acc(f.a, "B");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await op(f.a, a.id, -100, "2026-12-31");
  await op(f.a, a.id, -50, "2027-01-30");
  await op(f.a, b.id, -20, "2027-01-31");
  const page = await list(f.a, "&from=2026-12-31&to=2027-01-31");
  // 2026-12-31: -100 and the remainder -1000, one account. 2027-01-31: two accounts. 2027-01-30: no line.
  expect(page.dayTotals).toEqual({ "2026-12-31": -1100, "2027-01-31": null, "2027-01-30": -50 });
  // Without the operation of the day: the line alone.
  expect((await list(f.a, "&from=2027-02-01&to=2027-02-28")).dayTotals).toEqual({ "2027-02-28": -1000 });
});

test("a Summary cell and the list filtered by the same category agree: the figure is the sum of the rows and lines", async () => {
  const { f, cat, acc, op, create, list, summary } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000, projected: true, accountId: a.id });
  await op(f.a, a.id, -10000, "2026-12-02", { categoryId: food.id });
  const cellTotal = (await summary(f.a, "from=2026-12-01&to=2026-12-31&currency=EUR")).body.rows.find((r: any) => r.categoryId === food.id && r.direction === "out").total;
  const page = await list(f.a, `&from=2026-12-01&to=2026-12-31&direction=out&categoryId=${food.id}`);
  const sum = page.operations.reduce((t: number, o: any) => t - o.amount, 0) + page.budgetLines.reduce((t: number, l: any) => t + l.remainder, 0);
  expect(sum).toBe(cellTotal);
});

test("isolation: another workspace never sees a line", async () => {
  const { f, cat, acc, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  expect((await list(f.a)).budgetLines.length).toBeGreaterThan(0);
  expect((await list(f.b)).budgetLines).toEqual([]);
});

test("a spent Budget still has its line, at 0 (the Summary has no remainder to show then)", async () => {
  const { f, cat, acc, op, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await acc(f.a, "A");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await op(f.a, a.id, -1500, "2026-12-02", { categoryId: food.id });
  const page = await list(f.a, "&from=2026-12-01&to=2026-12-31");
  expect(page.budgetLines).toHaveLength(1);
  expect(page.budgetLines[0]).toMatchObject({ remainder: 0, limit: 1000 });
  expect(page.dayTotals["2026-12-31"]).toBe(0);
});
