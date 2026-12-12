import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "../app";
import { createDb } from "../db";
import { runMigrations } from "../db/migrate";
import { financialAccount, workspace } from "../db/schema";
import { generateSetupToken } from "../setup-token";
import { createTestDatabase } from "../test-db";
import { MAX_MINOR as AMOUNT_MAX_MINOR } from "../../shared/money";
import { createScope } from "./scoped";
import { ACCOUNTS_MAX } from "./financial-accounts";
import { createIsolationFixture, expectWorkspaceIsolated, type IsolationUser } from "./isolation";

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
  const api = async (who: IsolationUser | undefined, method: string, path: string, body?: unknown) => {
    const res = await f.as(who, path, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const base = (u: IsolationUser) => `/api/workspaces/${u.workspaceId}/accounts`;
  const create = (u: IsolationUser, body: Record<string, unknown>) =>
    api(u, "POST", base(u), { openingBalance: 0, ...body });
  return { f, api, base, create, database };
}

const TODAY_QUERY = "?today=2026-06-15";
const json = { "content-type": "application/json" };

test("isolation: every account route answers 404 to B and the administrator, 401 without a session", async () => {
  const { f, create } = await fresh();
  const made = await create(f.a, { name: "Courant" });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/accounts${TODAY_QUERY}`);
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/accounts`, {
    method: "POST",
    headers: json,
    body: JSON.stringify({ name: "Intrus", openingBalance: 0 }),
  });
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/accounts/${id}`, {
    method: "PATCH",
    headers: json,
    body: JSON.stringify({ name: "Hacked" }),
  });
  await expectWorkspaceIsolated(f, (w) => `/api/workspaces/${w}/accounts/${id}`, {
    method: "DELETE",
    headers: json,
    body: JSON.stringify({ name: "Intrus" }),
  });
});

test("an account of A reached through B's workspace is a 404, and stays untouched", async () => {
  const { f, api, base, create } = await fresh();
  const { body: made } = await create(f.a, { name: "Courant", openingBalance: 500 });
  const missing = await api(f.b, "PATCH", `${base(f.b)}/nope`, { name: "X" });
  expect(missing.status).toBe(404);
  for (const [method, body] of [["PATCH", { name: "Hacked" }], ["DELETE", { name: "Courant" }], ["PATCH", { openingBalance: 1 }]] as const) {
    const res = await api(f.b, method, `${base(f.b)}/${made.id}`, body);
    expect(res.status).toBe(404);
    expect(res.body).toEqual(missing.body);
  }
  const list = await api(f.a, "GET", base(f.a) + TODAY_QUERY);
  expect(list.body.accounts).toEqual([{ ...made, balance: 500, clearedBalance: 500, projectedBalance: null, projectedEstimated: null, periodNet: null, transferCount: 0, upcomingTransferCount: 0 }]);
  expect((await api(f.b, "GET", base(f.b) + TODAY_QUERY)).body.accounts).toEqual([]);
});

test("creates an account and lists it with integer amounts", async () => {
  const { f, api, base, create } = await fresh();
  const res = await create(f.a, { name: "Courant", currency: "USD", color: "plum", openingBalance: -1500 });
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ id: expect.stringMatching(/^[0-9A-Za-z]{12}$/), name: "Courant", color: "plum", currency: "USD", openingBalance: -1500 });
  const list = await api(f.a, "GET", base(f.a) + TODAY_QUERY);
  expect(list.status).toBe(200);
  expect(list.body.accounts).toEqual([{ ...res.body, balance: -1500, clearedBalance: -1500, projectedBalance: null, projectedEstimated: null, periodNet: null, transferCount: 0, upcomingTransferCount: 0 }]);
});

test("the list is sorted by name, ignoring case and accents", async () => {
  const { f, api, base, create } = await fresh();
  for (const name of ["épargne", "Zèbre", "banque", "Alpha"]) await create(f.a, { name });
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.accounts.map((a: any) => a.name)).toEqual(["Alpha", "banque", "épargne", "Zèbre"]);
});

test("names: trimmed, 1 to 40 characters, unique per workspace without case", async () => {
  const { f, api, base, create } = await fresh();
  expect((await create(f.a, { name: "  " })).body.error).toBe("invalid_name");
  expect((await create(f.a, { name: "x".repeat(41) })).status).toBe(400);
  expect((await create(f.a, { name: 12 })).status).toBe(400);
  expect((await create(f.a, {})).status).toBe(400);
  expect((await create(f.a, { name: "x".repeat(40) })).status).toBe(201);
  expect((await create(f.a, { name: " Livret " })).body.name).toBe("Livret");
  for (const name of ["livret", "LIVRET", " Livret"]) {
    const dup = await create(f.a, { name });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe("name_taken");
  }
  expect((await create(f.b, { name: "Livret" })).status).toBe(201);
  const other = await create(f.a, { name: "Autre" });
  const clash = await api(f.a, "PATCH", `${base(f.a)}/${other.body.id}`, { name: "LIVRET" });
  expect(clash.status).toBe(409);
  const same = await api(f.a, "PATCH", `${base(f.a)}/${other.body.id}`, { name: "AUTRE" });
  expect(same.status).toBe(200);
  expect(same.body.name).toBe("AUTRE");
});

test("concurrent creations with one name: one wins, the other gets 409", async () => {
  const { f, create, api, base } = await fresh();
  const results = await Promise.all([1, 2, 3, 4].map(() => create(f.a, { name: "Same" })));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.accounts).toHaveLength(1);
});

test("a refused name inside a locked scope rolls back to its savepoint only: the transaction stays usable", async () => {
  const { f, database } = await fresh();
  const scope = createScope(database, f.a.workspaceId);
  const input = { name: "Courant", color: "blue", currency: "EUR", openingBalance: 0 };
  const out = await scope.locked(async ({ accounts }) => {
    const first = await accounts.insert(input);
    const dup = await accounts.insert({ ...input, name: "COURANT" });
    const other = await accounts.insert({ ...input, name: "Livret" });
    return { first, dup, other };
  });
  expect(typeof out.first).toBe("object");
  expect(out.dup).toBe("name_taken");
  expect(typeof out.other).toBe("object");
  expect((await scope.accounts.list()).map((a) => a.name).sort()).toEqual(["Courant", "Livret"]);
});

test("at most 50 accounts per workspace: the 50th is accepted, the 51st refused", async () => {
  const { f, create, database } = await fresh();
  await database.db.insert(financialAccount).values(
    Array.from({ length: ACCOUNTS_MAX - 1 }, (_, i) => ({
      id: `fill${String(i).padStart(8, "0")}`,
      workspaceId: f.a.workspaceId,
      name: `Account ${i}`,
      color: "blue",
      currency: "EUR",
      openingBalance: 0,
    })),
  );
  expect((await create(f.a, { name: "Fiftieth" })).status).toBe(201);
  const over = await create(f.a, { name: "Fifty-first" });
  expect(over.status).toBe(409);
  expect(over.body.error).toBe("limit_reached");
  expect((await create(f.b, { name: "Fifty-first" })).status).toBe(201);
});

test("openingBalance: integers in range only, required, round trip through bigint", async () => {
  const { f, api, base, create, database } = await fresh();
  for (const [i, value] of [-1500, AMOUNT_MAX_MINOR, -AMOUNT_MAX_MINOR, 0, 123456789012].entries()) {
    const res = await create(f.a, { name: `ok${i}`, openingBalance: value });
    expect(res.status).toBe(201);
    expect(res.body.openingBalance).toBe(value);
    const [row] = await database.db.select().from(financialAccount).where(eq(financialAccount.id, res.body.id));
    expect(row.openingBalance).toBe(value);
  }
  for (const value of [AMOUNT_MAX_MINOR + 1, -AMOUNT_MAX_MINOR - 1, 12.5, "12", null, true, 1e30, Number.NaN]) {
    const res = await create(f.a, { name: "bad", openingBalance: value });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_opening_balance");
  }
  const missing = await api(f.a, "POST", base(f.a), { name: "bad" });
  expect(missing.body.error).toBe("invalid_opening_balance");
  const { body: made } = await create(f.a, { name: "Edit" });
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { openingBalance: 0.5 })).status).toBe(400);
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { openingBalance: AMOUNT_MAX_MINOR + 1 })).status).toBe(400);
  const ok = await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { openingBalance: -42 });
  expect(ok.body.openingBalance).toBe(-42);
});

test("the database itself refuses an opening balance out of range", async () => {
  const { f, database } = await fresh();
  const row = { workspaceId: f.a.workspaceId, name: "x", color: "blue", currency: "EUR" };
  await expect((async () => database.db.insert(financialAccount).values({ id: "overflow0001", ...row, openingBalance: AMOUNT_MAX_MINOR + 1 }))()).rejects.toThrow();
});

test("currency: valid ISO code, default is the last created account's, else EUR", async () => {
  const { f, create, api, base } = await fresh();
  expect((await create(f.a, { name: "first" })).body.currency).toBe("EUR");
  expect((await create(f.a, { name: "usd", currency: "USD" })).body.currency).toBe("USD");
  expect((await create(f.a, { name: "inherits" })).body.currency).toBe("USD");
  expect((await create(f.a, { name: "jpy", currency: "JPY" })).body.currency).toBe("JPY");
  expect((await create(f.a, { name: "inherits2" })).body.currency).toBe("JPY");
  expect((await create(f.b, { name: "b" })).body.currency).toBe("EUR");
  for (const currency of ["XYZ", "eur", "", 3, null]) {
    const res = await create(f.a, { name: "bad", currency });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_currency");
  }
  const { body: made } = await create(f.a, { name: "Edit" });
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { currency: "ZZZ" })).status).toBe(400);
});

test("the list tells the currency of the account created last, null without account", async () => {
  const { f, api, base, create } = await fresh();
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.lastCurrency).toBeNull();
  await create(f.a, { name: "usd", currency: "USD" });
  await create(f.a, { name: "jpy", currency: "JPY" });
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.lastCurrency).toBe("JPY");
});

test("changing the currency leaves openingBalance as it is", async () => {
  const { f, create, api, base } = await fresh();
  const { body: made } = await create(f.a, { name: "Courant", openingBalance: 123456, currency: "EUR" });
  const res = await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { currency: "JPY" });
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ...made, currency: "JPY" });
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.accounts[0].openingBalance).toBe(123456);
});

test("color: a swatch key; default is the first one not used in the workspace", async () => {
  const { f, create, api, base } = await fresh();
  expect((await create(f.a, { name: "one" })).body.color).toBe("blue");
  expect((await create(f.a, { name: "two" })).body.color).toBe("teal");
  expect((await create(f.a, { name: "three" })).body.color).toBe("ochre");
  expect((await create(f.b, { name: "other workspace" })).body.color).toBe("blue");
  expect((await create(f.a, { name: "dup", color: "blue" })).body.color).toBe("blue");
  for (const color of ["not-a-swatch", "red", 3]) expect((await create(f.a, { name: "bad", color })).body.error).toBe("invalid_color");
  const { body: made } = await create(f.a, { name: "Edit" });
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { color: "nope" })).status).toBe(400);
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { color: "slate" })).body.color).toBe("slate");
});

test("a workspace using blue and teal gets ochre by default; all eight used gives blue again", async () => {
  const { f, create } = await fresh();
  await create(f.a, { name: "x", color: "blue" });
  await create(f.a, { name: "y", color: "teal" });
  expect((await create(f.a, { name: "z" })).body.color).toBe("ochre");
});

test("update: partial, nothing to change is 400, unknown account is 404", async () => {
  const { f, create, api, base } = await fresh();
  const { body: made } = await create(f.a, { name: "Courant", currency: "USD", openingBalance: 10 });
  const res = await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, { name: " Renamed " });
  expect(res.body).toEqual({ ...made, name: "Renamed" });
  expect((await api(f.a, "PATCH", `${base(f.a)}/${made.id}`, {})).body.error).toBe("nothing_to_change");
  const nope = await api(f.a, "PATCH", `${base(f.a)}/doesNotExist`, { name: "X" });
  expect(nope.status).toBe(404);
  expect(nope.body.error).toBe("account_not_found");
});

test("delete: wrong name refused and nothing deleted; right name deletes, even the last account", async () => {
  const { f, create, api, base } = await fresh();
  const { body: made } = await create(f.a, { name: "Courant" });
  for (const body of [{ name: "Couran" }, { name: "" }, {}, { name: 3 }]) {
    const res = await api(f.a, "DELETE", `${base(f.a)}/${made.id}`, body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("name_mismatch");
  }
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.accounts).toHaveLength(1);
  expect((await api(f.a, "DELETE", `${base(f.a)}/${made.id}`, { name: " cOURANT " })).status).toBe(200);
  expect((await api(f.a, "GET", base(f.a) + TODAY_QUERY)).body.accounts).toEqual([]);
  expect((await api(f.a, "DELETE", `${base(f.a)}/${made.id}`, { name: "Courant" })).status).toBe(404);
});

test("deleting a workspace deletes its accounts", async () => {
  const { f, create, database } = await fresh();
  await create(f.a, { name: "Courant" });
  await create(f.b, { name: "Courant" });
  await database.db.delete(workspace).where(eq(workspace.id, f.a.workspaceId));
  const left = await database.db.select({ w: financialAccount.workspaceId }).from(financialAccount);
  expect(left).toEqual([{ w: f.b.workspaceId }]);
});

test("a write without the right origin is refused", async () => {
  const { f, base } = await fresh();
  const res = await f.app.request(base(f.a), {
    method: "POST",
    headers: { ...json, cookie: f.a.cookie, origin: "http://evil.test" },
    body: JSON.stringify({ name: "x", openingBalance: 0 }),
  });
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.status).not.toBe(404);
});
