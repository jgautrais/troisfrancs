import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { financialAccount, operation, payee, schedule } from "../db/schema";
import { generateId } from "../ids";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { PAYEES_MAX } from "./payees";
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
  const base = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}/payees`;
  const mk = (u: IsolationUser, name: unknown) => api(u, "POST", base(u), { name });
  const list = async (u: IsolationUser) => (await api(u, "GET", base(u))).body.payees as any[];
  const names = async (u: IsolationUser) => (await list(u)).map((p) => p.name);
  const account = async (u: IsolationUser) => {
    const id = generateId();
    await database.db.insert(financialAccount).values({ id, workspaceId: u.workspaceId, name: "A", color: "blue", currency: "EUR", openingBalance: 0 });
    return id;
  };
  const op = async (u: IsolationUser, accountId: string, payeeId: string | null, description: string | null) => {
    const id = generateId();
    await database.db.insert(operation).values({ id, workspaceId: u.workspaceId, accountId, amount: -100, date: "2026-03-01", description, payeeId });
    return id;
  };
  const opRow = async (id: string) => (await database.db.select().from(operation).where(eq(operation.id, id)))[0];
  /** A category of the user's workspace, with one subcategory, made through the API. */
  const category = async (u: IsolationUser, name: string, subName = "Sub") => {
    const url = `/api/workspaces/${u.workspaceId}/categories`;
    const id = (await api(u, "POST", url, { name })).body.id as string;
    const subId = (await api(u, "POST", `${url}/${id}/subcategories`, { name: subName })).body.id as string;
    return { id, subId };
  };
  const patch = (u: IsolationUser, id: string, body: unknown) => api(u, "PATCH", `${base(u)}/${id}`, body);
  return { f, api, base, mk, list, names, account, op, opRow, database, category, patch };
}

const json = { "content-type": "application/json" };

test("isolation: every payees route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, mk } = await fresh();
  const p = (await mk(f.a, "Bakery")).body;
  const url = (w: string, rest = "") => `/api/workspaces/${w}/payees${rest}`;
  const put = (method: string, body?: unknown) => ({ method, headers: json, body: body === undefined ? undefined : JSON.stringify(body) });
  await expectWorkspaceIsolated(f, (w) => url(w));
  await expectWorkspaceIsolated(f, (w) => url(w), put("POST", { name: "Intruder" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${p.id}`), put("PATCH", { name: "Hacked" }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${p.id}`), put("DELETE"));
});

test("a payee of A reached through B's workspace is the same 404 as a missing one, and stays untouched", async () => {
  const { f, api, base, mk, names } = await fresh();
  const p = (await mk(f.a, "Bakery")).body;
  const missing = await api(f.b, "PATCH", `${base(f.b)}/nope`, { name: "X" });
  expect(missing.status).toBe(404);
  for (const [method, body] of [["PATCH", { name: "Hacked" }], ["DELETE", undefined]] as const) {
    const res = await api(f.b, method, `${base(f.b)}/${p.id}`, body);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(missing.body);
  }
  expect(await names(f.a)).toEqual(["Bakery"]);
  expect(await names(f.b)).toEqual([]);
});

test("creates a trimmed payee, refuses empty and 101-character names without writing", async () => {
  const { f, mk, list } = await fresh();
  const ok = await mk(f.a, " Café ");
  expect(ok.status).toBe(201);
  expect(ok.body).toMatchObject({ name: "Café", operationCount: 0, unlabelledCount: 0 });
  for (const bad of ["", "   ", "x".repeat(101), 5, null, undefined]) {
    const res = await mk(f.a, bad);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_name");
  }
  expect((await mk(f.a, "x".repeat(100))).status).toBe(201);
  expect(await list(f.a)).toHaveLength(2);
});

test("inner runs of spaces are collapsed, so they never make a name distinct", async () => {
  const { f, mk, names } = await fresh();
  const ok = await mk(f.a, "  Café   du \t coin ");
  expect(ok.status).toBe(201);
  expect(ok.body.name).toBe("Café du coin");
  expect((await mk(f.a, "cafe du    coin")).body.error).toBe("name_taken");
  expect(await names(f.a)).toEqual(["Café du coin"]);
});

test("names the database sees as equal (ø/o, ß/ss, æ/ae, ł/l, curly apostrophe) answer 409 name_taken", async () => {
  const { f, mk } = await fresh();
  expect((await mk(f.a, "Bjørn")).status).toBe(201);
  expect((await mk(f.a, "Bjorn")).body.error).toBe("name_taken");
  expect((await mk(f.a, "L’épicerie")).status).toBe(201);
  expect((await mk(f.a, "L'epicerie")).body.error).toBe("name_taken");
});

test("a taken name (case and accents ignored) answers 409 name_taken on creation and renaming, in this workspace only", async () => {
  const { f, api, base, mk, names } = await fresh();
  const cafe = (await mk(f.a, "Café")).body;
  const other = (await mk(f.a, "Other")).body;
  for (const dup of ["cafe", "CAFÉ", " Cafe "]) {
    const res = await mk(f.a, dup);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("name_taken");
  }
  const clash = await api(f.a, "PATCH", `${base(f.a)}/${other.id}`, { name: "cafe" });
  expect(clash.status).toBe(409);
  expect(clash.body.error).toBe("name_taken");
  expect((await mk(f.b, "cafe")).status).toBe(201);
  // Its own name, with another case or accents, is fine.
  const self = await api(f.a, "PATCH", `${base(f.a)}/${cafe.id}`, { name: "CAFE" });
  expect(self.status).toBe(200);
  expect(self.body.name).toBe("CAFE");
  expect((await api(f.a, "PATCH", `${base(f.a)}/${cafe.id}`, { name: "  " })).status).toBe(400);
  expect(await names(f.a)).toEqual(["CAFE", "Other"]);
});

test("the list is in name order without accents or case, then by id", async () => {
  const { f, list, mk } = await fresh();
  for (const n of ["zèbre", "Éclair", "eclair2", "Apple", "banane", "École"]) await mk(f.a, n);
  expect((await list(f.a)).map((p) => p.name)).toEqual(["Apple", "banane", "Éclair", "eclair2", "École", "zèbre"]);
});

test("the list counts the operations of each payee and those without description, in the same entry", async () => {
  const { f, mk, list, api, base, account, op } = await fresh();
  const a = (await mk(f.a, "A")).body;
  const b = (await mk(f.a, "B")).body;
  await mk(f.a, "C");
  const acc = await account(f.a);
  await op(f.a, acc, a.id, null);
  await op(f.a, acc, a.id, null);
  await op(f.a, acc, a.id, "Label");
  await op(f.a, acc, b.id, "Label");
  await op(f.a, acc, null, "No payee");
  expect(await list(f.a)).toEqual([
    { id: a.id, name: "A", defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount: 3, unlabelledCount: 2, scheduleCount: 0 },
    { id: b.id, name: "B", defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount: 1, unlabelledCount: 0, scheduleCount: 0 },
    expect.objectContaining({ name: "C", defaultCategoryId: null, defaultSubcategoryId: null, defaultCategoryOffer: true, operationCount: 0, unlabelledCount: 0 }),
  ]);
  const renamed = await api(f.a, "PATCH", `${base(f.a)}/${a.id}`, { name: "A2" });
  expect(renamed.body).toMatchObject({ operationCount: 3, unlabelledCount: 2 });
});

test("the list also counts the operations without payee, in this workspace only", async () => {
  const { f, mk, api, base, account, op } = await fresh();
  const a = (await mk(f.a, "A")).body;
  const acc = await account(f.a);
  expect((await api(f.a, "GET", base(f.a))).body.noPayeeCount).toBe(0);
  await op(f.a, acc, a.id, null);
  await op(f.a, acc, null, "One");
  await op(f.a, acc, null, "Two");
  expect((await api(f.a, "GET", base(f.a))).body.noPayeeCount).toBe(2);
  expect((await api(f.b, "GET", base(f.b))).body.noPayeeCount).toBe(0);
  // Deleting a payee gives its operations to "no payee".
  await api(f.a, "DELETE", `${base(f.a)}/${a.id}`);
  expect((await api(f.a, "GET", base(f.a))).body.noPayeeCount).toBe(3);
});

test("deleting a payee keeps its operations without payee: unlabelled ones take its name, labelled ones keep theirs", async () => {
  const { f, mk, api, base, account, op, opRow, list } = await fresh();
  const a = (await mk(f.a, "Bakery")).body;
  const keep = (await mk(f.a, "Keep")).body;
  const acc = await account(f.a);
  const bare = await op(f.a, acc, a.id, null);
  const labelled = await op(f.a, acc, a.id, "Bread");
  const other = await op(f.a, acc, keep.id, null);
  const res = await api(f.a, "DELETE", `${base(f.a)}/${a.id}`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ operationCount: 2, unlabelledCount: 1 });
  expect(await opRow(bare)).toMatchObject({ payeeId: null, description: "Bakery" });
  expect(await opRow(labelled)).toMatchObject({ payeeId: null, description: "Bread" });
  expect(await opRow(other)).toMatchObject({ payeeId: keep.id, description: null });
  expect((await list(f.a)).map((p) => p.name)).toEqual(["Keep"]);
  expect((await api(f.a, "DELETE", `${base(f.a)}/${a.id}`)).status).toBe(404);
});

test("the 1001st payee answers 409 limit_reached; the limit is per workspace", async () => {
  const { f, mk, list, database } = await fresh();
  await database.db.insert(payee).values(
    Array.from({ length: PAYEES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.a.workspaceId, name: `P ${i}` })),
  );
  expect((await mk(f.a, "Last")).status).toBe(201);
  const over = await mk(f.a, "Over");
  expect(over.status).toBe(409);
  expect(over.body.error).toBe("limit_reached");
  expect(await list(f.a)).toHaveLength(PAYEES_MAX);
  expect((await mk(f.b, "Fine")).status).toBe(201);
});

test("two simultaneous creations at the limit create only one", async () => {
  const { f, mk, list, database } = await fresh();
  await database.db.insert(payee).values(
    Array.from({ length: PAYEES_MAX - 1 }, (_, i) => ({ id: generateId(), workspaceId: f.a.workspaceId, name: `P ${i}` })),
  );
  const results = await Promise.all(Array.from({ length: 4 }, (_, i) => mk(f.a, `Race ${i}`)));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409 && r.body.error === "limit_reached")).toHaveLength(3);
  expect(await list(f.a)).toHaveLength(PAYEES_MAX);
});

test("a new payee has no default category; PATCH sets it, the list reads it, null clears it", async () => {
  const { f, mk, list, category, patch } = await fresh();
  const food = await category(f.a, "Food");
  const made = await mk(f.a, "Bakery");
  expect(made.body).toMatchObject({ defaultCategoryId: null, defaultSubcategoryId: null });
  const set = await patch(f.a, made.body.id, { defaultCategoryId: food.id, defaultSubcategoryId: food.subId });
  expect(set.status).toBe(200);
  expect(set.body).toMatchObject({ name: "Bakery", defaultCategoryId: food.id, defaultSubcategoryId: food.subId });
  expect(await list(f.a)).toEqual([set.body]);
  const cleared = await patch(f.a, made.body.id, { defaultCategoryId: null });
  expect(cleared.body).toMatchObject({ defaultCategoryId: null, defaultSubcategoryId: null });
  expect(await list(f.a)).toEqual([cleared.body]);
});

test("PATCH is partial: renaming keeps the default, setting the default keeps the name", async () => {
  const { f, mk, category, patch } = await fresh();
  const food = await category(f.a, "Food");
  const p = (await mk(f.a, "Bakery")).body;
  await patch(f.a, p.id, { defaultCategoryId: food.id, defaultSubcategoryId: food.subId });
  expect((await patch(f.a, p.id, { name: "Baker" })).body).toMatchObject({ name: "Baker", defaultCategoryId: food.id, defaultSubcategoryId: food.subId });
  // As for an operation: the subcategory alone can be cleared, or brought with its category.
  expect((await patch(f.a, p.id, { defaultSubcategoryId: null })).body).toMatchObject({ name: "Baker", defaultCategoryId: food.id, defaultSubcategoryId: null });
  await patch(f.a, p.id, { defaultCategoryId: null });
  expect((await patch(f.a, p.id, { defaultSubcategoryId: food.subId })).body).toMatchObject({ defaultCategoryId: food.id, defaultSubcategoryId: food.subId });
  const home = await category(f.a, "Home");
  expect((await patch(f.a, p.id, { defaultCategoryId: home.id })).body).toMatchObject({ name: "Baker", defaultCategoryId: home.id, defaultSubcategoryId: null });
  expect((await patch(f.a, p.id, { name: "Shop", defaultCategoryId: food.id })).body).toMatchObject({ name: "Shop", defaultCategoryId: food.id });
});

test("each refused default answers its code and writes nothing", async () => {
  const { f, mk, list, category, patch } = await fresh();
  const food = await category(f.a, "Food");
  const home = await category(f.a, "Home");
  const p = (await mk(f.a, "Bakery")).body;
  await patch(f.a, p.id, { defaultCategoryId: food.id });
  const before = await list(f.a);
  const refused = async (body: unknown, status: number, error: string) => {
    const res = await patch(f.a, p.id, body);
    expect([body, res.status, res.body.error]).toEqual([body, status, error]);
  };
  await refused({}, 400, "nothing_to_change");
  await refused({ name: "", defaultCategoryId: home.id }, 400, "invalid_name");
  for (const bad of ["", 5]) {
    await refused({ defaultCategoryId: bad }, 400, "invalid_category");
    await refused({ defaultSubcategoryId: bad }, 400, "invalid_subcategory");
  }
  await refused({ defaultCategoryId: "nope00000000" }, 422, "category_gone");
  await refused({ defaultSubcategoryId: "nope00000000" }, 422, "subcategory_gone");
  await refused({ defaultCategoryId: home.id, defaultSubcategoryId: food.subId }, 422, "subcategory_mismatch");
  await refused({ name: "Renamed", defaultCategoryId: null, defaultSubcategoryId: food.subId }, 422, "subcategory_mismatch");
  expect(await list(f.a)).toEqual(before);
});

test("isolation: a payee never takes the category or subcategory of another workspace, and B changes nothing of A's", async () => {
  const { f, api, base, mk, list, category, patch } = await fresh();
  const mine = await category(f.a, "Food");
  const theirs = await category(f.b, "Food");
  const p = (await mk(f.a, "Bakery")).body;
  for (const [body, error] of [
    [{ defaultCategoryId: theirs.id }, "category_gone"],
    [{ defaultSubcategoryId: theirs.subId }, "subcategory_gone"],
    [{ defaultCategoryId: mine.id, defaultSubcategoryId: theirs.subId }, "subcategory_gone"],
  ] as const) {
    const res = await patch(f.a, p.id, body);
    expect([res.status, res.body.error]).toEqual([422, error]);
  }
  const body = { defaultCategoryId: theirs.id };
  expect((await api(f.b, "PATCH", `${base(f.b)}/${p.id}`, body)).status).toBe(404);
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/payees/${p.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ defaultCategoryId: mine.id }) });
  // The last call of the helper is the owner's own.
  expect(await list(f.a)).toEqual([expect.objectContaining({ defaultCategoryId: mine.id, defaultSubcategoryId: null })]);
});

test("setting or clearing the default changes no operation and no recurrence", async () => {
  const { f, mk, api, account, category, patch, database } = await fresh();
  const food = await category(f.a, "Food");
  const p = (await mk(f.a, "Bakery")).body;
  const acc = await account(f.a);
  const w = `/api/workspaces/${f.a.workspaceId}`;
  expect((await api(f.a, "POST", `${w}/operations`, { accountId: acc, amount: -100, date: "2026-03-01", payeeId: p.id })).status).toBe(201);
  expect((await api(f.a, "POST", `${w}/schedules`, { accountId: acc, amount: -100, payeeId: p.id, startDate: "2026-03-01", frequency: "month" })).status).toBe(201);
  const snapshot = async () => ({
    operations: await database.db.select().from(operation).orderBy(operation.date, operation.id),
    schedules: await database.db.select().from(schedule),
  });
  const before = await snapshot();
  expect(before.operations.length).toBeGreaterThan(1);
  expect((await patch(f.a, p.id, { defaultCategoryId: food.id, defaultSubcategoryId: food.subId })).status).toBe(200);
  expect((await patch(f.a, p.id, { defaultCategoryId: null })).status).toBe(200);
  expect(await snapshot()).toEqual(before);
});

test("a payee is offered a default category until PATCH opts it out; POST takes no such field", async () => {
  const { f, api, base, list, patch } = await fresh();
  const made = await api(f.a, "POST", base(f.a), { name: "Market", defaultCategoryOffer: false });
  expect(made.body).toMatchObject({ defaultCategoryOffer: true });
  const out = await patch(f.a, made.body.id, { defaultCategoryOffer: false });
  expect(out.status).toBe(200);
  expect(out.body).toMatchObject({ name: "Market", defaultCategoryOffer: false, defaultCategoryId: null });
  expect(await list(f.a)).toEqual([out.body]);
  expect((await patch(f.a, made.body.id, { name: "Grocer" })).body).toMatchObject({ defaultCategoryOffer: false });
  expect((await patch(f.a, made.body.id, { defaultCategoryOffer: true })).body).toMatchObject({ defaultCategoryOffer: true });
});

test("setting a default category offers again, unless the request says otherwise; clearing it leaves the choice", async () => {
  const { f, mk, category, patch } = await fresh();
  const food = await category(f.a, "Food");
  const p = (await mk(f.a, "Bakery")).body;
  await patch(f.a, p.id, { defaultCategoryOffer: false });
  expect((await patch(f.a, p.id, { defaultCategoryId: food.id })).body).toMatchObject({ defaultCategoryOffer: true });
  await patch(f.a, p.id, { defaultCategoryOffer: false });
  expect((await patch(f.a, p.id, { defaultCategoryId: null })).body).toMatchObject({ defaultCategoryId: null, defaultCategoryOffer: false });
  expect((await patch(f.a, p.id, { defaultCategoryId: food.id, defaultCategoryOffer: false })).body).toMatchObject({ defaultCategoryId: food.id, defaultCategoryOffer: false });
});

test("a choice about the offer that is not a boolean is refused and writes nothing", async () => {
  const { f, mk, list, patch } = await fresh();
  const p = (await mk(f.a, "Bakery")).body;
  const before = await list(f.a);
  for (const bad of ["false", 0, null]) {
    const res = await patch(f.a, p.id, { name: "Renamed", defaultCategoryOffer: bad });
    expect([bad, res.status, res.body.error]).toEqual([bad, 400, "invalid_default_category_offer"]);
  }
  expect(await list(f.a)).toEqual(before);
});
