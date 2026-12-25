import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { createAccount, createAuth } from "./auth";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { createRateLimitStore } from "./rate-limit-store";
import { createTestDatabase } from "./test-db";

const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");
writeFileSync(join(webRoot, "robots.txt"), "a static file");

const options = { version: "dev", webRoot, baseUrl: "http://tf.test", secret: "test-secret-test-secret-test-secret-0123", setupToken: "TESTTOKEN123" };

const testDb = await createTestDatabase();
const database = createDb(testDb.url);
await runMigrations(database);
const app = createApp({ database, ...options });
afterAll(async () => {
  await database.close();
  await testDb.drop();
}, 30_000);

const POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

const peer = { requestIP: () => ({ address: "127.0.0.1" }) };
const call = (path: string, init?: RequestInit) => app.request(path, init, peer);

function expectSecurityHeaders(res: Response, what: string) {
  expect(res.headers.get("x-content-type-options"), what).toBe("nosniff");
  expect(res.headers.get("referrer-policy"), what).toBe("same-origin");
  expect(res.headers.get("content-security-policy"), what).toBe(POLICY);
  // HTTPS is the business of the proxy: the app may be served in plain HTTP behind it.
  expect(res.headers.get("strict-transport-security"), what).toBeNull();
}

test("every answer carries the security headers: data, files, redirects and errors", async () => {
  const answers: [string, number, Response][] = [
    ["health", 200, await call("/api/health")],
    ["unknown API route", 404, await call("/api/nope")],
    ["refused write", 403, await call("/api/me/preferences", { method: "PATCH" })],
    ["authentication library", 200, await call("/api/auth/get-session")],
    ["redirect to setup", 302, await call("/")],
    ["page", 200, await call("/setup")],
    ["static file", 200, await call("/robots.txt")],
    ["no such route", 404, await call("/nope", { method: "POST" })],
  ];
  for (const [what, status, res] of answers) {
    expect(res.status, what).toBe(status);
    expectSecurityHeaders(res, what);
  }
});

test("a server error carries them too", async () => {
  const down = createDb("postgres://postgres:postgres@127.0.0.1:1/none", { connectTimeout: 1 });
  const res = await createApp({ database: down, ...options }).request("/api/setup/status");
  expect(res.status).toBe(500);
  expectSecurityHeaders(res, "500");
  expect(res.headers.get("cache-control")).toBe("no-store");
  await down.close();
});

test("no data answer may be kept, the files of the application may", async () => {
  for (const path of ["/api/health", "/api/config", "/api/me", "/api/nope", "/api/auth/get-session", "/api/auth/nope", "/api"]) {
    expect((await call(path)).headers.get("cache-control"), path).toBe("no-store");
  }
  for (const path of ["/robots.txt", "/setup"]) expect((await call(path)).headers.get("cache-control"), path).toBeNull();
});

test("signing out asks the browser to empty its cache, a refused sign-out does not", async () => {
  const auth = createAuth({ database, baseUrl: options.baseUrl, secret: options.secret, rateLimitStore: createRateLimitStore(database, 600) });
  await createAccount(auth, { name: "Ada", email: "ada@example.com", password: "a long enough password", role: "admin" });
  const headers = { origin: options.baseUrl, "content-type": "application/json" };
  const signedIn = await call("/api/auth/sign-in/email", { method: "POST", headers, body: JSON.stringify({ email: "ada@example.com", password: "a long enough password" }) });
  expect(signedIn.status).toBe(200);
  expect(signedIn.headers.get("clear-site-data")).toBeNull();
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const refused = await call("/api/auth/sign-out", { headers: { cookie } });
  expect(refused.ok).toBe(false);
  expect(refused.headers.get("clear-site-data")).toBeNull();

  const out = await call("/api/auth/sign-out", { method: "POST", headers: { ...headers, cookie }, body: "{}" });
  expect(out.status).toBe(200);
  expect(out.headers.get("clear-site-data")).toBe('"cache"');
  expect(out.headers.getSetCookie().join()).toContain("session_token");
});
