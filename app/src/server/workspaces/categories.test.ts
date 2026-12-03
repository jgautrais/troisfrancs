import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { category, subcategory } from "../db/schema";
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
  /** A category (and optionally a subcategory) of the user, failing the test when refused. */
  const madeCat = async (u: IsolationUser, name: string) => {
    const cat = await scopeOf(u).categories.insert({ name, swatch: "teal" });
    if (cat === "name_taken") throw new Error("name taken");
    return { cat };
  };
  const made = async (u: IsolationUser, name: string, subName: string) => {
    const scope = scopeOf(u);
    const { cat } = await madeCat(u, name);
    const sub = await scope.subcategories.insert({ categoryId: cat.id, name: subName });
    if (sub === undefined || sub === "name_taken") throw new Error("subcategory refused");
    return { cat, sub };
  };
  const account = async (u: IsolationUser) => {
    const acc = await scopeOf(u).accounts.insert({ name: "Courant", color: "blue", currency: "EUR", openingBalance: 0 });
    if (acc === "name_taken") throw new Error("name taken");
    return acc;
  };
  return { f, database, scopeOf, made, madeCat, account };
}

const op = (accountId: string, extra: Record<string, unknown> = {}) => ({ accountId, amount: -500, date: "2026-03-01", description: "Pain", ...extra });

test("categories: insert, get, list in name order, update, count and remove", async () => {
  const { f, scopeOf } = await fresh();
  const scope = scopeOf(f.a);
  for (const name of ["Zèbre", "école", "Banque"]) await scope.categories.insert({ name, swatch: "blue" });
  expect((await scope.categories.list()).map((c) => c.name)).toEqual(["Banque", "école", "Zèbre"]);
  const [bank] = await scope.categories.list();
  expect(bank.id).toMatch(/^[0-9A-Za-z]{12}$/);
  expect(await scope.categories.get(bank.id)).toEqual(bank);
  expect(await scope.categories.count()).toBe(3);
  expect(await scope.categories.update(bank.id, { swatch: "plum" })).toEqual({ ...bank, swatch: "plum" });
  expect(await scope.categories.remove(bank.id)).toBe(true);
  expect(await scope.categories.remove(bank.id)).toBe(false);
  expect(await scope.categories.count()).toBe(2);
});

test("a category name taken regardless of case and accents answers name_taken, on insert and rename", async () => {
  const { f, scopeOf, madeCat } = await fresh();
  const scope = scopeOf(f.a);
  const { cat } = await madeCat(f.a, "Santé");
  for (const name of ["sante", "SANTÉ"]) expect(await scope.categories.insert({ name, swatch: "blue" })).toBe("name_taken");
  const other = (await scope.categories.insert({ name: "Loisirs", swatch: "blue" })) as { id: string };
  expect(await scope.categories.update(other.id, { name: "santé" })).toBe("name_taken");
  // Renaming a category to its own name in another case is not a clash with itself.
  expect(await scope.categories.update(cat.id, { name: "SANTE" })).toMatchObject({ name: "SANTE" });
  // Same name in another workspace.
  expect(await scopeOf(f.b).categories.insert({ name: "Santé", swatch: "blue" })).toMatchObject({ name: "Santé" });
});

test("subcategories: same name under two categories, taken name per category, list by category", async () => {
  const { f, scopeOf, made, madeCat } = await fresh();
  const scope = scopeOf(f.a);
  const { cat: food, sub: bread } = await made(f.a, "Food", "Divers");
  const { cat: health } = await madeCat(f.a, "Health");
  expect(await scope.subcategories.insert({ categoryId: food.id, name: "DIVERS" })).toBe("name_taken");
  const health2 = await scope.subcategories.insert({ categoryId: health.id, name: "divers" });
  expect(health2).toMatchObject({ categoryId: health.id, name: "divers" });
  expect((await scope.subcategories.list(food.id)).map((s) => s.id)).toEqual([bread.id]);
  expect(await scope.subcategories.list()).toHaveLength(2);
  expect(await scope.subcategories.count()).toBe(2);
  expect(await scope.subcategories.update(bread.id, { name: "Pain" })).toMatchObject({ name: "Pain", categoryId: food.id });
  expect(await scope.subcategories.remove(bread.id)).toBe(true);
  expect(await scope.subcategories.remove(bread.id)).toBe(false);
});

test("isolation: B and the administrator see, change and delete nothing of A's categories and subcategories", async () => {
  const { f, scopeOf, made, database } = await fresh();
  const { cat, sub } = await made(f.a, "Food", "Bread");
  for (const intruder of [f.b, f.admin]) {
    const scope = scopeOf(intruder);
    expect(await scope.categories.get(cat.id)).toBeUndefined();
    expect(await scope.categories.list()).toEqual([]);
    expect(await scope.categories.count()).toBe(0);
    expect(await scope.categories.update(cat.id, { name: "Hacked" })).toBeUndefined();
    expect(await scope.categories.remove(cat.id)).toBe(false);
    expect(await scope.subcategories.get(sub.id)).toBeUndefined();
    expect(await scope.subcategories.list()).toEqual([]);
    expect(await scope.subcategories.list(cat.id)).toEqual([]);
    expect(await scope.subcategories.count()).toBe(0);
    expect(await scope.subcategories.update(sub.id, { name: "Hacked" })).toBeUndefined();
    expect(await scope.subcategories.remove(sub.id)).toBe(false);
    // A subcategory can only hang under a category of its own workspace.
    expect(await scope.subcategories.insert({ categoryId: cat.id, name: "Intruder" })).toBeUndefined();
  }
  expect(await database.db.$count(category)).toBe(1);
  expect(await database.db.$count(subcategory)).toBe(1);
  expect(await scopeOf(f.a).categories.get(cat.id)).toMatchObject({ name: "Food" });
  expect(await scopeOf(f.a).subcategories.get(sub.id)).toMatchObject({ name: "Bread" });
});

test("an operation takes only a category and a subcategory of its own workspace", async () => {
  const { f, scopeOf, made, account } = await fresh();
  const accB = await account(f.b);
  const { cat: catA, sub: subA } = await made(f.a, "Food", "Bread");
  const { cat: catB, sub: subB } = await made(f.b, "Food", "Bread");
  const scope = scopeOf(f.b);
  expect(await scope.operations.insert(op(accB.id, { categoryId: catA.id }))).toBeUndefined();
  expect(await scope.operations.insert(op(accB.id, { categoryId: catB.id, subcategoryId: subA.id }))).toBeUndefined();
  const mine = (await scope.operations.insert(op(accB.id, { categoryId: catB.id, subcategoryId: subB.id })))!;
  expect(mine).toMatchObject({ categoryId: catB.id, subcategoryId: subB.id });
  expect(await scope.operations.update(mine.id, { categoryId: catA.id })).toBeUndefined();
  expect(await scope.operations.update(mine.id, { subcategoryId: subA.id })).toBeUndefined();
  expect(await scope.operations.get(mine.id)).toMatchObject({ categoryId: catB.id, subcategoryId: subB.id });
});

test("an operation takes no subcategory without its category, nor one of another category", async () => {
  const { f, scopeOf, made, madeCat, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const { cat: food, sub: bread } = await made(f.a, "Food", "Bread");
  const { cat: health } = await madeCat(f.a, "Health");
  expect(await scope.operations.insert(op(acc.id, { subcategoryId: bread.id }))).toBeUndefined();
  expect(await scope.operations.insert(op(acc.id, { categoryId: health.id, subcategoryId: bread.id }))).toBeUndefined();
  const plain = (await scope.operations.insert(op(acc.id)))!;
  expect(plain).toMatchObject({ categoryId: null, subcategoryId: null });
  expect(await scope.operations.update(plain.id, { subcategoryId: bread.id })).toBeUndefined();
  expect(await scope.operations.update(plain.id, { categoryId: food.id, subcategoryId: bread.id })).toMatchObject({ categoryId: food.id, subcategoryId: bread.id });
  // Another category without subcategory: the old subcategory goes with the old category.
  expect(await scope.operations.update(plain.id, { categoryId: health.id })).toMatchObject({ categoryId: health.id, subcategoryId: null });
  // Back to food, then only the subcategory is cleared.
  await scope.operations.update(plain.id, { categoryId: food.id, subcategoryId: bread.id });
  expect(await scope.operations.update(plain.id, { subcategoryId: null })).toMatchObject({ categoryId: food.id, subcategoryId: null });
  expect(await scope.operations.update(plain.id, { categoryId: null })).toMatchObject({ categoryId: null, subcategoryId: null });
});

test("removing a category or a subcategory through the scope keeps the operations, as the schema says", async () => {
  const { f, scopeOf, made, account } = await fresh();
  const scope = scopeOf(f.a);
  const acc = await account(f.a);
  const { cat, sub } = await made(f.a, "Food", "Bread");
  const o = (await scope.operations.insert(op(acc.id, { categoryId: cat.id, subcategoryId: sub.id })))!;
  expect(await scope.subcategories.remove(sub.id)).toBe(true);
  expect(await scope.operations.get(o.id)).toMatchObject({ categoryId: cat.id, subcategoryId: null });
  expect(await scope.categories.remove(cat.id)).toBe(true);
  expect(await scope.operations.get(o.id)).toMatchObject({ categoryId: null, subcategoryId: null });
});

test("locked gives category and subcategory queries of the same transaction", async () => {
  const { f, scopeOf } = await fresh();
  const scope = scopeOf(f.a);
  await expect(
    scope.locked(async (_a, _o, categories, subcategories) => {
      const cat = (await categories.insert({ name: "Food", swatch: "blue" })) as { id: string };
      await subcategories.insert({ categoryId: cat.id, name: "Bread" });
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await scope.categories.count()).toBe(0);
  expect(await scope.subcategories.count()).toBe(0);
});
