import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { financialAccount, operation } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { MAX_MINOR } from "../../shared/money";
import { createScope } from "./scoped";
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
  const accounts = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}/accounts`;
  const ops = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}/operations`;
  const account = async (u: IsolationUser, name: string, currency = "EUR") =>
    (await api(u, "POST", accounts(u), { name, currency, openingBalance: 0 })).body.id as string;
  const make = (u: IsolationUser, accountId: string, body: Record<string, unknown> = {}) =>
    api(u, "POST", ops(u), { accountId, amount: -4250, date: "2026-12-01", description: "Courses", ...body });
  const count = async () => (await database.db.select().from(operation)).length;
  return { f, api, accounts, ops, account, make, count, database };
}


const json = { "content-type": "application/json" };

test("creates an operation with a trimmed description and the same integers back", async () => {
  const { f, account, make, count } = await fresh();
  const acc = await account(f.a, "Courant");
  const res = await make(f.a, acc, { description: " Courses " });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ id: expect.stringMatching(/^[0-9A-Za-z]{12}$/), accountId: acc, amount: -4250, date: "2026-12-01", description: "Courses", cleared: false, estimated: false, payeeId: null, payeeName: null, categoryId: null, subcategoryId: null, categoryName: null, categorySwatch: null, subcategoryName: null, transfer: null, scheduleId: null, slot: null, exception: false });
  expect(await count()).toBe(1);
});

test("invalid values are refused without any write", async () => {
  const { f, account, make, count } = await fresh();
  const acc = await account(f.a, "Courant");
  const bad: Record<string, unknown>[] = [
    { amount: 0 }, { amount: 12.5 }, { amount: "12" }, { amount: MAX_MINOR + 1 }, { amount: -MAX_MINOR - 1 }, { amount: null },
    { date: "2026-02-30" }, { date: "2026-2-3" }, { date: "01/12/2026" }, { date: 20261201 }, { date: null },
    { description: "x".repeat(201) }, { description: 5 }, { payeeId: 5 }, { payeeId: "" },
    { cleared: "yes" }, { cleared: 1 },
  ];
  for (const b of bad) expect([b, (await make(f.a, acc, b)).status]).toEqual([b, 400]);
  for (const k of ["amount", "date"]) {
    const res = await f.as(f.a, `/api/workspaces/${f.a.workspaceId}/operations`, {
      method: "POST", headers: json, body: JSON.stringify(Object.fromEntries(Object.entries({ accountId: acc, amount: 1, date: "2026-12-01", description: "x" }).filter(([key]) => key !== k))),
    });
    expect(res.status).toBe(400);
  }
  expect((await make(f.a, "unknown")).status).toBe(404);
  expect((await make(f.a, "")).status).toBe(404);
  expect(await count()).toBe(0);
  expect((await make(f.a, acc, { amount: MAX_MINOR, description: "x".repeat(200) })).status).toBe(201);
  expect((await make(f.a, acc, { amount: -MAX_MINOR })).status).toBe(201);
});

test("future dates and an already cleared operation are accepted", async () => {
  const { f, account, make } = await fresh();
  const acc = await account(f.a, "Courant");
  const res = await make(f.a, acc, { date: "2099-01-31", cleared: true });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ date: "2099-01-31", cleared: true });
});

test("an account of another workspace is as unknown as a missing one", async () => {
  const { f, account, make, count, api, ops } = await fresh();
  const theirs = await account(f.b, "Autre");
  const mine = await account(f.a, "Courant");
  const missing = await make(f.a, "unknown");
  const res = await make(f.a, theirs);
  expect(res.status).toBe(404);
  expect(res.body).toEqual(missing.body);
  const op = (await make(f.a, mine)).body;
  const moved = await api(f.a, "PATCH", `${ops(f.a)}/${op.id}`, { accountId: theirs });
  expect(moved.status).toBe(404);
  expect(await count()).toBe(1);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/${op.id}`, {})).status).toBe(400);
});

test("patch takes a subset of fields; clearing toggles without locking the amount", async () => {
  const { f, account, make, api, ops, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const op = (await make(f.a, acc)).body;
  const url = `${ops(f.a)}/${op.id}`;
  const [before] = await database.db.select().from(operation).where(eq(operation.id, op.id));
  const on = await api(f.a, "PATCH", url, { cleared: true });
  expect(on.status).toBe(200);
  expect(on.body).toEqual({ ...op, cleared: true });
  expect((await api(f.a, "PATCH", url, { amount: 1000 })).body).toEqual({ ...op, cleared: true, amount: 1000 });
  expect((await api(f.a, "PATCH", url, { cleared: false })).body.cleared).toBe(false);
  const all = await api(f.a, "PATCH", url, { amount: 5, date: "2027-01-02", description: " Loyer " });
  expect(all.body).toMatchObject({ amount: 5, date: "2027-01-02", description: "Loyer" });
  const [after] = await database.db.select().from(operation).where(eq(operation.id, op.id));
  expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  for (const b of [{ amount: 0 }, { amount: 1.5 }, { date: "2026-02-30" }, { description: "x".repeat(201) }, { payeeId: 5 }, { cleared: "x" }]) {
    expect((await api(f.a, "PATCH", url, b)).status).toBe(400);
  }
  expect((await api(f.a, "PATCH", `${ops(f.a)}/nope`, { cleared: true })).status).toBe(404);
});

test("moving to an account of the same currency works; another currency is a 409", async () => {
  const { f, account, make, api, ops } = await fresh();
  const eur = await account(f.a, "Courant");
  const eur2 = await account(f.a, "Livret");
  const usd = await account(f.a, "Dollars", "USD");
  const op = (await make(f.a, eur)).body;
  const url = `${ops(f.a)}/${op.id}`;
  expect((await api(f.a, "PATCH", url, { accountId: eur2 })).body).toEqual({ ...op, accountId: eur2 });
  const refused = await api(f.a, "PATCH", url, { accountId: usd, amount: 7 });
  expect(refused.status).toBe(409);
  expect(refused.body.error).toBe("currency_mismatch");
  expect((await api(f.a, "PATCH", url, { cleared: true })).body).toMatchObject({ accountId: eur2, amount: -4250 });
});

test("the currency of an account is locked while it has operations", async () => {
  const { f, account, make, api, accounts, ops } = await fresh();
  const acc = await account(f.a, "Courant");
  const empty = await account(f.a, "Vide");
  expect((await api(f.a, "PATCH", `${accounts(f.a)}/${empty}`, { currency: "USD" })).status).toBe(200);
  const op = (await make(f.a, acc)).body;
  const locked = await api(f.a, "PATCH", `${accounts(f.a)}/${acc}`, { currency: "USD" });
  expect(locked.status).toBe(409);
  expect(locked.body.error).toBe("currency_locked");
  expect((await api(f.a, "PATCH", `${accounts(f.a)}/${acc}`, { name: "Renamed", currency: "EUR" })).status).toBe(200);
  expect((await api(f.a, "DELETE", `${ops(f.a)}/${op.id}`)).status).toBe(200);
  expect((await api(f.a, "PATCH", `${accounts(f.a)}/${acc}`, { currency: "USD" })).body.currency).toBe("USD");
});

test("deleting an operation is final; deleting an account removes its operations", async () => {
  const { f, account, make, api, accounts, ops, count } = await fresh();
  const acc = await account(f.a, "Courant");
  const keep = await account(f.a, "Livret");
  const op = (await make(f.a, acc)).body;
  await make(f.a, acc);
  await make(f.a, keep);
  expect((await api(f.a, "DELETE", `${ops(f.a)}/${op.id}`)).status).toBe(200);
  expect((await api(f.a, "DELETE", `${ops(f.a)}/${op.id}`)).status).toBe(404);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/${op.id}`, { cleared: true })).status).toBe(404);
  expect(await count()).toBe(2);
  expect((await api(f.a, "DELETE", `${accounts(f.a)}/${acc}`, { name: "Courant" })).status).toBe(200);
  expect(await count()).toBe(1);
});

test("isolation: every operation route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, account, make, count } = await fresh();
  const acc = await account(f.a, "Courant");
  const op = (await make(f.a, acc)).body;
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/operations`, {
    method: "POST", headers: json, body: JSON.stringify({ accountId: acc, amount: 1, date: "2026-12-01", description: "x" }),
  });
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/operations/${op.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ cleared: true }) });
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/operations/${op.id}`, { method: "DELETE" });
  expect(await count()).toBe(1);
});

test("B reaching A's operation through B's own workspace gets the same 404 as a missing one", async () => {
  const { f, account, make, api, ops, count } = await fresh();
  const op = (await make(f.a, await account(f.a, "Courant"))).body;
  const missing = await api(f.b, "PATCH", `${ops(f.b)}/nope`, { cleared: true });
  expect(missing.status).toBe(404);
  for (const [method, body] of [["PATCH", { cleared: true }], ["DELETE", undefined]] as const) {
    const res = await api(f.b, method, `${ops(f.b)}/${op.id}`, body);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(missing.body);
  }
  expect(await count()).toBe(1);
});

test("concurrent currency change and operation creation never leave a locked mismatch", async () => {
  const { f, account, make, api, accounts, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const [patch, created] = await Promise.all([api(f.a, "PATCH", `${accounts(f.a)}/${acc}`, { currency: "USD" }), make(f.a, acc)]);
  expect(created.status).toBe(201);
  const [row] = await database.db.select().from(financialAccount).where(eq(financialAccount.id, acc));
  expect(row.currency).toBe(patch.status === 200 ? "USD" : "EUR");
  if (patch.status !== 200) expect(patch.body.error).toBe("currency_locked");
});

test("a date of the year 0000 is a 400 everywhere, never a database error", async () => {
  const { f, api, ops, accounts, account, make } = await fresh();
  const acc = await account(f.a, "Courant");
  expect((await make(f.a, acc, { date: "0000-01-01" })).status).toBe(400);
  const ok = await make(f.a, acc);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/${ok.body.id}`, { date: "0000-06-01" })).status).toBe(400);
  expect((await api(f.a, "GET", `${ops(f.a)}?from=0000-01-01`)).status).toBe(400);
  expect((await api(f.a, "GET", `${ops(f.a)}?to=0000-01-01`)).status).toBe(400);
  expect((await api(f.a, "GET", `${accounts(f.a)}?today=0000-01-01`)).status).toBe(400);
  expect((await api(f.a, "GET", `${accounts(f.a)}?today=2026-12-01&until=0000-01-01`)).status).toBe(400);
});

/** Fills a workspace close to the safe integer range: 9007 operations of 10^12 make 9.007 * 10^15 (the limit is 9.0072 * 10^15). */
async function nearTheLimit(database: Awaited<ReturnType<typeof fresh>>["database"], workspaceId: string, accountId: string) {
  await database.db.execute(sql`
    insert into operation (id, workspace_id, account_id, amount, date, description, cleared, created_at, updated_at)
    select 'op' || lpad(g::text, 10, '0'), ${workspaceId}, ${accountId}, 1000000000000, '2026-06-01', 'Big', false, now(), now()
    from generate_series(1, 9007) g`);
}

test("a write that would push the sums out of the safe range is a 409, and the balances stay readable", async () => {
  const { f, api, ops, accounts, account, make, database, count } = await fresh();
  const big = await account(f.a, "Courant");
  const other = await account(f.a, "Livret");
  await nearTheLimit(database, f.a.workspaceId, big);
  const before = await count();
  const refused = await make(f.a, big, { amount: MAX_MINOR });
  expect(refused).toMatchObject({ status: 409, body: { error: "balance_out_of_range" } });
  // The limit is the workspace's, not the account's: another account cannot take the excess either.
  expect(await make(f.a, other, { amount: -MAX_MINOR })).toMatchObject({ status: 409, body: { error: "balance_out_of_range" } });
  expect(await count()).toBe(before);
  const small = await make(f.a, big, { amount: 100 });
  expect(small.status).toBe(201);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/${small.body.id}`, { amount: MAX_MINOR })).status).toBe(409);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/${small.body.id}`, { accountId: other, amount: -150 })).status).toBe(200);
  expect((await api(f.a, "GET", `${accounts(f.a)}?today=2026-12-01`)).status).toBe(200);
});

test("an opening balance that would push the sums out of the safe range is a 409 too", async () => {
  const { f, api, accounts, account, database } = await fresh();
  const big = await account(f.a, "Courant");
  const other = await account(f.a, "Livret");
  await nearTheLimit(database, f.a.workspaceId, big);
  const res = await api(f.a, "PATCH", `${accounts(f.a)}/${other}`, { openingBalance: MAX_MINOR });
  expect(res).toMatchObject({ status: 409, body: { error: "balance_out_of_range" } });
  expect((await api(f.a, "GET", `${accounts(f.a)}?today=2026-12-01`)).status).toBe(200);
});

/** A category with a subcategory in one workspace, written through the scope (the category API is another module). */
async function classes(database: Awaited<ReturnType<typeof fresh>>["database"], workspaceId: string, name = "Food", sub = "Bread") {
  const scope = createScope(database, workspaceId);
  const cat = (await scope.categories.insert({ name, swatch: "blue" })) as { id: string };
  const subcategory = (await scope.subcategories.insert({ categoryId: cat.id, name: sub })) as { id: string };
  return { scope, cat: cat.id, sub: subcategory.id };
}

test("creates with a category alone, with both, or with a subcategory alone (its category is filled in)", async () => {
  const { f, account, make, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const { cat, sub } = await classes(database, f.a.workspaceId);
  const one = await make(f.a, acc, { categoryId: cat });
  expect(one).toMatchObject({ status: 201, body: { categoryId: cat, subcategoryId: null, categoryName: "Food", categorySwatch: "blue", subcategoryName: null } });
  const both = await make(f.a, acc, { categoryId: cat, subcategoryId: sub });
  expect(both).toMatchObject({ status: 201, body: { categoryId: cat, subcategoryId: sub, subcategoryName: "Bread" } });
  const only = await make(f.a, acc, { subcategoryId: sub });
  expect(only).toMatchObject({ status: 201, body: { categoryId: cat, subcategoryId: sub, categoryName: "Food" } });
  const none = await make(f.a, acc, { categoryId: null, subcategoryId: null });
  expect(none.body).toMatchObject({ categoryId: null, subcategoryId: null });
});

test("a subcategory of another category is a 422 subcategory_mismatch, without write", async () => {
  const { f, account, make, count, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const { scope, sub } = await classes(database, f.a.workspaceId);
  const health = (await scope.categories.insert({ name: "Health", swatch: "red" })) as { id: string };
  expect(await make(f.a, acc, { categoryId: health.id, subcategoryId: sub })).toMatchObject({ status: 422, body: { error: "subcategory_mismatch" } });
  expect(await make(f.a, acc, { categoryId: null, subcategoryId: sub })).toMatchObject({ status: 422, body: { error: "subcategory_mismatch" } });
  expect(await count()).toBe(0);
});

test("invalid shapes of the classification are 400", async () => {
  const { f, account, make, count } = await fresh();
  const acc = await account(f.a, "Courant");
  for (const b of [{ categoryId: "" }, { categoryId: 5 }, { subcategoryId: "" }, { subcategoryId: false }]) {
    expect([b, (await make(f.a, acc, b)).status]).toEqual([b, 400]);
  }
  expect(await count()).toBe(0);
});

test("a gone or foreign category or subcategory is a 422 that names which one, never a 404", async () => {
  const { f, account, make, count, api, ops, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const mine = await classes(database, f.a.workspaceId);
  const theirs = await classes(database, f.b.workspaceId);
  const goneCat = { status: 422, body: { error: "category_gone" } };
  const goneSub = { status: 422, body: { error: "subcategory_gone" } };
  expect(await make(f.a, acc, { categoryId: "unknown" })).toMatchObject(goneCat);
  expect(await make(f.a, acc, { categoryId: theirs.cat })).toMatchObject(goneCat);
  expect(await make(f.a, acc, { categoryId: theirs.cat, subcategoryId: theirs.sub })).toMatchObject(goneCat);
  expect(await make(f.a, acc, { categoryId: mine.cat, subcategoryId: "unknown" })).toMatchObject(goneSub);
  expect(await make(f.a, acc, { categoryId: mine.cat, subcategoryId: theirs.sub })).toMatchObject(goneSub);
  expect(await make(f.a, acc, { subcategoryId: theirs.sub })).toMatchObject(goneSub);
  // Deleted between the opening of the form and the sending (the undo of a deletion).
  await mine.scope.subcategories.remove(mine.sub);
  expect(await make(f.a, acc, { categoryId: mine.cat, subcategoryId: mine.sub })).toMatchObject(goneSub);
  await mine.scope.categories.remove(mine.cat);
  expect(await make(f.a, acc, { categoryId: mine.cat, subcategoryId: mine.sub })).toMatchObject(goneCat);
  expect(await count()).toBe(0);
  const op = (await make(f.a, acc)).body;
  expect(await api(f.a, "PATCH", `${ops(f.a)}/${op.id}`, { categoryId: theirs.cat })).toMatchObject(goneCat);
  expect(await api(f.a, "PATCH", `${ops(f.a)}/${op.id}`, { subcategoryId: theirs.sub })).toMatchObject(goneSub);
  expect((await api(f.a, "GET", `${ops(f.a)}`)).body.operations[0]).toMatchObject({ categoryId: null, subcategoryId: null });
});

test("patch: another category clears the subcategory, null clears both, other fields leave them", async () => {
  const { f, account, make, api, ops, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const { scope, cat, sub } = await classes(database, f.a.workspaceId);
  const health = (await scope.categories.insert({ name: "Health", swatch: "red" })) as { id: string };
  const op = (await make(f.a, acc, { categoryId: cat, subcategoryId: sub })).body;
  const url = `${ops(f.a)}/${op.id}`;
  expect((await api(f.a, "PATCH", url, { cleared: true })).body).toMatchObject({ cleared: true, categoryId: cat, subcategoryId: sub });
  expect((await api(f.a, "PATCH", url, { description: "Autre", amount: -1 })).body).toMatchObject({ categoryId: cat, subcategoryId: sub });
  expect((await api(f.a, "PATCH", url, { categoryId: cat })).body).toMatchObject({ categoryId: cat, subcategoryId: sub });
  expect((await api(f.a, "PATCH", url, { subcategoryId: null })).body).toMatchObject({ categoryId: cat, subcategoryId: null });
  await api(f.a, "PATCH", url, { subcategoryId: sub });
  expect((await api(f.a, "PATCH", url, { categoryId: health.id })).body).toMatchObject({ categoryId: health.id, subcategoryId: null, categoryName: "Health" });
  await api(f.a, "PATCH", url, { subcategoryId: sub });
  expect((await api(f.a, "PATCH", url, { categoryId: null })).body).toMatchObject({ categoryId: null, subcategoryId: null, categoryName: null });
  expect((await api(f.a, "PATCH", url, { categoryId: health.id, subcategoryId: sub })).status).toBe(422);
  expect((await api(f.a, "PATCH", `${ops(f.a)}/unknown`, { categoryId: cat })).status).toBe(404);
});

test("the list carries the classification of each row", async () => {
  const { f, account, make, api, ops, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const { cat, sub } = await classes(database, f.a.workspaceId);
  await make(f.a, acc, { categoryId: cat, subcategoryId: sub });
  const rows = (await api(f.a, "GET", ops(f.a))).body.operations;
  expect(rows[0]).toMatchObject({ categoryId: cat, subcategoryId: sub, categoryName: "Food", categorySwatch: "blue", subcategoryName: "Bread" });
});


test("payee and description: one of the two is needed, on create and on update", async () => {
  const { f, api, ops, account, make, count, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const pay = async (name: string) => {
    const row = await createScope(database, f.a.workspaceId).payees.insert({ name });
    if (row === "name_taken") throw new Error("name taken");
    return row;
  };
  const bakery = await pay("Boulangerie");

  const both = await make(f.a, acc, { payeeId: bakery.id });
  expect(both.status).toBe(201);
  expect(both.body).toMatchObject({ description: "Courses", payeeId: bakery.id, payeeName: "Boulangerie" });
  const only = await make(f.a, acc, { payeeId: bakery.id, description: undefined });
  expect(only.status).toBe(201);
  expect(only.body).toMatchObject({ description: null, payeeId: bakery.id, payeeName: "Boulangerie" });
  for (const blank of [null, "", "   "]) {
    expect((await make(f.a, acc, { payeeId: bakery.id, description: blank })).body.description).toBeNull();
  }
  const labelled = await make(f.a, acc);
  expect(labelled.body).toMatchObject({ description: "Courses", payeeId: null, payeeName: null });

  const before = await count();
  for (const body of [{ description: undefined }, { description: null }, { description: "  " }, { description: "", payeeId: null }]) {
    const res = await make(f.a, acc, body);
    expect([body, res.status, res.body.error]).toEqual([body, 422, "description_or_payee_required"]);
  }
  expect(await count()).toBe(before);

  // Update: the state that results decides.
  const url = (id: string) => `${ops(f.a)}/${id}`;
  expect((await api(f.a, "PATCH", url(labelled.body.id), { description: "" })).body.error).toBe("description_or_payee_required");
  expect((await api(f.a, "PATCH", url(labelled.body.id), { description: null, payeeId: null })).status).toBe(422);
  expect((await api(f.a, "PATCH", url(only.body.id), { payeeId: null })).body.error).toBe("description_or_payee_required");
  expect((await api(f.a, "PATCH", url(only.body.id), { payeeId: null, description: "Pain" })).body).toMatchObject({ description: "Pain", payeeId: null, payeeName: null });
  expect((await api(f.a, "PATCH", url(both.body.id), { description: "" })).body).toMatchObject({ description: null, payeeId: bakery.id, payeeName: "Boulangerie" });
  expect((await api(f.a, "PATCH", url(both.body.id), { payeeId: null })).status).toBe(422);
  // Another field leaves the description and the payee alone, even on an operation without description.
  const cleared = await api(f.a, "PATCH", url(both.body.id), { cleared: true });
  expect(cleared.body).toMatchObject({ cleared: true, description: null, payeeId: bakery.id, payeeName: "Boulangerie" });
  const other = await pay("Banque");
  expect((await api(f.a, "PATCH", url(both.body.id), { payeeId: other.id })).body).toMatchObject({ payeeId: other.id, payeeName: "Banque", description: null });
});

test("a payee that is gone or of another workspace is a 422 payee_gone, with no write and no difference between the two", async () => {
  const { f, api, ops, account, make, count, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const mine = await createScope(database, f.a.workspaceId).payees.insert({ name: "Boulangerie" });
  const theirs = await createScope(database, f.b.workspaceId).payees.insert({ name: "Boulangerie" });
  if (mine === "name_taken" || theirs === "name_taken") throw new Error("name taken");
  const op = (await make(f.a, acc, { payeeId: mine.id })).body;
  const url = `${ops(f.a)}/${op.id}`;
  const before = await count();
  await createScope(database, f.a.workspaceId).payees.remove(mine.id);
  const answers = [];
  for (const payeeId of [mine.id, theirs.id, "unknown"]) {
    const created = await make(f.a, acc, { payeeId });
    const patched = await api(f.a, "PATCH", url, { payeeId, description: "Changé" });
    answers.push(created, patched);
    expect([created.status, patched.status]).toEqual([422, 422]);
  }
  expect(new Set(answers.map((a) => JSON.stringify(a.body))).size).toBe(1);
  expect(answers[0].body).toEqual({ error: "payee_gone" });
  expect(await count()).toBe(before);
  // The payee deletion copied its name into the description; the failed PATCH wrote nothing.
  expect((await api(f.a, "GET", `${ops(f.a)}?accountId=${acc}`)).body.operations[0]).toMatchObject({ description: "Courses", payeeId: null });
});

test("undoing a delete: the old payee is gone (422), then the operation is recreated with the payee name as description", async () => {
  const { f, api, ops, account, make, count, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const scope = createScope(database, f.a.workspaceId);
  const bakery = await scope.payees.insert({ name: "Boulangerie" });
  if (bakery === "name_taken") throw new Error("name taken");
  const op = (await make(f.a, acc, { payeeId: bakery.id, description: null })).body;
  expect((await api(f.a, "DELETE", `${ops(f.a)}/${op.id}`)).status).toBe(200);
  await scope.payees.remove(bakery.id);
  const values = { accountId: op.accountId, amount: op.amount, date: op.date, cleared: op.cleared };
  const undo = await api(f.a, "POST", ops(f.a), { ...values, description: op.description, payeeId: op.payeeId });
  expect(undo.status).toBe(422);
  expect(undo.body).toEqual({ error: "payee_gone" });
  expect(await count()).toBe(0);
  const again = await api(f.a, "POST", ops(f.a), { ...values, description: "Boulangerie", payeeId: null });
  expect(again.status).toBe(201);
  expect(again.body).toMatchObject({ ...values, description: "Boulangerie", payeeId: null, payeeName: null });
});

test("the list and the home page carry payeeId, payeeName and a null description", async () => {
  const { f, api, ops, account, make, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const bakery = await createScope(database, f.a.workspaceId).payees.insert({ name: "Boulangerie" });
  if (bakery === "name_taken") throw new Error("name taken");
  const op = (await make(f.a, acc, { payeeId: bakery.id, description: null })).body;
  const list = await api(f.a, "GET", `${ops(f.a)}?accountId=${acc}`);
  expect(list.status).toBe(200);
  expect(list.body.operations).toHaveLength(1);
  expect(list.body.operations[0]).toMatchObject({ id: op.id, description: null, payeeId: bakery.id, payeeName: "Boulangerie" });
  // The home page reads the same list route, across accounts.
  const home = await api(f.a, "GET", ops(f.a));
  expect(home.body.operations[0]).toMatchObject({ description: null, payeeName: "Boulangerie" });
});
