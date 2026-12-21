import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { utcToday } from "./schedules";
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
  const transfer = async (u: IsolationUser, sourceAccountId: string, targetAccountId: string, amount: number, date: string, extra: Record<string, unknown> = {}) => {
    const res = await api(u, "POST", `${base(u)}/transfers`, { sourceAccountId, targetAccountId, amount, date, ...extra });
    expect(res.status).toBe(201);
  };
  return { f, api, base, account, category, subcategory, op, summary, transfer };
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

  const res = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=EUR&today=2026-12-31");
  expect(res.status).toBe(200);
  const key = (r: any) => `${r.month}|${r.categoryId}|${r.subcategoryId}|${r.direction}`;
  const rows = [...res.body.rows].sort((x: any, y: any) => key(x).localeCompare(key(y)));
  expect(rows).toEqual(
    [
      { month: "2026-01", categoryId: health, subcategoryId: dentist, direction: "out", total: 3050, estimated: 0 },
      { month: "2026-01", categoryId: health, subcategoryId: null, direction: "in", total: 700, estimated: 0 },
      { month: "2026-03", categoryId: null, subcategoryId: null, direction: "out", total: 300, estimated: 0 },
      { month: "2026-12", categoryId: null, subcategoryId: null, direction: "in", total: 12345, estimated: 0 },
    ].sort((x, y) => key(x).localeCompare(key(y))),
  );
  expect(res.body).toMatchObject({ from: "2026-01-01", to: "2026-12-31", currency: "EUR" });

  const dollars = await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=USD");
  expect(dollars.body.rows).toEqual([{ month: "2026-01", categoryId: null, subcategoryId: null, direction: "out", total: 999, estimated: 0 }]);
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

test("a transfer inside the selection (or without selection) counts nowhere: not in a category, not in 'no category', not in the transfer series", async () => {
  const { f, account, op, summary, transfer } = await fresh();
  const one = await account(f.a, "Courant");
  const two = await account(f.a, "Livret");
  await op(f.a, one, -1000, "2026-01-05");
  await transfer(f.a, one, two, 5000, "2026-01-10");
  const jan = "from=2026-01-01&to=2026-12-31&currency=EUR";
  const clean = [{ month: "2026-01", categoryId: null, subcategoryId: null, direction: "out", total: 1000, estimated: 0 }];
  for (const query of [jan, `${jan}&accountId=${one}&accountId=${two}`]) {
    const res = await summary(f.a, query);
    expect(res.body.rows).toEqual(clean);
    expect(res.body.transfers).toEqual([]);
  }
});

test("a transfer with one side in the selection is a signed net per month and counterpart account, the other side being outside", async () => {
  const { f, account, op, summary, transfer } = await fresh();
  const current = await account(f.a, "Courant");
  const savings = await account(f.a, "Livret");
  const cash = await account(f.a, "Espèces");
  const usd = await account(f.a, "Dollars", "USD");
  const usd2 = await account(f.a, "Dollars 2", "USD");
  await op(f.a, current, -1000, "2026-01-05");
  // Out to the savings, then back in the same month: one net (-5000 + 1200).
  await transfer(f.a, current, savings, 5000, "2026-01-10");
  await transfer(f.a, savings, current, 1200, "2026-01-20", { cleared: true });
  // Another month, a future one, another counterpart; the cash comes in.
  await transfer(f.a, current, savings, 700, "2026-03-31");
  await transfer(f.a, cash, current, 300, "2026-01-02");
  // The two sides are inside: nothing, even with a third account outside.
  await transfer(f.a, current, cash, 111, "2026-02-02");
  await transfer(f.a, usd, usd2, 900, "2026-01-10");
  // Out of the period.
  await transfer(f.a, current, savings, 42, "2025-12-31");
  await transfer(f.a, current, savings, 43, "2027-01-01");
  const period = "from=2026-01-01&to=2026-12-31&currency=EUR";
  const key = (r: any) => `${r.month}|${r.accountId}`;
  const sorted = (rows: any[]) => [...rows].sort((x, y) => key(x).localeCompare(key(y)));
  const res = await summary(f.a, `${period}&accountId=${current}`);
  expect(sorted(res.body.transfers)).toEqual(
    sorted([
      { month: "2026-01", accountId: savings, total: -3800, estimated: 0 },
      { month: "2026-01", accountId: cash, total: 300, estimated: 0 },
      { month: "2026-02", accountId: cash, total: -111, estimated: 0 },
      { month: "2026-03", accountId: savings, total: -700, estimated: 0 },
    ]),
  );
  expect(res.body.rows).toEqual([{ month: "2026-01", categoryId: null, subcategoryId: null, direction: "out", total: 1000, estimated: 0 }]);
  // The savings side: the mirror image, the other accounts being outside.
  const mirror = await summary(f.a, `${period}&accountId=${savings}`);
  expect(sorted(mirror.body.transfers)).toEqual(
    sorted([
      { month: "2026-01", accountId: current, total: 3800, estimated: 0 },
      { month: "2026-03", accountId: current, total: 700, estimated: 0 },
    ]),
  );
  expect(mirror.body.rows).toEqual([]);
  // Two accounts selected: only what crosses the selection's border.
  const two = await summary(f.a, `${period}&accountId=${current}&accountId=${cash}`);
  expect(sorted(two.body.transfers)).toEqual(sorted([{ month: "2026-01", accountId: savings, total: -3800, estimated: 0 }, { month: "2026-03", accountId: savings, total: -700, estimated: 0 }]));
  // A month whose flows cancel out has no row.
  await transfer(f.a, savings, current, 700, "2026-03-15");
  const net = await summary(f.a, `${period}&accountId=${current}`);
  expect(net.body.transfers.filter((t: any) => t.month === "2026-03")).toEqual([]);
  // The days are those of the period.
  const day = await summary(f.a, `from=2026-01-10&to=2026-01-10&currency=EUR&accountId=${current}`);
  expect(day.body.transfers).toEqual([{ month: "2026-01", accountId: savings, total: -5000, estimated: 0 }]);
  // Another currency: its own accounts only.
  expect((await summary(f.a, `${period.replace("EUR", "USD")}&accountId=${usd}`)).body.transfers).toEqual([{ month: "2026-01", accountId: usd2, total: -900, estimated: 0 }]);
});

test("income - expenses + crossing transfers is the change of the balance of the selection, for every selection of a mixed data set", async () => {
  const { f, account, op, summary, transfer } = await fresh();
  const ids = [await account(f.a, "A"), await account(f.a, "B"), await account(f.a, "C")];
  const moves: { account: string; amount: number; date: string }[] = [];
  let seed = 7;
  const next = (n: number) => ((seed = (seed * 48271) % 2147483647) % n);
  const date = () => `2026-${String(1 + next(12)).padStart(2, "0")}-${String(1 + next(28)).padStart(2, "0")}`;
  for (let i = 0; i < 40; i++) {
    const [account_, amount, day] = [ids[next(3)], (next(2) === 0 ? -1 : 1) * (1 + next(9000)), date()];
    await op(f.a, account_, amount, day);
    moves.push({ account: account_, amount, date: day });
  }
  for (let i = 0; i < 25; i++) {
    const from = next(3);
    const to = (from + 1 + next(2)) % 3;
    const [amount, day] = [1 + next(9000), date()];
    await transfer(f.a, ids[from], ids[to], amount, day);
    moves.push({ account: ids[from], amount: -amount, date: day }, { account: ids[to], amount, date: day });
  }
  for (const selection of [[ids[0]], [ids[1]], [ids[0], ids[1]], [ids[1], ids[2]], ids]) {
    const res = await summary(f.a, `from=2026-01-01&to=2026-12-31&currency=EUR${selection.map((id) => `&accountId=${id}`).join("")}`);
    const sum = (rows: any[], pick: (r: any) => number) => rows.reduce((n, r) => n + pick(r), 0);
    const balance = sum(res.body.rows, (r) => (r.direction === "in" ? r.total : -r.total)) + sum(res.body.transfers, (t) => t.total);
    expect(balance).toBe(moves.filter((m) => selection.includes(m.account)).reduce((n, m) => n + m.amount, 0));
  }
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
  expect(res.body.rows).toEqual([{ month: "2026-02", categoryId: null, subcategoryId: null, direction: "in", total: 1_999_999_999_998 + 4, estimated: 0 }]);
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

test("each cell counts its estimated operations beside its exact sum, transfers included; an exact future occurrence is not counted", async () => {
  const { f, account, category, op, summary, transfer } = await fresh();
  const eur = await account(f.a, "Courant");
  const savings = await account(f.a, "Livret");
  const usd = await account(f.a, "Dollars", "USD");
  const food = await category(f.a, "Courses");
  await op(f.a, eur, -1000, "2026-01-05", { categoryId: food, estimated: true });
  await op(f.a, eur, -250, "2026-01-06", { categoryId: food, estimated: true });
  await op(f.a, eur, -50, "2026-01-07", { categoryId: food });
  await op(f.a, eur, -70, "2026-02-01", { categoryId: food });
  await op(f.a, eur, -80, "2099-02-01", { categoryId: food });
  await op(f.a, eur, 500, "2026-01-08", { categoryId: food, estimated: true });
  await op(f.a, eur, -9, "2025-12-31", { estimated: true });
  await op(f.a, eur, -9, "2027-01-01", { estimated: true });
  await op(f.a, usd, -5, "2026-01-05", { estimated: true });
  await transfer(f.a, eur, savings, 400, "2026-01-10", { estimated: true });
  await transfer(f.a, eur, savings, 100, "2026-01-11");
  await transfer(f.a, eur, savings, 60, "2026-02-11");
  const period = "from=2026-01-01&to=2026-12-31&currency=EUR";
  const key = (r: any) => `${r.month}|${r.direction}`;
  const res = await summary(f.a, `${period}&accountId=${eur}`);
  expect([...res.body.rows].sort((x: any, y: any) => key(x).localeCompare(key(y)))).toEqual([
    { month: "2026-01", categoryId: food, subcategoryId: null, direction: "in", total: 500, estimated: 1 },
    { month: "2026-01", categoryId: food, subcategoryId: null, direction: "out", total: 1300, estimated: 2 },
    { month: "2026-02", categoryId: food, subcategoryId: null, direction: "out", total: 70, estimated: 0 },
  ]);
  expect([...res.body.transfers].sort((x: any, y: any) => x.month.localeCompare(y.month))).toEqual([
    { month: "2026-01", accountId: savings, total: -500, estimated: 1 },
    { month: "2026-02", accountId: savings, total: -60, estimated: 0 },
  ]);
  // The sums are those of an answer without any estimated operation: the counter is beside them, never in them.
  expect((await summary(f.a, period)).body.rows.find((r: any) => r.direction === "out" && r.month === "2026-01").total).toBe(1300);
  expect((await summary(f.a, "from=2026-01-01&to=2026-12-31&currency=USD")).body.rows).toEqual([{ month: "2026-01", categoryId: null, subcategoryId: null, direction: "out", total: 5, estimated: 1 }]);
});

test("the answer carries the horizon of the recurrences while a Schedule is open ended, null otherwise, and reading creates no row", async () => {
  const { f, api, base, account, summary } = await fresh();
  const acc = await account(f.a, "Courant");
  const countRows = async () => {
    const [ops, schedules] = await Promise.all([api(f.a, "GET", `${base(f.a)}/operations?pageSize=1`), api(f.a, "GET", `${base(f.a)}/schedules`)]);
    return [ops.body.total, schedules.body.length];
  };
  const horizon = `${Number(utcToday().slice(0, 4)) + 1}-12-31`;
  expect((await summary(f.a, "from=2026-01-01&to=2026-12-31")).body.recurrenceHorizon).toBeNull();
  const ended = await api(f.a, "POST", `${base(f.a)}/schedules`, { accountId: acc, amount: -500, startDate: utcToday(), frequency: "month", occurrences: 3, description: "Fini" });
  expect(ended.status).toBe(201);
  expect((await summary(f.a, "from=2026-01-01&to=2026-12-31")).body.recurrenceHorizon).toBeNull(); // its last Occurrence is within the horizon
  const open = await api(f.a, "POST", `${base(f.a)}/schedules`, { accountId: acc, amount: -900, startDate: utcToday(), frequency: "month", description: "Sans fin" });
  expect(open.status).toBe(201);
  const before = await countRows();
  const read = await summary(f.a, "from=2026-01-01&to=2030-12-31");
  expect(read.status).toBe(200);
  expect(read.body.recurrenceHorizon).toBe(horizon);
  expect(await countRows()).toEqual(before);
  // Isolation: another workspace has no Schedule.
  expect((await summary(f.b, "from=2026-01-01&to=2026-12-31")).body.recurrenceHorizon).toBeNull();
});

test("each cell carries the part of its sum that is planned (dated after today: future Operations and Occurrences), transfers included; absent when none", async () => {
  const { f, api, base, account, category, op, summary, transfer } = await fresh();
  const eur = await account(f.a, "Courant");
  const savings = await account(f.a, "Livret");
  const food = await category(f.a, "Courses");
  await op(f.a, eur, -1000, "2026-06-10", { categoryId: food });
  await op(f.a, eur, -400, "2026-06-15", { categoryId: food });
  await op(f.a, eur, -250, "2026-06-16", { categoryId: food, estimated: true });
  await op(f.a, eur, -70, "2026-07-01", { categoryId: food });
  await op(f.a, eur, 900, "2026-06-20", { categoryId: food });
  await transfer(f.a, eur, savings, 300, "2026-06-12");
  await transfer(f.a, eur, savings, 200, "2026-06-18");
  const schedule = await api(f.a, "POST", `${base(f.a)}/schedules`, { accountId: eur, amount: -500, startDate: "2026-08-05", frequency: "month", occurrences: 2, description: "Abonnement", categoryId: food });
  expect(schedule.status).toBe(201);
  const res = await summary(f.a, `from=2026-06-01&to=2026-08-31&currency=EUR&accountId=${eur}&today=2026-06-15`);
  const key = (r: any) => `${r.month}|${r.direction}`;
  expect([...res.body.rows].sort((x: any, y: any) => key(x).localeCompare(key(y)))).toEqual([
    { month: "2026-06", categoryId: food, subcategoryId: null, direction: "in", total: 900, estimated: 0, planned: 900 },
    { month: "2026-06", categoryId: food, subcategoryId: null, direction: "out", total: 1650, estimated: 1, planned: 250 },
    { month: "2026-07", categoryId: food, subcategoryId: null, direction: "out", total: 70, estimated: 0, planned: 70 },
    { month: "2026-08", categoryId: food, subcategoryId: null, direction: "out", total: 500, estimated: 0, planned: 500 },
  ]);
  expect([...res.body.transfers].sort((x: any, y: any) => x.month.localeCompare(y.month))).toEqual([{ month: "2026-06", accountId: savings, total: -500, estimated: 0, planned: -200 }]);
  // Nothing is after today: no `planned` key.
  const past = await summary(f.a, `from=2026-06-01&to=2026-06-30&currency=EUR&today=2026-12-31`);
  expect(past.body.rows.every((r: any) => !("planned" in r))).toBe(true);
});
