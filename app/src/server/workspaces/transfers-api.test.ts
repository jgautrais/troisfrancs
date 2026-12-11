import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { operation, transfer } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { MAX_MINOR } from "../../shared/money";
import { createScope } from "./scoped";
import { createTransfer } from "./transfers";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";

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
  const account = async (u: IsolationUser, name: string, currency = "EUR", openingBalance = 0) =>
    (await api(u, "POST", `${w(u)}/accounts`, { name, currency, openingBalance })).body.id as string;
  const make = (u: IsolationUser, sourceAccountId: string, targetAccountId: string, body: Record<string, unknown> = {}) =>
    api(u, "POST", `${w(u)}/transfers`, { sourceAccountId, targetAccountId, amount: 5000, date: "2026-12-01", description: "Épargne", ...body });
  const sides = async (id: string) =>
    database.db.select().from(operation).where(eq(operation.transferId, id)).orderBy(operation.amount);
  /** The invariant of a transfer: the two sides agree on everything but the account and the sign. */
  const expectConsistent = async (id: string) => {
    const [source, target, ...rest] = await sides(id);
    expect(rest).toHaveLength(0);
    expect(source.amount).toBeLessThan(0);
    expect(target.amount).toBeGreaterThan(0);
    expect(-source.amount).toBe(target.amount);
    expect(source.date).toBe(target.date);
    expect(source.description).toBe(target.description);
    expect(source.cleared).toBe(target.cleared);
    expect(source.accountId).not.toBe(target.accountId);
    for (const side of [source, target]) expect([side.categoryId, side.payeeId]).toEqual([null, null]);
    return { source, target };
  };
  const count = async () => (await database.db.select().from(operation)).length;
  const transfers = async () => (await database.db.select().from(transfer)).length;
  const list = async (u: IsolationUser, query = "") => (await api(u, "GET", `${w(u)}/operations${query}`)).body;
  return { f, api, w, account, make, sides, expectConsistent, count, transfers, list, database };
}

test("creates both sides in one request: source negative, target positive, same date, description and cleared flag", async () => {
  const { f, account, make, expectConsistent, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const res = await make(f.a, a, b, { description: " Épargne ", cleared: true, amount: 12_345 });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({
    id: expect.stringMatching(/^[0-9A-Za-z]{12}$/),
    sourceAccountId: a,
    targetAccountId: b,
    amount: 12_345,
    date: "2026-12-01",
    description: "Épargne",
    cleared: true,
    estimated: false,
    sourceOperationId: expect.any(String),
    targetOperationId: expect.any(String),
    scheduleId: null,
    slot: null,
    exception: false,
  });
  const { source, target } = await expectConsistent(res.body.id);
  expect([source.accountId, source.amount, target.accountId, target.amount]).toEqual([a, -12_345, b, 12_345]);
  expect([source.id, target.id]).toEqual([res.body.sourceOperationId, res.body.targetOperationId]);
  expect([await count(), await transfers()]).toEqual([2, 1]);
});

test("the description and the cleared flag are optional; a future date is accepted", async () => {
  const { f, account, make, expectConsistent } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const res = await make(f.a, a, b, { description: undefined, date: "2099-01-31" });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ description: null, cleared: false, date: "2099-01-31" });
  const { source } = await expectConsistent(res.body.id);
  expect(source.description).toBeNull();
  expect((await make(f.a, a, b, { description: "   " })).body.description).toBeNull();
});

test("invalid values answer a clear 4xx and write nothing", async () => {
  const { f, api, w, account, make, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const usd = await account(f.a, "Dollars", "USD");
  const cases: [Record<string, unknown>, number, string][] = [
    [{ amount: 0 }, 400, "invalid_amount"],
    [{ amount: -5 }, 400, "invalid_amount"],
    [{ amount: 1.5 }, 400, "invalid_amount"],
    [{ amount: "5" }, 400, "invalid_amount"],
    [{ amount: MAX_MINOR + 1 }, 400, "invalid_amount"],
    [{ date: "2026-02-30" }, 400, "invalid_date"],
    [{ date: null }, 400, "invalid_date"],
    [{ description: "x".repeat(201) }, 400, "invalid_description"],
    [{ description: 5 }, 400, "invalid_description"],
    [{ cleared: "yes" }, 400, "invalid_cleared"],
    [{ sourceAccountId: "" }, 400, "invalid_source"],
    [{ targetAccountId: 5 }, 400, "invalid_target"],
    [{ targetAccountId: a }, 400, "same_account"],
    [{ targetAccountId: usd }, 409, "currency_mismatch"],
    [{ targetAccountId: "unknown" }, 404, "account_not_found"],
    [{ sourceAccountId: "unknown" }, 404, "account_not_found"],
  ];
  for (const [change, status, error] of cases) {
    const res = await make(f.a, a, b, change);
    expect([change, res.status, res.body.error]).toEqual([change, status, error]);
  }
  // A missing field is named too, in the order of the form.
  for (const [key, error] of [["sourceAccountId", "invalid_source"], ["targetAccountId", "invalid_target"], ["amount", "invalid_amount"], ["date", "invalid_date"]] as const) {
    const body: Record<string, unknown> = { sourceAccountId: a, targetAccountId: b, amount: 1, date: "2026-12-01" };
    delete body[key];
    const res = await api(f.a, "POST", `${w(f.a)}/transfers`, body);
    expect([key, res.status, res.body.error]).toEqual([key, 400, error]);
  }
  expect([await count(), await transfers()]).toEqual([0, 0]);
});

test("an account of another workspace is as unknown as a missing one: 404, nothing written", async () => {
  const { f, account, make, count, transfers } = await fresh();
  const mine = await account(f.a, "Courant");
  const mine2 = await account(f.a, "Livret");
  const theirs = await account(f.b, "Autre");
  const missing = await make(f.a, mine, "unknown");
  for (const res of [await make(f.a, mine, theirs), await make(f.a, theirs, mine2)]) {
    expect(res.status).toBe(404);
    expect(res.body).toEqual(missing.body);
  }
  expect([await count(), await transfers()]).toEqual([0, 0]);
});

test("a failure while writing the second side leaves no side and no transfer (rollback)", async () => {
  const { f, account, make, database, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  // The database refuses the second side: the first one and the transfer row must go with it.
  await database.db.execute(sql`alter table operation add constraint test_refuse_target check (amount <= 0)`);
  await expect(createTransfer(createScope(database, f.a.workspaceId), { sourceAccountId: a, targetAccountId: b, amount: 5, date: "2026-12-01" })).rejects.toThrow();
  await database.db.execute(sql`alter table operation drop constraint test_refuse_target`);
  expect([await count(), await transfers()]).toEqual([0, 0]);
  expect((await make(f.a, a, b)).status).toBe(201);
});

test("patch rewrites both sides together, whichever fields change", async () => {
  const { f, api, w, account, make, expectConsistent } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b)).body;
  const url = `${w(f.a)}/transfers/${created.id}`;
  const steps: Record<string, unknown>[] = [{ amount: 777 }, { date: "2027-02-03" }, { description: "Autre" }, { description: null }, { cleared: true }, { amount: 10, date: "2026-11-30", description: "Tout", cleared: false }];
  for (const change of steps) {
    const res = await api(f.a, "PATCH", url, change);
    expect([change, res.status]).toEqual([change, 200]);
    expect(res.body).toMatchObject({ id: created.id, ...change });
    await expectConsistent(created.id);
  }
});

test("patch can change the source or the target within a currency (and swap them), 409 towards another currency", async () => {
  const { f, api, w, account, make, expectConsistent } = await fresh();
  const [a, b, c] = [await account(f.a, "Courant"), await account(f.a, "Livret"), await account(f.a, "Carte")];
  const usd = await account(f.a, "Dollars", "USD");
  const created = (await make(f.a, a, b)).body;
  const url = `${w(f.a)}/transfers/${created.id}`;
  let res = await api(f.a, "PATCH", url, { sourceAccountId: c });
  expect([res.status, res.body.sourceAccountId, res.body.targetAccountId]).toEqual([200, c, b]);
  res = await api(f.a, "PATCH", url, { targetAccountId: a });
  expect([res.status, res.body.sourceAccountId, res.body.targetAccountId]).toEqual([200, c, a]);
  res = await api(f.a, "PATCH", url, { sourceAccountId: a, targetAccountId: c });
  expect([res.status, res.body.sourceAccountId, res.body.targetAccountId]).toEqual([200, a, c]);
  const { source, target } = await expectConsistent(created.id);
  expect([source.accountId, target.accountId]).toEqual([a, c]);
  expect([source.id, target.id]).toEqual([created.sourceOperationId, created.targetOperationId]);
  for (const change of [{ targetAccountId: usd }, { sourceAccountId: usd }]) {
    const refused = await api(f.a, "PATCH", url, change);
    expect([refused.status, refused.body.error]).toEqual([409, "currency_mismatch"]);
  }
  expect((await api(f.a, "PATCH", url, { targetAccountId: a })).body.error).toBe("same_account");
  expect((await api(f.a, "PATCH", url, { targetAccountId: "unknown" })).status).toBe(404);
  await expectConsistent(created.id);
});

test("patch refuses nothing to change, bad values and an unknown transfer", async () => {
  const { f, api, w, account, make, count } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b)).body;
  const url = `${w(f.a)}/transfers/${created.id}`;
  expect((await api(f.a, "PATCH", url, {})).body.error).toBe("nothing_to_change");
  for (const bad of [{ amount: 0 }, { date: "nope" }, { cleared: 1 }, { description: "x".repeat(201) }]) {
    expect([bad, (await api(f.a, "PATCH", url, bad)).status]).toEqual([bad, 400]);
  }
  const gone = await api(f.a, "PATCH", `${w(f.a)}/transfers/unknown`, { amount: 5 });
  expect([gone.status, gone.body.error]).toEqual([404, "transfer_not_found"]);
  expect(await count()).toBe(2);
});

test("delete removes both sides and the transfer row; a second delete is a 404", async () => {
  const { f, api, w, account, make, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const keep = (await make(f.a, a, b)).body;
  const created = (await make(f.a, a, b, { amount: 1 })).body;
  expect([await count(), await transfers()]).toEqual([4, 2]);
  expect((await api(f.a, "DELETE", `${w(f.a)}/transfers/${created.id}`)).status).toBe(200);
  expect([await count(), await transfers()]).toEqual([2, 1]);
  expect((await api(f.a, "DELETE", `${w(f.a)}/transfers/${created.id}`)).status).toBe(404);
  expect((await api(f.a, "DELETE", `${w(f.a)}/transfers/${keep.id}`)).status).toBe(200);
  expect([await count(), await transfers()]).toEqual([0, 0]);
});

test("patch and delete on one side of a transfer answer 409; an ordinary operation is untouched by the rule", async () => {
  const { f, api, w, account, make, count, expectConsistent } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b)).body;
  for (const id of [created.sourceOperationId, created.targetOperationId]) {
    for (const [method, body] of [["PATCH", { cleared: true }], ["PATCH", { amount: 1 }], ["DELETE", undefined]] as const) {
      const res = await api(f.a, method, `${w(f.a)}/operations/${id}`, body);
      expect([method, res.status, res.body.error]).toEqual([method, 409, "transfer_side"]);
    }
  }
  expect(await count()).toBe(2);
  await expectConsistent(created.id);
  const plain = (await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: a, amount: -1, date: "2026-12-01", description: "x" })).body;
  expect((await api(f.a, "PATCH", `${w(f.a)}/operations/${plain.id}`, { cleared: true })).status).toBe(200);
  expect((await api(f.a, "DELETE", `${w(f.a)}/operations/${plain.id}`)).status).toBe(200);
});

test("the operations list gives each side its transfer field, null for an ordinary operation", async () => {
  const { f, api, w, account, make, list } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b, { date: "2026-12-02" })).body;
  const plain = (await api(f.a, "POST", `${w(f.a)}/operations`, { accountId: a, amount: -1, date: "2026-12-01", description: "x" })).body;
  expect(plain.transfer).toBeNull();
  const body = await list(f.a);
  // Both accounts are in the (empty) account filter: the transfer is one row, the source side.
  expect(body.total).toBe(2);
  const byId = Object.fromEntries(body.operations.map((o: any) => [o.id, o]));
  expect(byId[created.sourceOperationId]).toMatchObject({ accountId: a, amount: -5000, merged: true, transfer: { id: created.id, counterpartAccountId: b } });
  expect(byId[created.targetOperationId]).toBeUndefined();
  expect(byId[plain.id].transfer).toBeNull();
  // The filter of one account shows its side only, signed, with the same field.
  const one = await list(f.a, `?accountId=${b}`);
  expect(one.total).toBe(1);
  expect(one.operations[0]).toMatchObject({ id: created.targetOperationId, amount: 5000, merged: false, transfer: { id: created.id, counterpartAccountId: a } });
});

test("balances count both sides, the current one and the projected one, a future transfer included", async () => {
  const { f, api, w, account, make } = await fresh();
  const [a, b] = [await account(f.a, "Courant", "EUR", 100_000), await account(f.a, "Livret", "EUR", 50_000)];
  await make(f.a, a, b, { amount: 1000, date: "2026-11-01" }); // past
  await make(f.a, a, b, { amount: 2000, date: "2026-12-07" }); // today
  await make(f.a, a, b, { amount: 4000, date: "2027-01-15" }); // future
  const res = await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-07&until=2027-02-01`);
  const by = Object.fromEntries(res.body.accounts.map((x: any) => [x.id, x]));
  expect([by[a].balance, by[a].projectedBalance]).toEqual([100_000 - 3000, 100_000 - 7000]);
  expect([by[b].balance, by[b].projectedBalance]).toEqual([50_000 + 3000, 50_000 + 7000]);
  expect(res.body.totals).toEqual([{ currency: "EUR", balance: 150_000, projectedBalance: 150_000, projectedEstimated: false }]);
});

test("deleting an account turns the other side of its transfers into plain operations, in one transaction", async () => {
  const { f, api, w, account, make, count, transfers, database } = await fresh();
  const [a, b, c] = [await account(f.a, "Courant"), await account(f.a, "Livret"), await account(f.a, "Carte")];
  await make(f.a, a, b, { amount: 100 }); // b receives
  await make(f.a, b, c, { amount: 200 }); // b sends
  const untouched = (await make(f.a, a, c, { amount: 300 })).body;
  const before = (await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-07`)).body.accounts;
  expect(Object.fromEntries(before.map((x: any) => [x.name, x.transferCount]))).toEqual({ Courant: 2, Livret: 2, Carte: 2 });
  const res = await api(f.a, "DELETE", `${w(f.a)}/accounts/${b}`, { name: "Livret" });
  expect(res.status).toBe(200);
  const rows = await database.db.select().from(operation).orderBy(operation.amount);
  expect(rows.filter((r) => r.transferId === null).map((r) => [r.accountId, r.amount, r.description])).toEqual([
    [a, -100, "Virement vers Livret"],
    [c, 200, "Virement depuis Livret"],
  ]);
  // The transfer of the other accounts is intact, and nothing is left dangling.
  expect(rows.filter((r) => r.transferId !== null).map((r) => r.transferId)).toEqual([untouched.id, untouched.id]);
  expect([await count(), await transfers()]).toEqual([4, 1]);
  const after = (await api(f.a, "GET", `${w(f.a)}/accounts?today=2026-12-07`)).body.accounts;
  expect(Object.fromEntries(after.map((x: any) => [x.name, x.transferCount]))).toEqual({ Courant: 1, Carte: 1 });
  // The converted side is an ordinary operation now: it can be edited.
  const plain = rows.find((r) => r.description === "Virement vers Livret")!;
  expect((await api(f.a, "PATCH", `${w(f.a)}/operations/${plain.id}`, { cleared: true })).status).toBe(200);
  expect((await database.db.select().from(operation).where(and(isNotNull(operation.transferId)))).length).toBe(2);
});

test("a wrong name deletes no account and touches no transfer", async () => {
  const { f, api, w, account, make, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  await make(f.a, a, b);
  expect((await api(f.a, "DELETE", `${w(f.a)}/accounts/${b}`, { name: "nope" })).status).toBe(400);
  expect([await count(), await transfers()]).toEqual([2, 1]);
});

test("deleting a workspace with transfers works whatever the order of the cascade", async () => {
  const { f, account, make, database, count, transfers } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  await make(f.a, a, b);
  const { workspace } = await import("../db/schema");
  await database.db.delete(workspace).where(eq(workspace.id, f.a.workspaceId));
  expect([await count(), await transfers()]).toEqual([0, 0]);
});

test("isolation: every transfer route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, account, make } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b)).body;
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/transfers`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ sourceAccountId: a, targetAccountId: b, amount: 1, date: "2026-12-01" }),
  });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/transfers/${created.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ cleared: true }) });
  await expectWorkspaceIsolated(f, (id) => `/api/workspaces/${id}/transfers/${created.id}`, { method: "DELETE" });
});

test("a transfer of another workspace is a 404, never touched", async () => {
  const { f, api, w, account, make, expectConsistent } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  const created = (await make(f.a, a, b)).body;
  // B has a workspace of their own: the id of A's transfer is unknown there.
  expect((await api(f.b, "PATCH", `${w(f.b)}/transfers/${created.id}`, { cleared: true })).status).toBe(404);
  expect((await api(f.b, "DELETE", `${w(f.b)}/transfers/${created.id}`)).status).toBe(404);
  expect((await expectConsistent(created.id)).source.cleared).toBe(false);
});

test("the sum of the absolute values stays within the safe integers: both sides count", async () => {
  const { f, account, make, database } = await fresh();
  const [a, b] = [await account(f.a, "Courant"), await account(f.a, "Livret")];
  // 9,000 operations of 10^12: 7.2 x 10^12 below the limit, so the fourth transfer of 10^12 (two sides) goes over.
  await database.db.execute(sql`
    insert into operation (id, workspace_id, account_id, amount, date, description)
    select 'seed' || n, ${f.a.workspaceId}, ${a}, ${MAX_MINOR}, '2026-01-01', 'x' from generate_series(1, 9000) n`);
  const statuses: number[] = [];
  for (let i = 0; i < 4; i++) statuses.push((await make(f.a, a, b, { amount: MAX_MINOR })).status);
  expect(statuses).toEqual([201, 201, 201, 409]);
});
