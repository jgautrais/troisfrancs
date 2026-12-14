import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";
import { runReset } from "./reset";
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

test("seed creates a sample account that can be reused, and is safe to run twice", async () => {
  await runMigrations(database);
  await runSeed(database, "development");
  await runSeed(database, "development");
  const rows = await database.db.execute(sql`select email, role from "user"`);
  expect(rows as unknown as object[]).toEqual([{ email: "sample@example.com", role: "user" }]);
});

test("reset refuses to run in production and leaves the data alone", async () => {
  await runMigrations(database);
  await runSeed(database, "development");
  await expect(runReset(database, "production")).rejects.toThrow(/production/);
  const rows = await database.db.execute(sql`select count(*)::int as n from "user"`);
  expect((rows as unknown as { n: number }[])[0].n).toBe(1);
});

test("reset erases the data and loads the sample data again", async () => {
  await runMigrations(database);
  await runSeed(database, "development");
  await database.db.execute(sql`insert into app_settings (key, value) values ('stale', 'x')`);
  await runReset(database, "development");
  const settings = await database.db.execute(sql`select key from app_settings where key = 'stale'`);
  expect((settings as unknown as object[]).length).toBe(0);
  const rows = await database.db.execute(sql`select email from "user"`);
  expect(rows as unknown as object[]).toEqual([{ email: "sample@example.com" }]);
});

test("the budgets migration applies on a database that already holds data, and leaves it alone", async () => {
  const own = await createTestDatabase();
  const database = createDb(own.url);
  try {
  const folder = mkdtempSync(join(tmpdir(), "drizzle-"));
  cpSync(new URL("../../../drizzle", import.meta.url).pathname, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const full = JSON.stringify(journal);
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < "0026");
  writeFileSync(journalPath, JSON.stringify(journal));
  await migrate(database.db, { migrationsFolder: folder });
  await database.db.execute(sql`insert into workspace (id, name, color) values ('w1', 'Personal', 'blue')`);
  await database.db.execute(sql`insert into category (id, workspace_id, name, swatch) values ('c1', 'w1', 'Food', 'blue')`);

  writeFileSync(journalPath, full);
  await migrate(database.db, { migrationsFolder: folder });

  const tables = await database.db.execute(sql`select count(*)::int as n from budget`);
  expect((tables as unknown as { n: number }[])[0].n).toBe(0);
  await database.db.execute(sql`insert into budget (id, workspace_id, category_id, currency, period, start_month) values ('b1', 'w1', 'c1', 'EUR', 'month', '2026-12')`);
  await database.db.execute(sql`insert into budget_revision (budget_id, month, amount) values ('b1', '2026-12', 100)`);
  await database.db.execute(sql`delete from category where id = 'c1'`);
  const left = await database.db.execute(sql`select (select count(*) from budget)::int as budgets, (select count(*) from budget_revision)::int as revisions`);
  expect(left as unknown as object[]).toEqual([{ budgets: 0, revisions: 0 }]);
  } finally {
    await database.close();
    await own.drop();
  }
});
