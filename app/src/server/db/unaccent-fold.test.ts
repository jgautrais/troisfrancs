import { afterAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createDb } from "./index";
import { runMigrations } from "./migrate";
import { createTestDatabase } from "../test-db";
import { foldName } from "../../web/lib/unaccent";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

test("the client name fold (payees and categories) equals lower(unaccent_immutable()) of the database on every character below U+2200", async () => {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const chars: string[] = [];
  for (let code = 1; code < 0x2200; code++) chars.push(String.fromCodePoint(code));
  // Each character alone, between letters (a rule never looks at its neighbours), and a few real names.
  const samples = [...chars.map((c) => `a${c}b`), "Bjørn", "Straße", "Œuvre", "Łódź", "L’épicerie", "Æble", "Đorđe", "naïve café"];
  const rows = (await database.db.execute(
    sql`select s, lower(unaccent_immutable(s)) as folded from unnest(${sql.raw(`array[${samples.map((s) => `'${s.replace(/'/g, "''")}'`).join(",")}]::text[]`)}) as s`,
  )) as unknown as { s: string; folded: string }[];
  expect(rows).toHaveLength(samples.length);
  const wrong = rows.filter((r) => foldName(r.s) !== r.folded).map((r) => `${JSON.stringify(r.s)}: ${JSON.stringify(foldName(r.s))} <> ${JSON.stringify(r.folded)}`);
  expect(wrong).toEqual([]);
});
