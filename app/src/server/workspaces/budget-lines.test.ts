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
    // In time a line comes after the operations of its day: above them by descending date, below them by ascending date.
    if (dir === "desc") expect(expected.indexOf("L2026-12-31")).toBeLessThan(expected.indexOf("2026-12-31"));
    else expect(expected.indexOf("L2026-12-31")).toBeGreaterThan(expected.indexOf("2026-12-31"));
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

// ---- Running balance of an account list: the lines count in it ----

/** An account with an opening balance of 10,000, as the balance tests need one that is not 0. */
const accountWithBalance = async (api: any, w: any, u: IsolationUser, name: string) =>
  (await api(u, "POST", w(u, "/accounts"), { name, currency: "EUR", openingBalance: 10000 })).body;

/** The whole list of an account, page by page, as `[id, kind, date, amount, balance]` in display order (a line's amount is minus its remainder). */
async function walk(list: any, accountId: string, dir: string, size: number) {
  const out: { id: string; line: boolean; date: string; amount: number; balance: number | null }[] = [];
  for (let page = 1; ; page++) {
    const p = await list(`&accountId=${accountId}&dir=${dir}&pageSize=${size}&page=${page}`);
    expect(p.hasRunningBalance).toBe(true);
    let i = 0;
    for (let k = 0; k <= p.operations.length; k++) {
      while (i < p.budgetLines.length && p.budgetLines[i].at === k) {
        const l = p.budgetLines[i++];
        out.push({ id: l.id, line: true, date: l.date, amount: -l.remainder, balance: l.balance });
      }
      if (k < p.operations.length) out.push({ id: p.operations[k].id, line: false, date: p.operations[k].date, amount: p.operations[k].amount, balance: p.operations[k].runningBalance });
    }
    if (page * size >= p.total) break;
  }
  return out;
}

async function balanceFixture() {
  const t = await fresh();
  const food = await t.cat(t.f.a);
  const a = await accountWithBalance(t.api, t.w, t.f.a, "A");
  // 1,000 a month on A, from this month (2026-12) to the horizon (2027-12): 13 lines. No operation of the Category, so each line is 1,000.
  await t.create(t.f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await t.op(t.f.a, a.id, -100, "2026-12-02");
  await t.op(t.f.a, a.id, -50, "2026-12-31");
  await t.op(t.f.a, a.id, -30, "2027-01-15");
  await t.op(t.f.a, a.id, 200, "2027-02-10");
  return { ...t, food, a, forAccount: (q = "") => t.list(t.f.a, `&accountId=${a.id}${q}`) };
}

test("a line has its own balance and the operations after it count it, by descending date", async () => {
  const { forAccount } = await balanceFixture();
  const page = await forAccount("&dir=desc&pageSize=50");
  expect(page.hasRunningBalance).toBe(true);
  const line = (date: string) => page.budgetLines.find((l: any) => l.date === date);
  const op = (date: string) => page.operations.find((o: any) => o.date === date);
  expect(op("2026-12-02").runningBalance).toBe(9900);
  // By descending date a line shows above the operations of its day: it comes after them in time.
  expect(op("2026-12-31").runningBalance).toBe(9850);
  expect(line("2026-12-31").balance).toBe(8850);
  expect(op("2027-01-15").runningBalance).toBe(8820);
  expect(line("2027-01-31").balance).toBe(7820);
  expect(op("2027-02-10").runningBalance).toBe(8020);
  expect(line("2027-02-28").balance).toBe(7020);
  expect(line("2027-12-31").balance).toBe(10000 - 100 - 50 - 30 + 200 - 13 * 1000);
});

test("by ascending date the line comes after the operations of its day, with the same balances as by descending date", async () => {
  const { forAccount } = await balanceFixture();
  const page = await forAccount("&dir=asc&pageSize=50");
  const op = (date: string) => page.operations.find((o: any) => o.date === date);
  const line = (date: string) => page.budgetLines.find((l: any) => l.date === date);
  expect(op("2026-12-31").runningBalance).toBe(9850);
  expect(line("2026-12-31").balance).toBe(8850);
  expect(op("2027-01-15").runningBalance).toBe(8820);
  expect(line("2027-01-31").balance).toBe(7820);
  expect(op("2027-02-10").runningBalance).toBe(8020);
});

test("balances read top to bottom are coherent with the display, in both directions and on every page size", async () => {
  const { a, list, f } = await balanceFixture();
  const forList = (q: string) => list(f.a, q);
  for (const dir of ["desc", "asc"]) {
    const whole = await walk(forList, a.id, dir, 50);
    expect(whole).toHaveLength(4 + 13);
    // Each row's balance is the one of the row before it (in time) plus its amount: down the page by descending date, up it by ascending date.
    for (let i = 0; i + 1 < whole.length; i++) {
      const [later, earlier] = dir === "desc" ? [whole[i], whole[i + 1]] : [whole[i + 1], whole[i]];
      expect(later.balance! - earlier.balance!).toBe(later.amount);
    }
    expect(whole[0].balance).toBe(dir === "desc" ? 10000 - 100 - 50 - 30 + 200 - 13000 : 9900);
    for (const size of [1, 6]) expect(await walk(forList, a.id, dir, size)).toEqual(whole);
  }
});

test("the last balance of a wide period is the Projected balance of the account on that day", async () => {
  const { f, projected, forAccount } = await balanceFixture();
  const page = await forAccount("&dir=desc&pageSize=50");
  const first = page.budgetLines.find((l: any) => l.at === 0);
  expect(first.date).toBe("2027-12-31");
  expect((await projected(f.a, first.date))["A"][0]).toBe(first.balance);
  // And every line is the Projected balance at its own date.
  for (const date of ["2026-12-31", "2027-01-31", "2027-06-30"]) {
    expect((await projected(f.a, date))["A"][0]).toBe(page.budgetLines.find((l: any) => l.date === date).balance);
  }
});

test("a spent month still has its line, and its balance follows the operations of the Category", async () => {
  const { f, food, a, op, forAccount } = await balanceFixture();
  await op(f.a, a.id, -1500, "2026-12-20", { categoryId: food.id });
  const page = await forAccount("&dir=desc&pageSize=50");
  const dec = page.budgetLines.find((l: any) => l.date === "2026-12-31");
  expect(dec.remainder).toBe(0);
  expect(dec.balance).toBe(10000 - 100 - 1500 - 50);
});

test("a Budget that is not Projected, or carried by another account, changes no balance", async () => {
  const { f, api, w, cat, acc, op, create, list } = await fresh();
  const food = await cat(f.a);
  const a = await accountWithBalance(api, w, f.a, "A");
  const b = await acc(f.a, "B");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: false });
  await op(f.a, a.id, -100, "2026-12-02");
  await op(f.a, a.id, -50, "2027-01-15");
  const none = await list(f.a, `&accountId=${a.id}&dir=desc`);
  expect(none.budgetLines).toEqual([]);
  expect(none.operations.map((o: any) => o.runningBalance)).toEqual([9850, 9900]);
  // Projected, but on account B: A's list has no line and keeps its balances.
  const other = (await cat(f.a, "Fun"));
  await create(f.a, { categoryId: other.id, currency: "EUR", period: "month", amount: 700, projected: true, accountId: b.id });
  const onA = await list(f.a, `&accountId=${a.id}&dir=desc`);
  expect(onA.budgetLines).toEqual([]);
  expect(onA.operations.map((o: any) => o.runningBalance)).toEqual([9850, 9900]);
  const onB = await list(f.a, `&accountId=${b.id}&dir=desc`);
  expect(onB.budgetLines).toHaveLength(13);
  expect(onB.budgetLines[0].balance).toBe(-13 * 700);
  expect(onB.budgetLines[12].balance).toBe(-700);
});

test("no balance without a running balance: another sort, a filter, all the accounts", async () => {
  const { a, forAccount, list, f } = await balanceFixture();
  for (const q of ["&sort=amount&dir=asc", "&direction=out", "&cleared=no", "&q=x"]) {
    const page = await forAccount(q);
    expect(page.hasRunningBalance).toBe(false);
    expect(page.operations.every((o: any) => o.runningBalance === null)).toBe(true);
    expect(page.budgetLines.every((l: any) => l.balance === null)).toBe(true);
  }
  const all = await list(f.a, "&dir=desc");
  expect(all.hasRunningBalance).toBe(false);
  expect(all.budgetLines.length).toBeGreaterThan(0);
  expect(all.budgetLines.every((l: any) => l.balance === null)).toBe(true);
  void a;
});

test("a bounded period keeps the balance of its lines", async () => {
  const { forAccount } = await balanceFixture();
  const bounded = await forAccount("&dir=desc&to=2027-01-31");
  expect(bounded.hasRunningBalance).toBe(true);
  expect(bounded.budgetLines.map((l: any) => l.balance)).toEqual([7820, 8850]);
});

/** Two Budgets whose lines fall on the same days, and operations on the last day of a month. */
async function sameDayFixture() {
  const t = await fresh();
  const food = await t.cat(t.f.a, "Food");
  const fun = await t.cat(t.f.a, "Fun");
  const a = await accountWithBalance(t.api, t.w, t.f.a, "A");
  await t.create(t.f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1000, projected: true, accountId: a.id });
  await t.create(t.f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 300, projected: true, accountId: a.id });
  await t.op(t.f.a, a.id, -100, "2026-12-15");
  await t.op(t.f.a, a.id, -40, "2026-12-31");
  await t.op(t.f.a, a.id, 10, "2026-12-31");
  await t.op(t.f.a, a.id, -5, "2027-01-04");
  return { ...t, a };
}

test("one order in time: every row has the same balance in both directions, the lines of a day after its operations", async () => {
  const { a, list, f } = await sameDayFixture();
  const forList = (q: string) => list(f.a, `${q}&to=2027-01-31`);
  const desc = await walk(forList, a.id, "desc", 50);
  const asc = await walk(forList, a.id, "asc", 50);
  expect(desc).toHaveLength(asc.length);
  expect(desc.filter((r) => r.line).length).toBeGreaterThanOrEqual(4);
  // The descending list is the exact inverse of the ascending one, balances included.
  expect(desc.map((r) => [r.id, r.balance])).toEqual(asc.map((r) => [r.id, r.balance]).reverse());
  // On the last day of December: the two operations, then the two lines (in time), whichever the direction.
  const day = asc.filter((r) => r.date === "2026-12-31");
  expect(day.map((r) => r.line)).toEqual([false, false, true, true]);
  // Along the whole list, each row = the previous one in time + its amount (the first starts from the opening balance).
  let before = 10000;
  for (const r of asc) {
    expect(r.balance).toBe(before + r.amount);
    before = r.balance!;
  }
  // The same through the pages, one row at a time.
  for (const dir of ["asc", "desc"]) expect(await walk(forList, a.id, dir, 1)).toEqual(dir === "asc" ? asc : desc);
});

test("the lines of a day read upwards in the descending list are chronological: by ascending id from the top", async () => {
  const { a, list, f } = await sameDayFixture();
  const desc = await list(f.a, `&accountId=${a.id}&dir=desc&pageSize=50&to=2027-01-31`);
  const top = desc.budgetLines.filter((l: any) => l.date === "2026-12-31");
  expect(top).toHaveLength(2);
  expect(top[0].id.localeCompare(top[1].id)).toBeLessThan(0);
  // Top to bottom the balance rises: the lower line comes first in time, the upper one is taken off after it.
  expect(top[1].balance! - top[0].balance!).toBe(top[0].remainder);
});
