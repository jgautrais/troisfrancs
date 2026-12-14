import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { Database } from "../../db";
import { financialAccount, workspace } from "../../db/schema";
import { generateId } from "../../ids";
import { guardedWrite } from "./shared";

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
  /** The first account of a currency in creation order, if any. */
  firstOfCurrency(currency: string): Promise<AccountView | undefined>;
  /** Insert; false when the name is already taken in the workspace (case-insensitive unique index). */
  insert(input: AccountInput): Promise<AccountView | "name_taken">;
  update(id: string, changes: Partial<AccountInput>): Promise<AccountView | "name_taken" | undefined>;
  remove(id: string): Promise<boolean>;
}

const accountColumns = {
  id: financialAccount.id,
  name: financialAccount.name,
  color: financialAccount.color,
  currency: financialAccount.currency,
  openingBalance: financialAccount.openingBalance,
};

export function accountQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete" | "transaction">, workspaceId: string): AccountQueries {
  const mine = (id?: string) =>
    id === undefined
      ? eq(financialAccount.workspaceId, workspaceId)
      : and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, id));
  const guarded = <T>(write: (handle: Pick<Database["db"], "insert" | "update">) => Promise<T>) => guardedWrite(db, write);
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
    firstOfCurrency: async (currency) =>
      (
        await db
          .select(accountColumns)
          .from(financialAccount)
          .where(and(mine(), eq(financialAccount.currency, currency)))
          .orderBy(asc(financialAccount.createdAt), asc(financialAccount.id))
          .limit(1)
      )[0],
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
