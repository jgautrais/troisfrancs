import { afterAll, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { createDb } from "./index";
import { runMigrations } from "./migrate";
import { financialAccount, operation, payee, workspace } from "./schema";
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
  const ws = async () => {
    const id = generateId();
    await db.insert(workspace).values({ id, name: "W", color: "blue" });
    return id;
  };
  const pay = async (workspaceId: string, name: string) => {
    const id = generateId();
    await db.insert(payee).values({ id, workspaceId, name });
    return id;
  };
  const account = async (workspaceId: string) => {
    const id = generateId();
    await db.insert(financialAccount).values({ id, workspaceId, name: `A${id}`, color: "blue", currency: "EUR", openingBalance: 0 });
    return id;
  };
  const op = async (workspaceId: string, accountId: string, extra: Partial<typeof operation.$inferInsert> = {}) => {
    const id = generateId();
    await db.insert(operation).values({ id, workspaceId, accountId, amount: -100, date: "2026-03-01", description: "x", ...extra });
    return id;
  };
  const row = async (id: string) => (await db.select().from(operation).where(eq(operation.id, id)))[0];
  return { database, db, ws, pay, account, op, row };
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

test("payee names are unique per workspace regardless of case and accents", async () => {
  const { ws, pay } = await fresh();
  const [w1, w2] = [await ws(), await ws()];
  await pay(w1, "Café");
  for (const name of ["cafe", "CAFÉ", "Cafe"]) {
    expect((await violation(() => pay(w1, name))).code).toBe("23505");
  }
  await pay(w1, "Boulangerie");
  await pay(w2, "cafe");
});

test("payee names have 1 to 100 characters", async () => {
  const { ws, pay } = await fresh();
  const w = await ws();
  expect((await violation(() => pay(w, ""))).constraint).toBe("payee_name_length");
  expect((await violation(() => pay(w, "x".repeat(101)))).constraint).toBe("payee_name_length");
  await pay(w, "x");
  await pay(w, "y".repeat(100));
});

test("an operation needs a description or a payee, and an existing description is unchanged", async () => {
  const { ws, pay, account, op, row } = await fresh();
  const w = await ws();
  const [a, p] = [await account(w), await pay(w, "Shop")];
  expect((await violation(() => op(w, a, { description: null }))).constraint).toBe("operation_description_or_payee");
  const onlyPayee = await op(w, a, { description: null, payeeId: p });
  const onlyDescription = await op(w, a, { description: "Bread" });
  const both = await op(w, a, { description: "Bread", payeeId: p });
  expect(await row(onlyPayee)).toMatchObject({ description: null, payeeId: p });
  expect(await row(onlyDescription)).toMatchObject({ description: "Bread", payeeId: null });
  expect(await row(both)).toMatchObject({ description: "Bread", payeeId: p });
  // The length check still applies to a value, and passes on NULL.
  expect((await violation(() => op(w, a, { description: "", payeeId: p }))).constraint).toBe("operation_description_length");
  expect((await violation(() => op(w, a, { description: "x".repeat(201) }))).constraint).toBe("operation_description_length");
});

test("an operation cannot point at a payee that does not exist", async () => {
  const { ws, account, op } = await fresh();
  const w = await ws();
  expect((await violation(async () => op(w, await account(w), { payeeId: "nope" }))).code).toBe("23503");
});

test("deleting a payee detaches its operations; those without description take its name", async () => {
  const { db, ws, pay, account, op, row } = await fresh();
  const w = await ws();
  const a = await account(w);
  const [shop, other] = [await pay(w, "x".repeat(100)), await pay(w, "Other")];
  const [bare, labelled, elsewhere, nobody] = [
    await op(w, a, { description: null, payeeId: shop }),
    await op(w, a, { description: "Bread", payeeId: shop }),
    await op(w, a, { description: null, payeeId: other }),
    await op(w, a),
  ];
  await db.delete(payee).where(eq(payee.id, shop));
  expect(await row(bare)).toMatchObject({ description: "x".repeat(100), payeeId: null });
  expect(await row(labelled)).toMatchObject({ description: "Bread", payeeId: null });
  expect(await row(elsewhere)).toMatchObject({ description: null, payeeId: other });
  expect(await row(nobody)).toMatchObject({ description: "x", payeeId: null });
  expect((await db.select().from(payee)).map((p) => p.id)).toEqual([other]);
});

test("deleting a workspace deletes its payees without a check error, and the trigger has nothing to update", async () => {
  const { db, ws, pay, account, op } = await fresh();
  const [w, keep] = [await ws(), await ws()];
  const a = await account(w);
  for (let i = 0; i < 20; i++) await op(w, a, { description: null, payeeId: await pay(w, `P${i}`) });
  const kept = await pay(keep, "Kept");
  const updated = await db.transaction(async (tx) => {
    await tx.delete(workspace).where(eq(workspace.id, w));
    const rows = await tx.execute(sql`select n_tup_upd::int as n from pg_stat_xact_user_tables where relname = 'operation'`);
    return (rows as unknown as { n: number }[])[0]?.n ?? 0;
  });
  // The operations go with the workspace first: no operation references a payee any more, nothing to update.
  expect(updated).toBe(0);
  expect((await db.select().from(payee)).map((p) => p.id)).toEqual([kept]);
  expect((await db.select().from(operation)).length).toBe(0);
});

test("deleting a payee on its own does update the operations that need its name", async () => {
  const { db, ws, pay, account, op } = await fresh();
  const w = await ws();
  const a = await account(w);
  const p = await pay(w, "P");
  await op(w, a, { description: null, payeeId: p });
  const updated = await db.transaction(async (tx) => {
    await tx.delete(payee).where(eq(payee.id, p));
    const rows = await tx.execute(sql`select n_tup_upd::int as n from pg_stat_xact_user_tables where relname = 'operation'`);
    return (rows as unknown as { n: number }[])[0]?.n ?? 0;
  });
  expect(updated).toBe(1);
});

test("deleting a payee works while its workspace is already gone, as when the payees' cascade runs first", async () => {
  const { db, ws, pay, account, op } = await fresh();
  // Postgres fires the cascades of a workspace in an order nothing guarantees, and the order seen in practice is
  // the favourable one. Switching the referential triggers off for the deletion of the workspace row alone
  // reproduces the other one: the payees go while the workspace is absent and their operations still exist.
  const w = await ws();
  const a = await account(w);
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await op(w, a, { description: null, payeeId: await pay(w, `P${i}`) }));
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    await tx.delete(workspace).where(eq(workspace.id, w));
    await tx.execute(sql`set local session_replication_role = origin`);
    await tx.delete(payee).where(eq(payee.workspaceId, w));
    const rows = await tx.select().from(operation).where(eq(operation.workspaceId, w));
    expect(rows.map((r) => r.description).sort()).toEqual(["P0", "P1", "P2", "P3", "P4"]);
    expect(rows.every((r) => r.payeeId === null)).toBe(true);
  });
});
