import { and, count, desc, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db";
import { financialAccount, workspace } from "../db/schema";
import { generateId } from "../ids";

/**
 * The only code allowed to read or write business tables (the future accounts, transactions, ...).
 * It is built from the workspace the middleware resolved (`c.get("scope")`), never from a request value,
 * so a query cannot leave that workspace. A query on a business table anywhere else is a bug.
 *
 * Every business table has a `workspace_id` column: add its queries here, each one filtered with `inWorkspace`.
 */
export interface AccountView {
  id: string;
  name: string;
  color: string;
  currency: string;
  /** Integer in minor units. */
  openingBalance: number;
}

export interface AccountInput {
  name: string;
  color: string;
  currency: string;
  openingBalance: number;
}

/** Queries on the financial accounts of one workspace. */
export interface AccountQueries {
  list(): Promise<AccountView[]>;
  get(id: string): Promise<AccountView | undefined>;
  count(): Promise<number>;
  /** Currency of the account created last, if any. */
  lastCurrency(): Promise<string | undefined>;
  /** Insert; false when the name is already taken in the workspace (case-insensitive unique index). */
  insert(input: AccountInput): Promise<AccountView | "name_taken">;
  update(id: string, changes: Partial<AccountInput>): Promise<AccountView | "name_taken" | undefined>;
  remove(id: string): Promise<boolean>;
}

export interface WorkspaceScope {
  readonly workspaceId: string;
  readonly db: Database["db"];
  /** Account queries outside of any lock (reads). */
  readonly accounts: AccountQueries;
  /**
   * Runs `fn` in a transaction holding a lock on the workspace row: two requests of one workspace cannot both pass
   * a limit or a uniqueness check. Account queries given to `fn` belong to that transaction.
   */
  locked<T>(fn: (accounts: AccountQueries) => Promise<T>): Promise<T>;
  /** Condition restricting a business table to this workspace: `and(scope.inWorkspace(t.workspaceId), ...)`. */
  inWorkspace(column: AnyPgColumn): SQL;
}

const accountColumns = {
  id: financialAccount.id,
  name: financialAccount.name,
  color: financialAccount.color,
  currency: financialAccount.currency,
  openingBalance: financialAccount.openingBalance,
};

const isUniqueViolation = (error: unknown): boolean => {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
};

function accountQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete" | "transaction">, workspaceId: string): AccountQueries {
  const mine = (id?: string) =>
    id === undefined
      ? eq(financialAccount.workspaceId, workspaceId)
      : and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, id));
  // A write that loses the race on the name hits the unique index: the transaction is then unusable, so it runs in
  // a savepoint of its own, and uses that handle (not the outer one) for its queries.
  const guarded = async <T>(write: (handle: Pick<Database["db"], "insert" | "update">) => Promise<T>): Promise<T | "name_taken"> => {
    try {
      return await db.transaction((handle) => write(handle));
    } catch (error) {
      if (isUniqueViolation(error)) return "name_taken";
      throw error;
    }
  };
  return {
    list: () => db.select(accountColumns).from(financialAccount).where(mine()),
    get: async (id) => (await db.select(accountColumns).from(financialAccount).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(financialAccount).where(mine()))[0].n,
    lastCurrency: async () =>
      (
        await db
          .select({ currency: financialAccount.currency })
          .from(financialAccount)
          .where(mine())
          .orderBy(desc(financialAccount.createdAt), desc(financialAccount.id))
          .limit(1)
      )[0]?.currency,
    insert: (input) =>
      guarded(async (handle) => {
        const [row] = await handle
          .insert(financialAccount)
          // clock_timestamp(): microseconds, so "the last created" is never a tie.
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(accountColumns);
        return row;
      }),
    update: (id, changes) =>
      guarded(async (handle) => {
        const [row] = await handle
          .update(financialAccount)
          .set({ ...changes, updatedAt: new Date() })
          .where(mine(id))
          .returning(accountColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(financialAccount).where(mine(id)).returning({ id: financialAccount.id })).length > 0,
  };
}

export function createScope(database: Database, workspaceId: string): WorkspaceScope {
  return {
    workspaceId,
    db: database.db,
    inWorkspace: (column) => eq(column, workspaceId),
    accounts: accountQueries(database.db, workspaceId),
    locked: (fn) =>
      database.db.transaction(async (tx) => {
        await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for("update");
        return fn(accountQueries(tx, workspaceId));
      }),
  };
}
