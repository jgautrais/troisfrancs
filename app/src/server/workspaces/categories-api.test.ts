import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { category, subcategory } from "../db/schema";
import { generateId } from "../ids";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { CATEGORIES_MAX, SUBCATEGORIES_MAX } from "./categories";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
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
  const base = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}/categories`;
  const mkCat = (u: IsolationUser, body: Record<string, unknown>) => api(u, "POST", base(u), body);
  const mkSub = (u: IsolationUser, categoryId: string, body: Record<string, unknown>) => api(u, "POST", `${base(u)}/${categoryId}/subcategories`, body);
  const tree = async (u: IsolationUser) => (await api(u, "GET", base(u))).body.categories as any[];
  return { f, api, base, mkCat, mkSub, tree, database };
}

const json = { "content-type": "application/json" };

test("isolation: every categories route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, mkCat, mkSub } = await fresh();
  const cat = (await mkCat(f.a, { name: "Food" })).body;
  const sub = (await mkSub(f.a, cat.id, { name: "Bread" })).body;
  const url = (w: string, rest = "") => `/api/workspaces/${w}/categories${rest}`;
  const put = (method: string, body?: unknown) => ({ method, headers: json, body: body === undefined ? undefined : JSON.stringify(body) });
  await expectWorkspaceIsolated(f, (w) => url(w));
  await expectWorkspaceIsolated(f, (w) => url(w), put("POST", { name: "Intrus" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${cat.id}`), put("PATCH", { name: "Hacked" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${cat.id}/subcategories`), put("POST", { name: "Intrus" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${cat.id}/subcategories/${sub.id}`), put("PATCH", { name: "Hacked" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${cat.id}/subcategories/${sub.id}`), put("DELETE"));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${cat.id}`), put("DELETE"));
});

test("a category or subcategory of A reached through B's workspace is the same 404 as a missing one, and stays untouched", async () => {
  const { f, api, base, mkCat, mkSub, tree } = await fresh();
  const cat = (await mkCat(f.a, { name: "Food" })).body;
  const sub = (await mkSub(f.a, cat.id, { name: "Bread" })).body;
  const mine = (await mkCat(f.b, { name: "Mine" })).body;
  const missingCat = await api(f.b, "PATCH", `${base(f.b)}/nope`, { name: "X" });
  expect(missingCat.status).toBe(404);
  for (const [method, path, body] of [
    ["PATCH", `${base(f.b)}/${cat.id}`, { name: "Hacked" }],
    ["DELETE", `${base(f.b)}/${cat.id}`, undefined],
    ["POST", `${base(f.b)}/${cat.id}/subcategories`, { name: "Intruder" }],
  ] as const) {
    const res = await api(f.b, method, path, body);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("category_not_found");
  }
  const missingSub = await api(f.b, "PATCH", `${base(f.b)}/${mine.id}/subcategories/nope`, { name: "X" });
  expect(missingSub.status).toBe(404);
  for (const [method, body] of [["PATCH", { name: "Hacked" }], ["DELETE", undefined]] as const) {
    // A's subcategory under B's own category, and under A's category.
    for (const catId of [mine.id, cat.id]) {
      const res = await api(f.b, method, `${base(f.b)}/${catId}/subcategories/${sub.id}`, body);
      expect(res.status).toBe(404);
    }
  }
  expect(await tree(f.b)).toEqual([{ ...mine, subcategories: [] }]);
  expect((await tree(f.a))[0]).toMatchObject({ name: "Food", subcategories: [{ name: "Bread" }] });
});

test("creating a category trims the name and picks a default swatch; the next one takes the next free swatch", async () => {
  const { f, mkCat, tree } = await fresh();
  const res = await mkCat(f.a, { name: " Santé " });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ id: expect.stringMatching(/^[0-9A-Za-z]{12}$/), name: "Santé", swatch: "blue", operationCount: 0, subcategories: [] });
  expect((await mkCat(f.a, { name: "Loisirs" })).body.swatch).toBe("teal");
  expect((await mkCat(f.a, { name: "Maison", swatch: "brick" })).body.swatch).toBe("brick");
  expect(await tree(f.a)).toHaveLength(3);
});

test("refused without writing: empty or 51-character name, unknown swatch, wrong types", async () => {
  const { f, mkCat, tree } = await fresh();
  for (const body of [{ name: "  " }, { name: "x".repeat(51) }, { name: 12 }, {}]) {
    const res = await mkCat(f.a, body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_name");
  }
  for (const swatch of ["mauve", 3, null]) {
    const res = await mkCat(f.a, { name: "Ok", swatch });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_swatch");
  }
  expect((await mkCat(f.a, { name: "x".repeat(50) })).status).toBe(201);
  expect(await tree(f.a)).toHaveLength(1);
});

test("a taken category name answers 409 name_taken whatever case and accents; the same name in another workspace is fine", async () => {
  const { f, mkCat, api, base, tree } = await fresh();
  const santé = (await mkCat(f.a, { name: "Santé" })).body;
  for (const name of ["sante", "SANTÉ", " Sante "]) {
    const res = await mkCat(f.a, { name });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("name_taken");
  }
  expect((await mkCat(f.b, { name: "Santé" })).status).toBe(201);
  const other = (await mkCat(f.a, { name: "Loisirs" })).body;
  expect((await api(f.a, "PATCH", `${base(f.a)}/${other.id}`, { name: "sante" })).status).toBe(409);
  // Own name, other case or accent: allowed.
  expect((await api(f.a, "PATCH", `${base(f.a)}/${santé.id}`, { name: "SANTE" })).body.name).toBe("SANTE");
  expect(await tree(f.a)).toHaveLength(2);
});

test("inner runs of spaces are collapsed in category and subcategory names, so they never make a name distinct", async () => {
  const { f, mkCat, mkSub, tree } = await fresh();
  const ok = await mkCat(f.a, { name: "  Café   du \t coin " });
  expect(ok.status).toBe(201);
  expect(ok.body.name).toBe("Café du coin");
  expect((await mkCat(f.a, { name: "cafe du    coin" })).body.error).toBe("name_taken");
  const sub = await mkSub(f.a, ok.body.id, { name: " Petit   noir " });
  expect(sub.body.name).toBe("Petit noir");
  expect((await mkSub(f.a, ok.body.id, { name: "petit noir" })).body.error).toBe("name_taken");
  expect((await tree(f.a)).map((c) => c.name)).toEqual(["Café du coin"]);
});

test("names the database sees as equal (ø/o, ß/ss, curly apostrophe) answer 409 name_taken", async () => {
  const { f, mkCat } = await fresh();
  expect((await mkCat(f.a, { name: "Bjørn" })).status).toBe(201);
  expect((await mkCat(f.a, { name: "Bjorn" })).body.error).toBe("name_taken");
  expect((await mkCat(f.a, { name: "L’épicerie" })).status).toBe(201);
  expect((await mkCat(f.a, { name: "L'epicerie" })).body.error).toBe("name_taken");
});

test("PATCH renames and recolours a category and answers the node with its counts", async () => {
  const { f, api, base, mkCat, mkSub } = await fresh();
  const cat = (await mkCat(f.a, { name: "Food" })).body;
  await mkSub(f.a, cat.id, { name: "Bread" });
  const res = await api(f.a, "PATCH", `${base(f.a)}/${cat.id}`, { name: " Nourriture ", swatch: "plum" });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ id: cat.id, name: "Nourriture", swatch: "plum", operationCount: 0, subcategories: [{ name: "Bread" }] });
  expect((await api(f.a, "PATCH", `${base(f.a)}/${cat.id}`, {})).body.error).toBe("nothing_to_change");
  expect((await api(f.a, "PATCH", `${base(f.a)}/${cat.id}`, { swatch: "nope" })).body.error).toBe("invalid_swatch");
  expect((await api(f.a, "PATCH", `${base(f.a)}/${cat.id}`, { name: "" })).body.error).toBe("invalid_name");
});

test("subcategories: create, rename, same name under two categories, taken name in a category", async () => {
  const { f, api, base, mkCat, mkSub } = await fresh();
  const food = (await mkCat(f.a, { name: "Food" })).body;
  const health = (await mkCat(f.a, { name: "Health" })).body;
  const made = await mkSub(f.a, food.id, { name: " Divers " });
  expect(made.status).toBe(201);
  expect(made.body).toEqual({ id: expect.any(String), categoryId: food.id, name: "Divers", operationCount: 0 });
  expect((await mkSub(f.a, food.id, { name: "DIVERS" })).body.error).toBe("name_taken");
  expect((await mkSub(f.a, health.id, { name: "divers" })).status).toBe(201);
  expect((await mkSub(f.a, food.id, { name: "" })).body.error).toBe("invalid_name");
  expect((await mkSub(f.a, food.id, { name: "x".repeat(51) })).status).toBe(400);
  const url = `${base(f.a)}/${food.id}/subcategories/${made.body.id}`;
  expect((await api(f.a, "PATCH", url, { name: "DIVERS" })).body.name).toBe("DIVERS");
  const other = (await mkSub(f.a, food.id, { name: "Pain" })).body;
  expect((await api(f.a, "PATCH", `${base(f.a)}/${food.id}/subcategories/${other.id}`, { name: "divers" })).status).toBe(409);
  expect((await api(f.a, "PATCH", url, { name: " " })).body.error).toBe("invalid_name");
});

test("a subcategory cannot move: PATCH refuses categoryId, and the URL category must be its own", async () => {
  const { f, api, base, mkCat, mkSub, tree } = await fresh();
  const food = (await mkCat(f.a, { name: "Food" })).body;
  const health = (await mkCat(f.a, { name: "Health" })).body;
  const sub = (await mkSub(f.a, food.id, { name: "Bread" })).body;
  const moved = await api(f.a, "PATCH", `${base(f.a)}/${food.id}/subcategories/${sub.id}`, { name: "Bread", categoryId: health.id });
  expect(moved.status).toBe(400);
  expect((await api(f.a, "PATCH", `${base(f.a)}/${health.id}/subcategories/${sub.id}`, { name: "Bread" })).status).toBe(404);
  expect((await api(f.a, "DELETE", `${base(f.a)}/${health.id}/subcategories/${sub.id}`)).status).toBe(404);
  const t = await tree(f.a);
  expect(t.find((c) => c.id === food.id).subcategories.map((s: any) => s.id)).toEqual([sub.id]);
  expect(t.find((c) => c.id === health.id).subcategories).toEqual([]);
});

test("the 201st category and the 101st subcategory of a category answer 409 limit_reached", async () => {
  const { f, mkCat, mkSub, database, tree } = await fresh();
  await database.db.insert(category).values(
    Array.from({ length: CATEGORIES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.a.workspaceId, name: `Cat ${i}`, swatch: "blue" })),
  );
  expect((await mkCat(f.a, { name: "The 200th" })).status).toBe(201);
  const over = await mkCat(f.a, { name: "The 201st" });
  expect(over.status).toBe(409);
  expect(over.body.error).toBe("limit_reached");
  expect(await tree(f.a)).toHaveLength(CATEGORIES_MAX);
  // Another workspace has its own count.
  expect((await mkCat(f.b, { name: "Mine" })).status).toBe(201);

  const parent = (await mkCat(f.b, { name: "Parent" })).body;
  await database.db.insert(subcategory).values(
    Array.from({ length: SUBCATEGORIES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.b.workspaceId, categoryId: parent.id, name: `Sub ${i}` })),
  );
  expect((await mkSub(f.b, parent.id, { name: "The 100th" })).status).toBe(201);
  const overSub = await mkSub(f.b, parent.id, { name: "The 101st" });
  expect(overSub.status).toBe(409);
  expect(overSub.body.error).toBe("limit_reached");
  // The limit is per category.
  const second = (await mkCat(f.b, { name: "Second" })).body;
  expect((await mkSub(f.b, second.id, { name: "Fine" })).status).toBe(201);
});

test("two simultaneous creations at the limit create only one", async () => {
  const { f, mkCat, mkSub, database, tree } = await fresh();
  await database.db.insert(category).values(
    Array.from({ length: CATEGORIES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.a.workspaceId, name: `Cat ${i}`, swatch: "blue" })),
  );
  const results = await Promise.all(Array.from({ length: 4 }, (_, i) => mkCat(f.a, { name: `Race ${i}` })));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  expect(await tree(f.a)).toHaveLength(CATEGORIES_MAX);

  const parent = (await mkCat(f.b, { name: "Parent" })).body;
  await database.db.insert(subcategory).values(
    Array.from({ length: SUBCATEGORIES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.b.workspaceId, categoryId: parent.id, name: `Sub ${i}` })),
  );
  const subs = await Promise.all(Array.from({ length: 4 }, (_, i) => mkSub(f.b, parent.id, { name: `Race ${i}` })));
  expect(subs.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  expect((await tree(f.b))[0].subcategories).toHaveLength(SUBCATEGORIES_MAX);
});

test("the tree is ordered by swatch rank then name without accents; subcategories by name without accents", async () => {
  const { f, mkCat, mkSub, tree } = await fresh();
  for (const [name, swatch] of [["Zèbre", "blue"], ["Autre", "slate"], ["école", "blue"], ["Banque", "teal"], ["alpha", "blue"]] as const) {
    await mkCat(f.a, { name, swatch });
  }
  expect((await tree(f.a)).map((c) => c.name)).toEqual(["alpha", "école", "Zèbre", "Banque", "Autre"]);
  const banque = (await tree(f.a)).find((c) => c.name === "Banque");
  for (const name of ["Zinc", "été", "Eau", "autre"]) await mkSub(f.a, banque.id, { name });
  expect((await tree(f.a)).find((c) => c.name === "Banque").subcategories.map((s: any) => s.name)).toEqual(["autre", "Eau", "été", "Zinc"]);
});

async function withOperations(f: Awaited<ReturnType<typeof fresh>>) {
  const { f: fx, mkCat, mkSub, database } = f;
  const scope = createScope(database, fx.a.workspaceId);
  const account = await scope.accounts.insert({ name: "Courant", color: "blue", currency: "EUR", openingBalance: 0 });
  if (account === "name_taken") throw new Error("name taken");
  const food = (await mkCat(fx.a, { name: "Food" })).body;
  const health = (await mkCat(fx.a, { name: "Health" })).body;
  const bread = (await mkSub(fx.a, food.id, { name: "Bread" })).body;
  const milk = (await mkSub(fx.a, food.id, { name: "Milk" })).body;
  const op = (extra: Record<string, unknown>) =>
    scope.operations.insert({ accountId: account.id, amount: -100, date: "2026-03-01", description: "x", ...extra });
  // Food: 2 in Bread, 1 in Milk, 1 with no subcategory = 4; Health: 1; one without category.
  const ops = [
    await op({ categoryId: food.id, subcategoryId: bread.id }),
    await op({ categoryId: food.id, subcategoryId: bread.id }),
    await op({ categoryId: food.id, subcategoryId: milk.id }),
    await op({ categoryId: food.id }),
    await op({ categoryId: health.id }),
    await op({}),
  ];
  return { scope, food, health, bread, milk, ops: ops as NonNullable<(typeof ops)[number]>[] };
}

test("the tree counts operations per category (subcategories included) and per subcategory", async () => {
  const fx = await fresh();
  const { food, health, bread, milk } = await withOperations(fx);
  const t = await fx.tree(fx.f.a);
  const byId = (id: string) => t.find((c) => c.id === id);
  expect(byId(food.id).operationCount).toBe(4);
  expect(byId(health.id).operationCount).toBe(1);
  expect(byId(food.id).subcategories.map((s: any) => [s.id, s.operationCount])).toEqual([[bread.id, 2], [milk.id, 1]]);
  // B's operations never count for A.
  expect(await fx.tree(fx.f.b)).toEqual([]);
  // The sixth operation has no category.
  expect((await fx.api(fx.f.a, "GET", fx.base(fx.f.a))).body.uncategorizedCount).toBe(1);
  expect((await fx.api(fx.f.b, "GET", fx.base(fx.f.b))).body.uncategorizedCount).toBe(0);
});

test("the counts of one category read only its own operations", async () => {
  const fx = await fresh();
  const { scope, food, health, bread, milk } = await withOperations(fx);
  const counts = await scope.operations.categoryCounts(food.id);
  expect([...counts.byCategory]).toEqual([[food.id, 4]]);
  expect(Object.fromEntries(counts.bySubcategory)).toEqual({ [bread.id]: 2, [milk.id]: 1 });
  expect([...(await scope.operations.categoryCounts(health.id)).byCategory]).toEqual([[health.id, 1]]);
  expect((await scope.operations.categoryCounts("missing")).byCategory.size).toBe(0);
});

test("deleting a category removes its subcategories, keeps the operations without category, and answers how many", async () => {
  const fx = await fresh();
  const { scope, food, health, bread, ops } = await withOperations(fx);
  const res = await fx.api(fx.f.a, "DELETE", `${fx.base(fx.f.a)}/${food.id}`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ operationCount: 4 });
  expect(await scope.subcategories.get(bread.id)).toBeUndefined();
  for (const o of ops.slice(0, 4)) expect(await scope.operations.get(o.id)).toMatchObject({ categoryId: null, subcategoryId: null });
  expect(await scope.operations.get(ops[4].id)).toMatchObject({ categoryId: health.id });
  expect(await scope.operations.count()).toBe(6);
  expect((await fx.tree(fx.f.a)).map((c) => c.id)).toEqual([health.id]);
  expect((await fx.api(fx.f.a, "DELETE", `${fx.base(fx.f.a)}/${food.id}`)).status).toBe(404);
});

test("deleting a subcategory keeps its operations in the category, and answers how many", async () => {
  const fx = await fresh();
  const { scope, food, bread, milk, ops } = await withOperations(fx);
  const res = await fx.api(fx.f.a, "DELETE", `${fx.base(fx.f.a)}/${food.id}/subcategories/${bread.id}`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ operationCount: 2 });
  expect(await scope.operations.get(ops[0].id)).toMatchObject({ categoryId: food.id, subcategoryId: null });
  expect(await scope.operations.get(ops[2].id)).toMatchObject({ categoryId: food.id, subcategoryId: milk.id });
  const [foodNode] = (await fx.tree(fx.f.a)).filter((c) => c.id === food.id);
  expect(foodNode.operationCount).toBe(4);
  expect(foodNode.subcategories.map((s: any) => s.id)).toEqual([milk.id]);
  expect((await fx.api(fx.f.a, "DELETE", `${fx.base(fx.f.a)}/${food.id}/subcategories/${bread.id}`)).status).toBe(404);
});

test("a rename answers the node with its counts", async () => {
  const fx = await fresh();
  const { food, bread } = await withOperations(fx);
  const cat = await fx.api(fx.f.a, "PATCH", `${fx.base(fx.f.a)}/${food.id}`, { name: "Courses" });
  expect(cat.body).toMatchObject({ name: "Courses", operationCount: 4 });
  expect(cat.body.subcategories.map((s: any) => s.operationCount)).toEqual([2, 1]);
  const sub = await fx.api(fx.f.a, "PATCH", `${fx.base(fx.f.a)}/${food.id}/subcategories/${bread.id}`, { name: "Pain" });
  expect(sub.body).toEqual({ id: bread.id, categoryId: food.id, name: "Pain", operationCount: 2 });
});
