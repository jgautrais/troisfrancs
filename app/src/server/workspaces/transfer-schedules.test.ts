import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq, isNull } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, schedule, scheduleSkippedSlot, transfer } from "../db/schema";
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
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  };
  const w = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}`;
  const account = async (u: IsolationUser, name: string, currency = "EUR") => (await api(u, "POST", `${w(u)}/accounts`, { name, currency, openingBalance: 0 })).body.id as string;
  const rows = (scheduleId: string) => database.db.select().from(operation).where(eq(operation.scheduleId, scheduleId)).orderBy(asc(operation.slot), asc(operation.amount));
  const all = () => database.db.select().from(operation);
  const scopeOf = (u: IsolationUser) => createScope(database, u.workspaceId);
  return { f, api, w, account, rows, all, scopeOf, database };
}

/** A monthly transfer from the 15th of 2026-11 (one Settled Occurrence before TODAY): 14 Occurrences up to 2027-12-15. */
async function monthly(repeat: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const t = await fresh();
  const a = t.f.a;
  const src = await t.account(a, "Courant");
  const dst = await t.account(a, "Livret");
  const made = await t.api(a, "POST", `${t.w(a)}/transfers`, { sourceAccountId: src, targetAccountId: dst, amount: 20000, date: "2026-11-15", description: "Épargne", repeat: { frequency: "month", ...repeat }, ...extra });
  expect(made.status).toBe(201);
  const id = made.body.scheduleId as string;
  /** One entry per Occurrence: its source side. */
  const list = async () => (await t.rows(id)).filter((r) => r.amount < 0);
  const at = async (slot: string) => (await list()).find((r) => r.slot === slot)!;
  const tr = (slot: string) => async () => (await at(slot)).transferId as string;
  return { ...t, a, src, dst, id, first: made.body, list, at, tr, url: (tid: string) => `${t.w(a)}/transfers/${tid}` };
}

test("a repeated transfer creates a whole transfer per slot, both sides alike, and a refill creates nothing", async () => {
  const t = await monthly({}, { estimated: true });
  expect(t.first).toMatchObject({ slot: "2026-11-15", amount: 20000, exception: false });
  const rows = await t.rows(t.id);
  expect(rows).toHaveLength(28);
  for (const o of await t.list()) {
    const other = rows.find((r) => r.transferId === o.transferId && r.id !== o.id)!;
    expect(other).toMatchObject({ slot: o.slot, date: o.date, cleared: o.cleared, estimated: true, accountId: t.dst, amount: 20000, description: "Épargne" });
    expect(o).toMatchObject({ accountId: t.src, amount: -20000, estimated: true });
  }
  expect(await refillWorkspace(t.scopeOf(t.a), TODAY)).toBe(0);
  expect(await t.all()).toHaveLength(28);
  const s = (await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body;
  expect(s).toMatchObject({ accountId: t.src, targetAccountId: t.dst, amount: 20000, estimated: true, categoryId: null, payeeId: null });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules`)).body[0].targetAccountId).toBe(t.dst);
});

test("a deleted slot of a transfer is not created again, and its undo brings the whole transfer back", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  const del = await t.api(t.a, "DELETE", `${t.url(feb.transferId!)}?scope=occurrence`);
  expect(del.status).toBe(200);
  expect(await t.all()).toHaveLength(26);
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect(await t.all()).toHaveLength(26);
  const back = await t.api(t.a, "POST", `${t.w(t.a)}/transfers`, { sourceAccountId: t.src, targetAccountId: t.dst, amount: 20000, date: "2027-02-15", description: "Épargne", restore: { scheduleId: t.id, slot: "2027-02-15" } });
  expect(back.status).toBe(201);
  expect(back.body).toMatchObject({ scheduleId: t.id, slot: "2027-02-15" });
  expect(await t.all()).toHaveLength(28);
  expect((await t.api(t.a, "POST", `${t.w(t.a)}/transfers`, { sourceAccountId: t.src, targetAccountId: t.dst, amount: 1, date: "2027-02-15", restore: { scheduleId: t.id, slot: "2027-02-15" } })).status).toBe(409);
});

test("an existing transfer becomes the first Occurrence, without a duplicate, from the transfer or from one of its sides", async () => {
  const t = await fresh();
  const a = t.f.a;
  const [src, dst] = [await t.account(a, "Courant"), await t.account(a, "Livret")];
  const make = async (date: string) => (await t.api(a, "POST", `${t.w(a)}/transfers`, { sourceAccountId: src, targetAccountId: dst, amount: 5000, date, description: "Mensuel" })).body;
  const one = await make("2026-12-20");
  const res = await t.api(a, "POST", `${t.w(a)}/transfers/${one.id}/repeat`, { frequency: "month", occurrences: 3, estimated: true });
  expect(res.status).toBe(201);
  expect(res.body.occurrenceCount).toBe(3);
  const rows = await t.rows(res.body.schedule.id);
  expect(rows).toHaveLength(6);
  expect(rows.filter((r) => r.id === one.sourceOperationId || r.id === one.targetOperationId)).toHaveLength(2);
  expect(await t.all()).toHaveLength(6);
  const two = await make("2027-03-05");
  const side = await t.api(a, "POST", `${t.w(a)}/operations/${two.targetOperationId}/repeat`, { frequency: "week", occurrences: 2 });
  expect(side.status).toBe(201);
  expect(await t.all()).toHaveLength(10);
  expect((await t.api(a, "POST", `${t.w(a)}/transfers/${two.id}/repeat`, { frequency: "week" })).status).toBe(409);
});

test("a schedule of transfers refuses two currencies, the same account and a category", async () => {
  const t = await fresh();
  const a = t.f.a;
  const [eur, eur2, usd] = [await t.account(a, "Courant"), await t.account(a, "Livret"), await t.account(a, "Dollars", "USD")];
  const post = (body: Record<string, unknown>) => t.api(a, "POST", `${t.w(a)}/transfers`, { amount: 100, date: "2026-12-20", repeat: { frequency: "month" }, ...body });
  expect((await post({ sourceAccountId: eur, targetAccountId: usd })).body.error).toBe("currency_mismatch");
  expect((await post({ sourceAccountId: eur, targetAccountId: eur })).body.error).toBe("same_account");
  expect((await post({ sourceAccountId: eur, targetAccountId: eur2, repeat: { frequency: "never" } })).body.error).toBe("invalid_frequency");
  expect(await t.all()).toHaveLength(0);
  expect((await t.database.db.select().from(schedule))).toHaveLength(0);
});

test("pointing a transfer Occurrence settles both sides and is not an exception; this occurrence only moves it as a whole", async () => {
  const t = await monthly({}, { estimated: true });
  const jan = await t.at("2027-01-15");
  const ok = await t.api(t.a, "PATCH", t.url(jan.transferId!), { cleared: true });
  expect(ok.body).toMatchObject({ cleared: true, estimated: false, exception: false });
  expect((await t.rows(t.id)).filter((r) => r.slot === "2027-01-15").map((r) => [r.cleared, r.estimated])).toEqual([[true, false], [true, false]]);
  const feb = await t.at("2027-02-15");
  const moved = await t.api(t.a, "PATCH", t.url(feb.transferId!), { amount: 25000, date: "2027-02-20", scope: "occurrence" });
  expect(moved.body).toMatchObject({ exception: true, amount: 25000, date: "2027-02-20", slot: "2027-02-15" });
  const legs = (await t.rows(t.id)).filter((r) => r.slot === "2027-02-15");
  expect(legs.map((r) => [r.amount, r.date, r.exception])).toEqual([[-25000, "2027-02-20", true], [25000, "2027-02-20", true]]);
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect(await t.all()).toHaveLength(28);
  expect((await t.api(t.a, "PATCH", ops(t, feb.id), { amount: -1 })).body.error).toBe("transfer_side");
});

test("this and following splits a schedule of transfers: the old one ends, the new one carries the amount and the target, exceptions are kept", async () => {
  const t = await monthly();
  const third = await t.account(t.a, "Vacances");
  await t.api(t.a, "PATCH", t.url((await t.at("2027-06-15")).transferId!), { amount: 1234 });
  const apr = await t.at("2027-04-15");
  const res = await t.api(t.a, "PATCH", t.url(apr.transferId!), { amount: 30000, targetAccountId: third, scope: "following", today: TODAY });
  expect(res.status).toBe(200);
  const next = res.body.schedule;
  expect(next).toMatchObject({ startDate: "2027-04-15", amount: 30000, targetAccountId: third, accountId: t.src, endDate: null });
  expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.endDate).toBe("2027-04-14");
  const second = await t.rows(next.id);
  expect(second.filter((r) => r.amount < 0 && r.slot === "2027-05-15")[0].amount).toBe(-30000);
  expect(second.filter((r) => r.amount > 0 && r.slot === "2027-05-15")[0]).toMatchObject({ amount: 30000, accountId: third });
  expect(second.filter((r) => r.slot === "2027-06-15").map((r) => [r.amount, r.exception])).toEqual([[-1234, true], [1234, true]]);
  expect((await t.rows(t.id)).filter((r) => r.amount < 0).map((r) => r.slot).at(-1)).toBe("2027-03-15");
  expect(res.body).toMatchObject({ id: apr.transferId, scheduleId: next.id, amount: 30000, exception: false });
  await refillWorkspace(t.scopeOf(t.a), TODAY);
  expect(await t.all()).toHaveLength(28);
  expect((await t.database.db.select().from(transfer))).toHaveLength(14);
});

test("upcoming occurrences, from a Settled one, change the schedule through the first open one; PATCH /schedules/:id takes transfer fields", async () => {
  const t = await monthly();
  const nov = await t.at("2026-11-15");
  const res = await t.api(t.a, "PATCH", t.url(nov.transferId!), { amount: 21000, scope: "upcoming", today: TODAY });
  expect(res.status).toBe(200);
  expect((await t.at("2026-11-15")).amount).toBe(-20000);
  const open = async (slot: string) => (await t.rows(res.body.schedule.id)).find((r) => r.slot === slot && r.amount < 0)!;
  expect((await open("2026-12-15")).amount).toBe(-21000);
  const sched = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${res.body.schedule.id}`, { amount: 22000, estimated: true, today: TODAY });
  expect(sched.status).toBe(200);
  expect(await open("2027-01-15")).toMatchObject({ amount: -22000, estimated: true });
  const bad = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${res.body.schedule.id}`, { sourceAccountId: t.dst, targetAccountId: t.dst, today: TODAY });
  expect(bad.body.error).toBe("same_account");
});

test("deleting from an occurrence on, or the whole schedule, deletes whole transfers and keeps the Settled ones as ordinary transfers", async () => {
  const t = await monthly();
  const apr = await t.at("2027-04-15");
  const res = await t.api(t.a, "DELETE", `${t.url(apr.transferId!)}?scope=following&today=${TODAY}`);
  expect(res.body).toMatchObject({ deleted: 9, scheduleDeleted: false });
  expect(await t.all()).toHaveLength(2 * 5);
  const whole = await t.api(t.a, "DELETE", `${t.w(t.a)}/schedules/${t.id}?today=${TODAY}`);
  expect(whole.body).toMatchObject({ deleted: 4, detached: 1, scheduleDeleted: true });
  const left = await t.all();
  expect(left).toHaveLength(2);
  expect(left.every((r) => r.scheduleId === null && r.transferId !== null)).toBe(true);
  expect((await t.database.db.select().from(transfer))).toHaveLength(1);
  expect((await t.api(t.a, "DELETE", `${t.url(left[0].transferId!)}?scope=occurrence`)).body.error).toBe("scope_not_applicable");
});

test("a rule that changes detaches the open exceptions and recreates the others, as whole transfers", async () => {
  const t = await monthly();
  await t.api(t.a, "PATCH", t.url((await t.at("2027-03-15")).transferId!), { amount: 777 });
  const res = await t.api(t.a, "PATCH", `${t.w(t.a)}/schedules/${t.id}`, { frequency: "week", today: TODAY });
  expect(res.status).toBe(200);
  expect(res.body.detached).toBe(1);
  const loose = (await t.all()).filter((r) => r.scheduleId === null);
  expect(loose.map((r) => r.amount).sort((x, y) => x - y)).toEqual([-777, 777]);
  const rows = await t.rows(res.body.schedule.id);
  expect(rows.length % 2).toBe(0);
  expect(new Set(rows.map((r) => r.transferId)).size * 2).toBe(rows.length);
});

test("deleting the source or the target account deletes the schedule, its future transfers on the other account, and keeps the Settled one", async () => {
  for (const which of ["src", "dst"] as const) {
    const t = await monthly();
    const id = which === "src" ? t.src : t.dst;
    const name = which === "src" ? "Courant" : "Livret";
    // The open Occurrences have no meaning without the browser's today: refused, nothing deleted.
    const refused = await t.api(t.a, "DELETE", `${t.w(t.a)}/accounts/${id}`, { name });
    expect(refused).toMatchObject({ status: 400, body: { error: "invalid_today" } });
    expect(await t.all()).toHaveLength(28);
    const res = await t.api(t.a, "DELETE", `${t.w(t.a)}/accounts/${id}`, { name, today: TODAY });
    expect(res.status).toBe(200);
    expect(await t.database.db.select().from(schedule)).toHaveLength(0);
    const left = await t.all();
    // The Settled Occurrence (2026-11-15) stays on the other account, as an ordinary operation.
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ scheduleId: null, transferId: null, slot: null, date: "2026-11-15", accountId: which === "src" ? t.dst : t.src });
    expect(await t.database.db.select().from(transfer)).toHaveLength(0);
  }
});

test("an ordinary schedule on a third account is left alone by the deletion of a transfer account", async () => {
  const t = await monthly();
  const other = await t.account(t.a, "Autre");
  await t.api(t.a, "POST", `${t.w(t.a)}/schedules`, { accountId: other, amount: -100, startDate: "2026-12-31", description: "Loyer", frequency: "month" });
  await t.api(t.a, "DELETE", `${t.w(t.a)}/accounts/${t.dst}`, { name: "Livret", today: TODAY });
  expect((await t.database.db.select().from(schedule))).toHaveLength(1);
  expect((await t.all()).filter((r) => r.accountId === other).length).toBeGreaterThan(10);
  expect(await t.database.db.select().from(operation).where(isNull(operation.scheduleId))).toHaveLength(1);
});

test("a workspace cannot reach the transfer schedules of another", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  const json = { "content-type": "application/json" };
  await expectWorkspaceIsolated(t.f, (id) => `/api/workspaces/${id}/transfers/${feb.transferId}/repeat`, { method: "POST", headers: json, body: JSON.stringify({ frequency: "month" }) });
  await expectWorkspaceIsolated(t.f, (id) => `/api/workspaces/${id}/transfers/${feb.transferId}`, { method: "PATCH", headers: json, body: JSON.stringify({ amount: 1, scope: "occurrence" }) });
  await expectWorkspaceIsolated(t.f, (id) => `/api/workspaces/${id}/transfers/${feb.transferId}?scope=occurrence`, { method: "DELETE" });
  const b = t.f.b;
  const mine = await t.account(b, "Mien");
  const other = await t.account(b, "Autre");
  expect((await t.api(b, "POST", `${t.w(b)}/transfers`, { sourceAccountId: t.src, targetAccountId: other, amount: 1, date: "2026-12-20", repeat: { frequency: "month" } })).status).toBe(404);
  expect((await t.api(b, "POST", `${t.w(b)}/transfers`, { sourceAccountId: mine, targetAccountId: t.dst, amount: 1, date: "2026-12-20", repeat: { frequency: "month" } })).status).toBe(404);
});

const ops = (t: { a: IsolationUser; w: (u: IsolationUser) => string }, id: string) => `${t.w(t.a)}/operations/${id}`;

test("the account list tells the upcoming occurrences (deleted with the account) from the transfers that become plain ones", async () => {
  const t = await monthly();
  // A plain transfer on the same two accounts.
  await t.api(t.a, "POST", `${t.w(t.a)}/transfers`, { sourceAccountId: t.src, targetAccountId: t.dst, amount: 100, date: "2026-12-01" });
  const counts = async (today: string) => {
    const res = await t.api(t.a, "GET", `${t.w(t.a)}/accounts?today=${today}`);
    return Object.fromEntries(res.body.accounts.map((x: any) => [x.name, [x.transferCount, x.upcomingTransferCount]]));
  };
  // Today 2026-12-10: the 2026-11-15 occurrence is Settled, 13 are upcoming.
  expect(await counts(TODAY)).toEqual({ Courant: [2, 13], Livret: [2, 13] });
  // Later in the year, more of them are Settled.
  expect(await counts("2027-06-20")).toEqual({ Courant: [9, 6], Livret: [9, 6] });
  // Cleared occurrences are Settled too.
  await t.api(t.a, "PATCH", t.url((await t.at("2027-12-15")).transferId!), { cleared: true });
  expect(await counts(TODAY)).toEqual({ Courant: [3, 12], Livret: [3, 12] });
  // The deletion with that today deletes the upcoming ones and keeps the others as plain operations.
  await t.api(t.a, "DELETE", `${t.w(t.a)}/accounts/${t.dst}`, { name: "Livret", today: "2027-06-20" });
  const left = await t.all();
  expect(left.every((r) => r.accountId === t.src && r.transferId === null)).toBe(true);
  expect(left).toHaveLength(10);
});

test("restoring a transfer Occurrence is refused across workspaces, and another workspace's Schedule is unreachable by id", async () => {
  const t = await monthly();
  const feb = await t.at("2027-02-15");
  expect((await t.api(t.a, "DELETE", `${t.url(feb.transferId!)}?scope=occurrence`)).status).toBe(200);
  const b = t.f.b;
  const bSrc = await t.account(b, "B1");
  const bDst = await t.account(b, "B2");
  const restore = (src: string, dst: string) => ({ sourceAccountId: src, targetAccountId: dst, amount: 20000, date: "2027-02-15", description: "Épargne", restore: { scheduleId: t.id, slot: "2027-02-15" } });
  const before = await t.all();
  const own = await t.api(b, "POST", `${t.w(b)}/transfers`, restore(bSrc, bDst));
  expect(own).toMatchObject({ status: 404, body: { error: "schedule_not_found" } });
  expect(await t.all()).toHaveLength(before.length);
  const other = await t.at("2027-03-15");
  for (const [method, path] of [["PATCH", `${t.w(b)}/transfers/${other.transferId}`], ["DELETE", `${t.w(b)}/transfers/${other.transferId}?scope=following&today=${TODAY}`], ["POST", `${t.w(b)}/transfers/${other.transferId}/repeat`]]) {
    expect([method, (await t.api(b, method, path, method === "DELETE" ? undefined : { amount: 1, frequency: "month" })).status]).toEqual([method, 404]);
  }
  expect(await t.all()).toHaveLength(before.length);
  await expectWorkspaceIsolated(t.f, (w) => `/api/workspaces/${w}/transfers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(restore(t.src, t.dst)) });
});

test("a repeated transfer keeps its own Estimated flag whatever default its rule gives the other Occurrences", async () => {
  for (const [own, rule] of [[false, true], [true, false], [true, undefined]] as const) {
    const t = await monthly({ ...(rule === undefined ? {} : { estimated: rule }) }, { estimated: own });
    expect(t.first.estimated).toBe(own);
    const feb = await t.at("2027-02-15");
    expect(feb.estimated).toBe(rule ?? own);
    expect((await t.api(t.a, "GET", `${t.w(t.a)}/schedules/${t.id}`)).body.estimated).toBe(rule ?? own);
  }
});
