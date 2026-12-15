import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createAuth } from "../auth";
import { createTestDatabase } from "../test-db";
import { trackActiveBudgets, trackBudgets } from "../workspaces/budget-tracking";
import { createScope } from "../workspaces/scoped";
import { devFixtures } from "./dev-fixtures";
import { loadFixtures } from "./fixtures";
import { createDb, type Database } from "./index";
import { runMigrations } from "./migrate";
import { runSeed } from "./seed";

const today = new Date("2026-03-15T12:00:00Z");
const TODAY = "2026-03-15";

let testDb: Awaited<ReturnType<typeof createTestDatabase>>;
let database: Database;
let workspaceId: string;

type BudgetRow = { id: string; target: string; period: string; currency: string; start: string; revisions: number; account_currency: string | null };
const budgets = async () =>
  (await database.db.execute(sql`
    select b.id, coalesce(c.name, p.name || ' > ' || s.name) as target, b.period, b.currency, b.start_month as start,
      (select count(*)::int from budget_revision r where r.budget_id = b.id) as revisions,
      (select a.currency from budget_revision r join financial_account a on a.id = r.account_id where r.budget_id = b.id limit 1) as account_currency
    from budget b left join category c on c.id = b.category_id
    left join subcategory s on s.id = b.subcategory_id left join category p on p.id = s.category_id
    order by 2`)) as unknown as BudgetRow[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  database = createDb(testDb.url);
  await runMigrations(database);
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  await loadFixtures(database, devFixtures, { today, auth });
  workspaceId = ((await database.db.execute(sql`select id from workspace where name = 'Personnel'`)) as unknown as { id: string }[])[0].id;
});

afterAll(async () => {
  await database.close();
  await testDb.drop();
});

test("the development seed creates the sample Budgets, projected ones on an account of their currency", async () => {
  const all = await budgets();
  expect(all.map((b) => [b.target, b.period, b.currency])).toEqual([
    ["Abonnements", "month", "EUR"],
    ["Courses", "month", "EUR"],
    ["Logement", "month", "EUR"],
    ["Logement > Énergie", "month", "EUR"],
    ["Loisirs", "year", "EUR"],
    ["Restaurants", "month", "EUR"],
    ["Transports", "month", "EUR"],
  ]);
  expect(all.every((b) => b.start === "2026-01")).toBe(true);
  expect(all.filter((b) => b.account_currency !== null).every((b) => b.account_currency === b.currency)).toBe(true);
  expect(all.filter((b) => b.account_currency !== null).map((b) => b.target)).toEqual(["Abonnements", "Courses", "Logement", "Logement > Énergie"]);
  expect(all.find((b) => b.target === "Loisirs")!.revisions).toBe(2);
});

test("the sample shows a Budget over its amount, a measuring one and an inactive one", async () => {
  const scope = createScope(database, workspaceId);
  const names = new Map((await scope.categories.list()).map((c) => [c.id, c.name]));
  const all = await scope.budgets.list();
  const nameOf = (id: string) => names.get(all.find((b) => b.id === id)!.categoryId ?? "") ?? "";
  const out = await trackBudgets(scope, { year: "2026", today: TODAY });
  if (!out.ok) throw new Error(out.error);
  const march = (name: string) => out.value.budgets.find((b) => nameOf(b.id) === name)?.months.find((m) => m.month === "2026-03");
  // A single bill is above 30.00: the subscriptions are over, in at least one month of the sample.
  const subscriptions = out.value.budgets.find((b) => nameOf(b.id) === "Abonnements")!;
  expect(subscriptions.months.some((m) => m.consumed > m.amount)).toBe(true);
  expect(march("Courses")!.remainder).not.toBeNull();
  expect(march("Transports")).toBeUndefined(); // inactive from the current month
  const active = await trackActiveBudgets(scope, { today: TODAY });
  if (!active.ok) throw new Error(active.error);
  expect(active.value.budgets).toHaveLength(6);
  const measuring = all.find((b) => nameOf(b.id) === "Restaurants")!;
  expect(measuring.revisions.every((r) => !r.projected && r.accountId === null)).toBe(true);
});

test("seeding twice leaves one set of Budgets", async () => {
  const before = (await budgets()).length;
  await runSeed(database, "development");
  expect((await budgets()).length).toBe(before);
});

test("a Budget whose category is unknown refuses the whole load", async () => {
  await expect(
    loadFixtures(database, { budgets: [{ workspaceId, category: "Nope", currency: "EUR", period: "month", revisions: [{ month: 0, amount: 100 }] }] }, { today }),
  ).rejects.toThrow(/category "Nope" matches 0/);
});
