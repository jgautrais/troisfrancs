import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";
import { runSeed } from "./seed";
import { createTestDatabase } from "../test-db";

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDb(testDb.url);
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

const appliedCount = async () => {
  const rows = await database.db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
  return (rows as unknown as { n: number }[])[0].n;
};

test("migrations apply on an empty database and are not replayed on restart", async () => {
  await runMigrations(database);
  const first = await appliedCount();
  expect(first).toBeGreaterThan(0);

  await database.db.execute(sql`insert into app_settings (key, value) values ('k', 'v')`);
  await runMigrations(database);

  expect(await appliedCount()).toBe(first);
  const rows = await database.db.execute(sql`select value from app_settings where key = 'k'`);
  expect((rows as unknown as { value: string }[])[0].value).toBe("v");
});

test("seed refuses to run in production", async () => {
  await expect(runSeed(database, "production")).rejects.toThrow(/production/);
});

test("seed runs outside production", async () => {
  await runSeed(database, "development");
});
