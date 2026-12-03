import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createAuth } from "../auth";
import { createTestDatabase } from "../test-db";
import { devFixtures } from "./dev-fixtures";
import { loadFixtures, resolveDates, validateCategories, validateOperations } from "./fixtures";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";

const today = new Date("2026-03-15T21:45:10Z");
const day = (offset: number) => new Date(today.getTime() - 21 * 3_600_000 - 45 * 60_000 - 10_000 + offset * 86_400_000).toISOString().slice(0, 10);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

type Row = { workspace: string; account: string; currency: string; date: string; amount: number; cleared: boolean; description: string };
const rows = async () =>
  (await database.db.execute(sql`
    select w.name as workspace, a.name as account, a.currency, o.date::text as date, o.amount::int as amount, o.cleared, o.description
    from operation o join financial_account a on a.id = o.account_id join workspace w on w.id = o.workspace_id
    order by o.date, o.id`)) as unknown as Row[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDb(testDb.url);
  await runMigrations(database);
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  await loadFixtures(database, devFixtures, { today, auth });
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

test("the development seed loads about three months of operations on every sample account", async () => {
  const all = await rows();
  expect(all.length).toBeGreaterThan(60);
  const accounts = new Set(all.map((r) => `${r.workspace}/${r.account}`));
  expect(accounts).toEqual(new Set(["Personnel/Compte courant", "Personnel/Livret A", "Personnel/Carte de crédit", "Personnel/Travel USD", "Association/Trésorerie", "Association/Caisse"]));
  const oldest = all[0].date;
  expect(oldest >= day(-95) && oldest <= day(-80)).toBe(true);
});

test("the relative dates give cleared, uncleared, overdue, within 7 days and later operations", async () => {
  const all = await rows();
  expect(all.some((r) => r.cleared && r.date < day(0))).toBe(true);
  expect(all.some((r) => !r.cleared && r.date < day(0))).toBe(true); // overdue
  expect(all.some((r) => !r.cleared && r.date >= day(0) && r.date <= day(7))).toBe(true);
  expect(all.some((r) => r.date > day(7))).toBe(true);
  expect(all.some((r) => r.description === "Loyer" && r.date > day(7) && r.date <= day(45))).toBe(true); // next month's rent
  expect(all.every((r) => !r.cleared || r.date <= day(0))).toBe(true); // nothing in the future is cleared
});

test("the seed follows the rules of the service: bounds, descriptions, one currency per account", async () => {
  const set = resolveDates(devFixtures.tables!.operation, today) as Record<string, unknown>[];
  expect(() => validateOperations(set)).not.toThrow();
  const all = await rows();
  for (const r of all) {
    expect(Number.isInteger(r.amount) && r.amount !== 0).toBe(true);
    expect(r.description.length >= 1 && r.description.length <= 200).toBe(true);
  }
  expect(new Set(all.filter((r) => r.account === "Travel USD").map((r) => r.currency))).toEqual(new Set(["USD"]));
});

test("balances come out as expected: a USD account and a negative one", async () => {
  const balances = (await database.db.execute(sql`
    select a.name, a.opening_balance::int + coalesce(sum(o.amount), 0)::int as balance,
           a.opening_balance::int + coalesce(sum(o.amount) filter (where o.cleared), 0)::int as cleared
    from financial_account a left join operation o on o.account_id = a.id group by a.id order by a.name`)) as unknown as { name: string; balance: number; cleared: number }[];
  const byName = Object.fromEntries(balances.map((b) => [b.name, b]));
  expect(byName["Carte de crédit"].balance).toBeLessThan(0);
  expect(byName["Travel USD"].balance).toBeGreaterThan(0);
  expect(balances.map((b) => [b.name, b.balance, b.cleared])).toEqual(EXPECTED_BALANCES);
});

// Name, balance, cleared balance (minor units): opening balance plus the operations, worked out by hand.
const EXPECTED_BALANCES: [string, number, number][] = [
  ["Caisse", 28_750, 31_250],
  ["Carte de crédit", -34_475, -25_235],
  ["Compte courant", 425_567, 366_455],
  ["Livret A", 911_275, 891_275],
  ["Travel USD", 90_050, 126_050],
  ["Trésorerie", 518_400, 539_200],
];

type CatRow = { workspace: string; category: string; swatch: string; subcategory: string | null };
const categoryRows = async () =>
  (await database.db.execute(sql`
    select w.name as workspace, c.name as category, c.swatch, s.name as subcategory
    from category c join workspace w on w.id = c.workspace_id left join subcategory s on s.category_id = c.id
    order by c.name, s.name`)) as unknown as CatRow[];

test("the sample workspace has 6 to 8 categories with varied swatches, one shared, and some subcategories", async () => {
  const all = await categoryRows();
  expect(new Set(all.map((r) => r.workspace))).toEqual(new Set(["Personnel"]));
  const categories = new Map(all.map((r) => [r.category, r.swatch]));
  expect(categories.size).toBeGreaterThanOrEqual(6);
  expect(categories.size).toBeLessThanOrEqual(8);
  const swatches = [...categories.values()];
  expect(new Set(swatches).size).toBeGreaterThanOrEqual(4);
  expect(new Set(swatches).size).toBeLessThan(swatches.length); // at least one duplicate
  expect(all.filter((r) => r.subcategory !== null).length).toBeGreaterThanOrEqual(3);
  expect(all.filter((r) => r.subcategory !== null).map((r) => `${r.category}/${r.subcategory}`)).toContain("Santé/Pharmacie");
});

test("operations come in three states and about a quarter have no category", async () => {
  const [counts] = (await database.db.execute(sql`
    select count(*)::int as total,
           count(*) filter (where category_id is null)::int as none,
           count(*) filter (where category_id is not null and subcategory_id is null)::int as category_only,
           count(*) filter (where subcategory_id is not null)::int as sub
    from operation o join workspace w on w.id = o.workspace_id where w.name = 'Personnel'`)) as unknown as { total: number; none: number; category_only: number; sub: number }[];
  expect(counts.category_only).toBeGreaterThan(0);
  expect(counts.sub).toBeGreaterThan(0);
  const share = counts.none / counts.total;
  expect(share >= 0.2 && share <= 0.3).toBe(true);
});

test("operations carry a category that fits their description", async () => {
  const rowsOf = async (description: string) =>
    (await database.db.execute(sql`
      select distinct c.name as category, s.name as subcategory from operation o
      left join category c on c.id = o.category_id left join subcategory s on s.id = o.subcategory_id where o.description = ${description}`)) as unknown as { category: string | null; subcategory: string | null }[];
  expect(await rowsOf("Loyer")).toEqual([{ category: "Logement", subcategory: null }]);
  expect(await rowsOf("Pharmacie")).toEqual([{ category: "Santé", subcategory: "Pharmacie" }]);
  expect(await rowsOf("Salaire")).toEqual([{ category: null, subcategory: null }]);
});

test("a new workspace has no category", async () => {
  const [row] = (await database.db.execute(sql`select count(*)::int as n from category c join workspace w on w.id = c.workspace_id where w.name <> 'Personnel'`)) as unknown as { n: number }[];
  expect(row.n).toBe(0);
});

test("the category rows of the seed pass the validation of the loader", () => {
  expect(() => validateCategories(devFixtures.tables!.category, devFixtures.tables!.subcategory)).not.toThrow();
});
