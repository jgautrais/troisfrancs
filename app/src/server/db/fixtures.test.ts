import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createAuth } from "../auth";
import { createTestDatabase } from "../test-db";
import { devFixtures, SEED_USER } from "./dev-fixtures";
import { loadFixtures, resolveDates, resolveRelativeDate, resolveSubcategories, validateCategories, validateFinancialAccounts } from "./fixtures";
import { runSeed } from "./seed";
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

const workspaceRows = async (email: string) =>
  (await database.db.execute(sql`
    select w.id, w.name, w.color, m.role from workspace w
    join workspace_member m on m.workspace_id = w.id join "user" u on u.id = m.user_id
    where u.email = ${email} order by w.name`)) as unknown as { id: string; name: string; color: string; role: string }[];

test("a set keeps the Default workspace of its account and adds the others without a duplicate", async () => {
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  await loadFixtures(database, devFixtures, { today, auth });
  const rows = await workspaceRows(SEED_USER.email);
  expect(rows.map((r) => [r.name, r.color, r.role])).toEqual([
    ["Association", "ochre", "owner"],
    ["Personnel", "blue", "owner"],
  ]);
});

test("a membership of an unknown workspace is refused with a clear message, before any insert", async () => {
  const before = (await database.db.execute(sql`select count(*)::int as n from workspace`)) as unknown as { n: number }[];
  await expect(
    loadFixtures(database, {
      tables: {
        workspace: [{ id: "NewOne000001", name: "Orphan test", color: "teal" }],
        workspace_member: [{ workspaceId: "Nowhere00001", userId: "x", role: "owner" }],
      },
    }),
  ).rejects.toThrow(/workspace "Nowhere00001", which is not a workspace of the set or of the database/);
  const after = (await database.db.execute(sql`select count(*)::int as n from workspace`)) as unknown as { n: number }[];
  expect(after[0].n).toBe(before[0].n);
});

test("a membership may reference a workspace already in the database", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  await loadFixtures(database, {
    accounts: [{ name: "Second", email: "second@example.com", password: "second-password", role: "user" }],
    tables: { workspace_member: [{ workspaceId: row.id, userId: { $user: "second@example.com" }, role: "owner" }] },
  }, { today, auth: createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" }) });
  expect((await workspaceRows("second@example.com")).map((r) => r.name)).toContain(row.name);
});

test("a reference to an account outside the set is refused", async () => {
  await expect(
    loadFixtures(database, { tables: { workspace_member: [{ workspaceId: (await workspaceRows(SEED_USER.email))[0].id, userId: { $user: "ghost@example.com" }, role: "owner" }] } }),
  ).rejects.toThrow(/no account "ghost@example.com"/);
});

test("a bad reference or date in a later table leaves the database untouched, accounts included", async () => {
  const counts = async () =>
    (await database.db.execute(sql`select (select count(*) from workspace)::int as w, (select count(*) from "user")::int as u`)) as unknown as { w: number; u: number }[];
  const before = await counts();
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  const set = (member: Record<string, unknown>) => ({
    accounts: [{ name: "Third", email: "third@example.com", password: "third-password", role: "user" as const }],
    tables: {
      workspace: [{ id: "Early0000001", name: "Early", color: "teal" }],
      workspace_member: [{ workspaceId: "Early0000001", role: "owner", ...member }],
    },
  });
  await expect(loadFixtures(database, set({ userId: { $user: "ghost@example.com" } }), { today, auth })).rejects.toThrow(/no account "ghost@example.com"/);
  await expect(loadFixtures(database, set({ userId: { $user: "third@example.com" }, createdAt: { $days: 1.5 } }), { today, auth })).rejects.toThrow(/\$days must be an integer/);
  expect(await counts()).toEqual(before);
});

test("the development seed gives exactly two workspaces and does not duplicate them when run again", async () => {
  const seedDb = await createTestDatabase();
  const seedDatabase = createDb(seedDb.url);
  try {
    await runMigrations(seedDatabase);
    await runSeed(seedDatabase, "test");
    await runSeed(seedDatabase, "test");
    const rows = (await seedDatabase.db.execute(sql`select w.name, w.color, m.role from workspace w join workspace_member m on m.workspace_id = w.id order by w.name`)) as unknown as { name: string; color: string; role: string }[];
    expect(rows).toEqual([
      { name: "Association", color: "ochre", role: "owner" },
      { name: "Personnel", color: "blue", role: "owner" },
    ]);
  } finally {
    await seedDatabase.close();
    await seedDb.drop();
  }
});

const sampleRow = { workspaceId: "W", name: "A", color: "blue", currency: "EUR", openingBalance: 0 };

test("sample accounts follow the rules of the API", () => {
  expect(() => validateFinancialAccounts([sampleRow, { ...sampleRow, workspaceId: "W2" }])).not.toThrow();
  expect(() => validateFinancialAccounts([sampleRow, { ...sampleRow, name: " a " }])).toThrow(/already used/);
  expect(() => validateFinancialAccounts([{ ...sampleRow, name: "x".repeat(41) }])).toThrow(/invalid name/);
  expect(() => validateFinancialAccounts([{ ...sampleRow, color: "crimson" }])).toThrow(/invalid color/);
  expect(() => validateFinancialAccounts([{ ...sampleRow, currency: "XXY" }])).toThrow(/invalid currency/);
  expect(() => validateFinancialAccounts([{ ...sampleRow, openingBalance: 1.5 }])).toThrow(/integer/);
  expect(() => validateFinancialAccounts([{ ...sampleRow, openingBalance: 10 ** 12 + 1 }])).toThrow(/bounds/);
});

test("the development seed loads sample accounts, with a USD one and a negative one", async () => {
  const seedDb = await createTestDatabase();
  const seedDatabase = createDb(seedDb.url);
  try {
    await runMigrations(seedDatabase);
    await runSeed(seedDatabase, "test");
    const rows = (await seedDatabase.db.execute(sql`
      select w.name as workspace, a.currency, a.opening_balance::int as balance from financial_account a join workspace w on w.id = a.workspace_id`)) as unknown as { workspace: string; currency: string; balance: number }[];
    expect(new Set(rows.map((r) => r.workspace))).toEqual(new Set(["Personnel", "Association"]));
    expect(rows.some((r) => r.currency === "USD")).toBe(true);
    expect(rows.some((r) => r.balance < 0)).toBe(true);
  } finally {
    await seedDatabase.close();
    await seedDb.drop();
  }
});

const countRows = async (table: string) =>
  ((await database.db.execute(sql.raw(`select count(*)::int as n from ${table}`))) as unknown as { n: number }[])[0].n;

test("an account row aimed at an unknown workspace is refused before anything is inserted, accounts included", async () => {
  const users = await countRows('"user"');
  const settings = await countRows("app_settings");
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  const row = { name: "A", color: "blue", currency: "EUR", openingBalance: 0 };
  for (const workspaceId of [{ $workspace: "Nowhere" }, "Nowhere00001"]) {
    await expect(
      loadFixtures(
        database,
        {
          accounts: [{ name: "Late", email: "late@example.com", password: "late-password-1", role: "user" }],
          tables: { app_settings: [{ key: "half", value: "v" }], financial_account: [{ ...row, workspaceId }] },
        },
        { today, auth },
      ),
    ).rejects.toThrow(/Nowhere/);
    expect(await countRows('"user"')).toBe(users);
    expect(await countRows("app_settings")).toBe(settings);
  }
});

test("a failure while inserting the tables leaves none of them half loaded", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  const settings = await countRows("app_settings");
  const account = { workspaceId: row.id, name: "Dup test", color: "blue", currency: "EUR", openingBalance: 0 };
  // The name is already taken in the database: the unique index refuses the row, after app_settings went in.
  await database.db.execute(sql`insert into financial_account (id, workspace_id, name, color, currency, opening_balance) values ('PreExisting01', ${row.id}, 'dup test', 'blue', 'EUR', 0)`);
  await expect(
    loadFixtures(database, { tables: { app_settings: [{ key: "half2", value: "v" }], financial_account: [account] } }, { today }),
  ).rejects.toThrow();
  expect(await countRows("app_settings")).toBe(settings);
});

test("the account name is stored cleaned, and the list order gives distinct creation dates", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  const base = { workspaceId: row.id, color: "blue", openingBalance: 0 };
  await loadFixtures(database, {
    tables: {
      financial_account: [
        { ...base, name: "  Spaced out  ", currency: "EUR" },
        { ...base, name: "Second order", currency: "USD" },
        { ...base, name: "Third order", currency: "JPY" },
      ],
    },
  }, { today });
  const rows = (await database.db.execute(sql`select name, currency from financial_account where workspace_id = ${row.id} order by created_at desc, id limit 3`)) as unknown as { name: string; currency: string }[];
  expect(rows.map((r) => r.currency)).toEqual(["JPY", "USD", "EUR"]);
  expect((await database.db.execute(sql`select 1 from financial_account where workspace_id = ${row.id} and name = 'Spaced out'`)) as unknown as unknown[]).toHaveLength(1);
});

test("operation rows reference their workspace and account by name, and dates are relative", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  await loadFixtures(database, {
    tables: {
      financial_account: [{ workspaceId: row.id, name: "Ops account", color: "blue", currency: "EUR", openingBalance: 0 }],
      operation: [
        { workspaceId: row.id, accountId: { $account: "Ops account" }, amount: -500, date: { $days: -1, $as: "date" }, description: "First" },
        { workspaceId: row.id, accountId: { $account: "ops ACCOUNT" }, amount: 1200, date: { $days: 2, $as: "date" }, description: " Second ", cleared: true },
      ],
    },
  }, { today });
  const rows = (await database.db.execute(sql`
    select o.amount::int as amount, to_char(o.date, 'YYYY-MM-DD') as date, o.description, o.cleared, a.name
    from operation o join financial_account a on a.id = o.account_id where o.workspace_id = ${row.id} and a.name = 'Ops account' order by o.created_at`)) as unknown as
    { amount: number; date: string; description: string; cleared: boolean; name: string }[];
  expect(rows).toEqual([
    { amount: -500, date: "2026-03-14", description: "First", cleared: false, name: "Ops account" },
    { amount: 1200, date: "2026-03-17", description: "Second", cleared: true, name: "Ops account" },
  ]);
});

test("a bad operation row is refused before anything is inserted", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  const settings = await countRows("app_settings");
  const ok = { workspaceId: row.id, accountId: { $account: "Ops account" }, amount: 1, date: "2026-03-01", description: "x" };
  for (const bad of [
    { amount: 0 },
    { amount: 10 ** 12 + 1 },
    { amount: 1.5 },
    { description: "" },
    { description: "y".repeat(201) },
    { date: "2026-13-45" },
    { accountId: { $account: "Missing" } },
    { workspaceId: undefined },
  ]) {
    await expect(
      loadFixtures(database, { tables: { app_settings: [{ key: "half3", value: "v" }], operation: [{ ...ok, ...bad }] } }, { today }),
    ).rejects.toThrow();
    expect(await countRows("app_settings")).toBe(settings);
  }
});

test("category, subcategory and operation rows reference each other by name", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  await loadFixtures(database, {
    tables: {
      financial_account: [{ workspaceId: row.id, name: "Cat account", color: "blue", currency: "EUR", openingBalance: 0 }],
      // Listed out of order on purpose: the loader inserts them in table order.
      operation: [
        { workspaceId: row.id, accountId: { $account: "Cat account" }, amount: -500, date: "2026-03-01", description: "Baguette", categoryId: { $category: "SANTÉ" }, subcategoryId: { $subcategory: "pharmacie" } },
        { workspaceId: row.id, accountId: { $account: "Cat account" }, amount: -700, date: "2026-03-02", description: "Plain" },
      ],
      subcategory: [{ workspaceId: row.id, categoryId: { $category: "Sante" }, name: "Pharmacie" }],
      category: [{ workspaceId: row.id, name: "Santé", swatch: "plum" }],
    },
  }, { today });
  const rows = (await database.db.execute(sql`
    select o.description, c.name as category, s.name as subcategory
    from operation o left join category c on c.id = o.category_id left join subcategory s on s.id = o.subcategory_id
    where o.workspace_id = ${row.id} and o.description in ('Baguette', 'Plain') order by o.description`)) as unknown as { description: string; category: string | null; subcategory: string | null }[];
  expect(rows).toEqual([
    { description: "Baguette", category: "Santé", subcategory: "Pharmacie" },
    { description: "Plain", category: null, subcategory: null },
  ]);
});

test("bad category rows are refused before anything is inserted", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  const settings = await countRows("app_settings");
  const cat = { workspaceId: row.id, name: "Loisirs", swatch: "blue" };
  const cases: Record<string, Record<string, unknown>[]>[] = [
    { category: [{ ...cat, name: "" }] },
    { category: [{ ...cat, name: "x".repeat(51) }] },
    { category: [{ ...cat, swatch: "crimson" }] },
    { category: [{ ...cat, workspaceId: undefined }] },
    { category: [cat, { ...cat, name: "LOISIRS" }] },
    { category: [cat, { ...cat, name: "Lôisirs" }] },
    { category: [cat], subcategory: [{ workspaceId: row.id, categoryId: { $category: "Absente" }, name: "x" }] },
    { category: [cat], subcategory: [{ workspaceId: row.id, categoryId: { $category: "Loisirs" }, name: "" }] },
    { category: [cat], subcategory: [{ workspaceId: row.id, categoryId: { $category: "Loisirs" }, name: "a" }, { workspaceId: row.id, categoryId: { $category: "loisirs" }, name: "A" }] },
    { category: [cat], subcategory: [{ workspaceId: row.id, categoryId: "raw", name: "a" }] },
    { category: [{ ...cat, workspaceId: "nowhere" }] },
  ];
  for (const tables of cases) {
    await expect(loadFixtures(database, { tables: { app_settings: [{ key: "half4", value: "v" }], ...tables } }, { today })).rejects.toThrow();
    expect(await countRows("app_settings")).toBe(settings);
  }
});

test("an operation row with a subcategory outside its category is refused", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  await expect(
    loadFixtures(database, {
      tables: {
        category: [{ workspaceId: row.id, name: "One", swatch: "blue" }, { workspaceId: row.id, name: "Two", swatch: "blue" }],
        subcategory: [{ workspaceId: row.id, categoryId: { $category: "One" }, name: "Inner" }],
        operation: [{ workspaceId: row.id, accountId: { $account: "Cat account" }, amount: 1, date: "2026-03-01", description: "x", categoryId: { $category: "Two" }, subcategoryId: { $subcategory: "Inner" } }],
      },
    }, { today }),
  ).rejects.toThrow(/not a subcategory of category/);
  expect(((await database.db.execute(sql`select 1 from category where name in ('One', 'Two')`)) as unknown as unknown[]).length).toBe(0);
});

test("payee rows are referenced by name, and an operation may have a payee and no description", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  await loadFixtures(database, {
    tables: {
      financial_account: [{ workspaceId: row.id, name: "Payee account", color: "blue", currency: "EUR", openingBalance: 0 }],
      // Listed out of order on purpose: the loader inserts them in table order.
      operation: [
        { workspaceId: row.id, accountId: { $account: "Payee account" }, amount: -500, date: "2026-03-01", payeeId: { $payee: "CAFÉ" } },
        { workspaceId: row.id, accountId: { $account: "Payee account" }, amount: -700, date: "2026-03-02", description: "Plain" },
      ],
      payee: [{ workspaceId: row.id, name: " Café " }],
    },
  }, { today });
  const rows = (await database.db.execute(sql`
    select o.description, p.name as payee from operation o left join payee p on p.id = o.payee_id
    where o.workspace_id = ${row.id} and o.account_id = (select id from financial_account where name = 'Payee account' and workspace_id = ${row.id})
    order by o.amount`)) as unknown as { description: string | null; payee: string | null }[];
  expect(rows).toEqual([
    { description: "Plain", payee: null },
    { description: null, payee: "Café" },
  ]);
});

test("bad payee rows are refused before anything is inserted", async () => {
  const [row] = await workspaceRows(SEED_USER.email);
  const settings = await countRows("app_settings");
  const pay = { workspaceId: row.id, name: "Café" };
  const op = { workspaceId: row.id, accountId: { $account: "Payee account" }, amount: 1, date: "2026-03-01" };
  const cases: Record<string, Record<string, unknown>[]>[] = [
    { payee: [{ ...pay, name: "" }] },
    { payee: [{ ...pay, name: "x".repeat(101) }] },
    { payee: [{ ...pay, workspaceId: undefined }] },
    { payee: [pay, { ...pay, name: "CAFE" }] },
    { payee: [{ ...pay, workspaceId: "nowhere" }] },
    { payee: [pay], operation: [{ ...op }] },
    { payee: [pay], operation: [{ ...op, payeeId: { $payee: "Absent" } }] },
    { payee: [pay], operation: [{ ...op, payeeId: "raw" }] },
  ];
  for (const tables of cases) {
    await expect(loadFixtures(database, { tables: { app_settings: [{ key: "half5", value: "v" }], ...tables } }, { today })).rejects.toThrow();
    expect(await countRows("app_settings")).toBe(settings);
  }
});

test("category names are keyed like the unique index: ø is o, ß is ss, a curly apostrophe is straight, inner spaces collapse", () => {
  const row = (name: string) => ({ name, swatch: "blue", workspaceId: "w" });
  for (const [a, b] of [["Bjørn", "Bjorn"], ["Straße", "STRASSE"], ["L’épicerie", "L'epicerie"], ["Café du coin", "cafe   du coin"]]) {
    expect(() => validateCategories([row(a), row(b)], [])).toThrow(/already used/);
  }
  const sub = (name: string) => ({ name, workspaceId: "w", categoryId: { $category: "Bjørn" } });
  expect(() => validateCategories([row("Bjørn")], [sub("Straße"), sub("strasse")])).toThrow(/already used/);
});

test("a $category reference resolves whatever the spaces, accents and case it is typed with", () => {
  const sub = { name: "Petit noir", workspaceId: "w", categoryId: { $category: "cafe   DU coin" } };
  const resolved = resolveSubcategories([sub], [{ id: "c1", name: "Café du coin", workspaceId: "w" }], []);
  expect(resolved[0].categoryId).toBe("c1");
});

test("a Schedule the service refuses fails the whole load, rows of the tables included", async () => {
  const auth = createAuth({ database, baseUrl: "http://localhost:3000", secret: "fixtures-test-secret-fixtures-test-00" });
  const before = (await database.db.execute(sql`select count(*)::int as n from financial_account`)) as unknown as { n: number }[];
  await expect(
    loadFixtures(
      database,
      {
        accounts: [{ name: "Sched", email: "sched@example.com", password: "sched-password", role: "user" }],
        tables: { financial_account: [{ workspaceId: { $workspace: "Personnel" }, name: "Sched account", color: "blue", currency: "EUR", openingBalance: 0 }] },
        schedules: [{ workspaceId: { $workspace: "Personnel" }, accountId: { $account: "Sched account" }, startDate: { $days: 0, $as: "date" }, frequency: "fortnight", amount: -100, description: "X" }],
      },
      { today, auth },
    ),
  ).rejects.toThrow(/schedule #1: refused by the schedule service \(invalid_frequency\)/);
  const after = (await database.db.execute(sql`select count(*)::int as n from financial_account`)) as unknown as { n: number }[];
  expect(after[0].n).toBe(before[0].n);
});
