import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { workspaceMember } from "../db/schema";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createScope, type OperationInput } from "./scoped";
import { createIsolationFixture, type IsolationUser } from "./isolation";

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
  const scopeOf = (u: IsolationUser) => createScope(database, u.workspaceId);
  const account = async (u: IsolationUser, name: string, openingBalance = 0, currency = "EUR") => {
    const made = await scopeOf(u).accounts.insert({ name, color: "blue", currency, openingBalance });
    if (made === "name_taken") throw new Error("name taken");
    return made;
  };
  const addOp = async (u: IsolationUser, accountId: string, date: string, amount: number, extra: Partial<OperationInput> = {}) => {
    const made = await scopeOf(u).operations.insert({ accountId, amount, date, description: "Op", ...extra });
    if (!made) throw new Error("operation refused");
    return made;
  };
  const list = async (u: IsolationUser, query: string) => {
    const res = await f.as(u, `/api/workspaces/${u.workspaceId}/accounts${query}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { f, database, scopeOf, account, addOp, list };
}

const TODAY = "2026-06-15";

test("an account without operation has balance = cleared balance = opening balance", async () => {
  const { f, account, list } = await fresh();
  await account(f.a, "Courant", 100000);
  const { status, body } = await list(f.a, `?today=${TODAY}&until=2026-12-31`);
  expect(status).toBe(200);
  expect(body.accounts[0]).toMatchObject({ openingBalance: 100000, balance: 100000, clearedBalance: 100000, projectedBalance: 100000 });
});

test("balance counts the operations up to and including today, the projected balance up to until", async () => {
  const { f, account, addOp, list } = await fresh();
  const acc = await account(f.a, "Courant", 100000);
  await addOp(f.a, acc.id, "2026-06-14", 5000);
  await addOp(f.a, acc.id, TODAY, -2000);
  await addOp(f.a, acc.id, "2026-06-16", 700);
  const { body } = await list(f.a, `?today=${TODAY}&until=2026-06-17`);
  expect(body.accounts[0]).toMatchObject({ balance: 103000, projectedBalance: 103700 });
  expect(body.totals).toEqual([{ currency: "EUR", balance: 103000, projectedBalance: 103700, projectedEstimated: false }]);
  // until is inclusive and may equal today
  expect((await list(f.a, `?today=${TODAY}&until=${TODAY}`)).body.accounts[0].projectedBalance).toBe(103000);
  expect((await list(f.a, `?today=${TODAY}&until=2026-06-16`)).body.accounts[0].projectedBalance).toBe(103700);
});

test("without until there is no projected balance", async () => {
  const { f, account, list } = await fresh();
  await account(f.a, "Courant", 10);
  const { body } = await list(f.a, `?today=${TODAY}`);
  expect(body.accounts[0].projectedBalance ?? null).toBeNull();
  expect(body.totals[0].projectedBalance ?? null).toBeNull();
});

test("cleared balance counts the cleared operations whatever their date, and does not depend on today", async () => {
  const { f, account, addOp, list, scopeOf } = await fresh();
  const acc = await account(f.a, "Courant", 1000);
  const past = await addOp(f.a, acc.id, "2026-06-01", -300, { cleared: true });
  await addOp(f.a, acc.id, "2026-06-02", -50);
  await addOp(f.a, acc.id, "2027-01-10", 900, { cleared: true });
  let { body } = await list(f.a, `?today=${TODAY}`);
  expect(body.accounts[0]).toMatchObject({ balance: 650, clearedBalance: 1600 });
  expect((await list(f.a, `?today=2020-01-01`)).body.accounts[0].clearedBalance).toBe(1600);
  // Clearing or unclearing changes the cleared balance only.
  await scopeOf(f.a).operations.update(past.id, { cleared: false });
  ({ body } = await list(f.a, `?today=${TODAY}`));
  expect(body.accounts[0]).toMatchObject({ balance: 650, clearedBalance: 1900 });
});

test("until at the end of a month and of a year", async () => {
  const { f, account, addOp, list } = await fresh();
  const acc = await account(f.a, "Courant", 0);
  await addOp(f.a, acc.id, "2026-06-30", 1);
  await addOp(f.a, acc.id, "2026-07-01", 10);
  await addOp(f.a, acc.id, "2026-12-31", 100);
  await addOp(f.a, acc.id, "2027-01-01", 1000);
  expect((await list(f.a, `?today=${TODAY}&until=2026-06-30`)).body.accounts[0].projectedBalance).toBe(1);
  expect((await list(f.a, `?today=${TODAY}&until=2026-12-31`)).body.accounts[0].projectedBalance).toBe(111);
  expect((await list(f.a, `?today=${TODAY}&until=2027-01-01`)).body.accounts[0].projectedBalance).toBe(1111);
});

test("the period net is income minus expenses from `from` to `until`, transfers excluded, per account and per currency", async () => {
  const { f, account, addOp, list, scopeOf } = await fresh();
  const cur = await account(f.a, "Courant", 1000);
  const sav = await account(f.a, "Livret", 0);
  const usd = await account(f.a, "Dollars", 0, "USD");
  await addOp(f.a, cur.id, "2026-05-31", 9000);
  await addOp(f.a, cur.id, "2026-06-01", 5000);
  await addOp(f.a, cur.id, "2026-06-20", -1200);
  await addOp(f.a, cur.id, "2026-06-30", -300);
  await addOp(f.a, cur.id, "2026-07-01", -7000);
  await addOp(f.a, usd.id, "2026-06-10", -40);
  await scopeOf(f.a).transfers.insert({ sourceAccountId: cur.id, targetAccountId: sav.id, amount: 800, date: "2026-06-10", description: null, cleared: false });
  const { body } = await list(f.a, `?today=${TODAY}&from=2026-06-01&until=2026-06-30`);
  const by = (id: string) => body.accounts.find((a: any) => a.id === id);
  expect(by(cur.id).periodNet).toBe(3500);
  expect(by(sav.id).periodNet).toBe(0);
  expect(by(usd.id).periodNet).toBe(-40);
  expect(body.totals).toEqual([
    expect.objectContaining({ currency: "EUR", periodNet: 3500 }),
    expect.objectContaining({ currency: "USD", periodNet: -40 }),
  ]);
  // The balance still counts the transfer.
  expect(by(cur.id).projectedBalance).toBe(1000 + 9000 + 5000 - 1200 - 300 - 800);
  // Without `from` there is no period net.
  const bare = await list(f.a, `?today=${TODAY}&until=2026-06-30`);
  expect(bare.body.accounts[0].periodNet ?? null).toBeNull();
  expect(bare.body.totals[0].periodNet ?? null).toBeNull();
});

const setPref = (f: any, u: any, value: boolean) =>
  f.as(u, "/api/me/preferences", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ transfersInNet: value }) });

test("transfersInNet off: the net is the same as without the preference (transfers excluded)", async () => {
  const { f, account, addOp, scopeOf, list } = await fresh();
  const cur = await account(f.a, "Courant", 1000);
  const sav = await account(f.a, "Livret", 0);
  await addOp(f.a, cur.id, "2026-06-05", 5000);
  await scopeOf(f.a).transfers.insert({ sourceAccountId: cur.id, targetAccountId: sav.id, amount: 800, date: "2026-06-10", description: null, cleared: false });
  expect((await setPref(f, f.a, false)).status).toBe(200);
  const { body } = await list(f.a, `?today=${TODAY}&from=2026-06-01&until=2026-06-30`);
  expect(body.accounts.find((a: any) => a.id === cur.id).periodNet).toBe(5000);
  expect(body.accounts.find((a: any) => a.id === sav.id).periodNet).toBe(0);
});

test("transfersInNet on: each side of a transfer counts on its account, the net equals the balance change, the currency total is unchanged", async () => {
  const { f, account, addOp, scopeOf, list } = await fresh();
  const cur = await account(f.a, "Courant", 1000);
  const sav = await account(f.a, "Livret", 200);
  await addOp(f.a, cur.id, "2026-05-31", 9000);
  await addOp(f.a, cur.id, "2026-06-05", 5000);
  await addOp(f.a, cur.id, "2026-06-20", -1200);
  await scopeOf(f.a).transfers.insert({ sourceAccountId: cur.id, targetAccountId: sav.id, amount: 800, date: "2026-06-10", description: null, cleared: false });
  const q = `?today=${TODAY}&from=2026-06-01&until=2026-06-30`;
  const off = (await list(f.a, q)).body;
  expect((await setPref(f, f.a, true)).status).toBe(200);
  const on = (await list(f.a, q)).body;
  const by = (b: any, id: string) => b.accounts.find((a: any) => a.id === id);
  expect(by(on, cur.id).periodNet).toBe(5000 - 1200 - 800);
  expect(by(on, sav.id).periodNet).toBe(800);
  // Net = change of the balance over the period (balance at the end minus balance the day before `from`).
  const before = (await list(f.a, `?today=2026-05-01&until=2026-05-31`)).body;
  for (const a of [cur, sav]) expect(by(on, a.id).projectedBalance - by(before, a.id).projectedBalance).toBe(by(on, a.id).periodNet);
  expect(on.totals[0].periodNet).toBe(off.totals[0].periodNet);
  expect(on.totals[0].periodNet).toBe(3800);
});

test("two users of one workspace each see the net of their own preference", async () => {
  const { f, database, account, scopeOf, list } = await fresh();
  const cur = await account(f.a, "Courant", 0);
  const sav = await account(f.a, "Livret", 0);
  await scopeOf(f.a).transfers.insert({ sourceAccountId: cur.id, targetAccountId: sav.id, amount: 800, date: "2026-06-10", description: null, cleared: false });
  await database.db.insert(workspaceMember).values({ workspaceId: f.a.workspaceId, userId: f.b.userId, role: "owner" });
  await setPref(f, f.a, true);
  await setPref(f, f.b, false);
  const url = `/api/workspaces/${f.a.workspaceId}/accounts?today=${TODAY}&from=2026-06-01&until=2026-06-30`;
  const net = async (u: any) => ((await (await f.as(u, url)).json()) as any).accounts.find((a: any) => a.id === sav.id).periodNet;
  expect(await net(f.a)).toBe(800);
  expect(await net(f.b)).toBe(0);
});

test("the Summary is the same whatever the transfersInNet preference", async () => {
  const { f, account, addOp, scopeOf } = await fresh();
  const cur = await account(f.a, "Courant", 0);
  const sav = await account(f.a, "Livret", 0);
  await addOp(f.a, cur.id, "2026-06-05", 5000);
  await scopeOf(f.a).transfers.insert({ sourceAccountId: cur.id, targetAccountId: sav.id, amount: 800, date: "2026-06-10", description: null, cleared: false });
  const read = async () => (await f.as(f.a, `/api/workspaces/${f.a.workspaceId}/summary?from=2026-01-01&to=2026-12-31&currency=EUR&accountId=${cur.id}`)).text();
  await setPref(f, f.a, false);
  const off = await read();
  await setPref(f, f.a, true);
  expect(await read()).toBe(off);
});

test("`from` needs a valid day, an `until`, and must not follow it", async () => {
  const { f, account, list } = await fresh();
  await account(f.a, "Courant", 1);
  for (const query of [`?today=${TODAY}&from=2026-06-01`, `?today=${TODAY}&from=junk&until=2026-06-30`, `?today=${TODAY}&from=2026-07-01&until=2026-06-30`]) {
    const res = await list(f.a, query);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_from");
  }
  expect((await list(f.a, `?today=${TODAY}&from=2026-06-30&until=2026-06-30`)).status).toBe(200);
});

test("totals are per currency, sorted by code, never summed across currencies", async () => {
  const { f, account, addOp, list } = await fresh();
  const usd = await account(f.a, "Dollars", 500, "USD");
  const eur1 = await account(f.a, "Courant", 1000, "EUR");
  await account(f.a, "Livret", 200, "EUR");
  await addOp(f.a, eur1.id, "2026-06-01", -100);
  await addOp(f.a, usd.id, "2026-07-01", 40);
  const { body } = await list(f.a, `?today=${TODAY}&until=2026-12-31`);
  expect(body.totals).toEqual([
    { currency: "EUR", balance: 1100, projectedBalance: 1100, projectedEstimated: false },
    { currency: "USD", balance: 500, projectedBalance: 540, projectedEstimated: false },
  ]);
});

test("an empty workspace has no total", async () => {
  const { f, list } = await fresh();
  expect((await list(f.a, `?today=${TODAY}`)).body).toMatchObject({ accounts: [], totals: [] });
});

test("sums above 10^12 stay exact integers (numbers, not strings)", async () => {
  const { f, account, addOp, list } = await fresh();
  const acc = await account(f.a, "Courant", 1_000_000_000_000);
  for (let i = 0; i < 3; i++) await addOp(f.a, acc.id, "2026-06-01", 1_000_000_000_000);
  await addOp(f.a, acc.id, "2026-06-02", 7);
  const { body } = await list(f.a, `?today=${TODAY}`);
  expect(body.accounts[0].balance).toBe(4_000_000_000_007);
  expect(body.accounts[0].clearedBalance).toBe(1_000_000_000_000);
  expect(body.totals[0].balance).toBe(4_000_000_000_007);
});

test("a sum beyond the safe integer range is refused, not rounded", async () => {
  const { f, account, database, scopeOf } = await fresh();
  const acc = await account(f.a, "Courant", 0);
  await database.db.execute(sql`
    insert into operation (id, workspace_id, account_id, amount, date, description, cleared, created_at, updated_at)
    select 'op' || lpad(g::text, 10, '0'), ${f.a.workspaceId}, ${acc.id}, 1000000000000, '2026-06-01', 'Big', false, now(), now()
    from generate_series(1, 9100) g`);
  await expect(async () => scopeOf(f.a).operations.sums({ today: TODAY })).toThrow(RangeError);
});

test("isolation: the balances of A never include B's operations, and B sees none of A's", async () => {
  const { f, account, addOp, list } = await fresh();
  const a = await account(f.a, "Courant", 100);
  const b = await account(f.b, "Courant", 5);
  await addOp(f.a, a.id, "2026-06-01", 1000, { cleared: true });
  await addOp(f.b, b.id, "2026-06-01", 20);
  expect((await list(f.a, `?today=${TODAY}`)).body.accounts).toEqual([
    expect.objectContaining({ id: a.id, balance: 1100, clearedBalance: 1100 }),
  ]);
  expect((await list(f.b, `?today=${TODAY}`)).body.accounts).toEqual([
    expect.objectContaining({ id: b.id, balance: 25, clearedBalance: 5 }),
  ]);
  expect((await list(f.b, `?today=${TODAY}`)).body.totals).toEqual([{ currency: "EUR", balance: 25 }]);
});

test("today is required and validated by format only; until must not precede today", async () => {
  const { f, account, list } = await fresh();
  await account(f.a, "Courant", 1);
  for (const query of [
    "",
    "?today=",
    "?today=2026-6-15",
    "?today=15/06/2026",
    "?today=2026-02-30",
    "?today=2026-13-01",
    "?today=2026-06-15T00:00:00Z",
    `?today=${TODAY}&until=`,
    `?today=${TODAY}&until=tomorrow`,
    `?today=${TODAY}&until=2026-06-14`,
  ]) {
    const res = await list(f.a, query);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(query.includes("until") ? "invalid_until" : "invalid_today");
  }
  // A date far from the server clock is accepted: the client decides what "today" is.
  expect((await list(f.a, "?today=1999-12-31")).status).toBe(200);
  expect((await list(f.a, "?today=2999-12-31")).status).toBe(200);
});
