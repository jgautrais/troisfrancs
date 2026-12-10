import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";

import { operation } from "../db/schema";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const json = { "content-type": "application/json" };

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
    const res = await f.as(who, path, { method, headers: body === undefined ? {} : json, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const w = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}`;
  const account = async (u: IsolationUser, name: string) => (await api(u, "POST", `${w(u)}/accounts`, { name, currency: "EUR", openingBalance: 0 })).body.id as string;
  const op = (u: IsolationUser, accountId: string, body: Record<string, unknown> = {}) =>
    api(u, "POST", `${w(u)}/operations`, { accountId, amount: -4250, date: "2026-12-01", description: "Électricité", ...body });
  const transfer = (u: IsolationUser, sourceAccountId: string, targetAccountId: string, body: Record<string, unknown> = {}) =>
    api(u, "POST", `${w(u)}/transfers`, { sourceAccountId, targetAccountId, amount: 5000, date: "2026-12-01", description: "Épargne", ...body });
  const flags = async (where: ReturnType<typeof eq>) => (await database.db.select({ e: operation.estimated, c: operation.cleared }).from(operation).where(where)).map((r) => [r.e, r.c]);
  return { f, api, w, account, op, transfer, flags, database };
}

test("an operation is created and changed with estimated; absent means false", async () => {
  const { f, api, w, account, op } = await fresh();
  const acc = await account(f.a, "Courant");
  expect((await op(f.a, acc)).body.estimated).toBe(false);
  const made = await op(f.a, acc, { estimated: true });
  expect(made.status).toBe(201);
  expect(made.body.estimated).toBe(true);
  const url = `${w(f.a)}/operations/${made.body.id}`;
  expect((await api(f.a, "PATCH", url, { amount: -4300 })).body).toMatchObject({ estimated: true, amount: -4300 });
  expect((await api(f.a, "PATCH", url, { estimated: false })).body.estimated).toBe(false);
  expect((await api(f.a, "PATCH", url, { estimated: true })).body.estimated).toBe(true);
  const rows = (await api(f.a, "GET", `${w(f.a)}/operations`)).body.operations;
  expect(rows.map((r: any) => r.estimated).sort()).toEqual([false, true]);
});

test("a non-boolean estimated is refused without any write", async () => {
  const { f, api, w, account, op, transfer, database } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  for (const estimated of ["yes", 1, null]) {
    const res = await op(f.a, a, { estimated });
    expect([estimated, res.status, res.body.error]).toEqual([estimated, 400, "invalid_estimated"]);
    const tr = await transfer(f.a, a, b, { estimated });
    expect([estimated, tr.status, tr.body.error]).toEqual([estimated, 400, "invalid_estimated"]);
  }
  expect(await database.db.select().from(operation)).toHaveLength(0);
  const made = await op(f.a, a);
  expect((await api(f.a, "PATCH", `${w(f.a)}/operations/${made.body.id}`, { estimated: "x" })).status).toBe(400);
  const tr = await transfer(f.a, a, b);
  expect((await api(f.a, "PATCH", `${w(f.a)}/transfers/${tr.body.id}`, { estimated: 0 })).body.error).toBe("invalid_estimated");
});

test("clearing an estimated operation confirms it; unclearing does not bring the flag back", async () => {
  const { f, api, w, account, op } = await fresh();
  const acc = await account(f.a, "Courant");
  const made = await op(f.a, acc, { estimated: true });
  const url = `${w(f.a)}/operations/${made.body.id}`;
  const cleared = await api(f.a, "PATCH", url, { cleared: true });
  expect(cleared.body).toMatchObject({ cleared: true, estimated: false });
  expect((await api(f.a, "PATCH", url, { cleared: false })).body).toMatchObject({ cleared: false, estimated: false });
  // The same write that corrects the amount and clears confirms it too, whatever the flag asked.
  const again = await api(f.a, "PATCH", url, { estimated: true });
  expect(again.body.estimated).toBe(true);
  expect((await api(f.a, "PATCH", url, { cleared: true, amount: -4400, estimated: true })).body).toMatchObject({ cleared: true, estimated: false, amount: -4400 });
  expect((await op(f.a, acc, { estimated: true, cleared: true })).body).toMatchObject({ cleared: true, estimated: false });
});

test("a transfer carries estimated on both sides, like cleared, and clearing confirms it", async () => {
  const { f, api, w, account, transfer, flags } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const made = await transfer(f.a, a, b, { estimated: true });
  expect(made.status).toBe(201);
  expect(made.body.estimated).toBe(true);
  expect(await flags(eq(operation.transferId, made.body.id))).toEqual([[true, false], [true, false]]);
  expect((await transfer(f.a, a, b)).body.estimated).toBe(false);
  const url = `${w(f.a)}/transfers/${made.body.id}`;
  expect((await api(f.a, "PATCH", url, { amount: 5100 })).body).toMatchObject({ estimated: true, amount: 5100 });
  expect((await api(f.a, "PATCH", url, { estimated: false })).body.estimated).toBe(false);
  expect(await flags(eq(operation.transferId, made.body.id))).toEqual([[false, false], [false, false]]);
  await api(f.a, "PATCH", url, { estimated: true });
  const cleared = await api(f.a, "PATCH", url, { cleared: true, amount: 5200 });
  expect(cleared.body).toMatchObject({ cleared: true, estimated: false, amount: 5200 });
  expect(await flags(eq(operation.transferId, made.body.id))).toEqual([[false, true], [false, true]]);
  expect((await api(f.a, "PATCH", url, { cleared: false })).body).toMatchObject({ cleared: false, estimated: false });
  expect((await transfer(f.a, a, b, { estimated: true, cleared: true })).body).toMatchObject({ cleared: true, estimated: false });
  // One side is not editable alone.
  const [side] = (await api(f.a, "GET", `${w(f.a)}/operations?type=transfer`)).body.operations;
  expect((await api(f.a, "PATCH", `${w(f.a)}/operations/${side.id}`, { estimated: true })).status).toBe(409);
});

test("the list filters on estimated, alone or with the other filters, on the workspace and on an account", async () => {
  const { f, api, w, account, op, transfer } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  await op(f.a, a, { description: "exact" });
  await op(f.a, a, { description: "est-out", estimated: true });
  await op(f.a, a, { description: "est-in", estimated: true, amount: 900, date: "2026-11-15" });
  await op(f.a, b, { description: "est-other", estimated: true });
  await transfer(f.a, a, b, { description: "est-transfer", estimated: true });
  await transfer(f.a, a, b, { description: "exact-transfer" });
  const names = async (query: string) => (await api(f.a, "GET", `${w(f.a)}/operations${query}`)).body.operations.map((r: any) => r.description).sort();
  expect(await names("?estimated=true")).toEqual(["est-in", "est-other", "est-out", "est-transfer"]);
  expect(await names("")).toHaveLength(6);
  expect(await names("?estimated=all")).toHaveLength(6);
  expect(await names(`?estimated=true&accountId=${b}`)).toEqual(["est-other", "est-transfer"]);
  expect(await names(`?estimated=true&accountId=${a}&direction=in`)).toEqual(["est-in"]);
  expect(await names("?estimated=true&type=operation&from=2026-12-01")).toEqual(["est-other", "est-out"]);
  expect(await names("?estimated=true&q=transfer")).toEqual(["est-transfer"]);
  const total = (await api(f.a, "GET", `${w(f.a)}/operations?estimated=true`)).body.total;
  expect(total).toBe(4);
  for (const bad of ["false", "yes", "1", ""]) expect([bad, (await api(f.a, "GET", `${w(f.a)}/operations?estimated=${bad}`)).status]).toEqual([bad, 400]);
  expect((await api(f.b, "GET", `${w(f.b)}/operations?estimated=true`)).body.operations).toEqual([]);
});

test("the projected balance says whether an estimated operation contributes to it", async () => {
  const { f, api, w, account, op, transfer } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const balances = async (until = "2026-12-31") => (await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-10&until=${until}`)).body;
  const byName = (body: any, name: string) => body.accounts.find((x: any) => x.name === name);
  // No estimated operation: false everywhere, and null without `until`.
  await op(f.a, a, { date: "2026-12-05" });
  let body = await balances();
  expect([byName(body, "Courant").projectedEstimated, byName(body, "Livret").projectedEstimated, body.totals[0].projectedEstimated]).toEqual([false, false, false]);
  expect(byName(await balances(), "Courant").balance).toBe(-4250);
  expect((await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-10`)).body.accounts[0].projectedEstimated).toBeNull();
  // Estimated beyond until: it does not contribute.
  const future = await op(f.a, a, { date: "2027-02-01", estimated: true });
  expect(byName(await balances(), "Courant").projectedEstimated).toBe(false);
  // Estimated within until (future, then past and still uncleared): it contributes, to its own account and to the total.
  body = await balances("2027-03-01");
  expect([byName(body, "Courant").projectedEstimated, byName(body, "Livret").projectedEstimated, body.totals[0].projectedEstimated]).toEqual([true, false, true]);
  await op(f.a, b, { date: "2026-12-01", estimated: true });
  body = await balances();
  expect([byName(body, "Courant").projectedEstimated, byName(body, "Livret").projectedEstimated, body.totals[0].projectedEstimated]).toEqual([false, true, true]);
  // Balance and cleared balance carry no such mark; confirming the operation removes it.
  expect(Object.keys(byName(body, "Livret")).filter((k) => /estimated/i.test(k))).toEqual(["projectedEstimated"]);
  await api(f.a, "PATCH", `${w(f.a)}/operations/${future.body.id}`, { cleared: true });
  expect(byName(await balances("2027-03-01"), "Courant").projectedEstimated).toBe(false);
  // A transfer estimated on both sides marks both accounts.
  await transfer(f.a, a, b, { date: "2026-12-20", estimated: true });
  body = await balances();
  expect([byName(body, "Courant").projectedEstimated, byName(body, "Livret").projectedEstimated]).toEqual([true, true]);
});

test("isolation: another workspace never sees or changes the estimated flag", async () => {
  const { f, api, w, account, op } = await fresh();
  const acc = await account(f.a, "Courant");
  const made = await op(f.a, acc, { estimated: true });
  const url = `/api/workspaces/${f.b.workspaceId}/operations/${made.body.id}`;
  expect((await api(f.b, "PATCH", url, { estimated: false })).status).toBe(404);
  expect((await api(f.a, "GET", `${w(f.a)}/operations?estimated=true`)).body.total).toBe(1);
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/operations?estimated=true`, { method: "GET" });
});

test("a Schedule's estimated default is copied to the Occurrences it creates; a cleared first one is confirmed", async () => {
  const { f, api, w, account, database } = await fresh();
  const acc = await account(f.a, "Courant");
  const make = (body: Record<string, unknown>) =>
    api(f.a, "POST", `${w(f.a)}/schedules`, { accountId: acc, amount: -7500, startDate: "2026-12-31", description: "Électricité", frequency: "month", ...body });
  const estimated = await make({ estimated: true });
  const exact = await make({ description: "Loyer" });
  const flagsOf = async (scheduleId: string) => [...new Set((await database.db.select({ e: operation.estimated }).from(operation).where(eq(operation.scheduleId, scheduleId))).map((r) => r.e))];
  expect(await flagsOf(estimated.body.schedule.id)).toEqual([true]);
  expect(await flagsOf(exact.body.schedule.id)).toEqual([false]);
  expect((await api(f.a, "GET", `${w(f.a)}/operations?estimated=true`)).body.total).toBe(estimated.body.occurrenceCount);
  const first = await api(f.a, "POST", `${w(f.a)}/operations`, {
    accountId: acc, amount: -100, date: "2026-12-05", description: "Eau", cleared: true, repeat: { frequency: "month", estimated: true },
  });
  expect(first.status).toBe(201);
  expect(first.body).toMatchObject({ cleared: true, estimated: false });
  const next = (await api(f.a, "GET", `${w(f.a)}/operations?estimated=true&q=Eau`)).body.operations;
  expect(next.length).toBeGreaterThan(5);
  expect(next.every((o: any) => !o.cleared)).toBe(true);
});
