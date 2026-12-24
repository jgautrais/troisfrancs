import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createApp } from "./app";
import { createAccount, createAuth } from "./auth";
import { createSessions } from "./current-session";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { session, user } from "./db/schema";
import { createRateLimitStore } from "./rate-limit-store";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";
import type { SessionLimits } from "../shared/session-limits";

const BASE_URL = "http://tf.test";
const SECRET = "test-secret-test-secret-test-secret-0123";
const PASSWORD = "correct horse battery";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function emptyDatabase() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  return database;
}

async function fresh(options: { sessionLimits?: SessionLimits } = {}) {
  const database = await emptyDatabase();
  await runMigrations(database);
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: SECRET, setupToken: generateSetupToken(), ...options });
  const request = (path: string, init: RequestInit = {}) => app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const get = (path: string, cookie?: string) => request(path, { headers: cookie ? { cookie } : {} });
  const send = (method: string, path: string, body: unknown, cookie?: string) =>
    request(path, { method, headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const auth = createAuth({ database, baseUrl: BASE_URL, secret: SECRET });
  const register = (email: string) => createAccount(auth, { name: email, email, password: PASSWORD, role: "user" });
  const login = async (email: string, password = PASSWORD) => {
    const res = await send("POST", "/api/auth/sign-in/email", { email, password });
    expect(res.status).toBe(200);
    return cookieOf(res);
  };
  const signIn = async (email = "a@example.com") => {
    await register(email);
    return login(email);
  };
  const row = async (cookie: string) => (await database.db.select().from(session).where(eq(session.token, tokenOf(cookie))))[0];
  /** Moves a session into the past; `expires_at` is left alone, so the limits have to be computed. */
  const age = async (cookie: string, { created, idle }: { created?: number; idle?: number }) => {
    await database.db
      .update(session)
      .set({
        ...(created === undefined ? {} : { createdAt: new Date(Date.now() - created) }),
        ...(idle === undefined ? {} : { lastActivityAt: new Date(Date.now() - idle) }),
      })
      .where(eq(session.token, tokenOf(cookie)));
  };
  const store = async (email: string, preferences: Record<string, unknown>) => {
    await database.db.update(user).set({ preferences }).where(eq(user.email, email));
  };
  const stored = async (email: string) => (await database.db.select().from(user).where(eq(user.email, email)))[0].preferences;
  const change = (cookie: string, body: unknown) => send("POST", "/api/me/session-limits", body, cookie);
  const status = async (cookie: string) => (await get("/api/me/session", cookie)).status;
  return { database, auth, request, get, send, register, login, signIn, row, age, store, stored, change, status };
}

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const tokenOf = (cookie: string) => decodeURIComponent(cookie.match(/session_token=([^;]+)/)![1]).split(".")[0];
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(5000);

test("a new session ends 8 hours after sign-in, and its cookie lives 30 days", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const res = await f.send("POST", "/api/auth/sign-in/email", { email: "a@example.com", password: PASSWORD });
  expect(res.headers.getSetCookie().find((c) => c.includes("session_token"))).toContain(`Max-Age=${30 * 86_400}`);
  const row = await f.row(cookieOf(res));
  expect(row.lastActivityAt.getTime()).toBe(row.createdAt.getTime());
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(8 * HOUR);

  const out = await f.get("/api/me", cookieOf(res));
  const { session: seen } = await out.json();
  expect(seen).toMatchObject({ idle: "8h", max: "7d", fixed: false, confirm: "password" });
  near(seen.idleLeftMs, 8 * HOUR);
  near(seen.maxLeftMs, 7 * DAY);
  expect(await (await f.get("/api/me/session", cookieOf(res))).json()).toMatchObject({ idle: "8h", max: "7d" });
});

const ENDED = [
  ["idle for more than 8 hours", { idle: 8 * HOUR + MINUTE }],
  ["opened more than 7 days ago", { created: 7 * DAY + MINUTE, idle: 0 }],
] as const;

for (const [name, past] of ENDED) {
  test(`a session ${name} is refused everywhere and deleted`, async () => {
    const f = await fresh();
    await f.register("a@example.com");
    const aged = async () => {
      const cookie = await f.login("a@example.com");
      await f.age(cookie, past);
      return cookie;
    };
    const first = await f.login("a@example.com");
    const { workspaces } = await (await f.get("/api/workspaces", first)).json();
    const id = workspaces[0].id;

    for (const path of ["/api/me", "/api/me/session", "/api/me/newer-release", "/api/workspaces", `/api/workspaces/${id}`, `/api/workspaces/${id}/accounts`]) {
      const cookie = await aged();
      expect([path, (await f.get(path, cookie)).status]).toEqual([path, 401]);
      expect(await f.row(cookie)).toBeUndefined();
    }
    for (const [path, body] of [["/api/me/activity", {}], ["/api/me/session-limits", { sessionMax: "30d", password: PASSWORD }]] as const) {
      const cookie = await aged();
      expect([path, (await f.send("POST", path, body, cookie)).status]).toEqual([path, 401]);
      expect(await f.row(cookie)).toBeUndefined();
    }

    const page = await f.get(`/w/${id}?x=1`, await aged());
    expect(page.status).toBe(302);
    expect(page.headers.get("location")).toBe(`/login?next=${encodeURIComponent(`/w/${id}?x=1`)}`);

    const library = await aged();
    const got = await f.get("/api/auth/get-session", library);
    expect(await got.json()).toBeNull();
    expect(await f.row(library)).toBeUndefined();

    const changing = await aged();
    const changed = await f.send("POST", "/api/auth/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password" }, changing);
    expect(changed.status).toBe(401);
    expect(await f.row(changing)).toBeUndefined();
    await f.login("a@example.com");
  });
}

test("no request but the activity signal postpones anything, /api/auth/get-session included", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  await f.age(cookie, { created: 6 * DAY, idle: 7 * HOUR });
  const before = await f.row(cookie);
  const { workspaces } = await (await f.get("/api/workspaces", cookie)).json();
  for (const path of ["/api/me", "/api/me/session", "/api/auth/get-session", "/api/workspaces", `/api/workspaces/${workspaces[0].id}`, "/settings"]) {
    expect((await f.get(path, cookie)).status).toBeLessThan(400);
  }
  expect(await f.row(cookie)).toEqual(before);
});

test("activity never extends a session past its maximum", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  await f.age(cookie, { created: 7 * DAY - HOUR, idle: 5 * MINUTE });
  const res = await f.send("POST", "/api/me/activity", {}, cookie);
  expect(res.status).toBe(200);
  const out = await res.json();
  near(out.maxLeftMs, HOUR);
  near(out.idleLeftMs, 8 * HOUR);
  const row = await f.row(cookie);
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(7 * DAY);
});

test("an activity postpones the idle limit, with one write a minute at most", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  await f.age(cookie, { idle: 30_000 });
  const recent = await f.row(cookie);
  expect((await f.send("POST", "/api/me/activity", {}, cookie)).status).toBe(200);
  expect(await f.row(cookie)).toEqual(recent);

  await f.age(cookie, { idle: 2 * HOUR });
  const res = await f.send("POST", "/api/me/activity", {}, cookie);
  near((await res.json()).idleLeftMs, 8 * HOUR);
  const row = await f.row(cookie);
  near(row.lastActivityAt.getTime(), Date.now());
  expect(row.expiresAt.getTime() - row.lastActivityAt.getTime()).toBe(8 * HOUR);
});

test("an activity recorded after the end does not bring the session back", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  const sessions = createSessions({ database: f.database, auth: f.auth, rateLimitStore: createRateLimitStore(f.database, 600), passwordLogin: true });
  // Read while alive, over by the time of the write.
  const current = (await sessions.current(new Headers({ cookie })))!;
  await f.age(cookie, { idle: 9 * HOUR });
  const before = await f.row(cookie);
  expect(await sessions.recordActivity(current)).toBeNull();
  expect(await f.row(cookie)).toEqual(before);
});

test("with no idle limit only the maximum applies", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  expect((await f.change(cookie, { sessionIdle: "never", sessionMax: "30d", password: PASSWORD })).status).toBe(200);
  await f.age(cookie, { created: 29 * DAY, idle: 29 * DAY });
  const res = await f.get("/api/me/session", cookie);
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ idle: "never", idleLeftMs: null });
  await f.age(cookie, { created: 30 * DAY + MINUTE });
  expect(await f.status(cookie)).toBe(401);
});

test("shortening needs nothing and applies at once to every session of the User, not to the others", async () => {
  const f = await fresh();
  const here = await f.signIn("a@example.com");
  const elsewhere = await f.login("a@example.com");
  const idle = await f.login("a@example.com");
  const other = await f.signIn("b@example.com");
  await f.age(idle, { idle: 20 * MINUTE });
  await f.age(other, { idle: 20 * MINUTE });
  const untouched = await f.row(other);

  const res = await f.change(here, { sessionIdle: "15m", sessionMax: "1d" });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ idle: "15m", max: "1d", fixed: false });
  for (const cookie of [here, elsewhere]) {
    const row = await f.row(cookie);
    expect(row.expiresAt.getTime() - row.lastActivityAt.getTime()).toBe(15 * MINUTE);
  }
  expect(await f.status(idle)).toBe(401);
  expect(await f.row(other)).toEqual(untouched);
  expect(await f.status(other)).toBe(200);
});

test("lengthening without the password, or with a wrong one, is refused and writes nothing", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  const before = await f.row(cookie);
  for (const [body, error] of [
    [{ sessionIdle: "never" }, "password_required"],
    [{ sessionMax: "30d" }, "password_required"],
    [{ sessionMax: "30d", password: "" }, "password_required"],
    // Shortening one does not pay for lengthening the other.
    [{ sessionIdle: "15m", sessionMax: "30d" }, "password_required"],
    [{ sessionMax: "30d", password: "not the password" }, "wrong_password"],
    [{ sessionMax: "30d", password: "x".repeat(5000) }, "wrong_password"],
  ] as const) {
    const res = await f.change(cookie, body);
    expect([res.status, await res.json()]).toEqual([403, { error }]);
  }
  expect(await f.stored("a@example.com")).toEqual({});
  expect(await f.row(cookie)).toEqual(before);

  const ok = await f.change(cookie, { sessionIdle: "never", sessionMax: "30d", password: PASSWORD });
  expect(ok.status).toBe(200);
  expect(await f.stored("a@example.com")).toEqual({ sessionIdle: "never", sessionMax: "30d" });
  const row = await f.row(cookie);
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(30 * DAY);
});

test("lengthening does not bring back a session already over", async () => {
  const f = await fresh();
  const here = await f.signIn();
  const gone = await f.login("a@example.com");
  await f.age(gone, { idle: 9 * HOUR });
  expect((await f.change(here, { sessionIdle: "never", password: PASSWORD })).status).toBe(200);
  expect(await f.row(gone)).toBeUndefined();
  expect(await f.status(gone)).toBe(401);
});

test("the value compared is the one at the time of writing: a concurrent shortening is not undone without proof", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  await f.store("a@example.com", { sessionMax: "30d" });
  let pending: ReturnType<typeof f.change> | undefined;
  await f.database.db.transaction(async (tx) => {
    // The other request holds the row: this one first sees "30d" (nothing to lengthen), then has to wait.
    await tx.update(user).set({ preferences: { sessionMax: "1d" } }).where(eq(user.email, "a@example.com"));
    pending = f.change(cookie, { sessionMax: "30d" });
    await Bun.sleep(500);
  });
  const res = await pending!;
  expect([res.status, await res.json()]).toEqual([403, { error: "password_required" }]);
  expect(await f.stored("a@example.com")).toEqual({ sessionMax: "1d" });
});

test("a body that is not a known limit in its list is refused and writes nothing", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  for (const body of [null, [], "x", {}, { password: PASSWORD }, { sessionIdle: "2h" }, { sessionMax: "365d" }, { sessionMax: 1 }, { sessionIdle: null }, { sessionMax: "1d", nope: 1 }, { sessionMax: "1d", password: 1 }]) {
    const res = await f.change(cookie, body);
    expect([res.status, await res.json()]).toEqual([400, { error: "invalid_session_limits" }]);
  }
  const patched = await f.send("PATCH", "/api/me/preferences", { sessionIdle: "never" }, cookie);
  expect(patched.status).toBe(400);
  expect(await f.stored("a@example.com")).toEqual({});
});

test("password attempts to lengthen are blocked after five, apart from the sign-in counters", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  const wrong = () => f.change(cookie, { sessionMax: "30d", password: "not the password" });
  const signInWrong = () => f.send("POST", "/api/auth/sign-in/email", { email: "a@example.com", password: "not the password" });
  // Four failed sign-ins do not use up the attempts here.
  for (let i = 0; i < 4; i++) expect((await signInWrong()).status).toBe(401);
  for (let i = 0; i < 5; i++) expect((await wrong()).status).toBe(403);
  const blocked = await wrong();
  expect([blocked.status, await blocked.json()]).toEqual([429, { error: "too_many_attempts" }]);
  const right = await f.change(cookie, { sessionMax: "30d", password: PASSWORD });
  expect(right.status).toBe(429);
  expect(Number(right.headers.get("x-retry-after"))).toBeGreaterThan(60);
  expect(await f.stored("a@example.com")).toEqual({});
  // Nor did they use up the sign-in ones: a fifth failure is still allowed, then the right password.
  expect((await signInWrong()).status).toBe(401);
  // Shortening stays possible, it needs no password.
  expect((await f.change(cookie, { sessionMax: "1d" })).status).toBe(200);
});

test("a right password forgets the failed attempts", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  const attempt = (password: string) => f.change(cookie, { sessionMax: "30d", password });
  for (let i = 0; i < 4; i++) expect((await attempt("not the password")).status).toBe(403);
  expect((await attempt(PASSWORD)).status).toBe(200);
  expect((await f.change(cookie, { sessionMax: "1d" })).status).toBe(200);
  for (let i = 0; i < 5; i++) expect((await attempt("not the password")).status).toBe(403);
});

test("a password change that signs out the others gives a session with the User's limits", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  expect((await f.change(cookie, { sessionIdle: "1h", sessionMax: "1d" })).status).toBe(200);
  await f.age(cookie, { created: 20 * HOUR, idle: 0 });
  const res = await f.send("POST", "/api/auth/change-password", { currentPassword: PASSWORD, newPassword: "a brand new password", revokeOtherSessions: true }, cookie);
  expect(res.status).toBe(200);
  const renewed = cookieOf(res);
  const row = await f.row(renewed);
  near(row.createdAt.getTime(), Date.now());
  expect(row.lastActivityAt.getTime()).toBe(row.createdAt.getTime());
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(HOUR);
  expect(await f.status(renewed)).toBe(200);
  expect(await f.status(cookie)).toBe(401);
});

test("imposed limits win over the Preferences and cannot be changed", async () => {
  const f = await fresh({ sessionLimits: { idle: "15m", max: "1d" } });
  const cookie = await f.signIn();
  await f.store("a@example.com", { sessionIdle: "never", sessionMax: "30d" });
  const row = await f.row(cookie);
  expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(15 * MINUTE);
  const me = await (await f.get("/api/me", cookie)).json();
  expect(me.session).toMatchObject({ idle: "15m", max: "1d", fixed: true });

  for (const body of [{ sessionIdle: "never", password: PASSWORD }, { sessionMax: "1d" }]) {
    const res = await f.change(cookie, body);
    expect([res.status, await res.json()]).toEqual([403, { error: "session_limits_fixed" }]);
  }
  expect((await f.send("PATCH", "/api/me/preferences", { sessionIdle: "never" }, cookie)).status).toBe(400);
  expect(await f.stored("a@example.com")).toEqual({ sessionIdle: "never", sessionMax: "30d" });
  // The other Preferences stay the User's.
  expect((await f.send("PATCH", "/api/me/preferences", { transfersInNet: true }, cookie)).status).toBe(200);

  await f.age(cookie, { idle: 16 * MINUTE });
  expect(await f.status(cookie)).toBe(401);
});

test("sign-in comes back to the page asked for, when it is one of the app", async () => {
  const f = await fresh();
  const cookie = await f.signIn();
  const location = async (path: string, signedIn = false) => (await f.get(path, signedIn ? cookie : undefined)).headers.get("location");
  expect(await location("/w/abc/accounts?a=1&b=2")).toBe(`/login?next=${encodeURIComponent("/w/abc/accounts?a=1&b=2")}`);
  expect(await location("/")).toBe("/login");
  // A path with an extension is a file, not a page.
  expect(await location("//evil")).toBe("/login");

  expect(await location(`/login?next=${encodeURIComponent("/settings/security?a=1")}`, true)).toBe("/settings/security?a=1");
  for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "/%2F%2Fevil.example", "/api/me", "/login"]) {
    expect(await location(`/login?next=${encodeURIComponent(next)}`, true)).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
  }
  // Without a session, the sign-in page is served as usual.
  expect((await f.get("/login?next=%2Fw%2Fabc")).status).toBe(200);
});

test("the migration gives existing sessions the date they were last written as their last activity", async () => {
  const database = await emptyDatabase();
  const source = new URL("../../drizzle", import.meta.url).pathname;
  const folder = mkdtempSync(join(tmpdir(), "drizzle-"));
  cpSync(source, folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const added = journal.entries.findIndex((e: { tag: string }) => e.tag === "0027_session_last_activity");
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, added) }));
  await migrate(database.db, { migrationsFolder: folder });
  await database.db.execute(sql`insert into "user" (id, name, email) values ('u', 'u', 'u@example.com')`);
  await database.db.execute(sql`insert into session (id, expires_at, token, updated_at, user_id) values ('s', '2030-01-01', 't', '2026-01-02 03:04:05', 'u')`);
  await runMigrations(database);
  const [row] = await database.db.select().from(session);
  expect(row.lastActivityAt).toEqual(row.updatedAt);
});
