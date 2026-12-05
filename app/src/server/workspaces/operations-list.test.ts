import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";
import { createScope, type OperationInput } from "./scoped";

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
  const scope = createScope(database, f.a.workspaceId);
  const account = async (name = "Courant", openingBalance = 0, s = scope) => {
    const made = await s.accounts.insert({ name, color: "blue", currency: "EUR", openingBalance });
    if (made === "name_taken") throw new Error("name taken");
    return made;
  };
  const add = async (accountId: string, extra: Partial<OperationInput> = {}) => {
    const made = await scope.operations.insert({ accountId, amount: -100, date: "2026-03-01", description: "Op", ...extra });
    if (!made) throw new Error("insert refused");
    return made;
  };
  const list = async (query = "", who: IsolationUser | undefined = f.a, workspaceId = f.a.workspaceId) => {
    const res = await f.as(who, `/api/workspaces/${workspaceId}/operations${query ? `?${query}` : ""}`);
    return { status: res.status, body: (await res.json()) as any };
  };
  return { f, scope, account, add, list };
}

const descriptions = (body: any) => body.operations.map((o: { description: string }) => o.description);

test("pagination: 120 operations give 50, 50, 20 and a total of 120; pageSize above 50 is refused", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  for (let i = 0; i < 120; i++) await add(acc.id, { description: `Op ${i}`, date: "2026-03-01" });
  const p1 = await list(`accountId=${acc.id}`);
  expect(p1.status).toBe(200);
  expect(p1.body).toMatchObject({ total: 120, page: 1, pageSize: 50 });
  expect(p1.body.operations).toHaveLength(50);
  const p3 = await list(`accountId=${acc.id}&page=3`);
  expect(p3.body.operations).toHaveLength(20);
  expect(p3.body.total).toBe(120);
  expect((await list(`accountId=${acc.id}&page=4`)).body.operations).toHaveLength(0);
  expect((await list(`pageSize=20`)).body).toMatchObject({ pageSize: 20 });
  expect((await list(`pageSize=20`)).body.operations).toHaveLength(20);
  for (const bad of ["pageSize=51", "pageSize=0", "pageSize=x", "page=0", "page=-1", "page=1.5", "page=abc"]) {
    expect((await list(bad)).status).toBe(400);
  }
  // Pages never overlap.
  const ids = new Set([...p1.body.operations, ...p3.body.operations, ...(await list(`accountId=${acc.id}&page=2`)).body.operations].map((o: any) => o.id));
  expect(ids.size).toBe(120);
});

test("rows carry the account, the date and the cleared flag", async () => {
  const { account, add, list } = await fresh();
  const acc = await account("Livret", 0);
  const made = await add(acc.id, { amount: 4200, date: "2026-02-03", description: "Salaire", cleared: true });
  const { body } = await list();
  expect(body.operations).toEqual([
    {
      id: made.id,
      accountId: acc.id,
      accountName: "Livret",
      accountColor: "blue",
      currency: "EUR",
      date: "2026-02-03",
      description: "Salaire",
      amount: 4200,
      cleared: true,
      categoryId: null,
      subcategoryId: null,
      payeeId: null,
      payeeName: null,
      categoryName: null,
      categorySwatch: null,
      subcategoryName: null,
      runningBalance: null,
    },
  ]);
  expect(body.hasRunningBalance).toBe(false);
});

test("sorting: date desc by default, each sort and its tie-break (created_at, id), the same on every call", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  await add(acc.id, { description: "b", amount: 300, date: "2026-03-02" });
  await add(acc.id, { description: "a", amount: -500, date: "2026-03-03" });
  await add(acc.id, { description: "c", amount: 100, date: "2026-03-02" });
  await add(acc.id, { description: "d", amount: 100, date: "2026-03-02" });
  expect(descriptions((await list()).body)).toEqual(["a", "d", "c", "b"]);
  expect(descriptions((await list("sort=date&dir=asc")).body)).toEqual(["b", "c", "d", "a"]);
  expect(descriptions((await list("sort=amount&dir=asc")).body)).toEqual(["a", "c", "d", "b"]);
  expect(descriptions((await list("sort=amount&dir=desc")).body)).toEqual(["b", "d", "c", "a"]);
  expect(descriptions((await list("sort=description&dir=desc")).body)).toEqual(["d", "c", "b", "a"]);
  expect(descriptions((await list("sort=description&dir=asc")).body)).toEqual(["a", "b", "c", "d"]);
  const again = await list("sort=amount&dir=asc");
  expect(descriptions(again.body)).toEqual(descriptions((await list("sort=amount&dir=asc")).body));
});

test("a sort or direction outside the white list is a 400", async () => {
  const { list } = await fresh();
  for (const bad of ["sort=password", "dir=sideways", "sort=created_at", "sort=;drop", "sort=", "sort=date&dir=ASC"]) {
    expect(await list(bad)).toMatchObject({ status: 400, body: { error: "invalid_query" } });
  }
});

test("filters: period with both edge days, cleared, direction", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  await add(acc.id, { description: "before", date: "2026-10-31" });
  await add(acc.id, { description: "first", date: "2026-11-01", cleared: true, amount: 50 });
  await add(acc.id, { description: "mid", date: "2026-11-15" });
  await add(acc.id, { description: "last", date: "2026-11-30", cleared: true });
  await add(acc.id, { description: "after", date: "2026-12-01" });
  const sorted = (q: string) => list(`${q}&sort=date&dir=asc`).then((r) => descriptions(r.body));
  expect(await sorted("from=2026-11-01&to=2026-11-30")).toEqual(["first", "mid", "last"]);
  expect(await sorted("from=2026-11-15")).toEqual(["mid", "last", "after"]);
  expect(await sorted("to=2026-11-01")).toEqual(["before", "first"]);
  expect((await list("from=2026-11-01&to=2026-11-30")).body.total).toBe(3);
  expect(await sorted("cleared=yes")).toEqual(["first", "last"]);
  expect(await sorted("cleared=no")).toEqual(["before", "mid", "after"]);
  expect(await sorted("cleared=all")).toHaveLength(5);
  expect(await sorted("direction=in")).toEqual(["first"]);
  expect(await sorted("direction=out")).toEqual(["before", "mid", "last", "after"]);
  expect(await sorted("cleared=yes&direction=out&from=2026-11-02")).toEqual(["last"]);
  for (const bad of ["from=2026-13-01", "to=2026-02-30", "from=01/11/2026", "from=2026-1-1", "cleared=maybe", "direction=up"]) {
    expect((await list(bad)).status).toBe(400);
  }
});

test("accountId restricts to one account; the list spans accounts otherwise", async () => {
  const { account, add, list } = await fresh();
  const one = await account("Un");
  const two = await account("Deux");
  await add(one.id, { description: "x" });
  await add(two.id, { description: "y", date: "2026-03-02" });
  expect(descriptions((await list()).body)).toEqual(["y", "x"]);
  expect(descriptions((await list(`accountId=${two.id}`)).body)).toEqual(["y"]);
});

test("search: contains, without regard to case or accents, % and _ taken literally", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  for (const d of ["Café du coin", "CAFE", "ecole", "100% bio", "1000 bio", "a_b", "axb", "back\\slash", "Taxi"]) {
    await add(acc.id, { description: d });
  }
  const found = async (q: string) => descriptions((await list(`q=${encodeURIComponent(q)}&sort=description&dir=asc`)).body).sort();
  expect(await found("cafe")).toEqual(["CAFE", "Café du coin"]);
  expect(await found("CAFÉ")).toEqual(["CAFE", "Café du coin"]);
  expect(await found("ÉCOLE")).toEqual(["ecole"]);
  expect(await found("100%")).toEqual(["100% bio"]);
  expect(await found("a_b")).toEqual(["a_b"]);
  expect(await found("\\")).toEqual(["back\\slash"]);
  expect(await found("%")).toEqual(["100% bio"]);
  expect((await list(`q=${"x".repeat(201)}`)).status).toBe(400);
  expect((await list("q=")).body.total).toBe(9);
  const withQ = await list("q=cafe");
  expect(withQ.body.total).toBe(2);
});

test("running balance: exact on a deep page, only for one account, date sort, no filter", async () => {
  const { account, add, list } = await fresh();
  const acc = await account("Courant", 1000);
  const other = await account("Autre", 0);
  await add(other.id, { amount: 99999 });
  let expected = 1000;
  const balances: number[] = [];
  for (let i = 0; i < 120; i++) {
    const amount = i % 3 === 0 ? 700 : -(i + 1);
    expected += amount;
    balances.push(expected);
    await add(acc.id, { amount, description: `Op ${i}`, date: `2026-01-${String(1 + (i % 28)).padStart(2, "0")}` });
  }
  // Order in the stable order (date, created_at, id).
  const asc = await list(`accountId=${acc.id}&sort=date&dir=asc&pageSize=50&page=1`);
  const all = [
    ...asc.body.operations,
    ...(await list(`accountId=${acc.id}&sort=date&dir=asc&page=2`)).body.operations,
    ...(await list(`accountId=${acc.id}&sort=date&dir=asc&page=3`)).body.operations,
  ];
  let running = 1000;
  for (const o of all) {
    running += o.amount;
    expect(o.runningBalance).toBe(running);
  }
  expect(running).toBe(expected);
  expect(asc.body.hasRunningBalance).toBe(true);
  // Page 3 in the default (desc) order holds the 20 oldest rows, newest first.
  const p3 = await list(`accountId=${acc.id}&page=3`);
  expect(p3.body.hasRunningBalance).toBe(true);
  expect(p3.body.operations.map((o: any) => o.runningBalance)).toEqual(all.slice(0, 20).reverse().map((o) => o.runningBalance));
  expect(p3.body.operations[19].runningBalance).toBe(1000 + all[0].amount);
  // A page in the middle, newest first: the same balances as the rows of the ascending read.
  const p2 = await list(`accountId=${acc.id}&page=2`);
  expect(p2.body.operations.map((o: any) => o.runningBalance)).toEqual(all.slice(20, 70).reverse().map((o) => o.runningBalance));
  // No account, another sort, a filter: absent and flagged.
  for (const q of ["", `accountId=${acc.id}&sort=amount`, `accountId=${acc.id}&sort=description`, `accountId=${acc.id}&cleared=no`, `accountId=${acc.id}&q=op`, `accountId=${acc.id}&from=2026-01-01`, `accountId=${acc.id}&to=2026-12-31`, `accountId=${acc.id}&direction=in`, `accountId=${acc.id}&cleared=yes`]) {
    const r = await list(q);
    expect(r.body.hasRunningBalance).toBe(false);
    expect(r.body.operations.every((o: any) => o.runningBalance === null)).toBe(true);
  }
  // `cleared=all` is no filter.
  expect((await list(`accountId=${acc.id}&cleared=all`)).body.hasRunningBalance).toBe(true);
});

test("home sections: to clear (late, today, D+7, not D+8) and recently cleared (D-7..today)", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  const day = (n: number) => new Date(Date.UTC(2026, 5, 15 + n)).toISOString().slice(0, 10);
  for (const [name, n, cleared] of [
    ["late", -40, false],
    ["today", 0, false],
    ["d7", 7, false],
    ["d8", 8, false],
    ["c-8", -8, true],
    ["c-7", -7, true],
    ["c0", 0, true],
    ["c+1", 1, true],
  ] as const) {
    await add(acc.id, { description: name, date: day(n), cleared });
  }
  const toClear = await list(`cleared=no&to=${day(7)}&sort=date&dir=asc&pageSize=20`);
  expect(descriptions(toClear.body)).toEqual(["late", "today", "d7"]);
  const recent = await list(`cleared=yes&from=${day(-7)}&to=${day(0)}&sort=date&dir=desc&pageSize=20`);
  expect(descriptions(recent.body)).toEqual(["c0", "c-7"]);
  expect(recent.body.total).toBe(2);
});

test("isolation: another workspace's list is a 404, accountId of another workspace is a 404, nothing leaks", async () => {
  const { f, account, add, list, scope } = await fresh();
  const mine = await account("Mine");
  await add(mine.id, { description: "secret" });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/operations`);
  // B's own workspace lists nothing of A's.
  expect(await list("", f.b, f.b.workspaceId)).toMatchObject({ status: 200, body: { total: 0, operations: [] } });
  // B asks with A's account id in B's workspace: unknown.
  expect((await list(`accountId=${mine.id}`, f.b, f.b.workspaceId)).status).toBe(404);
  expect((await list("accountId=nope")).status).toBe(404);
  const theirs = await createScope(f.app.database, f.b.workspaceId).accounts.insert({ name: "B", color: "blue", currency: "EUR", openingBalance: 0 });
  expect((await list(`accountId=${(theirs as { id: string }).id}`)).status).toBe(404);
  expect(await scope.operations.count()).toBe(1);
});

test("day totals: the whole day of every date of the page, even when the page cuts the day", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  const other = await account("Livret");
  for (const amount of [-100, -200, -300]) await add(acc.id, { amount, date: "2026-03-02" });
  await add(acc.id, { amount: 50, date: "2026-03-01" });
  await add(acc.id, { amount: 7, date: "2026-02-28" });
  // A day shared with another account has no total (two accounts, maybe two currencies).
  await add(acc.id, { amount: 1, date: "2026-03-05" });
  await add(other.id, { amount: 2, date: "2026-03-05" });
  // pageSize 2 cuts the 2nd of March: the page holds two of its three rows, the total is the day's.
  const page = await list(`accountId=${acc.id}&sort=date&dir=asc&pageSize=2&page=2`);
  expect(page.body.operations.map((o: any) => o.date)).toEqual(["2026-03-02", "2026-03-02"]);
  expect(page.body.dayTotals).toEqual({ "2026-03-02": -600 });
  const all = await list("sort=date&dir=desc&pageSize=50");
  expect(all.body.dayTotals).toEqual({ "2026-03-05": null, "2026-03-02": -600, "2026-03-01": 50, "2026-02-28": 7 });
});

test("day totals follow the filters of the list, and a list not sorted by date has none", async () => {
  const { account, add, list } = await fresh();
  const acc = await account();
  await add(acc.id, { amount: -100, date: "2026-03-02", cleared: true });
  await add(acc.id, { amount: -200, date: "2026-03-02", cleared: false });
  expect((await list(`accountId=${acc.id}&cleared=no`)).body.dayTotals).toEqual({ "2026-03-02": -200 });
  expect((await list(`accountId=${acc.id}&sort=amount`)).body.dayTotals).toEqual({});
});

/** 12 operations: 4 under Health > Pharmacy, 2 under Health, 3 under Leisure (1 cleared), 3 without category. */
async function categorized() {
  const ctx = await fresh();
  const { scope, account, add } = ctx;
  const acc = await account("Courant");
  const other = await account("Livret");
  const cat = async (name: string) => {
    const made = await scope.categories.insert({ name, swatch: "blue" });
    if (made === "name_taken") throw new Error("name taken");
    return made;
  };
  const sub = async (categoryId: string, name: string) => {
    const made = await scope.subcategories.insert({ categoryId, name });
    if (!made || made === "name_taken") throw new Error("subcategory refused");
    return made;
  };
  const health = await cat("Santé");
  const leisure = await cat("Loisirs");
  const pharmacy = await sub(health.id, "Pharmacie");
  const cinema = await sub(leisure.id, "Cinéma");
  for (let i = 0; i < 4; i++) await add(acc.id, { description: `Ordonnance ${i}`, categoryId: health.id, subcategoryId: pharmacy.id, date: `2026-03-0${i + 1}` });
  for (let i = 0; i < 2; i++) await add(acc.id, { description: `Médecin ${i}`, categoryId: health.id, date: `2026-03-1${i}`, amount: -5000 });
  await add(acc.id, { description: "Film", categoryId: leisure.id, subcategoryId: cinema.id, cleared: true, date: "2026-03-20" });
  await add(other.id, { description: "Concert", categoryId: leisure.id, date: "2026-03-21", amount: 2500 });
  await add(acc.id, { description: "Parc", categoryId: leisure.id, date: "2026-03-22" });
  for (let i = 0; i < 3; i++) await add(acc.id, { description: `Divers ${i}`, date: `2026-04-0${i + 1}` });
  return { ...ctx, acc, other, health, leisure, pharmacy, cinema };
}

test("category filter: subcategories included; subcategory alone; none = no category; total follows", async () => {
  const { list, health, leisure, pharmacy, cinema } = await categorized();
  expect((await list(`categoryId=${health.id}`)).body).toMatchObject({ total: 6 });
  expect((await list(`categoryId=${health.id}`)).body.operations).toHaveLength(6);
  expect((await list(`subcategoryId=${pharmacy.id}`)).body.total).toBe(4);
  expect((await list(`categoryId=${health.id}&subcategoryId=${pharmacy.id}`)).body.total).toBe(4);
  expect((await list(`categoryId=none`)).body.total).toBe(3);
  expect((await list(`categoryId=${leisure.id}`)).body.total).toBe(3);
  expect((await list(`categoryId=${leisure.id}&cleared=yes`)).body.total).toBe(1);
  expect((await list(`subcategoryId=${cinema.id}`)).body.total).toBe(1);
  // Rows carry what the badge needs.
  const rows = (await list(`subcategoryId=${pharmacy.id}`)).body.operations;
  expect(rows[0]).toMatchObject({ categoryId: health.id, subcategoryId: pharmacy.id, categoryName: "Santé", categorySwatch: "blue", subcategoryName: "Pharmacie" });
});

test("category filter: inconsistent combinations are ignored without error", async () => {
  const { list, health, leisure, pharmacy } = await categorized();
  const mismatch = await list(`categoryId=${leisure.id}&subcategoryId=${pharmacy.id}`);
  expect(mismatch.status).toBe(200);
  expect(mismatch.body.total).toBe(3);
  const none = await list(`categoryId=none&subcategoryId=${pharmacy.id}`);
  expect(none.status).toBe(200);
  expect(none.body.total).toBe(3);
  const unknownSub = await list(`categoryId=${health.id}&subcategoryId=nope`);
  expect(unknownSub.status).toBe(200);
  expect(unknownSub.body.total).toBe(6);
  expect((await list(`subcategoryId=nope`)).body).toMatchObject({ total: 0, operations: [] });
});

test("category filter: combines with period, direction, search, sort and pagination; no running balance", async () => {
  const { list, health, acc, add, scope } = await categorized();
  expect((await list(`categoryId=${health.id}&from=2026-03-10`)).body.total).toBe(2);
  expect((await list(`categoryId=${health.id}&direction=in`)).body.total).toBe(0);
  expect((await list(`categoryId=${health.id}&q=medecin`)).body.total).toBe(2);
  expect((await list(`categoryId=${health.id}&sort=amount&dir=asc&pageSize=4`)).body.operations[0].amount).toBe(-5000);
  const p2 = (await list(`categoryId=${health.id}&pageSize=4&page=2`)).body;
  expect(p2).toMatchObject({ total: 6, page: 2 });
  expect(p2.operations).toHaveLength(2);
  // Search only reads descriptions, never category names.
  expect((await list(`q=sante`)).body.total).toBe(0);
  expect((await list(`categoryId=${health.id}&q=sante`)).body.total).toBe(0);
  const filtered = (await list(`accountId=${acc.id}&categoryId=${health.id}`)).body;
  expect(filtered.hasRunningBalance).toBe(false);
  expect(filtered.operations.every((o: any) => o.runningBalance === null)).toBe(true);
  expect((await list(`accountId=${acc.id}&categoryId=none`)).body.hasRunningBalance).toBe(false);
  expect((await list(`accountId=${acc.id}`)).body.hasRunningBalance).toBe(true);
  expect(await scope.operations.count()).toBe(12);
  void add;
});

test("category filter: unknown or foreign category or subcategory gives an empty list", async () => {
  const { f, list } = await categorized();
  const theirs = createScope(f.app.database, f.b.workspaceId);
  const c = (await theirs.categories.insert({ name: "Santé", swatch: "red" })) as { id: string };
  const s = (await theirs.subcategories.insert({ categoryId: c.id, name: "Pharmacie" })) as { id: string };
  const empty = { status: 200, body: { total: 0, operations: [], dayTotals: {} } };
  expect(await list(`categoryId=${c.id}`)).toMatchObject(empty);
  expect(await list(`categoryId=AAAAAAAAAAAA`)).toMatchObject(empty);
  expect(await list(`subcategoryId=${s.id}`)).toMatchObject(empty);
  expect((await list(`categoryId=${c.id}`)).body).toEqual((await list(`categoryId=AAAAAAAAAAAA`)).body);
  expect((await list(`categoryId=`)).status).toBe(400);
  expect((await list(`subcategoryId=`)).status).toBe(400);
});
