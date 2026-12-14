import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { budget, budgetRevision } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const TODAY = "2026-12-14";

async function fresh() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const setupToken = generateSetupToken();
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: "test-secret-test-secret-test-secret-0123", setupToken, access: { allowSignup: true } });
  const request = (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const w = (u: IsolationUser, rest = "") => `/api/workspaces/${u.workspaceId}${rest}`;
  const cat = async (u: IsolationUser, name = "Food") => (await api(u, "POST", w(u, "/categories"), { name })).body;
  const sub = async (u: IsolationUser, categoryId: string, name = "Bread") => (await api(u, "POST", w(u, `/categories/${categoryId}/subcategories`), { name })).body;
  const acc = async (u: IsolationUser, name: string, currency = "EUR") => (await api(u, "POST", w(u, "/accounts"), { name, currency, openingBalance: 0 })).body;
  const create = (u: IsolationUser, body: Record<string, unknown>) => api(u, "POST", w(u, "/budgets"), { today: TODAY, ...body });
  const revise = (u: IsolationUser, id: string, body: Record<string, unknown>) => api(u, "PATCH", w(u, `/budgets/${id}`), { today: TODAY, ...body });
  const list = async (u: IsolationUser) => (await api(u, "GET", w(u, "/budgets"))).body.budgets as any[];
  return { f, api, w, cat, sub, acc, create, revise, list, database };
}

test("creates a monthly then a yearly Budget on a category, starting this month, with its first revision", async () => {
  const { f, cat, create, list } = await fresh();
  const food = await cat(f.a);
  const monthly = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 50000 });
  expect(monthly.status).toBe(201);
  expect(monthly.body).toEqual({
    id: expect.stringMatching(/^[0-9A-Za-z]{12}$/),
    categoryId: food.id,
    subcategoryId: null,
    currency: "EUR",
    period: "month",
    startMonth: "2026-12",
    revisions: [{ month: "2026-12", amount: 50000, active: true, projected: false, accountId: null }],
  });
  const yearly = await create(f.a, { categoryId: food.id, currency: "USD", period: "year", amount: 120000 });
  expect(yearly.status).toBe(201);
  expect(yearly.body.period).toBe("year");
  expect(await list(f.a)).toHaveLength(2);
});

test("creates a Budget on a subcategory, starting in a future month", async () => {
  const { f, cat, sub, create, api, w } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const res = await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 3000, startMonth: "2027-03" });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ categoryId: null, subcategoryId: bread.id, startMonth: "2027-03", revisions: [{ month: "2027-03", amount: 3000 }] });
  expect((await api(f.a, "GET", w(f.a, `/budgets/${res.body.id}`))).body).toEqual(res.body);
  // A category and one of its subcategories may both have a Budget (nesting is settled in the remainder rule).
  expect((await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 9000 })).status).toBe(201);
});

test("a start month in the past is refused, the current month is fine", async () => {
  const { f, cat, create, list } = await fresh();
  const food = await cat(f.a);
  const base = { categoryId: food.id, currency: "EUR", period: "month", amount: 100 };
  const past = await create(f.a, { ...base, startMonth: "2026-11" });
  expect([past.status, past.body.error]).toEqual([422, "month_past"]);
  expect((await create(f.a, { ...base, startMonth: "2026-12" })).status).toBe(201);
  expect(await list(f.a)).toHaveLength(1);
});

test("one Budget per category and currency, per subcategory and currency; another currency is accepted", async () => {
  const { f, cat, sub, create, list } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  for (const target of [{ categoryId: food.id }, { subcategoryId: bread.id }]) {
    const body = { ...target, currency: "EUR", period: "month", amount: 100 };
    expect((await create(f.a, body)).status).toBe(201);
    for (const again of [body, { ...body, period: "year", amount: 5 }, { ...body, startMonth: "2027-01" }]) {
      const dup = await create(f.a, again);
      expect([dup.status, dup.body.error]).toEqual([422, "budget_exists"]);
    }
    expect((await create(f.a, { ...body, currency: "USD" })).status).toBe(201);
  }
  expect(await list(f.a)).toHaveLength(4);
});

test("the same category in another workspace is free", async () => {
  const { f, cat, create } = await fresh();
  expect((await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 1 })).status).toBe(201);
  expect((await create(f.b, { categoryId: (await cat(f.b)).id, currency: "EUR", period: "month", amount: 1 })).status).toBe(201);
});

test("invalid fields answer 422 with the code of the field and write nothing", async () => {
  const { f, cat, sub, acc, create, list } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const eur = await acc(f.a, "Main");
  const usd = await acc(f.a, "Dollars", "USD");
  const ok = { categoryId: food.id, currency: "EUR", period: "month", amount: 100 };
  const cases: [Record<string, unknown>, string][] = [
    [{ categoryId: undefined, subcategoryId: undefined }, "category_or_subcategory"],
    [{ subcategoryId: bread.id }, "category_or_subcategory"],
    [{ categoryId: "nope" }, "category_gone"],
    [{ categoryId: undefined, subcategoryId: "nope" }, "subcategory_gone"],
    [{ categoryId: 5 }, "invalid_category"],
    [{ currency: "euro" }, "invalid_currency"],
    [{ currency: undefined }, "invalid_currency"],
    [{ period: "week" }, "invalid_period"],
    [{ period: undefined }, "invalid_period"],
    [{ startMonth: "2027-13" }, "invalid_month"],
    [{ startMonth: "2027-1" }, "invalid_month"],
    [{ startMonth: 202701 }, "invalid_month"],
    [{ amount: 0 }, "invalid_amount"],
    [{ amount: -5 }, "invalid_amount"],
    [{ amount: 1.5 }, "invalid_amount"],
    [{ amount: 10 ** 12 + 1 }, "invalid_amount"],
    [{ amount: "10" }, "invalid_amount"],
    [{ amount: undefined }, "invalid_amount"],
    [{ active: "yes" }, "invalid_active"],
    [{ projected: 1 }, "invalid_projected"],
    [{ projected: true, accountId: usd.id }, "invalid_account"],
    [{ projected: true, accountId: "nope" }, "invalid_account"],
    [{ projected: true, accountId: 7 }, "invalid_account"],
    [{ accountId: eur.id }, "invalid_account"],
  ];
  for (const [change, error] of cases) {
    const res = await create(f.a, { ...ok, ...change });
    expect([res.status, res.body.error, change]).toEqual([422, error, change]);
  }
  expect(await list(f.a)).toEqual([]);
  expect((await create(f.a, { ...ok, amount: 10 ** 12 })).status).toBe(201);
});

test("a missing or malformed today is a 400 invalid_today", async () => {
  const { f, cat, api, w } = await fresh();
  const food = await cat(f.a);
  const body = { categoryId: food.id, currency: "EUR", period: "month", amount: 100 };
  for (const today of [undefined, "2026-12", "2026-02-30", 5]) {
    const res = await api(f.a, "POST", w(f.a, "/budgets"), { ...body, today });
    expect([res.status, res.body.error]).toEqual([400, "invalid_today"]);
  }
});

test("a projected Budget takes the first account of its currency by default, or the one asked for", async () => {
  const { f, cat, sub, acc, create } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  await acc(f.a, "Dollars", "USD");
  const first = await acc(f.a, "Main");
  const second = await acc(f.a, "Savings");
  const byDefault = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 100, projected: true });
  expect(byDefault.status).toBe(201);
  expect(byDefault.body.revisions[0]).toMatchObject({ projected: true, accountId: first.id });
  const chosen = await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 100, projected: true, accountId: second.id });
  expect(chosen.body.revisions[0]).toMatchObject({ projected: true, accountId: second.id });
  // No account in the currency: nothing to carry the projection.
  const none = await create(f.a, { categoryId: food.id, currency: "GBP", period: "month", amount: 100, projected: true });
  expect([none.status, none.body.error]).toEqual([422, "invalid_account"]);
});

test("an account of another workspace is the same 422 as an account of another currency", async () => {
  const { f, cat, acc, create } = await fresh();
  const food = await cat(f.a);
  const foreign = await acc(f.b, "Theirs");
  const res = await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 100, projected: true, accountId: foreign.id });
  expect([res.status, res.body.error]).toEqual([422, "invalid_account"]);
});

test("a category or subcategory of another workspace is refused like an unknown one", async () => {
  const { f, cat, sub, create } = await fresh();
  const theirs = await cat(f.b);
  const theirSub = await sub(f.b, theirs.id);
  expect((await create(f.a, { categoryId: theirs.id, currency: "EUR", period: "month", amount: 1 })).body.error).toBe("category_gone");
  expect((await create(f.a, { subcategoryId: theirSub.id, currency: "EUR", period: "month", amount: 1 })).body.error).toBe("subcategory_gone");
});

test("category, subcategory, currency, period and start month cannot change", async () => {
  const { f, cat, create, revise, list } = await fresh();
  const food = await cat(f.a);
  const other = await cat(f.a, "Fun");
  const made = (await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 100 })).body;
  for (const [change, error] of [
    [{ categoryId: other.id }, "category_locked"],
    [{ subcategoryId: "x" }, "subcategory_locked"],
    [{ currency: "USD" }, "currency_locked"],
    [{ period: "year" }, "period_locked"],
    [{ startMonth: "2027-01" }, "start_month_locked"],
  ] as const) {
    const res = await revise(f.a, made.id, { ...change, amount: 200 });
    expect([res.status, res.body.error]).toEqual([422, error]);
  }
  expect(await list(f.a)).toEqual([made]);
});

test("a change in the current month corrects the revision of that month, without duplicate", async () => {
  const { f, cat, create, revise, list } = await fresh();
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 })).body;
  const res = await revise(f.a, made.id, { amount: 250 });
  expect(res.status).toBe(200);
  expect(res.body.revisions).toEqual([{ month: "2026-12", amount: 250, active: true, projected: false, accountId: null }]);
  expect((await revise(f.a, made.id, { active: false })).body.revisions).toEqual([{ month: "2026-12", amount: 250, active: false, projected: false, accountId: null }]);
  expect(await list(f.a)).toHaveLength(1);
});

test("a change at a future month adds a revision that inherits the fields it does not set; a second write corrects it", async () => {
  const { f, cat, acc, create, revise } = await fresh();
  const main = await acc(f.a, "Main");
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "year", amount: 120000, projected: true })).body;
  const next = await revise(f.a, made.id, { month: "2027-09", amount: 150000 });
  expect(next.status).toBe(200);
  expect(next.body.revisions).toEqual([
    { month: "2026-12", amount: 120000, active: true, projected: true, accountId: main.id },
    { month: "2027-09", amount: 150000, active: true, projected: true, accountId: main.id },
  ]);
  const fixed = await revise(f.a, made.id, { month: "2027-09", active: false });
  expect(fixed.body.revisions).toHaveLength(2);
  expect(fixed.body.revisions[1]).toEqual({ month: "2027-09", amount: 150000, active: false, projected: true, accountId: main.id });
  // A revision between two others inherits from the one before it.
  const between = await revise(f.a, made.id, { month: "2027-03", projected: false });
  expect(between.body.revisions.map((r: any) => [r.month, r.projected, r.accountId])).toEqual([
    ["2026-12", true, main.id],
    ["2027-03", false, null],
    ["2027-09", true, main.id],
  ]);
});

test("a past month is refused, and so is a month before the Budget starts", async () => {
  const { f, cat, create, revise, list } = await fresh();
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100, startMonth: "2027-03" })).body;
  const past = await revise(f.a, made.id, { month: "2026-11", amount: 5 });
  expect([past.status, past.body.error]).toEqual([422, "month_past"]);
  // This month is before the start of the Budget: it does not exist yet.
  const early = await revise(f.a, made.id, { amount: 5 });
  expect([early.status, early.body.error]).toEqual([422, "month_before_start"]);
  const bad = await revise(f.a, made.id, { month: "2027-00", amount: 5 });
  expect([bad.status, bad.body.error]).toEqual([422, "invalid_month"]);
  expect(await list(f.a)).toEqual([made]);
});

test("a revision validates its fields like a creation; an empty change is refused", async () => {
  const { f, cat, acc, create, revise, list } = await fresh();
  const usd = await acc(f.a, "Dollars", "USD");
  await acc(f.a, "Main");
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 })).body;
  for (const [change, error] of [
    [{ amount: 0 }, "invalid_amount"],
    [{ amount: 10 ** 12 + 1 }, "invalid_amount"],
    [{ active: null }, "invalid_active"],
    [{ projected: "true" }, "invalid_projected"],
    [{ projected: true, accountId: usd.id }, "invalid_account"],
    [{ accountId: "nope" }, "invalid_account"],
    [{ accountId: usd.id, projected: false }, "invalid_account"],
    [{}, "nothing_to_change"],
    [{ month: "2027-01" }, "nothing_to_change"],
  ] as const) {
    const res = await revise(f.a, made.id, change);
    expect([res.status, res.body.error, change]).toEqual([422, error, change]);
  }
  expect(await list(f.a)).toEqual([made]);
  const on = await revise(f.a, made.id, { projected: true });
  expect(on.body.revisions[0].accountId).toEqual(expect.any(String));
});

test("deleting a Budget erases its revisions", async () => {
  const { f, cat, create, revise, api, w, database } = await fresh();
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 })).body;
  await revise(f.a, made.id, { month: "2027-01", amount: 200 });
  expect(await database.db.select().from(budgetRevision)).toHaveLength(2);
  const res = await api(f.a, "DELETE", w(f.a, `/budgets/${made.id}`));
  expect(res.status).toBe(200);
  expect(await database.db.select().from(budget)).toEqual([]);
  expect(await database.db.select().from(budgetRevision)).toEqual([]);
  expect((await api(f.a, "DELETE", w(f.a, `/budgets/${made.id}`))).status).toBe(404);
  expect((await api(f.a, "GET", w(f.a, `/budgets/${made.id}`))).body.error).toBe("budget_not_found");
});

test("deleting a category deletes its Budgets; deleting a subcategory deletes only its own", async () => {
  const { f, cat, sub, create, api, w, list, database } = await fresh();
  const food = await cat(f.a);
  const fun = await cat(f.a, "Fun");
  const bread = await sub(f.a, food.id);
  const milk = await sub(f.a, food.id, "Milk");
  await create(f.a, { categoryId: food.id, currency: "EUR", period: "month", amount: 1 });
  await create(f.a, { categoryId: fun.id, currency: "EUR", period: "month", amount: 1 });
  await create(f.a, { subcategoryId: bread.id, currency: "EUR", period: "month", amount: 1 });
  await create(f.a, { subcategoryId: milk.id, currency: "EUR", period: "month", amount: 1 });
  expect((await api(f.a, "DELETE", w(f.a, `/categories/${food.id}/subcategories/${bread.id}`))).status).toBe(200);
  expect((await list(f.a)).map((b) => b.subcategoryId ?? b.categoryId).sort()).toEqual([food.id, fun.id, milk.id].sort());
  expect((await api(f.a, "DELETE", w(f.a, `/categories/${food.id}`))).status).toBe(200);
  expect((await list(f.a)).map((b) => b.categoryId)).toEqual([fun.id]);
  expect(await database.db.select().from(budgetRevision)).toHaveLength(1);
});

test("deleting the carrying account is not blocked: the Budget is no longer projected from the current month, history kept", async () => {
  const { f, cat, acc, create, revise, list, api, w } = await fresh();
  const main = await acc(f.a, "Main");
  const other = await acc(f.a, "Other");
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100, projected: true, startMonth: "2026-12" })).body;
  await revise(f.a, made.id, { month: "2027-04", amount: 300 });
  const elsewhere = (await create(f.a, { categoryId: (await cat(f.a, "Fun")).id, currency: "EUR", period: "month", amount: 5, projected: true, accountId: other.id })).body;
  expect(made.revisions[0].accountId).toBe(main.id);
  const del = await api(f.a, "DELETE", w(f.a, `/accounts/${main.id}`), { name: "Main", today: "2027-02-10" });
  expect(del.status).toBe(200);
  const after = (await list(f.a)).find((b) => b.id === made.id);
  expect(after.revisions.map((r: any) => [r.month, r.amount, r.projected, r.accountId])).toEqual([
    // Before the deletion month: kept as it was (its account is gone, so it counts as not projected).
    ["2026-12", 100, true, null],
    ["2027-02", 100, false, null],
    ["2027-04", 300, false, null],
  ]);
  // A Budget carried by another account is untouched.
  expect((await list(f.a)).find((b) => b.id === elsewhere.id)).toEqual(elsewhere);
});

test("deleting the carrying account without the browser's today is a 400 only when a Budget depends on it", async () => {
  const { f, cat, acc, create, list, api, w } = await fresh();
  const main = await acc(f.a, "Main");
  const free = await acc(f.a, "Free");
  await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100, projected: true });
  const blocked = await api(f.a, "DELETE", w(f.a, `/accounts/${main.id}`), { name: "Main" });
  expect([blocked.status, blocked.body.error]).toEqual([400, "invalid_today"]);
  expect((await list(f.a))[0].revisions[0].accountId).toBe(main.id);
  expect((await api(f.a, "DELETE", w(f.a, `/accounts/${free.id}`), { name: "Free" })).status).toBe(200);
});

test("deleting a workspace's account when a Budget starts in a future month moves its first revision too", async () => {
  const { f, cat, acc, create, list, api, w } = await fresh();
  const main = await acc(f.a, "Main");
  await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100, projected: true, startMonth: "2027-06" });
  expect((await api(f.a, "DELETE", w(f.a, `/accounts/${main.id}`), { name: "Main", today: TODAY })).status).toBe(200);
  expect((await list(f.a))[0].revisions).toEqual([{ month: "2027-06", amount: 100, active: true, projected: false, accountId: null }]);
});

test("deleting a workspace with Budgets projected on its accounts works", async () => {
  const { f, cat, acc, create, api, w, database } = await fresh();
  // The last workspace of a user cannot go: work in a second one.
  const second = { ...f.b, workspaceId: (await api(f.b, "POST", "/api/workspaces", { name: "Second" })).body.id };
  await acc(second, "Main");
  await create(second, { categoryId: (await cat(second)).id, currency: "EUR", period: "month", amount: 100, projected: true });
  expect(await database.db.select().from(budget)).toHaveLength(1);
  const res = await api(f.b, "DELETE", w(second), { name: "Second" });
  expect(res.status).toBe(200);
  expect(await database.db.select().from(budget)).toEqual([]);
  expect(await database.db.select().from(budgetRevision)).toEqual([]);
});

test("isolation: every Budget route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, cat, create } = await fresh();
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 })).body;
  const url = (w: string, rest = "") => `/api/workspaces/${w}/budgets${rest}`;
  const send = (method: string, body?: unknown) => ({ method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  await expectWorkspaceIsolated(f, (w) => url(w));
  await expectWorkspaceIsolated(f, (w) => url(w), send("POST", {}));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${made.id}`));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${made.id}`), send("PATCH", { today: TODAY, amount: 1 }));
  await expectWorkspaceIsolated(f, (w) => url(w, `/${made.id}`), send("DELETE"));
});

test("a Budget of A reached through B's workspace is the same 404 as a missing one, and stays untouched", async () => {
  const { f, cat, create, revise, api, w, list } = await fresh();
  const made = (await create(f.a, { categoryId: (await cat(f.a)).id, currency: "EUR", period: "month", amount: 100 })).body;
  expect((await revise(f.b, "nope", { amount: 1 })).status).toBe(404);
  for (const res of [await api(f.b, "GET", w(f.b, `/budgets/${made.id}`)), await revise(f.b, made.id, { amount: 1 }), await api(f.b, "DELETE", w(f.b, `/budgets/${made.id}`))]) {
    expect([res.status, res.body.error]).toEqual([404, "budget_not_found"]);
  }
  expect(await list(f.b)).toEqual([]);
  expect(await list(f.a)).toEqual([made]);
});

test("the database refuses a Budget with both a category and a subcategory, or neither", async () => {
  const { f, cat, sub, database } = await fresh();
  const food = await cat(f.a);
  const bread = await sub(f.a, food.id);
  const row = { id: "b1", workspaceId: f.a.workspaceId, currency: "EUR", period: "month", startMonth: "2026-12" };
  await expect((async () => database.db.insert(budget).values({ ...row, categoryId: food.id, subcategoryId: bread.id }))()).rejects.toThrow();
  await expect((async () => database.db.insert(budget).values({ ...row, id: "b2" }))()).rejects.toThrow();
  await expect((async () => database.db.insert(budget).values({ ...row, id: "b3", categoryId: food.id, period: "week" }))()).rejects.toThrow();
  expect(await database.db.select().from(budget).where(eq(budget.workspaceId, f.a.workspaceId))).toEqual([]);
});
