import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createAuth } from "../auth";
import { createTestDatabase } from "../test-db";
import { devFixtures, LONG_PAYEE } from "./dev-fixtures";
import { loadFixtures, resolveDates, validateCategories, validateOperations, validatePayees } from "./fixtures";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";

const today = new Date("2026-03-15T21:45:10Z");
const day = (offset: number) => new Date(today.getTime() - 21 * 3_600_000 - 45 * 60_000 - 10_000 + offset * 86_400_000).toISOString().slice(0, 10);

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;

type Row = { workspace: string; account: string; currency: string; date: string; amount: number; cleared: boolean; description: string | null };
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
    expect(r.description === null || (r.description.length >= 1 && r.description.length <= 200)).toBe(true);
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
  ["Compte courant", 420_967, 371_855],
  ["Livret A", 921_275, 891_275],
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
  expect(share >= 0.2 && share <= 0.32).toBe(true); // the sides of transfers never have a category
});

test("one category is mixed: it has both expenses and income", async () => {
  const rows = (await database.db.execute(sql`
    select c.name as category from operation o join category c on c.id = o.category_id
    group by c.name having min(o.amount) < 0 and max(o.amount) > 0`)) as unknown as { category: string }[];
  expect(rows.map((r) => r.category)).toEqual(["Santé"]);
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

const payeeRows = async () =>
  (await database.db.execute(sql`select p.name, w.name as workspace from payee p join workspace w on w.id = p.workspace_id order by p.name`)) as unknown as { name: string; workspace: string }[];

test("the sample workspace has about fifteen French payees, one with a name close to 100 characters", async () => {
  const all = await payeeRows();
  expect(new Set(all.map((r) => r.workspace))).toEqual(new Set(["Personnel", "Association"]));
  const personal = all.filter((r) => r.workspace === "Personnel");
  expect(personal.length >= 14 && personal.length <= 18).toBe(true);
  expect(personal.map((r) => r.name)).toEqual(expect.arrayContaining(["Carrefour", "Boulangerie Martin", "SNCF", "EDF", "Pharmacie du Centre", "Netflix", "Employeur SA", "Propriétaire"]));
  expect(personal.some((r) => r.name === LONG_PAYEE && r.name.length >= 90 && r.name.length <= 100)).toBe(true);
  expect(personal.some((r) => /[éèÉô]/.test(r.name))).toBe(true);
  expect(() => validatePayees(devFixtures.tables!.payee)).not.toThrow();
});

test("operations come in three states: description only, payee only and both; a third has no payee", async () => {
  const [c] = (await database.db.execute(sql`
    select count(*)::int as total,
           count(*) filter (where payee_id is null and description is not null)::int as description_only,
           count(*) filter (where payee_id is not null and description is null)::int as payee_only,
           count(*) filter (where payee_id is not null and description is not null)::int as both,
           count(*) filter (where payee_id is null and description is null and transfer_id is null)::int as neither
    from operation`)) as unknown as { total: number; description_only: number; payee_only: number; both: number; neither: number }[];
  expect(c.description_only).toBeGreaterThan(0);
  expect(c.payee_only).toBeGreaterThan(0);
  expect(c.both).toBeGreaterThan(0);
  expect(c.neither).toBe(0);
  const share = (c.total - c.payee_only - c.both) / c.total;
  expect(share >= 0.3 && share <= 0.4).toBe(true);
});

test("operations carry a payee that fits their description", async () => {
  const [row] = (await database.db.execute(sql`
    select count(*)::int as n from operation o join payee p on p.id = o.payee_id
    where (o.description = 'Loyer' and p.name <> 'Propriétaire') or (o.description = 'Billets de train' and p.name <> 'SNCF')`)) as unknown as { n: number }[];
  expect(row.n).toBe(0);
});

test("a workspace created after the fixtures has no payee", async () => {
  await database.db.execute(sql`insert into workspace (id, name, color) values ('Fresh0000001', 'Fresh', 'teal')`);
  const [row] = (await database.db.execute(sql`select count(*)::int as n from payee where workspace_id = 'Fresh0000001'`)) as unknown as { n: number }[];
  expect(row.n).toBe(0);
});

test("the development seed holds real transfers: two sides, consistent, EUR only, past, today, future, cleared, with and without description", async () => {
  const sides = (await database.db.execute(sql`
    select t.id, o.amount::int as amount, o.date::text as date, o.cleared, o.description, a.name as account, a.currency,
           o.category_id is null and o.payee_id is null as plain
    from transfer t join operation o on o.transfer_id = t.id join financial_account a on a.id = o.account_id
    order by t.id, o.amount`)) as unknown as { id: string; amount: number; date: string; cleared: boolean; description: string | null; account: string; currency: string; plain: boolean }[];
  const byTransfer = Map.groupBy(sides, (r) => r.id);
  expect(byTransfer.size).toBeGreaterThanOrEqual(4);
  for (const [source, target, ...rest] of byTransfer.values()) {
    expect(rest).toHaveLength(0);
    expect([source.amount < 0, target.amount > 0, -source.amount === target.amount]).toEqual([true, true, true]);
    expect([source.date, source.cleared, source.description]).toEqual([target.date, target.cleared, target.description]);
    expect(source.account).not.toBe(target.account);
    expect([source.currency, source.plain, target.plain]).toEqual([target.currency, true, true]);
    expect(source.currency).toBe("EUR");
  }
  const firsts = [...byTransfer.values()].map(([s]) => s);
  expect(firsts.some((s) => s.date > day(0))).toBe(true); // future
  expect(firsts.some((s) => s.date === day(0))).toBe(true); // today
  expect(firsts.some((s) => s.cleared)).toBe(true);
  expect(firsts.some((s) => s.description !== null)).toBe(true);
  expect(firsts.some((s) => s.description === null)).toBe(true);
  // No operation is a transfer written by hand any more.
  expect(all_descriptions(await rows()).filter((d) => d?.startsWith("Virement vers") || d?.startsWith("Virement depuis"))).toEqual([]);
});

const all_descriptions = (r: Row[]) => r.map((x) => x.description);
