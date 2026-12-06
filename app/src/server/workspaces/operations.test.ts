import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { financialAccount, operation, workspace } from "../db/schema";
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
  const account = async (u: IsolationUser, name = "Courant") => {
    const made = await scopeOf(u).accounts.insert({ name, color: "blue", currency: "EUR", openingBalance: 0 });
    if (made === "name_taken") throw new Error("name taken");
    return made;
  };
  return { f, database, scopeOf, account };
}

const op = (accountId: string, extra: Partial<OperationInput> = {}): OperationInput => ({
  accountId,
  amount: -1250,
  date: "2026-03-01",
  description: "Courses",
  ...extra,
});

const MAX = 1_000_000_000_000;

test("insert, get, update, count and remove work inside the workspace", async () => {
  const { f, scopeOf, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const made = await scope.operations.insert(op(acc.id));
  expect(made).toBeDefined();
  expect(made!.id).toMatch(/^[0-9A-Za-z]{12}$/);
  expect(made).toMatchObject({ accountId: acc.id, amount: -1250, date: "2026-03-01", description: "Courses", cleared: false });
  expect(await scope.operations.get(made!.id)).toEqual(made!);
  expect(await scope.operations.count()).toBe(1);
  const changed = await scope.operations.update(made!.id, { cleared: true, amount: 300 });
  expect(changed).toMatchObject({ cleared: true, amount: 300, description: "Courses" });
  expect(await scope.operations.remove(made!.id)).toBe(true);
  expect(await scope.operations.remove(made!.id)).toBe(false);
  expect(await scope.operations.count()).toBe(0);
});

test("isolation: B and the administrator see, change and delete nothing of A's operations", async () => {
  const { f, scopeOf, account, database } = await fresh();
  const acc = await account(f.a);
  const made = (await scopeOf(f.a).operations.insert(op(acc.id)))!;
  for (const intruder of [f.b, f.admin]) {
    const scope = scopeOf(intruder);
    expect(await scope.operations.get(made.id)).toBeUndefined();
    expect(await scope.operations.count()).toBe(0);
    expect(await scope.operations.update(made.id, { description: "Hacked", cleared: true })).toBeUndefined();
    expect(await scope.operations.remove(made.id)).toBe(false);
    // An account of A cannot receive an operation from another workspace.
    expect(await scope.operations.insert(op(acc.id))).toBeUndefined();
  }
  const [row] = await database.db.select().from(operation).where(eq(operation.id, made.id));
  expect(row).toMatchObject({ description: "Courses", cleared: false, workspaceId: f.a.workspaceId });
  expect(await scopeOf(f.a).operations.count()).toBe(1);
  expect(await database.db.$count(operation)).toBe(1);
});

test("an operation cannot be created on, or moved to, an account of another workspace", async () => {
  const { f, scopeOf, account, database } = await fresh();
  const accA = await account(f.a);
  const accB = await account(f.b);
  const scopeB = scopeOf(f.b);
  expect(await scopeB.operations.insert(op(accA.id))).toBeUndefined();
  const mine = (await scopeB.operations.insert(op(accB.id)))!;
  expect(await scopeB.operations.update(mine.id, { accountId: accA.id })).toBeUndefined();
  expect((await scopeB.operations.get(mine.id))!.accountId).toBe(accB.id);
  expect(await database.db.$count(operation)).toBe(1);
});

test("constraints: amount 0 refused, bound 10^12 included, 10^12 + 1 refused, value read back identical", async () => {
  const { f, scopeOf, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  await expect(async () => scope.operations.insert(op(acc.id, { amount: 0 }))).toThrow();
  await expect(async () => scope.operations.insert(op(acc.id, { amount: MAX + 1 }))).toThrow();
  await expect(async () => scope.operations.insert(op(acc.id, { amount: -MAX - 1 }))).toThrow();
  for (const amount of [MAX, -MAX, 1, -1]) {
    const made = (await scope.operations.insert(op(acc.id, { amount })))!;
    expect(made.amount).toBe(amount);
    expect((await scope.operations.get(made.id))!.amount).toBe(amount);
  }
  const made = (await scope.operations.insert(op(acc.id)))!;
  await expect(async () => scope.operations.update(made.id, { amount: 0 })).toThrow();
});

test("constraints: description of 1 to 200 characters", async () => {
  const { f, scopeOf, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  await expect(async () => scope.operations.insert(op(acc.id, { description: "" }))).toThrow();
  await expect(async () => scope.operations.insert(op(acc.id, { description: "x".repeat(201) }))).toThrow();
  expect(await scope.operations.insert(op(acc.id, { description: "x" }))).toBeDefined();
  expect(await scope.operations.insert(op(acc.id, { description: "é".repeat(200) }))).toBeDefined();
});

test("deleting an account deletes its operations, deleting a workspace deletes all of them", async () => {
  const { f, scopeOf, account, database } = await fresh();
  const scope = scopeOf(f.a);
  const one = await account(f.a, "Un");
  const two = await account(f.a, "Deux");
  await scope.operations.insert(op(one.id));
  await scope.operations.insert(op(one.id));
  await scope.operations.insert(op(two.id));
  const other = await account(f.b);
  await scopeOf(f.b).operations.insert(op(other.id));
  expect(await scope.accounts.remove(one.id)).toBe(true);
  expect(await scope.operations.count()).toBe(1);
  await database.db.delete(workspace).where(eq(workspace.id, f.a.workspaceId));
  expect(await database.db.$count(operation)).toBe(1);
  expect(await database.db.$count(financialAccount, eq(financialAccount.id, two.id))).toBe(0);
});

test("order is stable: date, then creation time, then id", async () => {
  const { f, scopeOf, account, database } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const dates = ["2026-03-02", "2026-03-01", "2026-03-02", "2026-02-28"];
  const ids: string[] = [];
  for (const [i, date] of dates.entries()) ids.push((await scope.operations.insert(op(acc.id, { date, description: `op ${i}` })))!.id);
  const ordered = await database.db
    .select({ id: operation.id })
    .from(operation)
    .orderBy(operation.date, operation.createdAt, operation.id);
  expect(ordered.map((r) => r.id)).toEqual([ids[3], ids[1], ids[0], ids[2]]);
  // Same date and same creation time: the id breaks the tie.
  await database.db.execute(sql`update operation set created_at = '2026-01-01 00:00:00', date = '2026-03-05'`);
  const tied = await database.db.select({ id: operation.id }).from(operation).orderBy(operation.date, operation.createdAt, operation.id);
  // Compare with the database's own id order: its collation differs from a JS sort on mixed case.
  const byId = await database.db.select({ id: operation.id }).from(operation).orderBy(operation.id);
  expect(tied.map((r) => r.id)).toEqual(byId.map((r) => r.id));
});

test("a date is read back as written, whatever the time zone of the process", async () => {
  const { f, scopeOf, account, database } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const previous = process.env.TZ;
  try {
    for (const tz of ["Pacific/Auckland", "America/Los_Angeles", "UTC", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      for (const date of ["2026-03-01", "2026-12-31", "2028-02-29"]) {
        const made = (await scope.operations.insert(op(acc.id, { date })))!;
        expect(made.date).toBe(date);
        expect((await scope.operations.get(made.id))!.date).toBe(date);
        const raw = await database.db.execute(sql`select to_char(date, 'YYYY-MM-DD') as d from operation where id = ${made.id}`);
        expect((raw as unknown as { d: string }[])[0].d).toBe(date);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("the migration creates the indexes", async () => {
  const { database } = await fresh();
  const rows = (await database.db.execute(sql`select indexname from pg_indexes where tablename = 'operation'`)) as unknown as { indexname: string }[];
  const names = rows.map((r) => r.indexname);
  expect(names).toContain("operation_account_order");
  expect(names).toContain("operation_workspace_cleared_date");
  expect(names).toContain("operation_account_cleared");
});
