import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createDb, type Database } from "../db";
import { runMigrations } from "../db/migrate";
import { FIXTURE_TABLES } from "../db/fixtures";
import { createTestDatabase } from "../test-db";
import { generateOperations } from "./generate-operations";

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDb(testDb.url);
  await runMigrations(database);
}, 60_000);
afterAll(async () => {
  await database.close();
  await testDb.drop();
}, 60_000);

const rows = async <T>(query: ReturnType<typeof sql>) => [...(await database.db.execute(query))] as unknown as T[];
const SMALL = { accountSizes: [400, 250, 50] };

test("creates a workspace with the requested number of operations per account", async () => {
  const made = await generateOperations(database.db, { workspaceId: "ws_perf_a", ...SMALL });
  expect(made.accounts.map((a) => a.operations)).toEqual([400, 250, 50]);
  const counts = await rows<{ n: number }>(
    sql`select count(*)::int as n from operation where workspace_id = 'ws_perf_a' group by account_id order by n desc`,
  );
  expect(counts.map((c) => c.n)).toEqual([400, 250, 50]);
  expect(made.accounts.every((a) => a.id.length > 0)).toBe(true);
});

test("is deterministic: the same options give the same operations", async () => {
  await generateOperations(database.db, { workspaceId: "ws_perf_b", ...SMALL });
  const dump = (ws: string) =>
    rows<{ d: string }>(sql`
      select string_agg(o.amount || '|' || o.date || '|' || coalesce(o.description, '-') || '|' || coalesce(replace(o.payee_id, o.workspace_id, ''), '-') || '|' || o.cleared, ',' order by a.name, o.date, o.created_at, o.id) as d
      from operation o join financial_account a on a.id = o.account_id where o.workspace_id = ${ws}`);
  expect(await dump("ws_perf_a")).toEqual(await dump("ws_perf_b"));
});

test("the data is varied: both signs, cleared or not, past and future, accents, never a zero amount", async () => {
  const [r] = await rows<Record<string, number | boolean>>(sql`
    select count(*) filter (where amount > 0)::int as pos, count(*) filter (where amount < 0)::int as neg,
      count(*) filter (where amount = 0)::int as zero,
      count(*) filter (where cleared)::int as cleared, count(*) filter (where not cleared)::int as open, count(*) filter (where estimated)::int as estimated, count(*) filter (where estimated and cleared)::int as both,
      count(*) filter (where date < '2026-06-15')::int as past, count(*) filter (where date > '2026-06-15')::int as future,
      count(*) filter (where description ~ '[éèêàùçÉ]')::int as accents,
      count(distinct description)::int as labels,
      min(char_length(description))::int as shortest, max(char_length(description))::int as longest
    from operation where workspace_id = 'ws_perf_a'`);
  for (const k of ["pos", "neg", "cleared", "open", "past", "future", "accents"]) expect(r[k] as number).toBeGreaterThan(20);
  expect(r.estimated as number).toBeGreaterThan(0);
  expect(r.zero).toBe(0);
  expect(r.both).toBe(0);
  expect(r.labels as number).toBeGreaterThan(20);
  expect(r.shortest as number).toBeGreaterThanOrEqual(1);
  expect(r.longest as number).toBeLessThanOrEqual(200);
});

test("payees: a third of the operations have none, some with a payee have no description, every operation has one of the two", async () => {
  const [r] = await rows<Record<string, number>>(sql`
    select count(*)::int as total,
      count(*) filter (where payee_id is null)::int as no_payee,
      count(*) filter (where description is null)::int as no_description,
      count(*) filter (where description is null and payee_id is null)::int as neither,
      count(distinct payee_id)::int as payees
    from operation where workspace_id = 'ws_perf_a'`);
  expect(r.no_payee / r.total).toBeGreaterThan(0.25);
  expect(r.no_payee / r.total).toBeLessThan(0.4);
  expect(r.no_description / r.total).toBeGreaterThan(0.1);
  expect(r.neither).toBe(0);
  expect(r.payees).toBeGreaterThan(100);
});

test("a share of the operations are the two consistent sides of transfers", async () => {
  const [r] = await rows<Record<string, number>>(sql`
    select count(distinct transfer_id)::int as transfers, count(*)::int as sides,
      count(*) filter (where amount < 0)::int as sources, count(*) filter (where amount > 0)::int as targets,
      count(*) filter (where category_id is not null or payee_id is not null)::int as filed
    from operation where workspace_id = 'ws_perf_a' and transfer_id is not null`);
  expect(r.transfers).toBe(Math.floor(250 / 20));
  expect([r.sides, r.sources, r.targets, r.filed]).toEqual([2 * r.transfers, r.transfers, r.transfers, 0]);
  const [bad] = await rows<{ n: number }>(sql`
    select count(*)::int as n from operation s join operation t on t.transfer_id = s.transfer_id and t.amount > 0
    where s.workspace_id = 'ws_perf_a' and s.amount < 0
      and (s.amount <> -t.amount or s.date <> t.date or s.cleared <> t.cleared or s.estimated <> t.estimated or s.description is distinct from t.description or s.account_id = t.account_id)`);
  expect(bad.n).toBe(0);
});

test("the workspace can be removed with all its data", async () => {
  await generateOperations(database.db, { workspaceId: "ws_perf_c", accountSizes: [10] });
  await database.db.execute(sql`delete from workspace where id = 'ws_perf_c'`);
  const [r] = await rows<{ n: number }>(sql`select count(*)::int as n from operation where workspace_id = 'ws_perf_c'`);
  expect(r.n).toBe(0);
});

test("the generator is not part of the fixtures", () => {
  expect(Object.keys(FIXTURE_TABLES)).not.toContain("perf");
  for (const file of ["../db/fixtures.ts", "../db/dev-fixtures.ts", "../db/seed.ts"]) {
    expect(readFileSync(join(import.meta.dir, file), "utf8")).not.toMatch(/generate-operations|generateOperations/);
  }
});
