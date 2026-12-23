import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { user, workspace, workspaceMember } from "./db/schema";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";
import { accessWarnings, isSignupAllowed, parseAccessSettings, type AccessSettings } from "./access";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void>)[] = [];
// Many throwaway databases to drop: in parallel, with room beyond the default 5 s hook timeout.
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const admin = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };
const newcomer = { name: "Eve", email: "eve@example.com", password: "another long password" };

async function fresh(access?: Partial<AccessSettings>, { skipSetup = false } = {}) {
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
    access,
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const post = (path: string, body: unknown) =>
    request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL },
      body: JSON.stringify(body),
    });
  if (!skipSetup) await post("/api/setup", { ...admin, token: setupToken });
  return { database, request, post, setupToken };
}

test("settings default to closed sign-up and password sign-in on", () => {
  expect(parseAccessSettings({})).toEqual({ allowSignup: false, passwordLogin: true });
  expect(parseAccessSettings({ ALLOW_SIGNUP: "true", PASSWORD_LOGIN: "false" })).toEqual({
    allowSignup: true,
    passwordLogin: false,
  });
  expect(parseAccessSettings({ ALLOW_SIGNUP: "TRUE", PASSWORD_LOGIN: " False " })).toEqual({
    allowSignup: true,
    passwordLogin: false,
  });
  expect(isSignupAllowed({ allowSignup: true, passwordLogin: true })).toBe(true);
  expect(isSignupAllowed({ allowSignup: false, passwordLogin: true })).toBe(false);
});

test("a warning is raised when no way to sign in is left", () => {
  expect(accessWarnings({ allowSignup: false, passwordLogin: false }, { otherSignIn: false })).toHaveLength(1);
  expect(accessWarnings({ allowSignup: false, passwordLogin: false }, { otherSignIn: true })).toHaveLength(0);
  expect(accessWarnings({ allowSignup: false, passwordLogin: true }, { otherSignIn: false })).toHaveLength(0);
});

test("by default sign-up is refused by the API and the page, and the config says so", async () => {
  const f = await fresh();
  const res = await f.post("/api/auth/sign-up/email", newcomer);
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("signup_closed");
  expect(await f.database.db.select().from(user)).toHaveLength(1);
  expect((await f.request("/api/config")).status).toBe(200);
  expect(await (await f.request("/api/config")).json()).toEqual({ allowSignup: false, passwordLogin: true, oidc: null, version: "test", releaseUrl: null });
  const page = await f.request("/signup");
  expect(page.status).toBe(302);
  expect(page.headers.get("location")).toBe("/login");
});

test("with ALLOW_SIGNUP a new user creates an account and signs in, with the usual password rules", async () => {
  const f = await fresh({ allowSignup: true });
  expect((await f.request("/signup")).status).toBe(200);
  expect(await (await f.request("/api/config")).json()).toEqual({ allowSignup: true, passwordLogin: true, oidc: null, version: "test", releaseUrl: null });

  const short = await f.post("/api/auth/sign-up/email", { ...newcomer, password: "123456789" });
  expect(short.ok).toBe(false);
  expect(await f.database.db.select().from(user)).toHaveLength(1);

  const ok = await f.post("/api/auth/sign-up/email", newcomer);
  expect(ok.status).toBe(200);
  const users = await f.database.db.select().from(user);
  expect(users.find((u) => u.email === newcomer.email)).toMatchObject({ name: "Eve", role: "user", emailVerified: false });

  const login = await f.post("/api/auth/sign-in/email", { email: newcomer.email, password: newcomer.password });
  expect(login.status).toBe(200);
});

test("a signed-in user is sent away from the sign-up page", async () => {
  const f = await fresh({ allowSignup: true });
  const login = await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const page = await f.request("/signup", { headers: { cookie } });
  expect(page.status).toBe(302);
  expect(page.headers.get("location")).toMatch(/^\/w\/[0-9A-Za-z]{12}$/);
});

test("with PASSWORD_LOGIN off, password sign-in is refused even with the right password", async () => {
  const f = await fresh({ passwordLogin: false });
  const res = await f.post("/api/auth/sign-in/email", { email: admin.email, password: admin.password });
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("password_login_disabled");
  expect(res.headers.getSetCookie()).toHaveLength(0);
  expect(await (await f.request("/api/config")).json()).toEqual({ allowSignup: false, passwordLogin: false, oidc: null, version: "test", releaseUrl: null });
});

test("with PASSWORD_LOGIN off, a trailing slash or a different case does not get around the refusal", async () => {
  const f = await fresh({ passwordLogin: false });
  for (const path of ["/api/auth/sign-in/email/", "/api/auth/sign-in/email//", "/api/auth/Sign-In/Email"]) {
    const res = await f.post(path, { email: admin.email, password: admin.password });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  }
});

test("by default a trailing slash does not get around the closed sign-up", async () => {
  const f = await fresh();
  const res = await f.post("/api/auth/sign-up/email/", newcomer);
  expect(res.status).toBe(403);
  expect(await f.database.db.select().from(user)).toHaveLength(1);
});

test("while no account exists, sign-up is refused even when open: setup stays available", async () => {
  const f = await fresh({ allowSignup: true }, { skipSetup: true });
  const res = await f.post("/api/auth/sign-up/email", newcomer);
  expect(res.status).toBe(403);
  expect((await res.json()).error).toBe("setup_required");
  expect(await f.database.db.select().from(user)).toHaveLength(0);
  expect((await f.post("/api/setup", { ...admin, token: f.setupToken })).status).toBe(200);
  const [first] = await f.database.db.select().from(user);
  expect(first.role).toBe("admin");
});

test("a user who signs up gets exactly one Default workspace, in French as no language is chosen", async () => {
  const f = await fresh({ allowSignup: true });
  expect((await f.post("/api/auth/sign-up/email", newcomer)).status).toBe(200);
  const [row] = (await f.database.db.select().from(user)).filter((u) => u.email === newcomer.email);
  const rows = await f.database.db
    .select({ name: workspace.name, color: workspace.color, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, row.id));
  expect(rows).toEqual([{ name: "Personnel", color: "blue", role: "owner" }]);
});
