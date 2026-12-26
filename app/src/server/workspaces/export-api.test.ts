import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import * as schema from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated } from "./isolation";
import { removeOperation } from "./schedule-edits";
import { createSchedule } from "./schedules";
import { createScope, type OperationInput } from "./scoped";

const BASE_URL = "http://tf.test";
const TODAY = "2026-03-10";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
const servers: ReturnType<typeof Bun.serve>[] = [];
afterAll(async () => {
  for (const server of servers) server.stop(true);
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function fresh(exports?: { stallMs?: number; max?: number }) {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const setupToken = generateSetupToken();
  const app = createApp({
    version: "v9.9.9-test",
    webRoot,
    database,
    baseUrl: BASE_URL,
    secret: "test-secret-test-secret-test-secret-0123",
    setupToken,
    access: { allowSignup: true },
    today: () => TODAY,
    exports,
  });
  const request = (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const f = await createIsolationFixture({ request, database, baseUrl: BASE_URL, setupToken });
  const scope = createScope(database, f.a.workspaceId);
  const account = async (name = "Courant", currency = "EUR", s = scope) => {
    const made = await s.accounts.insert({ name, color: "blue", currency, openingBalance: 0 });
    if (made === "name_taken") throw new Error("name taken");
    return made;
  };
  const add = async (accountId: string, extra: Partial<OperationInput> = {}, s = scope) => {
    const made = await s.operations.insert({ accountId, amount: -100, date: "2026-03-01", description: "Op", ...extra });
    if (!made) throw new Error("insert refused");
    return made;
  };
  const transfer = async (sourceAccountId: string, targetAccountId: string, description: string | null = "Epargne", date = "2026-03-05") => {
    const made = await scope.locked(({ transfers }) => transfers.insert({ sourceAccountId, targetAccountId, amount: 5000, date, description, cleared: false }));
    if (!made) throw new Error("transfer refused");
    return made;
  };
  const get = (path: string, init?: RequestInit) => f.as(f.a, `/api/workspaces/${f.a.workspaceId}${path}`, init);
  const csv = async (query = "locale=en") => {
    const res = await get(`/operations/export?${query}`);
    expect(res.status).toBe(200);
    return new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());
  };
  /** The data lines of an export whose cells have no separator, quote nor line break. */
  const lines = async (query = "locale=en") => (await csv(query)).split("\r\n").slice(1, -1).map((l) => l.split(","));
  const json = async () => {
    const res = await get("/export");
    expect(res.status).toBe(200);
    return (await res.json()) as any;
  };
  /** Many operations in one statement: more than one batch of the export. */
  const bulk = (accountId: string, n: number, padding = 0) =>
    database.db.execute(sql`
      insert into operation (id, workspace_id, account_id, amount, date, description)
      select ${accountId} || '_' || g, ${f.a.workspaceId}, ${accountId}, -g, date '2026-01-01' + (g % 50), 'Bulk ' || g || repeat('.', ${padding}::int) from generate_series(1, ${n}::int) as g`);
  /** Transactions of the application still open, whether waiting or fetching: an autovacuum has one too. */
  const transactions = async () => {
    const rows = await database.db.execute(sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and backend_type = 'client backend' and xact_start is not null and pid <> pg_backend_pid()`);
    return (rows[0] as { n: number }).n;
  };
  const settled = async () => {
    for (let i = 0; i < 100 && (await transactions()) > 0; i++) await Bun.sleep(20);
    return transactions();
  };
  return { f, app, database, scope, account, add, transfer, get, csv, lines, json, bulk, transactions, settled };
}

// The isolation checks never read the bodies they get: those exports are given up at once.
const ctx = await fresh({ stallMs: 100 });

test("both routes: session required, the same 404 for a workspace of someone else or none", async () => {
  for (const method of ["GET", "HEAD"]) {
    await expectIsolated((id) => `/api/workspaces/${id}/operations/export?locale=en`, method);
    await expectIsolated((id) => `/api/workspaces/${id}/export`, method);
  }
});

async function expectIsolated(path: (id: string) => string, method: string) {
  const { f } = ctx;
  if (method === "GET") return expectWorkspaceIsolated(f, path);
  // HEAD has no body to compare.
  expect((await f.as(f.a, path(f.a.workspaceId), { method })).status).toBe(200);
  for (const who of [f.b, f.admin]) expect((await f.as(who, path(f.a.workspaceId), { method })).status).toBe(404);
  expect((await f.as(undefined, path(f.a.workspaceId), { method })).status).toBe(401);
}

test("refused requests: locale, today, filters, an account of another workspace; HEAD answers the same", async () => {
  const { get, f, database, account } = ctx;
  const foreign = await account("Foreign", "EUR", createScope(database, f.b.workspaceId));
  const refused: [string, number, string][] = [
    ["/operations/export", 400, "invalid_query"],
    ["/operations/export?locale=de", 400, "invalid_query"],
    ["/operations/export?locale=en&today=2026-02-30", 400, "invalid_query"],
    ["/operations/export?locale=en&sort=nope", 400, "invalid_query"],
    [`/operations/export?locale=en&accountId=${foreign.id}`, 404, "account_not_found"],
    ["/export?today=yesterday", 400, "invalid_query"],
  ];
  for (const [path, status, error] of refused) {
    const res = await get(path);
    expect([path, res.status, await res.json()]).toEqual([path, status, { error }]);
    expect(res.headers.get("content-disposition"), path).toBeNull();
    expect((await get(path, { method: "HEAD" })).status, path).toBe(status);
  }
});

test("HEAD: the headers of the download, nothing read nor left open", async () => {
  const { get, transactions, settled } = ctx;
  // The isolation checks above left exports unread: wait until they are given up, so that only this test's count.
  expect(await settled()).toBe(0);
  for (const [path, type] of [
    ["/operations/export?locale=fr&today=2026-05-06", "text/csv; charset=utf-8"],
    ["/export?today=2026-05-06", "application/json; charset=utf-8"],
  ]) {
    // More requests than there are places: none is taken.
    for (let i = 0; i < 5; i++) {
      const head = await get(path, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.body).toBeNull();
    }
    const head = await get(path, { method: "HEAD" });
    const full = await get(path);
    for (const name of ["content-type", "content-disposition", "cache-control", "x-content-type-options"]) {
      expect([name, head.headers.get(name)]).toEqual([name, full.headers.get(name)]);
    }
    expect(head.headers.get("content-type")).toBe(type);
    expect(head.headers.get("cache-control")).toBe("no-store");
    await full.arrayBuffer();
  }
  expect(await transactions()).toBe(0);
});

test("a download lifts the idle timeout of the server for its request: a phone asks before it reads", async () => {
  const { f, app } = ctx;
  const calls: [string, number][] = [];
  const env = { requestIP: () => null, timeout: (req: Request, seconds: number) => calls.push([new URL(req.url).pathname, seconds]) };
  const path = `/api/workspaces/${f.a.workspaceId}/export`;
  await (await app.request(path, { headers: { cookie: f.a.cookie } }, env)).arrayBuffer();
  await app.request(path, { method: "HEAD", headers: { cookie: f.a.cookie } }, env);
  expect(calls).toEqual([[path, 0]]);
});

test("file name: the workspace and the day of the browser, else of the server", async () => {
  const { f, database } = await fresh();
  await database.db.execute(sql`update workspace set name = ${'Été / "Maison" 🎉'} where id = ${f.a.workspaceId}`);
  const disposition = async (path: string) => (await f.as(f.a, `/api/workspaces/${f.a.workspaceId}${path}`, { method: "HEAD" })).headers.get("content-disposition");
  expect(await disposition("/operations/export?locale=fr&today=2026-05-06")).toBe(
    "attachment; filename=\"Ete  Maison _-transactions-2026-05-06.csv\"; filename*=UTF-8''%C3%89t%C3%A9%20%20Maison%20%F0%9F%8E%89-transactions-2026-05-06.csv",
  );
  expect(await disposition("/export")).toBe(`attachment; filename="Ete  Maison _-${TODAY}.json"; filename*=UTF-8''%C3%89t%C3%A9%20%20Maison%20%F0%9F%8E%89-${TODAY}.json`);
});

test("CSV: BOM, CRLF, quoting, headers and values in French and in English, JPY", async () => {
  const { account, add, transfer, csv, scope } = await fresh();
  const euro = await account("Courant");
  const yen = await account("Yen; \"cash\"", "JPY");
  const savings = await account("Livret");
  const category = await scope.categories.insert({ name: "Food, drinks", swatch: "blue" });
  if (category === "name_taken") throw new Error("name");
  const subcategory = await scope.subcategories.insert({ categoryId: category.id, name: "Bar\nand café" });
  if (!subcategory || subcategory === "name_taken") throw new Error("name");
  const payee = await scope.payees.insert({ name: "Chez Léon" });
  if (payee === "name_taken") throw new Error("name");
  await add(euro.id, { amount: -123456, date: "2026-03-03", description: "Dîner", payeeId: payee.id, categoryId: category.id, subcategoryId: subcategory.id, cleared: true });
  await add(yen.id, { amount: -1500, date: "2026-03-02", description: null, payeeId: payee.id, estimated: true });
  const t = await transfer(euro.id, savings.id, null, "2026-03-01");
  expect(await csv("locale=fr")).toBe(
    "﻿Date;Compte;Devise;Montant;Bénéficiaire;Libellé;Catégorie;Sous-catégorie;Pointée;Estimée;Virement\r\n" +
      '2026-03-03;Courant;EUR;-1234,56;Chez Léon;Dîner;Food, drinks;"Bar\nand café";oui;non;\r\n' +
      '2026-03-02;"Yen; ""cash""";JPY;-1500;Chez Léon;;;;non;oui;\r\n' +
      // The two sides, the later created first, as the order of the page.
      `2026-03-01;Livret;EUR;50,00;;;;;non;non;${t.id}\r\n` +
      `2026-03-01;Courant;EUR;-50,00;;;;;non;non;${t.id}\r\n`,
  );
  expect(await csv("locale=en")).toBe(
    "﻿Date,Account,Currency,Amount,Payee,Description,Category,Subcategory,Cleared,Estimated,Transfer\r\n" +
      '2026-03-03,Courant,EUR,-1234.56,Chez Léon,Dîner,"Food, drinks","Bar\nand café",yes,no,\r\n' +
      '2026-03-02,"Yen; ""cash""",JPY,-1500,Chez Léon,,,,no,yes,\r\n' +
      `2026-03-01,Livret,EUR,50.00,,,,,no,no,${t.id}\r\n` +
      `2026-03-01,Courant,EUR,-50.00,,,,,no,no,${t.id}\r\n`,
  );
});

test("CSV: a text that starts like a formula is made literal in every text column, never an amount", async () => {
  const { account, add, lines, scope } = await fresh();
  const a = await account("=account");
  const category = await scope.categories.insert({ name: "+category", swatch: "blue" });
  if (category === "name_taken") throw new Error("name");
  const subcategory = await scope.subcategories.insert({ categoryId: category.id, name: "-sub" });
  if (!subcategory || subcategory === "name_taken") throw new Error("name");
  const payee = await scope.payees.insert({ name: "@payee" });
  if (payee === "name_taken") throw new Error("name");
  await add(a.id, { amount: -100, description: "=1+1", payeeId: payee.id, categoryId: category.id, subcategoryId: subcategory.id });
  expect(await lines()).toEqual([["2026-03-01", "'=account", "EUR", "-1.00", "'@payee", "'=1+1", "'+category", "'-sub", "no", "no", ""]]);
});

test("CSV: every filter and sort of the list, over more than one page", async () => {
  const { account, add, transfer, lines, get, scope } = await fresh();
  const a = await account("A");
  const b = await account("B");
  const usd = await account("C", "USD");
  const category = await scope.categories.insert({ name: "Food", swatch: "blue" });
  if (category === "name_taken") throw new Error("name");
  const subcategory = await scope.subcategories.insert({ categoryId: category.id, name: "Bar" });
  if (!subcategory || subcategory === "name_taken") throw new Error("name");
  const payee = await scope.payees.insert({ name: "Leon" });
  if (payee === "name_taken") throw new Error("name");
  for (let i = 0; i < 60; i++) {
    await add([a, b, usd][i % 3].id, {
      amount: (i % 4 === 0 ? 1 : -1) * (100 + ((i * 37) % 61)),
      date: `2026-03-${String(1 + (i % 20)).padStart(2, "0")}`,
      description: `${i % 7 === 0 ? "Café" : "Item"} ${String((i * 17) % 60).padStart(2, "0")}`,
      cleared: i % 2 === 0,
      estimated: i % 5 === 1,
      payeeId: i % 6 === 0 ? payee.id : null,
      categoryId: i % 3 === 0 ? category.id : null,
      subcategoryId: i % 9 === 0 ? subcategory.id : null,
    });
  }
  await transfer(a.id, b.id, "Moved", "2026-03-11");
  const filters = [
    "",
    `accountId=${a.id}`,
    `accountId=${a.id}&accountId=${usd.id}`,
    "currency=USD",
    "currency=CHF",
    "from=2026-03-05&to=2026-03-12",
    "cleared=yes",
    "cleared=no",
    "estimated=true",
    "direction=in",
    "direction=out",
    "type=transfer",
    "type=operation",
    "q=cafe",
    "q=leon",
    `payeeId=${payee.id}`,
    "payeeId=none",
    "payeeId=unknown",
    `categoryId=${category.id}`,
    "categoryId=none",
    `subcategoryId=${subcategory.id}`,
    `categoryId=${category.id}&subcategoryId=none`,
    "sort=amount&dir=asc",
    "sort=description&dir=asc",
    "sort=description",
    `to=${TODAY}&sort=amount&page=2&pageSize=5&balance=no`,
  ];
  for (const filter of filters) {
    const listed: string[] = [];
    const params = new URLSearchParams(filter);
    params.delete("pageSize");
    for (let page = 1; ; page++) {
      params.set("page", String(page));
      params.delete("balance");
      const body = (await (await get(`/operations?${params}`)).json()) as { operations: { description: string }[] };
      if (body.operations.length === 0) break;
      listed.push(...body.operations.map((o) => o.description));
    }
    const exported = (await lines(`locale=en&${filter}`)).map((l) => l[5]);
    // The two sides of a transfer are one row in the list.
    expect([filter, exported.filter((d, i) => d !== "Moved" || exported.indexOf(d) === i)]).toEqual([filter, listed]);
  }
  expect((await lines()).length).toBe(62);
});

test("CSV: one side of a transfer only when the other account is filtered out; no Budget remainder", async () => {
  const { account, transfer, lines, scope, get } = await fresh();
  const a = await account("A");
  const b = await account("B");
  const t = await transfer(a.id, b.id);
  expect((await lines()).map((l) => [l[1], l[10]])).toEqual([["B", t.id], ["A", t.id]]);
  expect((await lines(`locale=en&accountId=${a.id}`)).map((l) => [l[1], l[3], l[10]])).toEqual([["A", "-50.00", t.id]]);
  const category = await scope.categories.insert({ name: "Food", swatch: "blue" });
  if (category === "name_taken") throw new Error("name");
  await scope.budgets.insert({ categoryId: category.id, subcategoryId: null, currency: "EUR", period: "month", startMonth: "2026-03", first: { amount: 30000, active: true, projected: true, accountId: a.id } });
  const listed = (await (await get(`/operations?today=${TODAY}&to=2026-03-31`)).json()) as { budgetLines: unknown[] };
  expect(listed.budgetLines.length).toBe(1);
  expect(await lines("locale=en&to=2026-03-31")).toHaveLength(2);
});

/** A workspace with a row in every table the file holds. */
async function populated() {
  const ctx = await fresh();
  const { account, add, transfer, scope, get } = ctx;
  const a = await account("A");
  const b = await account("B");
  const category = await scope.categories.insert({ name: "Food", swatch: "blue" });
  if (category === "name_taken") throw new Error("name");
  const subcategory = await scope.subcategories.insert({ categoryId: category.id, name: "Bar" });
  if (!subcategory || subcategory === "name_taken") throw new Error("name");
  const payee = await scope.payees.insert({ name: "Leon", defaultCategoryId: category.id, defaultSubcategoryId: subcategory.id });
  if (payee === "name_taken") throw new Error("name");
  const op = await add(a.id, { description: "Café", payeeId: payee.id, categoryId: category.id });
  const t = await transfer(a.id, b.id);
  const made = await createSchedule(scope, { accountId: a.id, amount: -990, startDate: "2026-04-01", description: "Rent", frequency: "month", endDate: "2026-06-01" }, TODAY);
  if (!made.ok) throw new Error(made.error);
  const occurrence = (await (await get("/operations?from=2026-05-01&to=2026-05-01")).json()) as { operations: { id: string }[] };
  expect((await removeOperation(scope, occurrence.operations[0].id, {})).ok).toBe(true);
  const budget = await scope.budgets.insert({ categoryId: category.id, subcategoryId: null, currency: "EUR", period: "month", startMonth: "2026-03", first: { amount: 30000, active: true, projected: false, accountId: null } });
  if (budget === "exists") throw new Error("budget");
  await scope.budgets.upsertRevision(budget.id, "2026-05", { amount: 40000, active: false, projected: true, accountId: b.id });
  return { ...ctx, a, b, category, subcategory, payee, op, t, made, budget };
}

test("JSON: the whole workspace, with the identifiers and nothing about a user", async () => {
  const { f, database, add, account, json, a, b, category, subcategory, payee, op, t, made, budget } = await populated();
  // The data of another user, which must not show.
  const other = createScope(database, f.b.workspaceId);
  await add((await account("Secret of B", "EUR", other)).id, { description: "Private B" }, other);
  await database.db.execute(sql`update financial_account set created_at = timestamp '2026-01-02 03:04:05.123456' where id = ${a.id}`);

  const out = await json();
  expect(Object.keys(out)).toEqual(["format", "formatVersion", "exportedAt", "appVersion", "workspace", "accounts", "categories", "subcategories", "payees", "transfers", "schedules", "operations", "budgets"]);
  expect(out).toMatchObject({ format: "troisfrancs-workspace", formatVersion: 1, appVersion: "v9.9.9-test" });
  expect(new Date(out.exportedAt).toISOString()).toBe(out.exportedAt);
  const stamp = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  expect(out.workspace).toEqual({ id: f.a.workspaceId, name: expect.any(String), color: expect.any(String), createdAt: stamp, updatedAt: stamp });
  expect(out.accounts[0]).toEqual({ id: a.id, name: "A", color: "blue", currency: "EUR", openingBalance: 0, createdAt: "2026-01-02T03:04:05.123456Z", updatedAt: stamp });
  expect(out.categories.find((c: any) => c.id === category.id)).toMatchObject({ name: "Food", swatch: "blue" });
  expect(out.subcategories.find((s: any) => s.id === subcategory.id)).toMatchObject({ categoryId: category.id, name: "Bar" });
  expect(out.payees).toEqual([{ id: payee.id, name: "Leon", defaultCategoryId: category.id, defaultSubcategoryId: subcategory.id, defaultCategoryOffer: true, createdAt: stamp, updatedAt: stamp }]);
  expect(out.transfers).toEqual([{ id: t.id }]);
  expect(out.schedules).toEqual([
    {
      id: made.value.schedule.id, accountId: a.id, targetAccountId: null, amount: -990, description: "Rent", payeeId: null, categoryId: null, subcategoryId: null,
      estimated: false, startDate: "2026-04-01", anchorDay: 1, frequency: "month", interval: 1, endDate: "2026-06-01", createdAt: stamp, updatedAt: stamp,
      skippedSlots: ["2026-05-01"],
    },
  ]);
  expect(out.operations.find((o: any) => o.id === op.id)).toEqual({
    id: op.id, accountId: a.id, amount: -100, date: "2026-03-01", description: "Café", cleared: false, estimated: false, transferId: null,
    categoryId: category.id, subcategoryId: null, payeeId: payee.id, scheduleId: null, slot: null, exception: false, createdAt: stamp, updatedAt: stamp,
  });
  expect(out.operations).toHaveLength(5);
  expect(out.operations.filter((o: any) => o.transferId === t.id).map((o: any) => o.amount).sort()).toEqual([-5000, 5000]);
  expect(out.budgets).toEqual([
    {
      id: budget.id, categoryId: category.id, subcategoryId: null, currency: "EUR", period: "month", startMonth: "2026-03", createdAt: stamp, updatedAt: stamp,
      revisions: [
        { budgetId: budget.id, month: "2026-03", amount: 30000, active: true, projected: false, accountId: null, createdAt: stamp, updatedAt: stamp },
        { budgetId: budget.id, month: "2026-05", amount: 40000, active: false, projected: true, accountId: b.id, createdAt: stamp, updatedAt: stamp },
      ],
    },
  ]);
  const text = JSON.stringify(out);
  for (const absent of ["Secret of B", "Private B", f.b.workspaceId, f.a.userId, f.b.userId, "@isolation.test", "workspaceId", "descriptionSearch", "correct horse", f.a.cookie.split("=")[1]]) {
    expect(text.includes(absent), absent).toBe(false);
  }
  const { rows } = { rows: await database.db.execute(sql`select token from session`) };
  for (const { token } of rows as unknown as { token: string }[]) expect(text.includes(token)).toBe(false);
});

/** Where the rows of each table are in the file, and the columns left out: the workspace and the parent repeat, the rest is computed. */
const IN_THE_FILE: Record<string, { at: string; without?: string[] }> = {
  workspace: { at: "workspace" },
  financial_account: { at: "accounts", without: ["workspaceId"] },
  category: { at: "categories", without: ["workspaceId"] },
  subcategory: { at: "subcategories", without: ["workspaceId"] },
  payee: { at: "payees", without: ["workspaceId"] },
  transfer: { at: "transfers", without: ["workspaceId"] },
  schedule: { at: "schedules", without: ["workspaceId"] },
  // A list of slots: the only column left is the slot itself.
  schedule_skipped_slot: { at: "schedules.skippedSlots", without: ["scheduleId"] },
  operation: { at: "operations", without: ["workspaceId", "descriptionSearch"] },
  budget: { at: "budgets", without: ["workspaceId"] },
  budget_revision: { at: "budgets.revisions" },
};
/** Who has access: nothing about a user is in the file. */
const NOT_IN_THE_FILE = ["workspace_member"];

test("guard: every column of every table of a workspace is in a real file, or set aside by name", async () => {
  const tables = Object.values(schema).filter((t) => is(t, PgTable)) as PgTable[];
  const scoped = new Set<PgTable>([schema.workspace, ...tables.filter((t) => "workspaceId" in getTableColumns(t))]);
  for (let size = 0; size !== scoped.size; ) {
    size = scoped.size;
    for (const t of tables) {
      // A reference to `workspace` alone (the last used one of a user) does not make a table part of it.
      const parents = getTableConfig(t).foreignKeys.map((k) => k.reference().foreignTable as PgTable);
      if (parents.some((p) => p !== schema.workspace && scoped.has(p))) scoped.add(t);
    }
  }
  expect([...scoped].map(getTableName).sort()).toEqual([...Object.keys(IN_THE_FILE), ...NOT_IN_THE_FILE].sort());

  const { json } = await populated();
  const file = await json();
  for (const table of scoped) {
    const name = getTableName(table);
    if (NOT_IN_THE_FILE.includes(name)) continue;
    const { at, without = [] } = IN_THE_FILE[name];
    const rows = at.split(".").reduce((found: any[], key) => found.flatMap((row) => row[key]), [file]);
    expect([name, rows.length > 0]).toEqual([name, true]);
    const nestedHere = Object.values(IN_THE_FILE).flatMap((child) => (child.at.startsWith(`${at}.`) ? [child.at.slice(at.length + 1)] : []));
    const written = typeof rows[0] === "string" ? ["slot"] : Object.keys(rows[0]).filter((key) => !nestedHere.includes(key));
    expect([name, [...written, ...without].sort()]).toEqual([name, Object.keys(getTableColumns(table)).sort()]);
  }
});

test("a workspace deleted before the snapshot: the usual 404, not an empty file", async () => {
  for (const path of ["/operations/export?locale=en", "/export"]) {
    const { database, get, f, account } = await fresh({ max: 1 });
    await account();
    const original = database.db.transaction.bind(database.db);
    // The deletion lands between the check of the request and the reading of the file.
    database.db.transaction = (async (run: Parameters<typeof original>[0], config: Parameters<typeof original>[1]) => {
      if (config?.isolationLevel === "repeatable read") await database.db.delete(schema.workspace).where(eq(schema.workspace.id, f.a.workspaceId));
      return original(run, config);
    }) as typeof original;
    const res = await get(path);
    expect([path, res.status, await res.json()]).toEqual([path, 404, { error: "workspace_not_found" }]);
    expect(res.headers.get("content-disposition"), path).toBeNull();
  }
});

/** Reads until the export has given at least `chunks` pieces. */
async function begin(res: Response, chunks = 1) {
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  let text = "";
  for (let i = 0; i < chunks; i++) text += new TextDecoder().decode((await reader.read()).value);
  return { reader, rest: async () => text + (await new Response(new ReadableStream({ pull: async (c) => { const r = await reader.read(); if (r.done) c.close(); else c.enqueue(r.value); } })).text()) };
}

test("a consistent snapshot: what is written while the file is read is not in it", async () => {
  const { account, bulk, add, get, database, f } = await fresh();
  const a = await account();
  await bulk(a.id, 2500);
  const csv = await begin(await get("/operations/export?locale=en"), 2);
  // Sorts last, after the batch already read.
  await add(a.id, { description: "Late", date: "2020-01-01" });
  const text = await csv.rest();
  expect(text.split("\r\n")).toHaveLength(2500 + 2);
  expect(text).not.toContain("Late");

  const json = await begin(await get("/export"));
  await database.db.execute(sql`insert into financial_account (id, workspace_id, name, color, currency, opening_balance) values ('late', ${f.a.workspaceId}, 'Later', 'blue', 'EUR', 0)`);
  const out = JSON.parse(await json.rest());
  expect(out.accounts.map((x: any) => x.id)).toEqual([a.id]);
  expect(out.operations).toHaveLength(2501);
});

test("a failure in the middle ends in an errored stream, never a file that looks complete", async () => {
  const { account, bulk, get, database, settled } = await fresh({ max: 1 });
  const a = await account();
  await bulk(a.id, 2500);
  const { reader } = await begin(await get("/operations/export?locale=en"), 2);
  await database.db.execute(sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and state like 'idle in transaction%'`);
  const readAll = async () => {
    while (!(await reader.read()).done);
  };
  await expect(readAll()).rejects.toThrow(/terminat|CONNECTION/i);
  expect(await settled()).toBe(0);
  expect((await get("/operations/export?locale=en", { method: "HEAD" })).status).toBe(200);
});

test("a limit of exports at once: 503 export_busy, and a client that leaves frees its place and connection", async () => {
  const { account, bulk, get, transactions, settled } = await fresh({ max: 2 });
  const a = await account();
  await bulk(a.id, 2500);
  const first = await begin(await get("/operations/export?locale=en"), 2);
  const second = await begin(await get("/export"));
  expect(await transactions()).toBe(2);
  for (const path of ["/operations/export?locale=en", "/export"]) {
    const res = await get(path);
    expect([res.status, await res.json()]).toEqual([503, { error: "export_busy" }]);
    expect((await get(path, { method: "HEAD" })).status).toBe(503);
  }
  await first.reader.cancel();
  await second.reader.cancel();
  expect(await settled()).toBe(0);
  // Both places are back, after a cancel, after a refused account and after a complete download.
  for (let i = 0; i < 3; i++) expect((await get("/operations/export?locale=en&accountId=nope")).status).toBe(404);
  for (let i = 0; i < 3; i++) await (await get("/operations/export?locale=en")).text();
  expect((await get("/export", { method: "HEAD" })).status).toBe(200);
});

test("a client that reads nothing for too long is given up", async () => {
  const { account, bulk, get, settled } = await fresh({ stallMs: 200, max: 1 });
  const a = await account();
  await bulk(a.id, 2500);
  const { reader } = await begin(await get("/operations/export?locale=en"), 1);
  await Bun.sleep(600);
  expect(await settled()).toBe(0);
  await expect(reader.read()).rejects.toThrow("export_stalled");
  expect((await get("/export", { method: "HEAD" })).status).toBe(200);
});

/** The app behind a real server, and a client on a bare socket that stops reading when told to. */
async function served(options: { stallMs?: number; max?: number }) {
  const ctx = await fresh(options);
  const server = Bun.serve({ port: 0, fetch: (req, s) => ctx.app.fetch(req, s) });
  servers.push(server);
  const open = (path: string) => {
    const state = { bytes: 0, tail: "", closed: false, paused: false };
    const socket = connect(server.port!, "127.0.0.1", () =>
      socket.write(`GET /api/workspaces/${ctx.f.a.workspaceId}${path} HTTP/1.1\r\nHost: tf.test\r\nCookie: ${ctx.f.a.cookie}\r\n\r\n`),
    );
    socket.on("data", (d) => {
      state.bytes += d.length;
      state.tail = (state.tail + d.toString("latin1")).slice(-5);
      if (state.paused) socket.pause();
    });
    socket.on("close", () => (state.closed = true));
    return { socket, state };
  };
  return { ...ctx, open };
}

const until = async (condition: () => boolean | Promise<boolean>) => {
  let met = await condition();
  for (let i = 0; i < 500 && !met; i++) {
    await Bun.sleep(20);
    met = await condition();
  }
  expect(met).toBe(true);
};

test("behind the server: the file arrives whole; a reader that stops holds the export, then leaves or stalls", async () => {
  const { open, account, bulk, transactions } = await served({ stallMs: 3000 });
  // Far more than the buffers of the two sockets hold: a long account name weighs on every line.
  const a = await account("A".repeat(1000));
  await bulk(a.id, 30_000);
  const whole = open("/operations/export?locale=en");
  await until(() => whole.state.tail === "0\r\n\r\n");
  whole.socket.destroy();

  // Reads one piece and stops: the export waits, far from its end.
  const gone = open("/operations/export?locale=en");
  gone.state.paused = true;
  await until(async () => gone.state.bytes > 0 && (await transactions()) === 1);
  gone.socket.destroy();
  await until(async () => (await transactions()) === 0);

  const stalled = open("/operations/export?locale=en");
  stalled.state.paused = true;
  await until(async () => (await transactions()) === 1);
  await Bun.sleep(1000);
  expect(await transactions()).toBe(1);
  await until(async () => (await transactions()) === 0);
  stalled.state.paused = false;
  stalled.socket.resume();
  await until(() => stalled.state.closed);
  // Cut short: the last chunk of the transfer encoding never came.
  expect(stalled.state.tail).not.toBe("0\r\n\r\n");
}, 90_000);
