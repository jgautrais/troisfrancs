import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createAccount, createAuth } from "./auth";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { user } from "./db/schema";
import { readPreferences } from "./preferences";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";

const BASE_URL = "http://tf.test";
const SECRET = "test-secret-test-secret-test-secret-0123";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const DEFAULTS = { transfersInNet: false, sessionIdle: "8h", sessionMax: "7d" } as const;

async function fresh() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: SECRET, setupToken: generateSetupToken(), trustedProxies: ["10.0.0.0/8"] });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const json = (method: string, path: string, body: unknown, cookie?: string) =>
    request(path, { method, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const auth = createAuth({ database, baseUrl: BASE_URL, secret: SECRET });
  const signIn = async (email: string) => {
    await createAccount(auth, { name: email, email, password: "correct horse battery", role: "user" });
    const res = await json("POST", "/api/auth/sign-in/email", { email, password: "correct horse battery" });
    expect(res.status).toBe(200);
    return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  };
  const me = async (cookie: string) => (await request("/api/me", { headers: { cookie } })).json();
  return { database, json, signIn, me };
}

test("a stored value reads with defaults for missing keys, and ignores keys the schema no longer knows", () => {
  expect(readPreferences({})).toEqual(DEFAULTS);
  expect(readPreferences({ transfersInNet: true })).toEqual({ ...DEFAULTS, transfersInNet: true });
  expect(readPreferences({ sessionIdle: "never", sessionMax: "30d" })).toEqual({ ...DEFAULTS, sessionIdle: "never", sessionMax: "30d" });
  // A stored value outside its list reads as the default.
  expect(readPreferences({ transfersInNet: "yes", sessionIdle: "2h", sessionMax: 30 })).toEqual(DEFAULTS);
  // A key that used to exist is ignored like any unknown one.
  expect(readPreferences({ addButton: false, removedKey: 1 })).toEqual(DEFAULTS);
  expect(readPreferences(null)).toEqual(DEFAULTS);
});

test("GET /api/me returns the complete preferences of a user who changed nothing", async () => {
  const f = await fresh();
  const cookie = await f.signIn("a@example.com");
  expect((await f.me(cookie)).user.preferences).toEqual(DEFAULTS);
});

test("PATCH writes its key, keeps the other stored ones and returns the complete preferences", async () => {
  const f = await fresh();
  const cookie = await f.signIn("a@example.com");
  await f.database.db.update(user).set({ preferences: { addButton: false } }).where(eq(user.email, "a@example.com"));
  expect((await f.me(cookie)).user.preferences).toEqual(DEFAULTS);
  const res = await f.json("PATCH", "/api/me/preferences", { transfersInNet: true }, cookie);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ preferences: { ...DEFAULTS, transfersInNet: true } });
  expect((await f.me(cookie)).user.preferences).toEqual({ ...DEFAULTS, transfersInNet: true });
  // An empty object changes nothing.
  expect((await f.json("PATCH", "/api/me/preferences", {}, cookie)).status).toBe(200);
  const [row] = await f.database.db.select({ preferences: user.preferences }).from(user).where(eq(user.email, "a@example.com"));
  expect(row.preferences).toEqual({ addButton: false, transfersInNet: true });
});

test("the database merges a patch in one statement: a key written meanwhile is not lost", async () => {
  const f = await fresh();
  const cookie = await f.signIn("a@example.com");
  let pending: ReturnType<typeof f.json> | undefined;
  await f.database.db.transaction(async (tx) => {
    // The row stays locked until the commit: the patch starts on the old value and has to merge into the new one.
    await tx.update(user).set({ preferences: { otherKey: 1 } }).where(eq(user.email, "a@example.com"));
    pending = f.json("PATCH", "/api/me/preferences", { transfersInNet: true }, cookie);
    await Bun.sleep(500);
  });
  expect((await pending!).status).toBe(200);
  const [row] = await f.database.db.select({ preferences: user.preferences }).from(user).where(eq(user.email, "a@example.com"));
  expect(row.preferences).toEqual({ otherKey: 1, transfersInNet: true });
});

test("an unknown key, a wrong type or a non-object is refused and nothing is written", async () => {
  const f = await fresh();
  const cookie = await f.signIn("a@example.com");
  for (const body of [{ nope: true }, { addButton: false }, { transfersInNet: "yes" }, { transfersInNet: true, addButton: true }, { transfersInNet: true, nope: 1 }, { sessionIdle: "never" }, { sessionMax: "30d" }, { sessionMax: "1d" }, { transfersInNet: true, sessionMax: "30d" }, [true], null, "x"]) {
    const res = await f.json("PATCH", "/api/me/preferences", body, cookie);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_preferences");
  }
  const [row] = await f.database.db.select({ preferences: user.preferences }).from(user).where(eq(user.email, "a@example.com"));
  expect(row.preferences).toEqual({});
  expect((await f.me(cookie)).user.preferences).toEqual(DEFAULTS);
});

test("a request without session is refused", async () => {
  const f = await fresh();
  expect((await f.json("PATCH", "/api/me/preferences", { transfersInNet: true })).status).toBe(401);
});

test("a user reads and changes only their own preferences", async () => {
  const f = await fresh();
  const a = await f.signIn("a@example.com");
  const b = await f.signIn("b@example.com");
  await f.json("PATCH", "/api/me/preferences", { transfersInNet: true }, a);
  expect((await f.me(a)).user.preferences.transfersInNet).toBe(true);
  expect((await f.me(b)).user.preferences).toEqual(DEFAULTS);
});

test("a stored key unknown to the schema does not reach the API and survives a merge untouched", async () => {
  const f = await fresh();
  const cookie = await f.signIn("a@example.com");
  await f.database.db.update(user).set({ preferences: { oldKey: 3 } }).where(eq(user.email, "a@example.com"));
  expect((await f.me(cookie)).user.preferences).toEqual(DEFAULTS);
  const res = await f.json("PATCH", "/api/me/preferences", { transfersInNet: true }, cookie);
  expect(await res.json()).toEqual({ preferences: { ...DEFAULTS, transfersInNet: true } });
});
