import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asc, eq, sql } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, payee, schedule } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
import { mergePayee } from "./payees";
import { refillWorkspace } from "./schedules";
import { createScope } from "./scoped";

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
  const send = (who: IsolationUser | undefined, method: string, path: string, body?: unknown) =>
    f.as(who, path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await send(who, method, path, body);
    return { status: res.status, body: (await res.json()) as any };
  };
  const w = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}`;
  const account = async (u: IsolationUser) => (await api(u, "POST", `${w(u)}/accounts`, { name: "Courant", currency: "EUR", openingBalance: 0 })).body.id as string;
  const mk = async (u: IsolationUser, name: string) => (await api(u, "POST", `${w(u)}/payees`, { name })).body.id as string;
  const op = async (u: IsolationUser, accountId: string, payeeId: string | null, description: string | null) =>
    (await api(u, "POST", `${w(u)}/operations`, { accountId, amount: -100, date: "2026-03-01", description, payeeId })).body.id as string;
  const make = async (u: IsolationUser, accountId: string, body: Record<string, unknown>) =>
    (await api(u, "POST", `${w(u)}/schedules`, { accountId, amount: -500, startDate: "2026-10-05", description: "Rent", frequency: "month", ...body })).body.schedule.id as string;
  const merge = (u: IsolationUser, from: string, body: unknown, who: IsolationUser = u) => api(who, "POST", `${w(u)}/payees/${from}/merge`, body);
  const list = async (u: IsolationUser) => (await api(u, "GET", `${w(u)}/payees`)).body.payees as any[];
  const ops = () => database.db.select().from(operation).orderBy(asc(operation.date), asc(operation.id));
  const schedules = () => database.db.select().from(schedule).orderBy(asc(schedule.id));
  const payees = () => database.db.select().from(payee).orderBy(asc(payee.id));
  /** Everything a refused or failed merge must leave as it was. */
  const snapshot = async () => ({ ops: await ops(), schedules: await schedules(), payees: await payees() });
  return { f, api, send, w, account, mk, op, make, merge, list, ops, schedules, snapshot, database };
}

/** A row without what a merge is allowed to change. */
const kept = ({ payeeId: _, updatedAt: __, ...rest }: Record<string, unknown>) => rest;

test("merging moves the operations to the kept payee, deletes the other one and adds up the counts", async () => {
  const { f, account, mk, op, merge, list, ops } = await fresh();
  const acc = await account(f.a);
  const from = await mk(f.a, "Market");
  const into = await mk(f.a, "Grocer");
  const bare = await op(f.a, acc, from, null);
  const labelled = await op(f.a, acc, from, "Bread");
  await op(f.a, acc, into, "Milk");
  await op(f.a, acc, into, null);
  const other = await op(f.a, acc, null, "Rent");
  const res = await merge(f.a, from, { into });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ id: into, name: "Grocer", defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount: 4, unlabelledCount: 2, scheduleCount: 0 });
  expect(await list(f.a)).toEqual([res.body]);
  const rows = await ops();
  expect(rows.find((o) => o.id === bare)).toMatchObject({ payeeId: into, description: null });
  expect(rows.find((o) => o.id === labelled)).toMatchObject({ payeeId: into, description: "Bread" });
  expect(rows.find((o) => o.id === other)).toMatchObject({ payeeId: null, description: "Rent" });
  expect(rows.some((o) => o.payeeId === from)).toBe(false);
});

test("recurrences move too, unlabelled and ended ones included, and later occurrences carry the kept payee", async () => {
  const { f, account, mk, make, merge, list, ops, schedules, database } = await fresh();
  const acc = await account(f.a);
  const from = await mk(f.a, "Landlord");
  const into = await mk(f.a, "Agency");
  const bare = await make(f.a, acc, { payeeId: from, description: null });
  const ended = await make(f.a, acc, { payeeId: from, endDate: "2026-11-05" });
  await make(f.a, acc, { payeeId: into });
  expect((await list(f.a)).find((p) => p.id === from).scheduleCount).toBe(2);
  const before = await schedules();
  const res = await merge(f.a, from, { into });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ id: into, scheduleCount: 3 });
  const after = await schedules();
  expect(after.map(kept)).toEqual(before.map(kept));
  expect(after.every((s) => s.payeeId === into)).toBe(true);
  expect(after.find((s) => s.id === bare)!.description).toBeNull();
  expect(after.find((s) => s.id === ended)!.endDate).toBe("2026-11-05");
  const existing = new Set((await ops()).map((o) => o.id));
  expect(await refillWorkspace(createScope(database, f.a.workspaceId), "2027-12-10")).toBeGreaterThan(0);
  const made = (await ops()).filter((o) => !existing.has(o.id) && o.scheduleId === bare);
  expect(made.length).toBeGreaterThan(0);
  expect(made.every((o) => o.payeeId === into && o.description === null)).toBe(true);
});

test("cleared occurrences and exceptions move without changing state", async () => {
  const { f, account, mk, make, merge, ops, database } = await fresh();
  const acc = await account(f.a);
  const from = await mk(f.a, "Landlord");
  const into = await mk(f.a, "Agency");
  const rule = await make(f.a, acc, { payeeId: from, description: null });
  const [first, second] = (await ops()).filter((o) => o.scheduleId === rule);
  await database.db.update(operation).set({ cleared: true }).where(eq(operation.id, first.id));
  await database.db.update(operation).set({ exception: true, amount: -999 }).where(eq(operation.id, second.id));
  const before = await ops();
  expect((await merge(f.a, from, { into })).status).toBe(200);
  const after = await ops();
  expect(after.map(kept)).toEqual(before.map(kept));
  expect(after.every((o) => o.payeeId === into)).toBe(true);
  expect(after.find((o) => o.id === first.id)).toMatchObject({ cleared: true, exception: false, scheduleId: rule });
  expect(after.find((o) => o.id === second.id)).toMatchObject({ cleared: false, exception: true, scheduleId: rule });
});

test("a merge into itself, without a target, or with an unknown or foreign payee is refused and changes nothing", async () => {
  const { f, account, mk, op, make, merge, snapshot } = await fresh();
  const acc = await account(f.a);
  const from = await mk(f.a, "Market");
  const into = await mk(f.a, "Grocer");
  await op(f.a, acc, from, null);
  await make(f.a, acc, { payeeId: from, description: null });
  const foreign = await mk(f.b, "Elsewhere");
  await op(f.b, await account(f.b), foreign, null);
  const before = await snapshot();
  const refused = async (res: Promise<{ status: number; body: any }>, status: number, error: string) => {
    const got = await res;
    expect([got.status, got.body.error]).toEqual([status, error]);
  };
  await refused(merge(f.a, from, { into: from }), 422, "same_payee");
  for (const body of [{}, { into: "" }, { into: 3 }, { into: null }, { into: [into] }, undefined]) await refused(merge(f.a, from, body), 400, "invalid_target");
  await refused(merge(f.a, "nope00000000", { into }), 404, "payee_not_found");
  await refused(merge(f.a, from, { into: "nope00000000" }), 404, "payee_not_found");
  await refused(merge(f.a, foreign, { into }), 404, "payee_not_found");
  await refused(merge(f.a, from, { into: foreign }), 404, "payee_not_found");
  // B, in its own workspace, cannot take or feed a payee of A.
  await refused(merge(f.b, from, { into: foreign }), 404, "payee_not_found");
  await refused(merge(f.b, foreign, { into }), 404, "payee_not_found");
  expect(await snapshot()).toEqual(before);
});

test("isolation: the merge route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, mk } = await fresh();
  const from = await mk(f.a, "Market");
  const into = await mk(f.a, "Grocer");
  // The helper ends with the owner's own call, which merges: what a refusal leaves unchanged is checked above.
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/payees/${from}/merge`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ into }),
  });
});

test("merging keeps the default category of the kept payee, even when it has none; the other one is lost", async () => {
  const { f, api, w, mk, merge, list } = await fresh();
  const category = async (name: string) => (await api(f.a, "POST", `${w(f.a)}/categories`, { name })).body.id as string;
  const [food, home] = [await category("Food"), await category("Home")];
  const withDefault = async (name: string, defaultCategoryId: string | null) => {
    const id = await mk(f.a, name);
    if (defaultCategoryId) expect((await api(f.a, "PATCH", `${w(f.a)}/payees/${id}`, { defaultCategoryId })).status).toBe(200);
    return id;
  };
  const bare = await withDefault("Bare", null);
  expect((await merge(f.a, await withDefault("Lost", food), { into: bare })).body).toMatchObject({ id: bare, defaultCategoryId: null });
  const kept = await withDefault("Kept", home);
  expect((await merge(f.a, await withDefault("Lost", food), { into: kept })).body).toMatchObject({ id: kept, defaultCategoryId: home });
  expect((await list(f.a)).map((p) => [p.name, p.defaultCategoryId])).toEqual([["Bare", null], ["Kept", home]]);
});

test("merging keeps the offer choice of the kept payee", async () => {
  const { f, api, w, mk, merge } = await fresh();
  const optOut = async (id: string) => expect((await api(f.a, "PATCH", `${w(f.a)}/payees/${id}`, { defaultCategoryOffer: false })).status).toBe(200);
  const [asked, mutedSource] = [await mk(f.a, "Asked"), await mk(f.a, "Muted source")];
  await optOut(mutedSource);
  expect((await merge(f.a, mutedSource, { into: asked })).body).toMatchObject({ id: asked, defaultCategoryOffer: true });
  const [muted, source] = [await mk(f.a, "Muted"), await mk(f.a, "Source")];
  await optOut(muted);
  expect((await merge(f.a, source, { into: muted })).body).toMatchObject({ id: muted, defaultCategoryOffer: false });
});

test("a merge that fails halfway moves nothing", async () => {
  const { f, account, mk, op, make, snapshot, database } = await fresh();
  const acc = await account(f.a);
  const from = await mk(f.a, "Market");
  const into = await mk(f.a, "Grocer");
  await op(f.a, acc, from, null);
  await make(f.a, acc, { payeeId: from, description: null });
  // The last step, the deletion, fails: the moves before it must be undone.
  await database.db.execute(sql`create function refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
  await database.db.execute(sql`create trigger zz_refuse_delete before delete on payee for each row execute function refuse_delete()`);
  const before = await snapshot();
  const failure = await mergePayee(createScope(database, f.a.workspaceId), from, { into }).then(
    () => null,
    (error: Error) => error,
  );
  expect((failure?.cause as Error | undefined)?.message).toBe("refused");
  expect(await snapshot()).toEqual(before);
});
