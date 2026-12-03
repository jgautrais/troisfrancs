import { afterAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createDb } from "./index";
import { runMigrations } from "./migrate";
import { category, financialAccount, operation, subcategory, workspace } from "./schema";
import { generateId } from "../ids";
import { createTestDatabase } from "../test-db";

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  await Promise.all(cleanups.map((c) => c()));
}, 60_000);

async function fresh() {
  const testDb = await createTestDatabase();
  const database = createDb(testDb.url);
  await runMigrations(database);
  cleanups.push(async () => {
    await database.close();
    await testDb.drop();
  });
  const { db } = database;
  const ws = async (name = "W") => {
    const id = generateId();
    await db.insert(workspace).values({ id, name, color: "blue" });
    return id;
  };
  const cat = async (workspaceId: string, name: string) => {
    const id = generateId();
    await db.insert(category).values({ id, workspaceId, name, swatch: "blue" });
    return id;
  };
  const sub = async (workspaceId: string, categoryId: string, name: string) => {
    const id = generateId();
    await db.insert(subcategory).values({ id, workspaceId, categoryId, name });
    return id;
  };
  const op = async (workspaceId: string, extra: Partial<typeof operation.$inferInsert> = {}) => {
    const accountId = generateId();
    await db.insert(financialAccount).values({ id: accountId, workspaceId, name: `A${accountId}`, color: "blue", currency: "EUR", openingBalance: 0 });
    const id = generateId();
    await db.insert(operation).values({ id, workspaceId, accountId, amount: -100, date: "2026-03-01", description: "x", ...extra });
    return id;
  };
  const row = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0];
  return { database, db, ws, cat, sub, op, row };
}

/** The error of a rejected write, whatever the driver wraps it in. */
async function violation(write: () => Promise<unknown>): Promise<{ code?: string; constraint?: string }> {
  try {
    await write();
  } catch (error) {
    for (let e = error as { code?: string; constraint_name?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
      if (e.code) return { code: e.code, constraint: e.constraint_name };
    }
  }
  return {};
}

test("category names are unique per workspace regardless of case and accents", async () => {
  const { ws, cat } = await fresh();
  const [w1, w2] = [await ws(), await ws()];
  await cat(w1, "Santé");
  for (const name of ["sante", "SANTÉ", "Sante"]) {
    expect((await violation(() => cat(w1, name))).code).toBe("23505");
  }
  await cat(w1, "Loisirs");
  await cat(w2, "sante");
});

test("category names have 1 to 50 characters", async () => {
  const { ws, cat } = await fresh();
  const w = await ws();
  expect((await violation(() => cat(w, ""))).code).toBe("23514");
  expect((await violation(() => cat(w, "x".repeat(51)))).code).toBe("23514");
  await cat(w, "x");
  await cat(w, "y".repeat(50));
});

test("subcategory names are unique per category, and may repeat across categories", async () => {
  const { ws, cat, sub } = await fresh();
  const w = await ws();
  const [food, health] = [await cat(w, "Food"), await cat(w, "Health")];
  await sub(w, food, "Divers");
  expect((await violation(() => sub(w, food, "DIVERS"))).code).toBe("23505");
  expect((await violation(() => sub(w, food, "Dîvers"))).code).toBe("23505");
  await sub(w, health, "divers");
  expect((await violation(() => sub(w, health, ""))).code).toBe("23514");
  expect((await violation(() => sub(w, health, "x".repeat(51)))).code).toBe("23514");
});

test("an operation takes no subcategory without its category, nor one of another category", async () => {
  const { ws, cat, sub, op } = await fresh();
  const w = await ws();
  const [food, health] = [await cat(w, "Food"), await cat(w, "Health")];
  const bread = await sub(w, food, "Bread");
  expect((await violation(() => op(w, { subcategoryId: bread }))).constraint).toBe("operation_subcategory_needs_category");
  expect((await violation(() => op(w, { categoryId: health, subcategoryId: bread }))).code).toBe("23503");
  await op(w, { categoryId: food, subcategoryId: bread });
  await op(w, { categoryId: food });
  await op(w);
});

test("deleting a category empties both columns of its operations and removes its subcategories", async () => {
  const { db, ws, cat, sub, op, row } = await fresh();
  const w = await ws();
  const [food, health] = [await cat(w, "Food"), await cat(w, "Health")];
  const bread = await sub(w, food, "Bread");
  const pills = await sub(w, health, "Pills");
  const [withSub, withoutSub, other] = [
    await op(w, { categoryId: food, subcategoryId: bread }),
    await op(w, { categoryId: food }),
    await op(w, { categoryId: health, subcategoryId: pills }),
  ];
  await db.delete(category).where(eq(category.id, food));
  expect(await row(withSub)).toMatchObject({ categoryId: null, subcategoryId: null });
  expect(await row(withoutSub)).toMatchObject({ categoryId: null, subcategoryId: null });
  expect(await row(other)).toMatchObject({ categoryId: health, subcategoryId: pills });
  expect((await db.select().from(subcategory).where(eq(subcategory.categoryId, food))).length).toBe(0);
});

// The composite foreign key must clear only `subcategory_id`. A plain `ON DELETE SET NULL` clears every column of
// the key, so the operation would silently lose its category too: this test fails on that form.
test("deleting a subcategory keeps the category of its operations", async () => {
  const { db, ws, cat, sub, op, row } = await fresh();
  const w = await ws();
  const food = await cat(w, "Food");
  const [bread, milk] = [await sub(w, food, "Bread"), await sub(w, food, "Milk")];
  const [a, b] = [await op(w, { categoryId: food, subcategoryId: bread }), await op(w, { categoryId: food, subcategoryId: milk })];
  await db.delete(subcategory).where(eq(subcategory.id, bread));
  expect(await row(a)).toMatchObject({ categoryId: food, subcategoryId: null });
  expect(await row(b)).toMatchObject({ categoryId: food, subcategoryId: milk });
});

test("the constraint is the partial SET NULL form of PostgreSQL 15+", async () => {
  const { db } = await fresh();
  const rows = await db.execute(sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = 'operation_category_subcategory_fk'`);
  expect(String((rows as unknown as { def: string }[])[0].def)).toContain('ON DELETE SET NULL (subcategory_id)');
});

test("deleting a workspace deletes its categories and subcategories", async () => {
  const { db, ws, cat, sub, op } = await fresh();
  const [w, keep] = [await ws(), await ws()];
  const food = await cat(w, "Food");
  await sub(w, food, "Bread");
  await op(w, { categoryId: food });
  await cat(keep, "Food");
  await db.delete(workspace).where(eq(workspace.id, w));
  expect((await db.select().from(category)).map((c) => c.workspaceId)).toEqual([keep]);
  expect((await db.select().from(subcategory)).length).toBe(0);
});

// Why the migration is hand-edited: the form drizzle-kit generates (plain SET NULL) loses the category.
test("a plain SET NULL on the composite key would clear the category too", async () => {
  const { db, ws, cat, sub, op, row } = await fresh();
  await db.execute(sql`alter table operation drop constraint operation_category_subcategory_fk`);
  await db.execute(
    sql`alter table operation add constraint operation_category_subcategory_fk foreign key (category_id, subcategory_id) references subcategory (category_id, id) on delete set null`,
  );
  const w = await ws();
  const food = await cat(w, "Food");
  const bread = await sub(w, food, "Bread");
  const a = await op(w, { categoryId: food, subcategoryId: bread });
  await db.delete(subcategory).where(eq(subcategory.id, bread));
  expect(await row(a)).toMatchObject({ categoryId: null, subcategoryId: null });
});
