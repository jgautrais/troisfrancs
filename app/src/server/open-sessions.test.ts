import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { createApp } from "./app";
import { createAccount, createAuth } from "./auth";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { account, session, user } from "./db/schema";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";
import type { SessionLimits } from "../shared/session-limits";

const BASE_URL = "http://tf.test";
const SECRET = "test-secret-test-secret-test-secret-0123";
const PASSWORD = "correct horse battery";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const FIREFOX_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const tokenOf = (cookie: string) => decodeURIComponent(cookie.match(/session_token=([^;]+)/)![1]).split(".")[0];

interface Listed {
  id: string;
  current: boolean;
  browser: string | null;
  os: string | null;
  ipAddress: string | null;
  createdAt: string;
  lastActivityAt: string;
}

async function fresh(options: { sessionLimits?: SessionLimits } = {}) {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  await runMigrations(database);
  const app = createApp({ version: "test", webRoot, database, baseUrl: BASE_URL, secret: SECRET, setupToken: generateSetupToken(), ...options });
  const call = (method: string, path: string, cookie?: string, body?: unknown, headers: Record<string, string> = {}, address = "203.0.113.9") =>
    app.request(
      path,
      {
        method,
        headers: { "content-type": "application/json", origin: BASE_URL, ...(cookie ? { cookie } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { requestIP: () => ({ address }) },
    );
  const auth = createAuth({ database, baseUrl: BASE_URL, secret: SECRET });
  const register = (email: string) => createAccount(auth, { name: email, email, password: PASSWORD, role: "user" });
  const login = async (email: string, { header = FIREFOX_MAC, address }: { header?: string; address?: string } = {}) => {
    const res = await call("POST", "/api/auth/sign-in/email", undefined, { email, password: PASSWORD }, {}, address);
    expect(res.status).toBe(200);
    const cookie = cookieOf(res);
    // Written as sign-in would have; the journey in the browser covers the recording itself.
    await database.db.update(session).set({ userAgent: header }).where(eq(session.token, tokenOf(cookie)));
    return cookie;
  };
  const row = async (cookie: string) => (await database.db.select().from(session).where(eq(session.token, tokenOf(cookie))))[0];
  const idOf = async (cookie: string) => (await row(cookie)).id;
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
  const listed = async (cookie: string): Promise<Listed[]> => {
    const res = await call("GET", "/api/me/sessions", cookie);
    expect(res.status).toBe(200);
    return (await res.json()).sessions;
  };
  const listedIds = async (cookie: string) => (await listed(cookie)).map((s) => s.id);
  const status = async (cookie: string) => (await call("GET", "/api/me/session", cookie)).status;
  const close = (cookie: string, id: string) => call("DELETE", `/api/me/sessions/${id}`, cookie);
  const closeOthers = (cookie: string) => call("DELETE", "/api/me/sessions", cookie);
  return { database, call, register, login, row, idOf, age, listed, listedIds, status, close, closeOthers };
}

test("the list gives the browser, the system, the address and the dates of each session, never a token", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const there = await f.login("a@example.com", { header: "curl/8.5.0", address: "198.51.100.7" });

  const res = await f.call("GET", "/api/me/sessions", here);
  const text = await res.text();
  for (const cookie of [here, there]) expect(text).not.toContain((await f.row(cookie)).token);
  expect(text).not.toContain("Mozilla");
  expect(text).not.toContain("curl");
  const { sessions } = JSON.parse(text);
  for (const s of sessions) expect(Object.keys(s).sort()).toEqual(["browser", "createdAt", "current", "id", "ipAddress", "lastActivityAt", "os"]);
  const mine = await f.row(here);
  expect(sessions[0]).toEqual({
    id: mine.id,
    current: true,
    browser: "Firefox",
    os: "macOS",
    ipAddress: "203.0.113.9",
    createdAt: mine.createdAt.toISOString(),
    lastActivityAt: mine.lastActivityAt.toISOString(),
  });
  expect(sessions[1]).toMatchObject({ id: await f.idOf(there), current: false, browser: null, os: null, ipAddress: "198.51.100.7" });
});

test("a session recorded without address nor browser lists them as unknown", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  await f.database.db.update(session).set({ ipAddress: "", userAgent: null });
  expect(await f.listed(here)).toMatchObject([{ ipAddress: null, browser: null, os: null }]);
});

test("the current session comes first, then the others by last activity", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const old = await f.login("a@example.com");
  const recent = await f.login("a@example.com");
  await f.age(here, { idle: 3 * HOUR });
  await f.age(old, { idle: 2 * HOUR });
  await f.age(recent, { idle: MINUTE });
  expect(await f.listedIds(here)).toEqual([await f.idOf(here), await f.idOf(recent), await f.idOf(old)]);
});

test("a session past its idle delay or its maximum is left out, even before its recorded expiry", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const idle = await f.login("a@example.com");
  const opened = await f.login("a@example.com");
  await f.age(idle, { idle: 8 * HOUR + MINUTE });
  await f.age(opened, { created: 7 * DAY + MINUTE, idle: 0 });
  await f.database.db.update(session).set({ expiresAt: new Date(Date.now() + DAY) });
  expect(await f.listedIds(here)).toEqual([await f.idOf(here)]);
  for (const cookie of [idle, opened]) {
    const res = await f.close(here, await f.idOf(cookie));
    expect([res.status, await res.json()]).toEqual([404, { error: "session_not_found" }]);
  }
});

test("imposed limits decide which sessions are over, not the Preferences", async () => {
  const f = await fresh({ sessionLimits: { idle: "15m", max: "1d" } });
  await f.register("a@example.com");
  await f.database.db.update(user).set({ preferences: { sessionIdle: "never", sessionMax: "30d" } });
  const here = await f.login("a@example.com");
  const idle = await f.login("a@example.com");
  const opened = await f.login("a@example.com");
  await f.age(idle, { idle: 16 * MINUTE });
  await f.age(opened, { created: DAY + MINUTE, idle: 0 });
  expect(await f.listedIds(here)).toEqual([await f.idOf(here)]);
});

test("a closed session is refused on its next request and no activity brings it back", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const there = await f.login("a@example.com");
  const res = await f.close(here, await f.idOf(there));
  expect(res.status).toBe(200);
  expect(await f.status(there)).toBe(401);
  expect((await f.call("POST", "/api/me/activity", there, {})).status).toBe(401);
  expect(await f.status(there)).toBe(401);
  expect(await f.listedIds(here)).toEqual([await f.idOf(here)]);
});

test("the current session is not closed this way", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const res = await f.close(here, await f.idOf(here));
  expect([res.status, await res.json()]).toEqual([409, { error: "current_session" }]);
  expect(await f.status(here)).toBe(200);
});

test("closing all the others keeps the current one, and can be repeated", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const others = [await f.login("a@example.com"), await f.login("a@example.com")];
  expect((await f.closeOthers(here)).status).toBe(200);
  for (const cookie of others) expect(await f.status(cookie)).toBe(401);
  expect(await f.status(here)).toBe(200);
  expect((await f.closeOthers(here)).status).toBe(200);
  expect(await f.listedIds(here)).toEqual([await f.idOf(here)]);
});

test("two sessions closing all the others at once leave one of them signed in", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  for (let round = 0; round < 8; round++) {
    const two = [await f.login("a@example.com", { address: `203.0.113.${round + 10}` }), await f.login("a@example.com", { address: `203.0.113.${round + 10}` })];
    const answers = await Promise.all(two.map((cookie) => f.closeOthers(cookie)));
    expect(answers.map((res) => res.status).sort()).toEqual([200, 401]);
    expect((await Promise.all(two.map((cookie) => f.status(cookie)))).sort()).toEqual([200, 401]);
    await f.database.db.delete(session);
  }
});

test("two sessions closing each other at once leave one of them signed in", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  for (let round = 0; round < 8; round++) {
    const two = [await f.login("a@example.com", { address: `203.0.113.${round + 30}` }), await f.login("a@example.com", { address: `203.0.113.${round + 30}` })];
    const ids = [await f.idOf(two[0]), await f.idOf(two[1])];
    const answers = await Promise.all([f.close(two[0], ids[1]), f.close(two[1], ids[0])]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 401]);
    expect((await Promise.all(two.map((cookie) => f.status(cookie)))).sort()).toEqual([200, 401]);
    await f.database.db.delete(session);
  }
});

test("a User neither sees nor closes the sessions of another", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  await f.register("b@example.com");
  const a = [await f.login("a@example.com"), await f.login("a@example.com")];
  const b = await f.login("b@example.com");
  expect(await f.listedIds(b)).toEqual([await f.idOf(b)]);

  const foreign = await f.close(b, await f.idOf(a[0]));
  const unknown = await f.close(b, "no-such-session");
  expect(foreign.status).toBe(404);
  const answer = await foreign.text();
  expect(JSON.parse(answer)).toEqual({ error: "session_not_found" });
  expect([foreign.status, answer]).toEqual([unknown.status, await unknown.text()]);
  expect((await f.closeOthers(b)).status).toBe(200);
  for (const cookie of a) expect(await f.status(cookie)).toBe(200);
});

test("a session opened more than a day ago can still list and close", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const there = await f.login("a@example.com");
  await f.age(here, { created: 2 * DAY });
  expect(await f.listedIds(here)).toHaveLength(2);
  expect((await f.close(here, await f.idOf(there))).status).toBe(200);
  expect((await f.closeOthers(here)).status).toBe(200);
});

test("a User without password lists and closes their sessions", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const there = await f.login("a@example.com");
  const extra = await f.login("a@example.com");
  // What a User of the identity provider has: no password row.
  await f.database.db.delete(account).where(and(eq(account.providerId, "credential")));
  expect(await f.listedIds(here)).toHaveLength(3);
  expect((await f.close(here, await f.idOf(there))).status).toBe(200);
  expect((await f.closeOthers(here)).status).toBe(200);
  expect(await f.status(extra)).toBe(401);
});

test("without a session the routes answer 401, and another origin cannot close anything", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  const there = await f.login("a@example.com");
  for (const [method, path] of [["GET", "/api/me/sessions"], ["DELETE", "/api/me/sessions"], ["DELETE", `/api/me/sessions/${await f.idOf(there)}`]]) {
    const res = await f.call(method, path);
    expect([method, path, res.status, await res.json()]).toEqual([method, path, 401, { error: "unauthorized" }]);
  }
  for (const path of ["/api/me/sessions", `/api/me/sessions/${await f.idOf(there)}`]) {
    const res = await f.call("DELETE", path, here, undefined, { origin: "http://evil.example" });
    expect([res.status, await res.json()]).toEqual([403, { error: "forbidden_origin" }]);
  }
  expect(await f.status(there)).toBe(200);
});

test("reading the list records no activity", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com");
  await f.age(here, { idle: 2 * HOUR });
  const before = await f.row(here);
  await f.listed(here);
  expect(await f.row(here)).toEqual(before);
});

test("an IPv6 address is recorded as its network", async () => {
  const f = await fresh();
  await f.register("a@example.com");
  const here = await f.login("a@example.com", { address: "2001:db8:1234:5678:9abc:def0:1234:5678" });
  expect((await f.listed(here))[0].ipAddress).toBe("2001:0db8:1234:5678:0000:0000:0000:0000");
});
