import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, payee } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, type IsolationUser } from "./isolation";
import { createScope } from "./scoped";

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
  const madePayee = async (u: IsolationUser, name: string) => {
    const row = await scopeOf(u).payees.insert({ name });
    if (row === "name_taken") throw new Error("name taken");
    return row;
  };
  const account = async (u: IsolationUser) => {
    const acc = await scopeOf(u).accounts.insert({ name: "Courant", color: "blue", currency: "EUR", openingBalance: 0 });
    if (acc === "name_taken") throw new Error("name taken");
    return acc;
  };
  return { f, database, scopeOf, madePayee, account };
}

const op = (accountId: string, extra: Record<string, unknown> = {}) => ({ accountId, amount: -500, date: "2026-03-01", description: "Pain", ...extra });

test("payees: insert, get, list in name order, update, count and remove", async () => {
  const { f, scopeOf } = await fresh();
  const scope = scopeOf(f.a);
  for (const name of ["Zèbre", "école", "Banque"]) await scope.payees.insert({ name });
  expect((await scope.payees.list()).map((p) => p.name)).toEqual(["Banque", "école", "Zèbre"]);
  const [bank] = await scope.payees.list();
  expect(bank.id).toMatch(/^[0-9A-Za-z]{12}$/);
  expect(await scope.payees.get(bank.id)).toEqual(bank);
  expect(await scope.payees.count()).toBe(3);
  expect(await scope.payees.update(bank.id, { name: "Crédit" })).toEqual({ id: bank.id, name: "Crédit", defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true });
  expect(await scope.payees.remove(bank.id)).toBe(true);
  expect(await scope.payees.remove(bank.id)).toBe(false);
  expect(await scope.payees.count()).toBe(2);
});

test("a payee name taken regardless of case and accents answers name_taken, on insert and rename", async () => {
  const { f, scopeOf, madePayee } = await fresh();
  const scope = scopeOf(f.a);
  const cafe = await madePayee(f.a, "Café");
  for (const name of ["cafe", "CAFÉ"]) expect(await scope.payees.insert({ name })).toBe("name_taken");
  const other = await madePayee(f.a, "Boulangerie");
  expect(await scope.payees.update(other.id, { name: "café" })).toBe("name_taken");
  // Renaming a payee to its own name in another case is not a clash with itself.
  expect(await scope.payees.update(cafe.id, { name: "CAFE" })).toMatchObject({ name: "CAFE" });
  // Same name in another workspace.
  expect(await scopeOf(f.b).payees.insert({ name: "Café" })).toMatchObject({ name: "Café" });
});

test("isolation: B and the administrator see, change and delete nothing of A's payees", async () => {
  const { f, scopeOf, madePayee, database } = await fresh();
  const mine = await madePayee(f.a, "Café");
  for (const intruder of [f.b, f.admin]) {
    const scope = scopeOf(intruder);
    expect(await scope.payees.get(mine.id)).toBeUndefined();
    expect(await scope.payees.list()).toEqual([]);
    expect(await scope.payees.count()).toBe(0);
    expect(await scope.payees.update(mine.id, { name: "Hacked" })).toBeUndefined();
    expect(await scope.payees.remove(mine.id)).toBe(false);
  }
  expect(await database.db.$count(payee)).toBe(1);
  expect(await scopeOf(f.a).payees.get(mine.id)).toEqual(mine);
});

test("an operation takes only a payee of its own workspace", async () => {
  const { f, scopeOf, madePayee, account } = await fresh();
  const accB = await account(f.b);
  const payeeA = await madePayee(f.a, "Café");
  const payeeB = await madePayee(f.b, "Café");
  const scope = scopeOf(f.b);
  expect(await scope.operations.insert(op(accB.id, { payeeId: payeeA.id }))).toBeUndefined();
  expect(await scope.operations.insert(op(accB.id, { description: null, payeeId: payeeA.id }))).toBeUndefined();
  const mine = (await scope.operations.insert(op(accB.id, { payeeId: payeeB.id })))!;
  expect(mine).toMatchObject({ payeeId: payeeB.id, description: "Pain" });
  expect(await scope.operations.update(mine.id, { payeeId: payeeA.id })).toBeUndefined();
  expect(await scope.operations.get(mine.id)).toMatchObject({ payeeId: payeeB.id });
  expect(await scope.operations.update(mine.id, { payeeId: null })).toMatchObject({ payeeId: null });
});

test("an operation may have a payee and no description, never neither", async () => {
  const { f, scopeOf, madePayee, account, database } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const shop = await madePayee(f.a, "Café");
  const bare = (await scope.operations.insert(op(acc.id, { description: null, payeeId: shop.id })))!;
  expect(bare).toMatchObject({ description: null, payeeId: shop.id });
  await expect((async () => scope.operations.insert(op(acc.id, { description: null })))()).rejects.toThrow();
  await expect((async () => scope.operations.update(bare.id, { payeeId: null }))()).rejects.toThrow();
  expect(await database.db.$count(operation)).toBe(1);
});

test("removing a payee through the scope detaches its operations and names the bare ones", async () => {
  const { f, scopeOf, madePayee, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const shop = await madePayee(f.a, "Café");
  const bare = (await scope.operations.insert(op(acc.id, { description: null, payeeId: shop.id })))!;
  const labelled = (await scope.operations.insert(op(acc.id, { payeeId: shop.id })))!;
  expect(await scope.payees.remove(shop.id)).toBe(true);
  expect(await scope.operations.get(bare.id)).toMatchObject({ description: "Café", payeeId: null });
  expect(await scope.operations.get(labelled.id)).toMatchObject({ description: "Pain", payeeId: null });
});

test("locked gives payee queries of the same transaction", async () => {
  const { f, scopeOf } = await fresh();
  const scope = scopeOf(f.a);
  await expect(
    scope.locked(async ({ payees }) => {
      await payees.insert({ name: "Café" });
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await scope.payees.count()).toBe(0);
});
