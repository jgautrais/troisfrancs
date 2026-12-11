import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, schedule } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createScope } from "./scoped";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
import { refillAll, refillWorkspace, startRefillTimer } from "./schedules";

const BASE_URL = "http://tf.test";
const TODAY = "2026-12-10";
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
    today: () => TODAY,
  });
  const request = (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const w = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}`;
  const account = async (u: IsolationUser, name = "Courant") => (await api(u, "POST", `${w(u)}/accounts`, { name, currency: "EUR", openingBalance: 0 })).body.id as string;
  const make = (u: IsolationUser, accountId: string, body: Record<string, unknown> = {}) =>
    api(u, "POST", `${w(u)}/schedules`, { accountId, amount: -75000, startDate: "2026-12-31", description: "Loyer", frequency: "month", ...body });
  const rows = (scheduleId: string) =>
    database.db.select().from(operation).where(eq(operation.scheduleId, scheduleId)).orderBy(asc(operation.slot));
  const operationCount = async () => (await database.db.select().from(operation)).length;
  const scopeOf = (u: IsolationUser) => createScope(database, u.workspaceId);
  return { f, api, w, account, make, rows, operationCount, scopeOf, database };
}

test("a monthly Schedule on the 31st creates its Occurrences up to the end of next year, as real operations", async () => {
  const { f, account, make, rows } = await fresh();
  const acc = await account(f.a);
  const res = await make(f.a, acc);
  expect(res.status).toBe(201);
  expect(res.body.schedule).toMatchObject({ accountId: acc, amount: -75000, description: "Loyer", startDate: "2026-12-31", frequency: "month", interval: 1, endDate: null, estimated: false });
  const ops = await rows(res.body.schedule.id);
  expect(ops.map((o) => o.slot)).toEqual([
    "2026-12-31", "2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31", "2027-06-30",
    "2027-07-31", "2027-08-31", "2027-09-30", "2027-10-31", "2027-11-30", "2027-12-31",
  ]);
  expect(res.body.occurrenceCount).toBe(13);
  for (const o of ops) expect([o.date, o.amount, o.description, o.accountId, o.cleared]).toEqual([o.slot, -75000, "Loyer", acc, false]);
});

test("weekly, daily and yearly Schedules honour their interval", async () => {
  const { f, account, make, rows } = await fresh();
  const acc = await account(f.a);
  const weekly = (await make(f.a, acc, { frequency: "week", interval: 2, startDate: "2026-12-10" })).body.schedule;
  expect((await rows(weekly.id)).map((o) => o.slot).slice(0, 3)).toEqual(["2026-12-10", "2026-12-24", "2027-01-07"]);
  expect((await rows(weekly.id)).at(-1)!.slot).toBe("2027-12-23");
  const daily = (await make(f.a, acc, { frequency: "day", startDate: "2027-12-01" })).body.schedule;
  expect(await rows(daily.id)).toHaveLength(31);
  const yearly = (await make(f.a, acc, { frequency: "year", startDate: "2028-02-29" })).body;
  expect(yearly.error).toBe("start_beyond_horizon");
  const yearly2 = (await make(f.a, acc, { frequency: "year", startDate: "2026-02-28" })).body.schedule;
  expect((await rows(yearly2.id)).map((o) => o.slot)).toEqual(["2026-02-28", "2027-02-28"]);
});

test("the end is none, a date or a number of occurrences, stored as a date", async () => {
  const { f, account, make, rows } = await fresh();
  const acc = await account(f.a);
  const none = (await make(f.a, acc)).body.schedule;
  expect(none.endDate).toBeNull();
  const byDate = (await make(f.a, acc, { endDate: "2027-02-28" })).body.schedule;
  expect(byDate.endDate).toBe("2027-02-28");
  expect(await rows(byDate.id)).toHaveLength(3);
  const byCount = (await make(f.a, acc, { occurrences: 4 })).body.schedule;
  expect(byCount.endDate).toBe("2027-03-31");
  expect(byCount).not.toHaveProperty("occurrences");
  expect(await rows(byCount.id)).toHaveLength(4);
  const beyond = (await make(f.a, acc, { occurrences: 40 })).body.schedule;
  expect(beyond.endDate).toBe("2030-03-31");
  expect(await rows(beyond.id)).toHaveLength(13);
});

test("the refill is idempotent, extends with the horizon, and never recreates a moved Occurrence", async () => {
  const { f, account, make, rows, scopeOf, database, operationCount } = await fresh();
  const acc = await account(f.a);
  const s = (await make(f.a, acc)).body.schedule;
  const scope = scopeOf(f.a);
  expect(await refillWorkspace(scope, TODAY)).toBe(0);
  expect(await refillAll(database, TODAY)).toBe(0);
  expect(await rows(s.id)).toHaveLength(13);
  // Moving an Occurrence keeps its slot: refilling does not create it again.
  const [first] = await rows(s.id);
  await database.db.update(operation).set({ date: "2027-01-05" }).where(eq(operation.id, first.id));
  expect(await refillAll(database, TODAY)).toBe(0);
  // A year later the horizon has moved by a year.
  expect(await refillAll(database, "2027-06-15")).toBe(12);
  expect((await rows(s.id)).at(-1)!.slot).toBe("2028-12-31");
  expect(await refillAll(database, "2027-06-15")).toBe(0);
  expect(await operationCount()).toBe(25);
});

test("a slot exists once per Schedule", async () => {
  const { f, account, make, rows, database } = await fresh();
  const acc = await account(f.a);
  const s = (await make(f.a, acc)).body.schedule;
  const [first] = await rows(s.id);
  await expect((async () => database.db.insert(operation).values({ ...first, id: "dup-slot-0001", createdAt: new Date() }))()).rejects.toThrow();
});

test("two refills at once create each slot once", async () => {
  const { f, account, make, rows, scopeOf, database } = await fresh();
  const acc = await account(f.a);
  const s = (await make(f.a, acc)).body.schedule;
  await database.db.delete(operation).where(and(eq(operation.scheduleId, s.id)));
  await Promise.all([refillWorkspace(scopeOf(f.a), TODAY), refillWorkspace(scopeOf(f.a), TODAY)]);
  expect(await rows(s.id)).toHaveLength(13);
});

test("reading creates nothing", async () => {
  const { f, account, make, api, w, operationCount } = await fresh();
  const acc = await account(f.a);
  await make(f.a, acc);
  const before = await operationCount();
  for (const path of [`/schedules`, `/operations?pageSize=5`, `/accounts?today=2027-12-31`, `/summary?from=2027-01-01&to=2027-12-31&currency=EUR`]) {
    await api(f.a, "GET", `${w(f.a)}${path}`);
  }
  expect(await operationCount()).toBe(before);
});

test("Occurrences count in the balances without any special code", async () => {
  const { f, account, make, api, w } = await fresh();
  const acc = await account(f.a);
  await make(f.a, acc, { startDate: "2027-01-31" });
  const out = await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-10&until=2027-03-31`);
  const row = out.body.accounts.find((a: any) => a.id === acc);
  expect(row.balance).toBe(0);
  expect(row.projectedBalance).toBe(-3 * 75000);
});

test("an existing operation becomes the first Occurrence, without a duplicate", async () => {
  const { f, account, api, w, rows, operationCount } = await fresh();
  const acc = await account(f.a);
  const op = (await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: acc, amount: -4200, date: "2026-12-05", description: "Électricité", cleared: true })).body;
  const res = await api(f.a, "POST", `${w(f.a)}/operations/${op.id}/repeat`, { frequency: "month", occurrences: 3, estimated: true });
  expect(res.status).toBe(201);
  expect(res.body.schedule).toMatchObject({ accountId: acc, amount: -4200, description: "Électricité", startDate: "2026-12-05", endDate: "2027-02-05", estimated: true });
  const ops = await rows(res.body.schedule.id);
  expect(ops.map((o) => [o.slot, o.date])).toEqual([["2026-12-05", "2026-12-05"], ["2027-01-05", "2027-01-05"], ["2027-02-05", "2027-02-05"]]);
  expect(ops[0].id).toBe(op.id);
  expect(ops[0].cleared).toBe(true);
  expect(await operationCount()).toBe(3);
  const again = await api(f.a, "POST", `${w(f.a)}/operations/${op.id}/repeat`, { frequency: "month" });
  expect([again.status, again.body.error]).toEqual([409, "already_recurring"]);
});

test("a transfer side repeats the whole transfer: it is the first Occurrence, with no 409 (see transfer-schedules.test.ts)", async () => {
  const { f, account, api, w } = await fresh();
  const [a, b] = [await account(f.a, "A"), await account(f.a, "B")];
  const t = (await api(f.a, "POST", `${w(f.a)}/transfers`, { sourceAccountId: a, targetAccountId: b, amount: 1000, date: "2026-12-05" })).body;
  const res = await api(f.a, "POST", `${w(f.a)}/operations/${t.sourceOperationId}/repeat`, { frequency: "month", occurrences: 2 });
  expect([res.status, res.body.occurrenceCount]).toEqual([201, 2]);
  expect((await api(f.a, "POST", `${w(f.a)}/operations/${t.targetOperationId}/repeat`, { frequency: "month" })).body.error).toBe("already_recurring");
});

test("an operation created with 'repeat' is the first Occurrence and is what comes back", async () => {
  const { f, account, api, w, rows, scopeOf } = await fresh();
  const acc = await account(f.a);
  const res = await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: acc, amount: 250000, date: "2026-12-28", description: "Salaire", repeat: { frequency: "month", interval: 1, occurrences: 2 } });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ amount: 250000, date: "2026-12-28", description: "Salaire", scheduleId: res.body.scheduleId });
  expect(typeof res.body.scheduleId).toBe("string");
  expect((await rows(res.body.scheduleId)).map((o) => o.slot)).toEqual(["2026-12-28", "2027-01-28"]);
  const plain = await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: acc, amount: 1, date: "2026-12-28", description: "x" });
  expect(plain.body.scheduleId).toBeNull();
});

test("invalid rules are refused without any write", async () => {
  const { f, account, make, operationCount, database } = await fresh();
  const acc = await account(f.a);
  const bad: [Record<string, unknown>, number, string][] = [
    [{ frequency: "fortnight" }, 400, "invalid_frequency"],
    [{ frequency: undefined }, 400, "invalid_frequency"],
    [{ interval: 0 }, 400, "invalid_interval"],
    [{ interval: 1.5 }, 400, "invalid_interval"],
    [{ interval: 1001 }, 400, "invalid_interval"],
    [{ endDate: "2026-12-30" }, 400, "invalid_end_date"],
    [{ endDate: "nope" }, 400, "invalid_end_date"],
    [{ occurrences: 0 }, 400, "invalid_occurrences"],
    [{ occurrences: 1001 }, 400, "invalid_occurrences"],
    [{ occurrences: 2, endDate: "2027-03-01" }, 400, "invalid_end"],
    [{ estimated: "yes" }, 400, "invalid_estimated"],
    [{ startDate: "2026-02-30" }, 400, "invalid_date"],
    [{ amount: 0 }, 400, "invalid_amount"],
    [{ description: null }, 422, "description_or_payee_required"],
    [{ accountId: "nope" }, 404, "account_not_found"],
    [{ frequency: "day", startDate: "2010-01-01" }, 422, "too_many_occurrences"],
    [{ startDate: "2029-01-01" }, 422, "start_beyond_horizon"],
  ];
  for (const [change, status, error] of bad) {
    const res = await make(f.a, acc, change);
    expect([change, res.status, res.body.error]).toEqual([change, status, error]);
  }
  expect(await operationCount()).toBe(0);
  expect(await database.db.select().from(schedule)).toHaveLength(0);
});

test("a Schedule can use a payee, a category and a subcategory of its workspace only", async () => {
  const { f, account, make, api, w, rows } = await fresh();
  const acc = await account(f.a);
  const payee = (await api(f.a, "POST", `${w(f.a)}/payees`, { name: "Agence" })).body;
  const cat = (await api(f.a, "POST", `${w(f.a)}/categories`, { name: "Logement", swatch: "blue" })).body;
  const sub = (await api(f.a, "POST", `${w(f.a)}/categories/${cat.id}/subcategories`, { name: "Loyer" })).body;
  const ok = await make(f.a, acc, { description: null, payeeId: payee.id, subcategoryId: sub.id });
  expect(ok.status).toBe(201);
  expect(ok.body.schedule).toMatchObject({ payeeId: payee.id, categoryId: cat.id, subcategoryId: sub.id, description: null });
  expect((await rows(ok.body.schedule.id))[0]).toMatchObject({ payeeId: payee.id, categoryId: cat.id, subcategoryId: sub.id });
  const foreignPayee = (await api(f.b, "POST", `${w(f.b)}/payees`, { name: "Autre" })).body;
  expect((await make(f.a, acc, { payeeId: foreignPayee.id })).body.error).toBe("payee_gone");
  const foreignCat = (await api(f.b, "POST", `${w(f.b)}/categories`, { name: "Autre", swatch: "blue" })).body;
  expect((await make(f.a, acc, { categoryId: foreignCat.id })).body.error).toBe("category_gone");
  const foreignAcc = await account(f.b, "Autre");
  expect((await make(f.a, foreignAcc)).status).toBe(404);
});

test("deleting the account deletes its Schedules and their Occurrences", async () => {
  const { f, account, make, api, w, database, operationCount } = await fresh();
  const [a1, a2] = [await account(f.a, "Un"), await account(f.a, "Deux")];
  await make(f.a, a1);
  await make(f.a, a2);
  expect((await api(f.a, "DELETE", `${w(f.a)}/accounts/${a1}`, { name: "Un" })).status).toBe(200);
  const left = await database.db.select().from(schedule);
  expect(left.map((s) => s.accountId)).toEqual([a2]);
  expect(await operationCount()).toBe(13);
});

test("deleting a category or a subcategory removes the reference from the Schedule and its Occurrences", async () => {
  const { f, account, make, api, w, rows, database } = await fresh();
  const acc = await account(f.a);
  const cat = (await api(f.a, "POST", `${w(f.a)}/categories`, { name: "Logement", swatch: "blue" })).body;
  const sub = (await api(f.a, "POST", `${w(f.a)}/categories/${cat.id}/subcategories`, { name: "Loyer" })).body;
  const s = (await make(f.a, acc, { subcategoryId: sub.id })).body.schedule;
  expect((await api(f.a, "DELETE", `${w(f.a)}/categories/${cat.id}/subcategories/${sub.id}`)).status).toBe(200);
  expect(await database.db.select().from(schedule).where(eq(schedule.id, s.id))).toMatchObject([{ categoryId: cat.id, subcategoryId: null }]);
  expect((await rows(s.id)).every((o) => o.categoryId === cat.id && o.subcategoryId === null)).toBe(true);
  expect((await api(f.a, "DELETE", `${w(f.a)}/categories/${cat.id}`)).status).toBe(200);
  expect(await database.db.select().from(schedule).where(eq(schedule.id, s.id))).toMatchObject([{ categoryId: null, subcategoryId: null }]);
  expect((await rows(s.id)).every((o) => o.categoryId === null)).toBe(true);
});

test("deleting a payee clears it from a Schedule that has a description, and is refused (422) when it is all the Schedule has", async () => {
  const { f, account, make, api, w, rows, database } = await fresh();
  const acc = await account(f.a);
  const [p1, p2] = [(await api(f.a, "POST", `${w(f.a)}/payees`, { name: "Agence" })).body, (await api(f.a, "POST", `${w(f.a)}/payees`, { name: "EDF" })).body];
  const labelled = (await make(f.a, acc, { payeeId: p1.id })).body.schedule;
  const bare = (await make(f.a, acc, { description: null, payeeId: p2.id })).body.schedule;
  expect((await api(f.a, "DELETE", `${w(f.a)}/payees/${p1.id}`)).status).toBe(200);
  expect((await database.db.select().from(schedule).where(eq(schedule.id, labelled.id)))[0].payeeId).toBeNull();
  expect((await rows(labelled.id)).every((o) => o.payeeId === null && o.description === "Loyer")).toBe(true);
  const refused = await api(f.a, "DELETE", `${w(f.a)}/payees/${p2.id}`);
  expect([refused.status, refused.body.error]).toEqual([422, "payee_used_by_schedule"]);
  expect((await database.db.select().from(schedule).where(eq(schedule.id, bare.id)))[0].payeeId).toBe(p2.id);
  expect((await api(f.a, "GET", `${w(f.a)}/payees`)).body.payees.map((p: any) => p.name)).toEqual(["EDF"]);
});

test("deleting a workspace with Schedules, payees and categories works", async () => {
  const { f, api, database, operationCount } = await fresh();
  const ws = (await api(f.a, "POST", "/api/workspaces", { name: "Autre" })).body;
  const base = `/api/workspaces/${ws.id}`;
  const acc = (await api(f.a, "POST", `${base}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 })).body.id;
  const p = (await api(f.a, "POST", `${base}/payees`, { name: "EDF" })).body;
  const cat = (await api(f.a, "POST", `${base}/categories`, { name: "Logement", swatch: "blue" })).body;
  const sub = (await api(f.a, "POST", `${base}/categories/${cat.id}/subcategories`, { name: "Loyer" })).body;
  const made = await api(f.a, "POST", `${base}/schedules`, { accountId: acc, amount: -1, startDate: "2026-12-31", description: null, payeeId: p.id, subcategoryId: sub.id, frequency: "month" });
  expect(made.status).toBe(201);
  const p2 = (await api(f.a, "POST", `${base}/payees`, { name: "Agence" })).body;
  expect((await api(f.a, "POST", `${base}/schedules`, { accountId: acc, amount: -2, startDate: "2026-12-31", description: "Loyer", payeeId: p2.id, subcategoryId: sub.id, frequency: "month" })).status).toBe(201);
  expect((await api(f.a, "DELETE", base, { name: "Autre" })).status).toBe(200);
  expect(await database.db.select().from(schedule)).toHaveLength(0);
  expect(await operationCount()).toBe(0);
});

test("a foreign or unknown workspace is a 404, never a 403, on every Schedule route", async () => {
  const { f, account, w, api } = await fresh();
  const acc = await account(f.a);
  const op = (await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: acc, amount: -1, date: "2026-12-05", description: "x" })).body;
  const json = { "content-type": "application/json" };
  const rule = JSON.stringify({ frequency: "month" });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/schedules`);
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/schedules`, { method: "POST", headers: json, body: JSON.stringify({ accountId: acc, amount: -1, startDate: "2026-12-31", description: "x", frequency: "month" }) });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/operations/${op.id}/repeat`, { method: "POST", headers: json, body: rule });
  const s = (await api(f.a, "GET", `${w(f.a)}/schedules`)).body[0];
  expect((await api(f.b, "GET", `${w(f.b)}/schedules/${s.id}`)).status).toBe(404);
  expect((await api(f.b, "POST", `${w(f.b)}/operations/${op.id}/repeat`, { frequency: "month" })).status).toBe(404);
});

test("the daily timer runs now and every day, with an injected clock, and stops", async () => {
  const calls: string[] = [];
  let tick: () => void = () => {};
  const cleared: unknown[] = [];
  let day = "2026-12-10";
  const timer = startRefillTimer({
    refill: async (today) => void calls.push(today),
    today: () => day,
    timers: { set: (fn, ms) => ((tick = fn), expect(ms).toBe(86_400_000), "handle"), clear: (h) => void cleared.push(h) },
  });
  expect(calls).toEqual([]);
  await timer.run();
  day = "2026-12-11";
  tick();
  await timer.run();
  expect(calls).toEqual(["2026-12-10", "2026-12-11"]);
  timer.stop();
  expect(cleared).toEqual(["handle"]);
});

test("a failed refill is logged and the next run goes on", async () => {
  let n = 0;
  const timer = startRefillTimer({
    refill: async () => {
      if (n++ === 0) throw new Error("boom");
    },
    today: () => TODAY,
    timers: { set: () => 1, clear: () => {} },
  });
  const quiet = console.error;
  console.error = () => {};
  try {
    await timer.run();
    await timer.run();
  } finally {
    console.error = quiet;
  }
  expect(n).toBe(2);
});

test("deleting a Schedule keeps its Occurrences as ordinary operations", async () => {
  const { f, account, make, rows, database, operationCount } = await fresh();
  const acc = await account(f.a);
  const s = (await make(f.a, acc, { occurrences: 3 })).body.schedule;
  await database.db.delete(schedule).where(eq(schedule.id, s.id));
  expect(await operationCount()).toBe(3);
  expect(await rows(s.id)).toHaveLength(0);
});

test("an operation created with 'repeat' keeps its own Estimated flag, the rule only gives the default of the others", async () => {
  const { f, account, api, w, rows } = await fresh();
  const acc = await account(f.a);
  for (const [own, rule] of [[false, true], [true, false], [true, undefined]] as const) {
    const made = await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: acc, amount: -500, date: "2026-12-15", description: "Facture", estimated: own, repeat: { frequency: "month", ...(rule === undefined ? {} : { estimated: rule }) } });
    expect(made.status).toBe(201);
    expect(made.body.estimated).toBe(own);
    const list = await rows(made.body.scheduleId);
    expect(list[0].estimated).toBe(own);
    expect(list[1].estimated).toBe(rule ?? own);
  }
});
