import { afterAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createDb } from "./db";
import { runMigrations } from "./db/migrate";
import { createRateLimitStore, signInRateLimitKey } from "./rate-limit-store";
import { createTestDatabase } from "./test-db";

const testDb = await createTestDatabase();
const database = createDb(testDb.url);
await runMigrations(database);
afterAll(async () => {
  await database.close();
  await testDb.drop();
}, 30_000);

const rows = async () => (await database.db.execute(sql`select key from rate_limit`)) as unknown as { key: string }[];

test("the long block only applies to password sign-in attempts", async () => {
  const store = createRateLimitStore(database, 600);
  const signIn = signInRateLimitKey("203.0.113.1");
  for (let i = 0; i < 5; i++) expect((await store.consume(signIn, { window: 60, max: 5 })).allowed).toBe(true);
  const blocked = await store.consume(signIn, { window: 60, max: 5 });
  expect(blocked).toEqual({ allowed: false, retryAfter: 600 });

  // Any other rule just waits for its own window to end.
  const other = "203.0.113.1|/change-password";
  for (let i = 0; i < 3; i++) expect((await store.consume(other, { window: 10, max: 3 })).allowed).toBe(true);
  const refused = await store.consume(other, { window: 10, max: 3 });
  expect(refused.allowed).toBe(false);
  expect(refused.retryAfter).toBeLessThanOrEqual(10);
});

test("a successful sign-in clears the counter", async () => {
  const store = createRateLimitStore(database, 600);
  const key = signInRateLimitKey("203.0.113.2");
  for (let i = 0; i < 4; i++) await store.consume(key, { window: 60, max: 5 });
  await store.reset(key);
  for (let i = 0; i < 5; i++) expect((await store.consume(key, { window: 60, max: 5 })).allowed).toBe(true);
});

test("stale rows are removed", async () => {
  const store = createRateLimitStore(database, 600);
  await database.db.execute(
    sql`insert into rate_limit (id, key, count, last_request) values ('old', 'old-key', 1, ${Date.now() - 3_600_000})`,
  );
  await store.consume("203.0.113.3|/sign-in/social", { window: 10, max: 3 });
  expect((await rows()).map((r) => r.key)).not.toContain("old-key");
});
