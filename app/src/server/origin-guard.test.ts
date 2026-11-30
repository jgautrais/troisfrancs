import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { isAuthPath } from "./origin-guard";
import { createTestDatabase } from "./test-db";

const BASE_URL = "http://tf.test";
const FOREIGN = "https://evil.example";
const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");

const testDb = await createTestDatabase();
const database = createDb(testDb.url);
await runMigrations(database);
afterAll(async () => {
  await database.close();
  await testDb.drop();
}, 30_000);

const app = createApp({
  version: "test",
  webRoot,
  database,
  baseUrl: BASE_URL,
  secret: "test-secret-test-secret-test-secret-0123",
  setupToken: "TESTTOKEN123",
});

/**
 * Every route that may change data and is registered in the app, whoever mounted it, except `/api/auth/*` (Better Auth).
 * Any method but GET/HEAD counts, unknown ones too; `ALL` entries (`app.all`, `app.use`) are tried as POST.
 * `ALL` entries outside `/api` (the static files, the page guard) serve pages, not data: they are left out.
 */
function writeRoutes() {
  const seen = new Map<string, { method: string; path: string }>();
  for (const r of app.routes) {
    if (r.method === "GET" || r.method === "HEAD") continue;
    if (r.method === "ALL" && !r.path.startsWith("/api")) continue;
    if (isAuthPath(r.path)) continue;
    const method = r.method === "ALL" ? "POST" : r.method;
    // `:id` and `*` become a dummy value: a path that matches the route.
    const path = r.path.replace(/:[^/]+/g, "x").replace(/\*/g, "x");
    seen.set(`${method} ${path}`, { method, path });
  }
  return [...seen.values()];
}

test("the enumeration finds the write routes of the app (guard against an empty list)", () => {
  const routes = writeRoutes();
  expect(routes.length).toBeGreaterThan(0);
  const keys = routes.map((r) => `${r.method} ${r.path}`);
  expect(keys).toContain("POST /api/setup");
  expect(keys).toContain("POST /api/workspaces");
});

test("every write route refuses a foreign Origin, whatever its path", async () => {
  for (const { method, path } of writeRoutes()) {
    const variants: Record<string, string>[] = [{ origin: FOREIGN, "content-type": "application/json" }, { origin: FOREIGN, "content-type": "text/plain" }, {}];
    for (const headers of variants) {
      const res = await app.request(path, { method, headers, body: "{}" });
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect(await res.json()).toEqual({ error: "forbidden_origin" });
    }
  }
});

test("a write request must carry JSON (or nothing), even from the app itself", async () => {
  const res = await app.request("/api/me/locale", { method: "POST", headers: { origin: BASE_URL, "content-type": "text/plain" }, body: "{}" });
  expect(res.status).toBe(415);
  expect(await res.json()).toEqual({ error: "unsupported_media_type" });
  // Past the guard (no session here): the route itself answers.
  const accepted: Record<string, string>[] = [{ origin: BASE_URL, "content-type": "application/json; charset=utf-8" }, { origin: BASE_URL }];
  for (const headers of accepted) {
    expect((await app.request("/api/me/locale", { method: "POST", headers, body: "{}" })).status).toBe(401);
  }
});

test("reading needs neither the Origin nor JSON", async () => {
  expect((await app.request("/api/health", { headers: { origin: FOREIGN } })).status).toBe(200);
  expect((await app.request("/api/me", { method: "HEAD" })).status).toBe(401);
});

test("an unknown path under /api is guarded too", async () => {
  const res = await app.request("/api/nothing-here", { method: "POST", headers: { origin: FOREIGN } });
  expect(res.status).toBe(403);
});

test("/api/auth/* is left to Better Auth", async () => {
  const res = await app.request("/api/auth/sign-out", { method: "POST", headers: { origin: FOREIGN, "content-type": "application/json" }, body: "{}" });
  expect(await res.text()).not.toContain("forbidden_origin");
});
