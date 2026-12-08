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
  const transfer = async (sourceAccountId: string, targetAccountId: string, extra: Partial<{ amount: number; date: string; description: string | null; cleared: boolean }> = {}) => {
    const made = await scope.locked((_a, _o, _c, _s, _p, transfers) => transfers.insert({ sourceAccountId, targetAccountId, amount: 5000, date: "2026-03-01", description: "Épargne", cleared: false, ...extra }));
    if (!made) throw new Error("transfer refused");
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
  return { f, scope, account, add, transfer, list };
}


const ids = (body: any) => body.operations.map((o: { id: string }) => o.id);

/** Three accounts (A and B in EUR, C in USD), one transfer A -> B and some ordinary operations. */
async function withTransfer() {
  const ctx = await fresh();
  const a = await ctx.account("A courant");
  const b = await ctx.account("B épargne");
  const c = await ctx.account("C dollars");
  const t = await ctx.transfer(a.id, b.id, { date: "2026-03-05" });
  const op = await ctx.add(a.id, { description: "Loyer", date: "2026-03-04" });
  return { ...ctx, a, b, c, t, op };
}

test("transfers: both sides in the account filter (or no filter) give one row, the source side, flagged merged", async () => {
  const { list, a, b, t } = await withTransfer();
  for (const query of ["", `accountId=${a.id}&accountId=${b.id}`]) {
    const res = await list(query);
    expect(res.body.total).toBe(2);
    expect(res.body.operations).toHaveLength(2);
    const row = res.body.operations.find((o: any) => o.transfer);
    expect(row).toMatchObject({
      id: t.sourceOperationId,
      accountId: a.id,
      accountName: "A courant",
      amount: -5000,
      merged: true,
      transfer: { id: t.id, counterpartAccountId: b.id },
      counterpartAccountName: "B épargne",
      counterpartAccountColor: "blue",
    });
    expect(res.body.operations.filter((o: any) => o.id === t.targetOperationId)).toHaveLength(0);
  }
});

test("transfers: one side in the filter comes back alone, signed, not merged, with the other account's name", async () => {
  const { list, a, b, t } = await withTransfer();
  const source = (await list(`accountId=${a.id}`)).body.operations.find((o: any) => o.transfer);
  expect(source).toMatchObject({ id: t.sourceOperationId, amount: -5000, merged: false, counterpartAccountName: "B épargne" });
  const target = await list(`accountId=${b.id}`);
  expect(target.body.total).toBe(1);
  expect(target.body.operations[0]).toMatchObject({ id: t.targetOperationId, amount: 5000, merged: false, transfer: { id: t.id, counterpartAccountId: a.id }, counterpartAccountName: "A courant" });
});

test("transfers: an ordinary operation carries no counterpart and is not merged", async () => {
  const { list, op } = await withTransfer();
  const row = (await list("")).body.operations.find((o: any) => o.id === op.id);
  expect(row).toMatchObject({ merged: false, transfer: null, counterpartAccountName: null, counterpartAccountColor: null });
});

test("transfers: a selection with one account of the pair and a third one lists the side alone", async () => {
  const { list, a, c } = await withTransfer();
  const res = await list(`accountId=${a.id}&accountId=${c.id}`);
  expect(res.body.total).toBe(2);
  expect(res.body.operations.find((o: any) => o.transfer)).toMatchObject({ amount: -5000, merged: false });
});

test("transfers: a direction filter keeps the matching side alone, signed", async () => {
  const { list, t } = await withTransfer();
  const out = await list("direction=out");
  expect(ids(out.body)).toContain(t.sourceOperationId);
  expect(out.body.operations.find((o: any) => o.transfer)).toMatchObject({ merged: false, amount: -5000 });
  const into = await list("direction=in");
  expect(into.body.total).toBe(1);
  expect(into.body.operations[0]).toMatchObject({ id: t.targetOperationId, merged: false, amount: 5000 });
});

test("transfers: a pair is never cut by the pagination, the total and the day totals follow the merged rows", async () => {
  const { account, add, transfer, list } = await fresh();
  const a = await account("A");
  const b = await account("B");
  // 150 ordinary operations on A, 30 on B and 40 transfers A -> B, all on the same days so pairs sit across page breaks.
  for (let i = 0; i < 150; i++) await add(a.id, { description: `A ${i}`, amount: -100, date: `2026-03-${String((i % 20) + 1).padStart(2, "0")}` });
  for (let i = 0; i < 30; i++) await add(b.id, { description: `B ${i}`, amount: 50, date: `2026-03-${String((i % 20) + 1).padStart(2, "0")}` });
  const made = [];
  for (let i = 0; i < 40; i++) made.push(await transfer(a.id, b.id, { amount: 1000 + i, date: `2026-03-${String((i % 20) + 1).padStart(2, "0")}`, description: `T ${i}` }));
  const expected = 150 + 30 + 40;
  for (const query of ["", `accountId=${a.id}&accountId=${b.id}`]) {
    for (const sort of ["date", "amount", "description"]) {
      for (const dir of ["asc", "desc"]) {
        const seen: string[] = [];
        for (let page = 1; page <= 5; page++) {
          const res = await list(`${query}&sort=${sort}&dir=${dir}&page=${page}`);
          expect(res.body.total).toBe(expected);
          seen.push(...ids(res.body));
        }
        expect(seen).toHaveLength(expected);
        expect(new Set(seen).size).toBe(expected);
        // Only source sides stand for the transfers.
        for (const t of made) {
          expect(seen).toContain(t.sourceOperationId);
          expect(seen).not.toContain(t.targetOperationId);
        }
      }
    }
  }
  // One account: every side is listed alone, 190 on A and 70 on B.
  expect((await list(`accountId=${a.id}`)).body.total).toBe(190);
  expect((await list(`accountId=${b.id}`)).body.total).toBe(70);
});

test("transfers: a merged row is neutral in the sum of its day, a side alone is not", async () => {
  const { list, a, b } = await withTransfer();
  // Day of the transfer, every account: the two sides cancel (mixed accounts, no total shown); with one account the side counts.
  expect((await list("")).body.dayTotals["2026-03-05"]).toBeNull();
  expect((await list(`accountId=${a.id}`)).body.dayTotals["2026-03-05"]).toBe(-5000);
  expect((await list(`accountId=${b.id}`)).body.dayTotals["2026-03-05"]).toBe(5000);
  expect((await list(`accountId=${a.id}&accountId=${b.id}`)).body.dayTotals["2026-03-05"]).toBeNull();
});

test("transfers: the type filter keeps only transfers, or none of them", async () => {
  const { list, t, op, b } = await withTransfer();
  expect((await list(`type=transfer&accountId=${b.id}`)).body.total).toBe(1);
  const only = await list("type=transfer");
  expect(only.body.total).toBe(1);
  expect(ids(only.body)).toEqual([t.sourceOperationId]);
  expect(only.body.operations[0].merged).toBe(true);
  const plain = await list("type=operation");
  expect(plain.body.total).toBe(1);
  expect(ids(plain.body)).toEqual([op.id]);
  // Combined with an account: the side alone.
  expect((await list("type=other")).status).toBe(400);
});

test("transfers: the type filter with a direction or two accounts", async () => {
  const { list, a, b, t } = await withTransfer();
  expect(ids((await list("type=transfer&direction=in")).body)).toEqual([t.targetOperationId]);
  expect(ids((await list("type=transfer&direction=out")).body)).toEqual([t.sourceOperationId]);
  expect((await list(`type=transfer&accountId=${a.id}&accountId=${b.id}`)).body.total).toBe(1);
});

test("transfers: no category filter lists a transfer, none included", async () => {
  const { list, scope, t, op } = await withTransfer();
  const cat = (await scope.categories.insert({ name: "Logement", swatch: "red" })) as { id: string };
  const sub = (await scope.subcategories.insert({ categoryId: cat.id, name: "Loyer" })) as { id: string };
  await scope.operations.update(op.id, { categoryId: cat.id, subcategoryId: sub.id });
  expect(ids((await list("categoryId=none")).body)).toEqual([]);
  expect(ids((await list(`categoryId=${cat.id}`)).body)).toEqual([op.id]);
  expect(ids((await list(`categoryId=${cat.id}&subcategoryId=${sub.id}`)).body)).toEqual([op.id]);
  expect(ids((await list(`categoryId=${cat.id}&subcategoryId=none`)).body)).toEqual([]);
  expect((await list("categoryId=none")).body.total).toBe(0);
  // The uncategorized count of the filter does not include the transfer.
  expect((await scope.operations.categoryCounts()).uncategorized).toBe(0);
});

test("transfers: the search finds a transfer by its description, once", async () => {
  const { list, t } = await withTransfer();
  const res = await list("q=pargne");
  expect(res.body.total).toBe(1);
  expect(ids(res.body)).toEqual([t.sourceOperationId]);
  expect((await list("q=pargne&direction=in")).body.total).toBe(1);
});

test("transfers: currency, cleared and period filters apply to the pair", async () => {
  const { list, scope, a, b, t } = await withTransfer();
  expect((await list("currency=EUR&type=transfer")).body.total).toBe(1);
  expect((await list("currency=USD&type=transfer")).body.total).toBe(0);
  expect((await list("cleared=yes&type=transfer")).body.total).toBe(0);
  expect((await list("from=2026-03-06&type=transfer")).body.total).toBe(0);
  expect((await list("from=2026-03-05&to=2026-03-05&type=transfer")).body.total).toBe(1);
  await scope.locked((_a, _o, _c, _s, _p, transfers) => transfers.update(t.id, { sourceAccountId: a.id, targetAccountId: b.id, amount: 5000, date: "2026-03-05", description: "Épargne", cleared: true }));
  const cleared = await list("cleared=yes&type=transfer");
  expect(cleared.body.total).toBe(1);
  expect(cleared.body.operations[0]).toMatchObject({ cleared: true, merged: true });
});

test("transfers: the running balance of an account page still counts the side", async () => {
  const { list, a } = await withTransfer();
  const res = await list(`accountId=${a.id}`);
  expect(res.body.hasRunningBalance).toBe(true);
  const side = res.body.operations.find((o: any) => o.transfer);
  expect(side.runningBalance).toBe(-5100);
});

test("transfers: a foreign workspace gets 404 for the account and sees none of the sides", async () => {
  const { f, list, a } = await withTransfer();
  expect((await list(`type=transfer&accountId=${a.id}`, f.b, f.b.workspaceId)).status).toBe(404);
  const theirs = await list("type=transfer", f.b, f.b.workspaceId);
  expect(theirs.body.total).toBe(0);
});

test("transfers: merge=no lists both sides as rows of their own, anything else than `no` is refused", async () => {
  const { list, t } = await withTransfer();
  const res = await list("merge=no");
  expect(res.body.total).toBe(3);
  expect(ids(res.body)).toEqual(expect.arrayContaining([t.sourceOperationId, t.targetOperationId]));
  expect(res.body.operations.every((o: any) => o.merged === false)).toBe(true);
  expect((await list("merge=yes")).status).toBe(400);
});
