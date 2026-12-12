import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, schedule, scheduleSkippedSlot } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createScope } from "./scoped";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
import { refillWorkspace } from "./schedules";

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


const ops = (u: IsolationUser, id: string) => `/api/workspaces/${u.workspaceId}/operations/${id}`;

/** A monthly Schedule on the 15th from 2026-11-15 (one Settled Occurrence before 2026-12-10): 14 Occurrences up to 2027-12-15. */
async function monthly(extra: Record<string, unknown> = {}) {
  const t = await fresh();
  const acc = await t.account(t.f.a);
  const made = await t.make(t.f.a, acc, { startDate: "2026-11-15", ...extra });
  const id = made.body.schedule.id as string;
  const list = async () => (await t.rows(id)).map((r) => ({ slot: r.slot, date: r.date, amount: r.amount, exception: r.exception, cleared: r.cleared, id: r.id }));
  const at = async (slot: string) => (await t.rows(id)).find((r) => r.slot === slot)!;
  return { ...t, acc, id, list, at, a: t.f.a };
}

test("this occurrence only: the edit makes an exception, the Schedule is unchanged, and a refill neither recreates nor overwrites it", async () => {
  const t = await monthly();
  const jan = await t.at("2027-01-15");
  const res = await t.api(t.a, "PATCH", ops(t.a, jan.id), { amount: -80000, scope: "occurrence" });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ amount: -80000, exception: true, slot: "2027-01-15", scheduleId: t.id });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.amount).toBe(-75000);
  await t.database.db.delete(operation).where(eq(operation.id, (await t.at("2027-02-15")).id));
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect((await t.at("2027-01-15")).amount).toBe(-80000);
  expect((await t.list()).filter((o) => o.slot === "2027-01-15")).toHaveLength(1);
});

test("without a scope an Occurrence is edited alone; moving its Date or Amount makes it an exception, clearing it does not, and its slot is never recreated", async () => {
  const t = await monthly();
  const jan = await t.at("2027-01-15");
  await t.api(t.a, "PATCH", ops(t.a, jan.id), { cleared: true });
  expect((await t.at("2027-01-15")).exception).toBe(false);
  const feb = await t.at("2027-02-15");
  const same = await t.api(t.a, "PATCH", ops(t.a, feb.id), { amount: -75000, date: "2027-02-15" });
  expect(same.body.exception).toBe(false);
  const moved = await t.api(t.a, "PATCH", ops(t.a, feb.id), { date: "2027-02-20" });
  expect(moved.body).toMatchObject({ exception: true, date: "2027-02-20", slot: "2027-02-15" });
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect((await t.list()).filter((o) => o.slot === "2027-02-15")).toHaveLength(1);
  expect((await t.list()).filter((o) => o.date === "2027-02-15")).toHaveLength(0);
});

test("this and following splits the Schedule: the old one ends the day before, the new one carries the new content, future exceptions are kept", async () => {
  const t = await monthly();
  const apr = await t.at("2027-04-15");
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-06-15")).id), { amount: -1234 });
  const res = await t.api(t.a, "PATCH", ops(t.a, apr.id), { amount: -90000, scope: "following", today: "2026-12-10" });
  expect(res.status).toBe(200);
  const next = res.body.schedule;
  expect(next.id).not.toBe(t.id);
  expect(next).toMatchObject({ startDate: "2027-04-15", amount: -90000, frequency: "month", endDate: null });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2027-04-14");
  const second = await t.rows(next.id);
  expect(second[0].slot).toBe("2027-04-15");
  expect(second.map((o) => [o.slot, o.amount])).toContainEqual(["2027-05-15", -90000]);
  expect(second.find((o) => o.slot === "2027-06-15")).toMatchObject({ amount: -1234, exception: true });
  expect((await t.rows(t.id)).map((o) => o.slot).at(-1)).toBe("2027-03-15");
  expect((await t.list()).find((o) => o.slot === "2027-03-15")!.amount).toBe(-75000);
  expect(res.body).toMatchObject({ id: apr.id, scheduleId: next.id, amount: -90000, exception: false });
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect(await t.operationCount()).toBe(14);
});

test("a split keeps the original anchor: 31 brought back to 28 returns to 31", async () => {
  const t = await fresh();
  const acc = await t.account(t.f.a);
  const made = await t.make(t.f.a, acc, { startDate: "2026-12-31" });
  const feb = (await t.rows(made.body.schedule.id)).find((o) => o.slot === "2027-02-28")!;
  const res = await t.api(t.f.a, "PATCH", ops(t.f.a, feb.id), { amount: -1000, scope: "following", today: "2026-12-10" });
  expect(res.body.schedule).toMatchObject({ startDate: "2027-02-28", anchorDay: 31 });
  expect((await t.rows(res.body.schedule.id)).slice(0, 3).map((o) => o.slot)).toEqual(["2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("a new frequency detaches the future exceptions, recreates the open Occurrences and keeps the Settled ones", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-06-15")).id), { amount: -1234 });
  const mar = await t.at("2027-03-15");
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-05-15")).id), { cleared: true });
  const res = await t.api(t.a, "PATCH", ops(t.a, mar.id), { scope: "following", today: "2026-12-10", repeat: { frequency: "week" } });
  expect(res.status).toBe(200);
  const next = res.body.schedule;
  expect(next).toMatchObject({ startDate: "2027-03-15", frequency: "week" });
  const weekly = await t.rows(next.id);
  expect(weekly.slice(0, 3).map((o) => o.slot)).toEqual(["2027-03-15", "2027-03-22", "2027-03-29"]);
  expect(res.body.id).toBe(mar.id);
  const all = await t.database.db.select().from(operation);
  const detached = all.find((o) => o.amount === -1234)!;
  expect(detached).toMatchObject({ scheduleId: null, slot: null, exception: false });
  // The cleared May Occurrence is Settled: still there, on the old Schedule.
  expect((await t.rows(t.id)).find((o) => o.slot === "2027-05-15")).toMatchObject({ cleared: true });
  expect((await t.rows(t.id)).filter((o) => o.slot! >= "2027-03-15").map((o) => o.slot)).toEqual(["2027-05-15"]);
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2027-03-14");
});

test("moving the start Date recreates the Occurrences from it; the past is refused", async () => {
  const t = await monthly();
  const mar = await t.at("2027-03-15");
  const res = await t.api(t.a, "PATCH", ops(t.a, mar.id), { date: "2027-03-20", scope: "following", today: "2026-12-10" });
  expect(res.body.schedule).toMatchObject({ startDate: "2027-03-20", anchorDay: 20 });
  expect((await t.rows(res.body.schedule.id)).slice(0, 2).map((o) => o.slot)).toEqual(["2027-03-20", "2027-04-20"]);
  expect(res.body).toMatchObject({ id: mar.id, date: "2027-03-20", slot: "2027-03-20" });
  const past = await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-02-15")).id), { date: "2026-01-01", scope: "following", today: "2026-12-10" });
  expect(past).toMatchObject({ status: 422, body: { error: "start_in_past" } });
});

test("from a Settled Occurrence: this one alone is corrected; upcoming splits on the first open one and leaves the open one alone", async () => {
  const t = await monthly();
  const nov = await t.at("2026-11-15");
  const one = await t.api(t.a, "PATCH", ops(t.a, nov.id), { amount: -70000, scope: "occurrence", today: "2026-12-10" });
  expect(one.body).toMatchObject({ amount: -70000, exception: true });
  const upcoming = await t.api(t.a, "PATCH", ops(t.a, nov.id), { amount: -99000, scope: "upcoming", today: "2026-12-10" });
  expect(upcoming.status).toBe(200);
  expect(upcoming.body.amount).toBe(-70000);
  expect(upcoming.body.schedule).toMatchObject({ startDate: "2026-12-15", amount: -99000 });
  expect((await t.at("2026-11-15")).amount).toBe(-70000);
  expect((await t.rows(upcoming.body.schedule.id))[0]).toMatchObject({ slot: "2026-12-15", amount: -99000 });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2026-12-14");
});

test("scopes that do not apply are 422, a bad today is 400, outside the workspace is 404", async () => {
  const t = await monthly();
  const open = await t.at("2027-02-15");
  const settled = await t.at("2026-11-15");
  const plain = (await t.api(t.a, "POST", `${t.w(t.a)}/operations`, { accountId: t.acc, amount: -100, date: "2027-01-01", description: "x" })).body;
  const patch = (id: string, body: object) => t.api(t.a, "PATCH", ops(t.a, id), body);
  expect(await patch(plain.id, { amount: -1, scope: "following", today: "2026-12-10" })).toMatchObject({ status: 422, body: { error: "scope_not_applicable" } });
  expect(await patch(plain.id, { amount: -1, scope: "occurrence" })).toMatchObject({ status: 422 });
  expect(await patch(open.id, { amount: -1, scope: "upcoming", today: "2026-12-10" })).toMatchObject({ status: 422, body: { error: "scope_not_applicable" } });
  expect(await patch(settled.id, { amount: -1, scope: "following", today: "2026-12-10" })).toMatchObject({ status: 422 });
  expect(await patch(open.id, { amount: -1, scope: "all", today: "2026-12-10" })).toMatchObject({ status: 422, body: { error: "invalid_scope" } });
  expect(await patch(open.id, { amount: -1, scope: "following" })).toMatchObject({ status: 400, body: { error: "invalid_today" } });
  expect(await patch(open.id, { amount: -1, scope: "following", today: "nope" })).toMatchObject({ status: 400 });
  expect((await t.at("2027-02-15")).amount).toBe(-75000);
  expect((await t.api(t.f.b, "PATCH", ops(t.a, open.id), { amount: -1, scope: "following", today: "2026-12-10" })).status).toBe(404);
  expect((await t.api(t.f.b, "DELETE", `${ops(t.a, open.id)}?scope=following&today=2026-12-10`)).status).toBe(404);
  expect((await t.api(t.f.b, "GET", `${ops(t.a, open.id)}/scopes?today=2026-12-10`)).status).toBe(404);
  expect((await t.api(t.f.b, "PATCH", `${t.w(t.f.b)}/schedules/${t.id}`, { amount: -1, today: "2026-12-10" })).status).toBe(404);
  expect((await t.api(t.f.b, "DELETE", `${t.w(t.f.b)}/schedules/${t.id}?today=2026-12-10`)).status).toBe(404);
});

test("a failed split writes nothing", async () => {
  const t = await monthly();
  const before = JSON.stringify(await t.list());
  const res = await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-03-15")).id), { categoryId: "nope", scope: "following", today: "2026-12-10" });
  expect(res.status).toBe(422);
  expect(JSON.stringify(await t.list())).toBe(before);
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules`)).body).toHaveLength(1);
});

test("deleting this occurrence skips its date for good, and undoing restores the date", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  const res = await t.api(t.a, "DELETE", ops(t.a, feb.id));
  expect(res.body).toMatchObject({ deleted: 1, scheduleId: t.id });
  expect((await t.list()).some((o) => o.slot === "2027-02-15")).toBe(false);
  expect(await t.database.db.select().from(scheduleSkippedSlot)).toEqual([{ scheduleId: t.id, slot: "2027-02-15" }]);
  expect(await refillWorkspace(t.scopeOf(t.a), TODAY)).toBe(0);
  expect((await t.list()).some((o) => o.slot === "2027-02-15")).toBe(false);
  const undo = await t.api(t.a, "POST", `${t.w(t.a)}/operations`, { accountId: t.acc, amount: -75000, date: "2027-02-15", description: "Loyer", restore: { scheduleId: t.id, slot: "2027-02-15", exception: false } });
  expect(undo).toMatchObject({ status: 201, body: { scheduleId: t.id, slot: "2027-02-15" } });
  expect(await t.database.db.select().from(scheduleSkippedSlot)).toEqual([]);
  expect((await t.list()).filter((o) => o.slot === "2027-02-15")).toHaveLength(1);
  const again = await t.api(t.a, "POST", `${t.w(t.a)}/operations`, { accountId: t.acc, amount: -75000, date: "2027-02-15", description: "Loyer", restore: { scheduleId: t.id, slot: "2027-02-15" } });
  expect(again).toMatchObject({ status: 409, body: { error: "slot_not_skipped" } });
  expect(await t.operationCount()).toBe(14);
});

test("a deleted exception moved to another date is skipped by its slot, not its date", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  await t.api(t.a, "PATCH", ops(t.a, feb.id), { date: "2027-02-25" });
  await t.api(t.a, "DELETE", ops(t.a, feb.id));
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect((await t.list()).some((o) => o.slot === "2027-02-15" || o.date === "2027-02-15")).toBe(false);
});

test("deleting this and following ends the Schedule the day before and deletes the open Occurrences, exceptions included, but not Settled ones", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-06-15")).id), { amount: -1234 });
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-08-15")).id), { cleared: true });
  const res = await t.api(t.a, "DELETE", `${ops(t.a, (await t.at("2027-04-15")).id)}?scope=following&today=2026-12-10`);
  expect(res.body).toMatchObject({ deleted: 8, scheduleDeleted: false });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2027-04-14");
  expect((await t.list()).map((o) => o.slot).filter((s) => s! >= "2027-04-15")).toEqual(["2027-08-15"]);
  expect((await t.database.db.select().from(operation)).some((o) => o.amount === -1234)).toBe(false);
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect((await t.list()).filter((o) => o.slot! >= "2027-04-15")).toHaveLength(1);
});

test("deleting from a Settled Occurrence with upcoming cuts at the first open one", async () => {
  const t = await monthly();
  const res = await t.api(t.a, "DELETE", `${ops(t.a, (await t.at("2026-11-15")).id)}?scope=upcoming&today=2026-12-10`);
  expect(res.body).toMatchObject({ deleted: 13, scheduleDeleted: false });
  expect((await t.list()).map((o) => o.slot)).toEqual(["2026-11-15"]);
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2026-12-14");
  expect((await t.api(t.a, "DELETE", `${ops(t.a, (await t.at("2026-11-15")).id)}?scope=upcoming&today=2026-12-10`)).body).toMatchObject({ error: "no_upcoming_occurrence" });
});

test("deleting the whole Schedule deletes the open Occurrences and keeps the Settled ones as ordinary operations", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-05-15")).id), { cleared: true });
  const res = await t.api(t.a, "DELETE", `${t.w(t.a)}/schedules/${t.id}?today=2026-12-10`);
  expect(res.body).toMatchObject({ deleted: 12, detached: 2, scheduleDeleted: true });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules`)).body).toEqual([]);
  const left = await t.database.db.select().from(operation);
  expect(left.map((o) => o.date).sort()).toEqual(["2026-11-15", "2027-05-15"]);
  for (const o of left) expect([o.scheduleId, o.slot, o.exception]).toEqual([null, null, false]);
  expect(await t.database.db.select().from(scheduleSkippedSlot)).toEqual([]);
});

test("deleting from the first Occurrence with following removes the Schedule and detaches the Settled ones", async () => {
  const t = await monthly({ startDate: "2027-01-15" });
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-03-15")).id), { cleared: true });
  const res = await t.api(t.a, "DELETE", `${ops(t.a, (await t.at("2027-01-15")).id)}?scope=following&today=2026-12-10`);
  expect(res.body).toMatchObject({ scheduleDeleted: true, detached: 1 });
  expect((await t.database.db.select().from(schedule)).length).toBe(0);
  expect(await t.operationCount()).toBe(1);
});

test("a scope on an ordinary operation's deletion is 422; without one it deletes as before", async () => {
  const t = await monthly();
  const plain = (await t.api(t.a, "POST", `${t.w(t.a)}/operations`, { accountId: t.acc, amount: -100, date: "2027-01-01", description: "x" })).body;
  expect(await t.api(t.a, "DELETE", `${ops(t.a, plain.id)}?scope=following&today=2026-12-10`)).toMatchObject({ status: 422 });
  expect(await t.api(t.a, "DELETE", `${ops(t.a, plain.id)}?scope=zzz`)).toMatchObject({ status: 422, body: { error: "invalid_scope" } });
  expect(await t.api(t.a, "DELETE", ops(t.a, plain.id))).toMatchObject({ status: 200, body: null });
  const open = await t.at("2027-02-15");
  expect(await t.api(t.a, "DELETE", `${ops(t.a, open.id)}?scope=upcoming&today=2026-12-10`)).toMatchObject({ status: 422 });
  expect(await t.api(t.a, "DELETE", `${ops(t.a, open.id)}?scope=following`)).toMatchObject({ status: 400, body: { error: "invalid_today" } });
});

test("the scopes endpoint counts what each scope reaches, exceptions apart", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-06-15")).id), { amount: -1234 });
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-08-15")).id), { cleared: true });
  const open = await t.api(t.a, "GET", `${ops(t.a, (await t.at("2027-04-15")).id)}/scopes?today=2026-12-10`);
  expect(open.body).toEqual({
    settled: false, scheduleId: t.id, slot: "2027-04-15", occurrence: { count: 1 },
    following: { count: 8, exceptions: 1 }, upcoming: null, schedule: { count: 12, exceptions: 1, settled: 2 },
  });
  const settled = await t.api(t.a, "GET", `${ops(t.a, (await t.at("2026-11-15")).id)}/scopes?today=2026-12-10`);
  expect(settled.body).toMatchObject({ settled: true, following: null, upcoming: { count: 12, exceptions: 1, from: "2026-12-15" } });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}/scopes?today=2026-12-10`)).body).toEqual({ upcoming: { count: 12, exceptions: 1, from: "2026-12-15" }, schedule: { count: 12, exceptions: 1, settled: 2 } });
  expect((await t.api(t.a, "GET", `${ops(t.a, (await t.at("2027-04-15")).id)}/scopes`)).status).toBe(400);
  const plain = (await t.api(t.a, "POST", `${t.w(t.a)}/operations`, { accountId: t.acc, amount: -100, date: "2027-01-01", description: "x" })).body;
  expect((await t.api(t.a, "GET", `${ops(t.a, plain.id)}/scopes?today=2026-12-10`)).status).toBe(422);
});

test("PATCH on a Schedule edits its upcoming Occurrences: split on the first open one, rule changes recreate them", async () => {
  const t = await monthly();
  const res = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${t.id}`, { amount: -80000, today: "2026-12-10" });
  expect(res.status).toBe(200);
  expect(res.body.schedule).toMatchObject({ startDate: "2026-12-15", amount: -80000 });
  expect((await t.at("2026-11-15")).amount).toBe(-75000);
  const later = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${res.body.schedule.id}`, { frequency: "year", endDate: "2029-01-01", today: "2026-12-10" });
  expect(later.body.schedule).toMatchObject({ frequency: "year", endDate: "2029-01-01" });
  expect((await t.rows(later.body.schedule.id)).map((o) => o.slot)).toEqual(["2026-12-15", "2027-12-15"]);
  expect(await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${t.id}`, { today: "2026-12-10" })).toMatchObject({ status: 400 });
});

test("shortening the end removes the open Occurrences beyond it", async () => {
  const t = await monthly();
  const res = await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-02-15")).id), { scope: "following", today: "2026-12-10", repeat: { endDate: "2027-04-30" } });
  expect(res.status).toBe(200);
  const all = await t.database.db.select().from(operation).orderBy(asc(operation.date));
  expect(all.map((o) => o.date).at(-1)).toBe("2027-04-15");
  expect(res.body.schedule.endDate).toBe("2027-04-30");
});

test("the Estimated default follows a split and PATCH on a Schedule; exceptions and Settled keep theirs; clearing confirms", async () => {
  const t = await monthly({ estimated: true });
  const flags = async () => Object.fromEntries((await t.database.db.select().from(operation).orderBy(asc(operation.date))).map((o) => [o.date, o.estimated]));
  expect((await flags())["2027-05-15"]).toBe(true);
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-07-15")).id), { amount: -1234 });
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-08-15")).id), { estimated: false });
  expect((await t.at("2027-08-15")).exception).toBe(true);
  const res = await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-04-15")).id), { scope: "following", today: "2026-12-10", repeat: { estimated: false } });
  expect(res.body).toMatchObject({ estimated: false, schedule: { estimated: false } });
  const after = await flags();
  expect(after["2027-04-15"]).toBe(false);
  expect(after["2027-09-15"]).toBe(false);
  expect(after["2027-07-15"]).toBe(true); // an exception keeps its own flag
  expect(after["2027-03-15"]).toBe(true); // before the cut
  expect(after["2026-11-15"]).toBe(true); // Settled
  const patched = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${res.body.schedule.id}`, { estimated: true, today: "2026-12-10" });
  expect(patched.status).toBe(200);
  expect((await flags())["2027-09-15"]).toBe(true);
  const dec = await t.at("2026-12-15");
  const confirmed = await t.api(t.a, "PATCH", ops(t.a, dec.id), { cleared: true });
  expect(confirmed.body).toMatchObject({ estimated: false, exception: false });
});

test("the list with today tells each rule's next date and what it holds, and names what it points to", async () => {
  const t = await monthly({ estimated: true });
  const base = t.w(t.a);
  const payee = (await t.api(t.a, "POST", `${base}/payees`, { name: "Agence" })).body;
  const cat = (await t.api(t.a, "POST", `${base}/categories`, { name: "Logement", swatch: "blue" })).body;
  const other = await t.make(t.a, t.acc, { startDate: "2026-12-20", description: null, payeeId: payee.id, categoryId: cat.id, frequency: "week", endDate: "2027-01-20" });
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-03-15")).id), { amount: -1 });
  const plain = await t.api(t.a, "GET", `${base}/schedules`);
  expect(plain.body).toHaveLength(2);
  expect(plain.body[0].nextDate).toBeUndefined();
  const out = await t.api(t.a, "GET", `${base}/schedules?today=2026-12-10`);
  expect(out.status).toBe(200);
  const rent = out.body.find((s: any) => s.id === t.id);
  expect(rent).toMatchObject({ nextDate: "2026-12-15", upcoming: 13, exceptions: 1, settled: 1, payeeName: null, categoryName: null, estimated: true });
  const agency = out.body.find((s: any) => s.id === other.body.schedule.id);
  expect(agency).toMatchObject({ nextDate: "2026-12-20", upcoming: 5, settled: 0, payeeName: "Agence", categoryName: "Logement", subcategoryName: null });
  // The browser's today moves the next date: the first Occurrence is Settled once it is past.
  const later = await t.api(t.a, "GET", `${base}/schedules?today=2027-02-16`);
  expect(later.body.find((s: any) => s.id === t.id)).toMatchObject({ nextDate: "2027-03-15", settled: 4 });
  expect((await t.api(t.a, "GET", `${base}/schedules?today=nope`)).body.error).toBe("invalid_today");
});

test("stopping a Schedule ends it the day before its first open Occurrence and deletes the open ones, exceptions included", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-03-15")).id), { amount: -1 });
  const url = `${t.w(t.a)}/schedules/${t.id}/stop`;
  const res = await t.api(t.a, "POST", `${url}?today=2026-12-10`);
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ deleted: 13, detached: 0, scheduleDeleted: false, scheduleId: t.id });
  expect((await t.list()).map((r) => r.slot)).toEqual(["2026-11-15"]);
  const list = await t.api(t.a, "GET", `${t.w(t.a)}/schedules?today=2026-12-10`);
  expect(list.body[0]).toMatchObject({ endDate: "2026-12-14", nextDate: null, upcoming: 0, settled: 1 });
  // Already ended: nothing left to stop, and nothing is written.
  expect((await t.api(t.a, "POST", `${url}?today=2026-12-10`)).body.error).toBe("no_upcoming_occurrence");
  expect((await t.api(t.a, "POST", `${url}?today=x`)).status).toBe(400);
  expect((await t.api(t.a, "POST", `${t.w(t.a)}/schedules/nope/stop?today=2026-12-10`)).status).toBe(404);
});

test("stopping a Schedule none of whose Occurrences is Settled removes it", async () => {
  const t = await monthly({ startDate: "2026-12-15" });
  const res = await t.api(t.a, "POST", `${t.w(t.a)}/schedules/${t.id}/stop?today=2026-12-10`);
  expect(res.body).toMatchObject({ deleted: 13, scheduleDeleted: true });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules`)).body).toEqual([]);
});

test("stopping a Schedule is refused across workspaces", async () => {
  const t = await monthly();
  await expectWorkspaceIsolated(t.f, (id) => `/api/workspaces/${id}/schedules/${t.id}/stop?today=2026-12-10`, { method: "POST" });
  // The owner's own request went through, the others' did not: only the owner's stop wrote.
  expect((await t.list()).map((r) => r.slot)).toEqual(["2026-11-15"]);
});

test("reading, changing, deleting and restoring a Schedule or its Occurrences is refused across workspaces", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  const mar = await t.at("2027-03-15");
  const json = { "content-type": "application/json" };
  const rule = (w: string) => `/api/workspaces/${w}/schedules/${t.id}`;
  // Reads first, then the writes (the owner's own request goes through, so it must come last).
  await expectWorkspaceIsolated(t.f, rule);
  await expectWorkspaceIsolated(t.f, (w) => `${rule(w)}/scopes?today=${TODAY}`);
  await expectWorkspaceIsolated(t.f, (w) => `/api/workspaces/${w}/operations/${feb.id}/scopes?today=${TODAY}`);
  expect((await t.api(t.a, "DELETE", ops(t.a, mar.id))).status).toBe(200);
  const restore = { accountId: t.acc, amount: -75000, date: "2027-03-15", description: "Loyer", restore: { scheduleId: t.id, slot: "2027-03-15" } };
  await expectWorkspaceIsolated(t.f, (w) => `/api/workspaces/${w}/operations`, { method: "POST", headers: json, body: JSON.stringify(restore) });
  await expectWorkspaceIsolated(t.f, rule, { method: "PATCH", headers: json, body: JSON.stringify({ amount: -80000, today: TODAY }) });
  await expectWorkspaceIsolated(t.f, (w) => `/api/workspaces/${w}/operations/${feb.id}?scope=following&today=${TODAY}`, { method: "DELETE" });
  await expectWorkspaceIsolated(t.f, (w) => `${rule(w)}?today=${TODAY}`, { method: "DELETE" });
});

test("another workspace's Schedule, Occurrence or skipped slot is unreachable by id from your own workspace", async () => {
  const t = await monthly();
  const b = t.f.b;
  const bAcc = await t.account(b, "Mine");
  const feb = await t.at("2027-02-15");
  await t.api(t.a, "DELETE", ops(t.a, (await t.at("2027-03-15")).id));
  const before = JSON.stringify(await t.list());
  const skippedBefore = JSON.stringify(await t.database.db.select().from(scheduleSkippedSlot));
  const calls: [string, string, unknown?][] = [
    ["GET", `${t.w(b)}/schedules/${t.id}`],
    ["PATCH", `${t.w(b)}/schedules/${t.id}`, { amount: -80000, today: TODAY }],
    ["DELETE", `${t.w(b)}/schedules/${t.id}?today=${TODAY}`],
    ["POST", `${t.w(b)}/schedules/${t.id}/stop?today=${TODAY}`],
    ["GET", `${t.w(b)}/schedules/${t.id}/scopes?today=${TODAY}`],
    ["GET", `${t.w(b)}/operations/${feb.id}/scopes?today=${TODAY}`],
    ["PATCH", `${t.w(b)}/operations/${feb.id}`, { amount: -1, scope: "following" }],
    ["DELETE", `${t.w(b)}/operations/${feb.id}?scope=following&today=${TODAY}`],
    ["POST", `${t.w(b)}/operations`, { accountId: bAcc, amount: -1, date: "2027-03-15", restore: { scheduleId: t.id, slot: "2027-03-15" } }],
    ["POST", `${t.w(b)}/operations/${feb.id}/repeat`, { frequency: "month" }],
  ];
  for (const [method, path, body] of calls) {
    const res = await t.api(b, method, path, body);
    expect([method, path, res.status]).toEqual([method, path, 404]);
  }
  expect(JSON.stringify(await t.list())).toBe(before);
  expect(JSON.stringify(await t.database.db.select().from(scheduleSkippedSlot))).toBe(skippedBefore);
});

test("a deleted date is never created again: a new rule that falls on it, in place or after a cut, leaves it empty", async () => {
  for (const cut of [false, true]) {
    const t = await monthly();
    expect((await t.api(t.a, "DELETE", ops(t.a, (await t.at("2027-03-15")).id))).status).toBe(200);
    const res = cut
      ? await t.api(t.a, "PATCH", ops(t.a, (await t.at("2027-02-15")).id), { scope: "following", today: TODAY, repeat: { frequency: "day" } })
      : await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${t.id}`, { frequency: "day", today: TODAY });
    expect(res.status).toBe(200);
    const all = await t.database.db.select().from(operation).where(eq(operation.accountId, t.acc));
    expect(all.filter((o) => o.date === "2027-03-15" || o.slot === "2027-03-15")).toHaveLength(0);
    expect(all.filter((o) => o.date === "2027-03-14" || o.date === "2027-03-16")).toHaveLength(2);
    // The skipped slot follows the Schedule that now holds the dates around it, and a refill leaves it alone.
    const holder = (res.body.schedule?.id ?? t.id) as string;
    expect(await t.database.db.select().from(scheduleSkippedSlot)).toEqual([{ scheduleId: holder, slot: "2027-03-15" }]);
    await refillWorkspace(t.scopeOf(t.a), TODAY);
    expect((await t.database.db.select().from(operation).where(eq(operation.date, "2027-03-15")))).toHaveLength(0);
  }
});
