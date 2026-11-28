import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { createDb, type Database } from "./db";
import { runMigrations } from "./db/migrate";
import { createTestDatabase } from "./test-db";

const webRoot = mkdtempSync(join(tmpdir(), "web-"));
writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>shell</title>");
writeFileSync(join(webRoot, "robots.txt"), "User-agent: *");

const auth = {
  baseUrl: "http://tf.test",
  secret: "test-secret-test-secret-test-secret-0123",
  setupToken: "TESTTOKEN123",
};

const testDb = await createTestDatabase();
const database = createDb(testDb.url);
await runMigrations(database);
afterAll(async () => {
  await database.close();
  await testDb.drop();
}, 30_000);

test("health reports status and the build version when the database answers", async () => {
  const app = createApp({ version: "1.2.3", webRoot, database, ...auth });
  const res = await app.request("/api/health");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: "ok", version: "1.2.3" });
});

test("health answers 503 when the database is unreachable", async () => {
  const down: Database = createDb("postgres://postgres:postgres@127.0.0.1:1/none", { connectTimeout: 1 });
  const app = createApp({ version: "1.2.3", webRoot, database: down, ...auth });
  const res = await app.request("/api/health");
  expect(res.status).toBe(503);
  expect(await res.json()).toEqual({ status: "error", version: "1.2.3" });
  await down.close();
});

test("unknown api route returns a JSON 404", async () => {
  const app = createApp({ version: "dev", webRoot, database, ...auth });
  const res = await app.request("/api/nope");
  expect(res.status).toBe(404);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual({ error: "not_found" });
});

test("front routes fall back to index.html", async () => {
  const app = createApp({ version: "dev", webRoot, database, ...auth });
  const res = await app.request("/setup");
  expect(res.status).toBe(200);
  expect(await res.text()).toContain("<title>shell</title>");
});

test("static files are served as they are", async () => {
  const app = createApp({ version: "dev", webRoot, database, ...auth });
  const res = await app.request("/robots.txt");
  expect(await res.text()).toBe("User-agent: *");
});
