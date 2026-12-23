import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { session, user } from "./db/schema";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
// Many throwaway databases to drop: in parallel, with room beyond the default 5 s hook timeout.
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

/** A fresh app on an empty database; `peer` is the address the connection comes from. */
async function fresh(options: { trustedProxies?: string[] } = {}) {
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
    trustedProxies: options.trustedProxies ?? ["10.0.0.0/8"],
  });
  const request = (path: string, init: RequestInit = {}, peer = "203.0.113.9") =>
    app.request(path, init, { requestIP: () => ({ address: peer }) });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}, peer?: string) =>
    request(
      path,
      {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
        body: JSON.stringify(body),
      },
      peer,
    );
  return { app, database, setupToken, request, post };
}

const admin = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };
const setupBody = (token: string, over: Partial<typeof admin> = {}) => ({ ...admin, ...over, token });
const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

async function setupAndLogin(f: Awaited<ReturnType<typeof fresh>>) {
  expect((await f.post("/api/setup", setupBody(f.setupToken))).status).toBe(200);
  const res = await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  expect(res.status).toBe(200);
  return cookieOf(res);
}

test("setup refuses a wrong token and accepts the right one", async () => {
  const f = await fresh();
  const wrong = await f.post("/api/setup", setupBody("WRONGTOKEN12"));
  expect(wrong.status).toBe(403);
  expect(await f.database.db.select().from(user)).toHaveLength(0);

  const ok = await f.post("/api/setup", setupBody(f.setupToken));
  expect(ok.status).toBe(200);
  const [created] = await f.database.db.select().from(user);
  expect(created).toMatchObject({ name: "Ada", email: "ada@example.com", role: "admin" });
});

test("the setup token is refused once an account exists", async () => {
  const f = await fresh();
  await f.post("/api/setup", setupBody(f.setupToken));
  const again = await f.post("/api/setup", setupBody(f.setupToken, { email: "eve@example.com" }));
  expect(again.status).toBe(409);
  expect(await f.database.db.select().from(user)).toHaveLength(1);
  expect(await (await f.request("/api/setup/status")).json()).toEqual({ setupRequired: false });
});

test("a token from a previous start does not work, tokens differ at every start", async () => {
  const f = await fresh();
  expect(generateSetupToken()).not.toBe(generateSetupToken());
  const res = await f.post("/api/setup", setupBody(generateSetupToken()));
  expect(res.status).toBe(403);
});

test("passwords of 9 or 129 characters are refused, 10 and 128 accepted", async () => {
  for (const [len, status] of [[9, 400], [129, 400], [10, 200], [128, 200]] as const) {
    const f = await fresh();
    const res = await f.post("/api/setup", setupBody(f.setupToken, { password: "a".repeat(len) }));
    expect(res.status).toBe(status);
    if (status === 400) expect(await res.json()).toEqual({ error: "invalid_password" });
  }
});

test("sign-in, current user, sign-out invalidates the session on the server", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);

  const me = await f.request("/api/me", { headers: { cookie } });
  expect(me.status).toBe(200);
  expect((await me.json()).user).toMatchObject({ name: "Ada", email: "ada@example.com" });

  const out = await f.post("/api/auth/sign-out", {}, { cookie });
  expect(out.status).toBe(200);
  expect(await f.database.db.select().from(session)).toHaveLength(0);

  const after = await f.request("/api/me", { headers: { cookie } });
  expect(after.status).toBe(401);
});

test("a wrong password is refused", async () => {
  const f = await fresh();
  await f.post("/api/setup", setupBody(f.setupToken));
  const res = await f.post("/api/auth/sign-in/email", { email: admin.email, password: "not the password" });
  expect(res.status).toBe(401);
});

test("sign-up through the API is closed", async () => {
  const f = await fresh();
  await f.post("/api/setup", setupBody(f.setupToken));
  const res = await f.post("/api/auth/sign-up/email", { name: "Eve", email: "eve@example.com", password: "another long password" });
  expect(res.ok).toBe(false);
  expect(await f.database.db.select().from(user)).toHaveLength(1);
});

test("pages redirect to the setup page on an empty database", async () => {
  const f = await fresh();
  for (const path of ["/", "/login"]) {
    const res = await f.request(path);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/setup");
  }
  expect((await f.request("/setup")).status).toBe(200);
});

test("pages redirect to sign-in without a session, and setup is closed once an account exists", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);

  const home = await f.request("/");
  expect(home.status).toBe(302);
  expect(home.headers.get("location")).toBe("/login");
  expect((await f.request("/setup")).headers.get("location")).toBe("/login");
  expect((await f.request("/login")).status).toBe(200);

  const authed = await f.request("/", { headers: { cookie } });
  expect(authed.status).toBe(302);
  const target = authed.headers.get("location")!;
  expect(target).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
  const page = await f.request(target, { headers: { cookie } });
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("<title>shell</title>");
  expect((await f.request(target)).headers.get("location")).toBe("/login");
  expect((await f.request("/login", { headers: { cookie } })).headers.get("location")).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
});

test("the former Profile and Workspaces pages redirect to their Settings section", async () => {
  const f = await fresh();
  for (const path of ["/profile", "/workspaces"]) expect((await f.request(path)).headers.get("location")).toBe("/setup");
  const cookie = await setupAndLogin(f);
  for (const [from, to] of [["/profile", "/settings/security"], ["/workspaces", "/settings/workspaces"]]) {
    for (const path of [from, `${from}/`]) {
      const signedIn = await f.request(path, { headers: { cookie } });
      expect(signedIn.status).toBe(302);
      expect(signedIn.headers.get("location")).toBe(to);
      const visitor = await f.request(path);
      expect(visitor.status).toBe(302);
      expect(visitor.headers.get("location")).toBe("/login");
    }
  }
  expect((await f.request("/settings/security", { headers: { cookie } })).status).toBe(200);
});

test("the current user of a password account is told to have a password, and nothing about it", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  const { user: me } = await (await f.request("/api/me", { headers: { cookie } })).json();
  expect(me.hasPassword).toBe(true);
  expect(Object.keys(me).sort()).toEqual(["email", "hasPassword", "id", "locale", "name", "preferences", "role"]);
});

test("sessions last 30 days and are extended with use", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  const day = 86_400_000;
  const [row] = await f.database.db.select().from(session);
  expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * day);
  expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * day);

  await f.database.db.update(session).set({ expiresAt: new Date(Date.now() + 10 * day) }).where(eq(session.id, row.id));
  expect((await f.request("/api/me", { headers: { cookie } })).status).toBe(200);
  const [after] = await f.database.db.select().from(session);
  expect(after.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * day);
});

const attempt = (f: Awaited<ReturnType<typeof fresh>>, headers: Record<string, string> = {}, peer?: string) =>
  f.post("/api/auth/sign-in/email", { email: admin.email, password: "wrong wrong wrong" }, headers, peer);

test("the sixth sign-in attempt within a minute is blocked, even with the right password", async () => {
  const f = await fresh();
  await f.post("/api/setup", setupBody(f.setupToken));
  for (let i = 0; i < 5; i++) expect((await attempt(f)).status).toBe(401);
  const blocked = await attempt(f);
  expect(blocked.status).toBe(429);
  const right = await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  expect(right.status).toBe(429);
  const retry = Number(right.headers.get("x-retry-after"));
  expect(retry).toBeGreaterThan(60);
  expect(retry).toBeLessThanOrEqual(600);
});

test("X-Forwarded-For is ignored unless the connection comes from the trusted proxy", async () => {
  // Untrusted peer: spoofed headers do not give a fresh counter.
  const direct = await fresh();
  await direct.post("/api/setup", setupBody(direct.setupToken));
  for (let i = 0; i < 5; i++) await attempt(direct, { "x-forwarded-for": `198.51.100.${i}` });
  expect((await attempt(direct, { "x-forwarded-for": "198.51.100.200" })).status).toBe(429);

  // Trusted proxy: each forwarded client has its own counter.
  const proxied = await fresh();
  await proxied.post("/api/setup", setupBody(proxied.setupToken));
  const peer = "10.1.2.3";
  for (let i = 0; i < 5; i++) await attempt(proxied, { "x-forwarded-for": "198.51.100.1" }, peer);
  expect((await attempt(proxied, { "x-forwarded-for": "198.51.100.1" }, peer)).status).toBe(429);
  expect((await attempt(proxied, { "x-forwarded-for": "198.51.100.2" }, peer)).status).toBe(401);
  // A client-supplied left part of the chain does not help either.
  expect((await attempt(proxied, { "x-forwarded-for": "198.51.100.77, 198.51.100.1" }, peer)).status).toBe(429);
});

test("the chosen language is saved on the profile and returned with the current user", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  expect((await (await f.request("/api/me", { headers: { cookie } })).json()).user.locale).toBeNull();

  const res = await f.post("/api/me/locale", { locale: "fr" }, { cookie });
  expect(res.status).toBe(200);
  expect((await (await f.request("/api/me", { headers: { cookie } })).json()).user.locale).toBe("fr");

  // Another browser signing in sees the same choice.
  const other = cookieOf(await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password }));
  expect((await (await f.request("/api/me", { headers: { cookie: other } })).json()).user.locale).toBe("fr");
});

test("an unsupported language or a missing session is refused", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  expect((await f.post("/api/me/locale", { locale: "de" }, { cookie })).status).toBe(400);
  expect((await f.post("/api/me/locale", { locale: "fr" })).status).toBe(401);
});

test("changing the password refuses a wrong current one and applies the new one at once", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  const change = (body: object) => f.post("/api/auth/change-password", body, { cookie });

  const wrong = await change({ currentPassword: "not the password", newPassword: "a brand new password" });
  expect(wrong.status).toBe(400);
  expect((await wrong.json()).code).toBe("INVALID_PASSWORD");
  expect((await change({ currentPassword: admin.password, newPassword: "short" })).status).toBe(400);

  expect((await change({ currentPassword: admin.password, newPassword: "a brand new password" })).status).toBe(200);
  const old = await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  expect(old.status).toBe(401);
  const fresh2 = await f.post("/api/auth/sign-in/email", { email: admin.email, password: "a brand new password" });
  expect(fresh2.status).toBe(200);
});

test("changing the password can sign out the other sessions", async () => {
  const f = await fresh();
  const cookie = await setupAndLogin(f);
  const other = cookieOf(await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password }));
  const res = await f.post(
    "/api/auth/change-password",
    { currentPassword: admin.password, newPassword: "a brand new password", revokeOtherSessions: true },
    { cookie },
  );
  expect(res.status).toBe(200);
  expect((await f.request("/api/me", { headers: { cookie: other } })).status).toBe(401);
});

test("only failed password sign-ins count: successful ones never lead to a block", async () => {
  const f = await fresh();
  await f.post("/api/setup", setupBody(f.setupToken));
  const good = () => f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  for (let i = 0; i < 4; i++) expect((await attempt(f)).status).toBe(401);
  for (let i = 0; i < 8; i++) expect((await good()).status).toBe(200);
  // The failures before the successes were forgotten: five more are still allowed.
  for (let i = 0; i < 5; i++) expect((await attempt(f)).status).toBe(401);
  expect((await attempt(f)).status).toBe(429);
});
