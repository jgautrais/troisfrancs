import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp } from "./app";
import { runResetPassword } from "./cli/reset-password";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { account, session, user, workspace, workspaceMember } from "./db/schema";
import { generateSetupToken } from "./setup-token";
import { createTestDatabase } from "./test-db";
import type { AccessSettings } from "./access";
import { oidcWarnings, parseOidcSettings } from "./oidc";

const BASE_URL = "http://tf.test";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const cleanups: (() => Promise<void> | void)[] = [];
// Many throwaway databases to drop: in parallel, with room beyond the default 5 s hook timeout.
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

const admin = { name: "Ada", email: "ada@example.com", password: "correct horse battery" };

/** A minimal identity provider: discovery, authorize (signs in whoever `profile` says), token, userinfo. */
async function fakeProvider() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }] };
  const nonces = new Map<string, string>();
  const state = { profile: { sub: "idp-1", email: "grace@example.com", email_verified: true, name: "Grace Hopper" } };
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const origin = url.origin;
      if (url.pathname === "/.well-known/openid-configuration")
        return Response.json({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          userinfo_endpoint: `${origin}/userinfo`,
          jwks_uri: `${origin}/jwks`,
          id_token_signing_alg_values_supported: ["RS256"],
        });
      if (url.pathname === "/jwks") return Response.json(jwks);
      if (url.pathname === "/authorize") {
        const back = new URL(url.searchParams.get("redirect_uri")!);
        back.searchParams.set("code", "the-code");
        back.searchParams.set("state", url.searchParams.get("state")!);
        nonces.set("the-code", url.searchParams.get("nonce") ?? "");
        return Response.redirect(back.toString(), 302);
      }
      if (url.pathname === "/token") {
        const idToken = await new SignJWT({ ...state.profile, nonce: nonces.get("the-code") })
          .setProtectedHeader({ alg: "RS256", kid: "k1" })
          .setIssuer(origin)
          .setAudience("tf")
          .setSubject(state.profile.sub)
          .setIssuedAt()
          .setExpirationTime("1h")
          .sign(privateKey);
        return Response.json({ access_token: "tok", token_type: "Bearer", expires_in: 3600, id_token: idToken });
      }
      if (url.pathname === "/userinfo") return Response.json(state.profile);
      return new Response("not found", { status: 404 });
    },
  });
  cleanups.push(() => server.stop(true));
  return { state, url: `http://localhost:${server.port}` };
}

async function fresh(options: { access?: Partial<AccessSettings>; oidc?: boolean; skipSetup?: boolean } = {}) {
  const idp = await fakeProvider();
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
    access: options.access,
    oidc:
      options.oidc === false
        ? null
        : { discoveryUrl: `${idp.url}/.well-known/openid-configuration`, clientId: "tf", clientSecret: "s", name: "Acme SSO" },
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(path, init, { requestIP: () => ({ address: "203.0.113.9" }) });
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE_URL, ...headers },
      body: JSON.stringify(body),
    });
  if (!options.skipSetup) await post("/api/setup", { ...admin, token: setupToken });

  /** Runs the whole browser round trip and returns where the callback sends the browser, plus its cookies. */
  async function signInWithProvider() {
    const start = await post("/api/auth/sign-in/social", { provider: "oidc", callbackURL: "/", errorCallbackURL: "/login" });
    expect(start.status).toBe(200);
    const cookies = (start.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    const { url } = (await start.json()) as { url: string };
    const authorize = await fetch(url, { redirect: "manual" });
    const callback = new URL(authorize.headers.get("location")!);
    const done = await request(callback.pathname + callback.search, { headers: { cookie: cookies } });
    return {
      location: done.headers.get("location") ?? "",
      sessionCookie: (done.headers.getSetCookie?.() ?? []).some((c) => c.includes("session_token")),
      cookie: (done.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "),
    };
  }
  return { database, request, post, idp, signInWithProvider, setupToken };
}

test("OIDC settings need the discovery URL, client id and client secret together", () => {
  expect(parseOidcSettings({})).toBeNull();
  expect(parseOidcSettings({ OIDC_CLIENT_ID: "x" })).toBeNull();
  expect(
    parseOidcSettings({ OIDC_DISCOVERY_URL: " https://idp/.well-known/openid-configuration ", OIDC_CLIENT_ID: "id", OIDC_CLIENT_SECRET: "s", OIDC_NAME: "Acme" }),
  ).toEqual({ discoveryUrl: "https://idp/.well-known/openid-configuration", clientId: "id", clientSecret: "s", name: "Acme" });
  expect(parseOidcSettings({ OIDC_DISCOVERY_URL: "https://i/d", OIDC_CLIENT_ID: "id", OIDC_CLIENT_SECRET: "s" })?.name).toBe("OpenID");
});

test("a half-configured provider is reported, none at all is silent", () => {
  expect(oidcWarnings({})).toEqual([]);
  expect(oidcWarnings({ OIDC_CLIENT_ID: "id" })[0]).toContain("OIDC_DISCOVERY_URL");
});

test("without OIDC settings there is no button and no active route", async () => {
  const { request, post } = await fresh({ oidc: false });
  const config = await (await request("/api/config")).json();
  expect(config.oidc).toBeNull();
  expect((await post("/api/auth/sign-in/social", { provider: "oidc", callbackURL: "/" })).status).toBeGreaterThanOrEqual(400);
  const callback = await request("/api/auth/callback/oidc?code=a&state=b");
  expect(callback.headers.getSetCookie()).toEqual([]);
  expect(callback.headers.get("location") ?? "").toContain("error");
});

test("with OIDC settings the config carries the display name only", async () => {
  const { request } = await fresh();
  const config = await (await request("/api/config")).json();
  expect(config.oidc).toEqual({ name: "Acme SSO" });
});

test("first sign-in creates the account when sign-up is open", async () => {
  const { signInWithProvider, database } = await fresh({ access: { allowSignup: true } });
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(true);
  expect(result.location).not.toContain("error");
  const [row] = await database.db.select().from(user).where(eq(user.email, "grace@example.com"));
  expect(row.name).toBe("Grace Hopper");
  expect(row.role).toBe("user");
});

test("first sign-in is refused when sign-up is closed", async () => {
  const { signInWithProvider, database } = await fresh();
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(false);
  expect(result.location).toContain("error=signup_disabled");
  expect(await database.db.select().from(user).where(eq(user.email, "grace@example.com"))).toHaveLength(0);
});

test("a verified e-mail is attached to the existing account, even with sign-up closed", async () => {
  const { signInWithProvider, database, idp } = await fresh();
  idp.state.profile.email = admin.email;
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(true);
  expect(await database.db.select().from(user)).toHaveLength(1);
  const accounts = await database.db.select().from(account);
  expect(accounts.map((a) => a.providerId).sort()).toEqual(["credential", "oidc"]);
});

test("an unverified e-mail is never attached", async () => {
  const { signInWithProvider, database, idp } = await fresh({ access: { allowSignup: true } });
  idp.state.profile.email = admin.email;
  idp.state.profile.email_verified = false;
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(false);
  expect(await database.db.select().from(user)).toHaveLength(1);
  expect(await database.db.select().from(account).where(eq(account.providerId, "oidc"))).toHaveLength(0);
});

test("OIDC works when password sign-in is off", async () => {
  const { signInWithProvider } = await fresh({ access: { allowSignup: true, passwordLogin: false } });
  expect((await signInWithProvider()).sessionCookie).toBe(true);
});

test("while no account exists, the first sign-in does not create one: setup stays open", async () => {
  const { signInWithProvider, database, post, setupToken } = await fresh({ access: { allowSignup: true }, skipSetup: true });
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(false);
  expect(await database.db.select().from(user)).toHaveLength(0);
  expect((await post("/api/setup", { ...admin, token: setupToken })).status).toBe(200);
  const [first] = await database.db.select().from(user);
  expect(first.role).toBe("admin");
});

test("with sign-up open, a provider is not attached to an existing unverified account", async () => {
  const { signInWithProvider, database, idp } = await fresh({ access: { allowSignup: true } });
  idp.state.profile.email = admin.email;
  const result = await signInWithProvider();
  expect(result.sessionCookie).toBe(false);
  expect(await database.db.select().from(user)).toHaveLength(1);
  expect(await database.db.select().from(account).where(eq(account.providerId, "oidc"))).toHaveLength(0);
});

test("a user created by the identity provider gets exactly one Default workspace", async () => {
  const { signInWithProvider, database } = await fresh({ access: { allowSignup: true } });
  await signInWithProvider();
  const [row] = await database.db.select().from(user).where(eq(user.email, "grace@example.com"));
  const rows = await database.db
    .select({ name: workspace.name, color: workspace.color, role: workspaceMember.role })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, row.id));
  expect(rows).toEqual([{ name: "Personnel", color: "blue", role: "owner" }]);
});

test("a user of the identity provider has no password until the command line gives one", async () => {
  const { signInWithProvider, database, request } = await fresh({ access: { allowSignup: true } });
  const me = async (cookie: string) => (await (await request("/api/me", { headers: { cookie } })).json()).user;
  expect((await me((await signInWithProvider()).cookie)).hasPassword).toBe(false);

  expect((await runResetPassword(database, "grace@example.com", "a brand new password")).ok).toBe(true);
  // The reset signed the user out everywhere.
  expect((await me((await signInWithProvider()).cookie)).hasPassword).toBe(true);
});

test("a user without password lengthens a session only within 10 minutes of signing in", async () => {
  const f = await fresh({ access: { allowSignup: true } });
  const { cookie } = await f.signInWithProvider();
  const change = (body: object) => f.post("/api/me/session-limits", body, { cookie });
  const me = async () => (await (await f.request("/api/me/session", { headers: { cookie } })).json()) as { confirm: string; max: string };
  expect((await me()).confirm).toBe("recent");

  const signedInAgo = (minutes: number) => f.database.db.update(session).set({ createdAt: new Date(Date.now() - minutes * 60_000) });
  await signedInAgo(10);
  const late = await change({ sessionMax: "30d" });
  expect([late.status, await late.json()]).toEqual([403, { error: "recent_sign_in_required" }]);
  // A password it does not have changes nothing.
  expect((await change({ sessionMax: "30d", password: "correct horse battery" })).status).toBe(403);
  expect((await me()).max).toBe("7d");
  // Shortening never needs it.
  expect((await change({ sessionMax: "1d" })).status).toBe(200);

  await signedInAgo(9);
  expect((await change({ sessionMax: "30d" })).status).toBe(200);
  expect((await me()).max).toBe("30d");
});

test("the provider tokens are never readable in the database, those stored before included", async () => {
  const { signInWithProvider, database } = await fresh({ access: { allowSignup: true } });
  const stored = async () => (await database.db.select().from(account).where(eq(account.providerId, "oidc")))[0];
  const readable = async () => {
    const { accessToken, refreshToken, idToken } = await stored();
    // "tok" is what the provider gives; a signed token starts with "eyJ".
    return [accessToken, refreshToken, idToken].filter((t) => t !== null && (t === "tok" || t.startsWith("eyJ") || t.startsWith("former-")));
  };

  expect((await signInWithProvider()).sessionCookie).toBe(true);
  expect(await readable()).toEqual([]);
  expect((await stored()).idToken).toBeNull();
  expect((await stored()).accessToken).not.toBeNull();

  // A row as written before: everything in clear.
  await database.db
    .update(account)
    .set({ accessToken: "former-access", refreshToken: "former-refresh", idToken: "eyJformer.id.token" })
    .where(eq(account.providerId, "oidc"));
  expect((await signInWithProvider()).sessionCookie).toBe(true);
  expect(await readable()).toEqual([]);
  expect((await stored()).idToken).toBeNull();
});
