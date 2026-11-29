import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createAuth } from "../auth";
import { createTestDatabase } from "../test-db";
import { loadFixtures, resolveDates, resolveRelativeDate } from "./fixtures";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";

// A fixed "today" (evening, to prove that only the calendar day counts).
const today = new Date("2026-03-15T21:45:10Z");

test("a relative date is an offset in days from the injected today, at midnight UTC", () => {
  expect(resolveRelativeDate({ $days: 0 }, today)).toEqual(new Date("2026-03-15T00:00:00Z"));
  expect(resolveRelativeDate({ $days: -3 }, today)).toEqual(new Date("2026-03-12T00:00:00Z"));
  expect(resolveRelativeDate({ $days: 20 }, today)).toEqual(new Date("2026-04-04T00:00:00Z"));
});

test("a relative date crosses month and year boundaries", () => {
  expect(resolveRelativeDate({ $days: -15 }, new Date("2026-01-10T12:00:00Z"))).toEqual(new Date("2025-12-26T00:00:00Z"));
  expect(resolveRelativeDate({ $days: 1 }, new Date("2028-02-28T12:00:00Z"))).toEqual(new Date("2028-02-29T00:00:00Z"));
});

test("a relative date can set the time of day or become a plain date string", () => {
  expect(resolveRelativeDate({ $days: -1, $time: "09:30" }, today)).toEqual(new Date("2026-03-14T09:30:00Z"));
  expect(resolveRelativeDate({ $days: -1, $as: "date" }, today)).toBe("2026-03-14");
});

test("a malformed relative date is refused with its cause", () => {
  expect(() => resolveRelativeDate({ $days: 1.5 }, today)).toThrow(/\$days must be an integer/);
  expect(() => resolveRelativeDate({ $days: 1, $time: "25:00" }, today)).toThrow(/\$time must be HH:MM/);
});

test("dates are resolved at any depth and other values are left alone", () => {
  const rows = [{ a: 1, b: "x", c: null, d: { $days: -2 }, nested: { when: [{ $days: 1 }] } }];
  expect(resolveDates(rows, today)).toEqual([
    { a: 1, b: "x", c: null, d: new Date("2026-03-13T00:00:00Z"), nested: { when: [new Date("2026-03-16T00:00:00Z")] } },
  ]);
  const real = new Date("2020-01-01T00:00:00Z");
  expect((resolveDates({ real }, today) as { real: Date }).real).toBe(real);
});

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDb(testDb.url);
  await runMigrations(database);
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

test("loading inserts the rows and creates the accounts", async () => {
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  await loadFixtures(
    database,
    {
      accounts: [{ name: "Fixture Admin", email: "fixture@example.com", password: "fixture-password", role: "admin" }],
      tables: { app_settings: [{ key: "k1", value: "v1" }, { key: "k2", value: "v2" }] },
    },
    { today, auth },
  );
  const users = (await database.db.execute(sql`select email, role from "user"`)) as unknown as { email: string; role: string }[];
  expect(users).toEqual([{ email: "fixture@example.com", role: "admin" }]);
  const settings = (await database.db.execute(sql`select key from app_settings order by key`)) as unknown as { key: string }[];
  expect(settings.map((r) => r.key)).toEqual(["k1", "k2"]);
});

test("an unknown table is refused before anything is inserted", async () => {
  await expect(loadFixtures(database, { tables: { app_settings: [{ key: "k3", value: "v" }], nope: [{}] } })).rejects.toThrow(/unknown table "nope"/);
  const rows = (await database.db.execute(sql`select key from app_settings where key = 'k3'`)) as unknown as unknown[];
  expect(rows).toHaveLength(0);
});

test("accounts need an auth instance", async () => {
  await expect(
    loadFixtures(database, { accounts: [{ name: "X", email: "x@example.com", password: "long-enough-password", role: "user" }] }),
  ).rejects.toThrow(/need an auth instance/);
});
