import { and, asc, count, eq, sql } from "drizzle-orm";
import { payee, workspace } from "../../db/schema";
import { generateId } from "../../ids";
import { type Handle, guardedWrite, nameOrder } from "./shared";

export interface PayeeView {
  id: string;
  name: string;
  /** What the form fills in when the payee is chosen. */
  defaultCategoryId: string | null;
  defaultSubcategoryId: string | null;
  /** Whether the form offers to set a default category when the payee has none. */
  defaultCategoryOffer: boolean;
}

export interface PayeeInput {
  name: string;
  defaultCategoryId?: string | null;
  defaultSubcategoryId?: string | null;
  defaultCategoryOffer?: boolean;
}

/** Queries on the payees of one workspace. */
export interface PayeeQueries {
  /** Name order, regardless of case and accents. */
  list(): Promise<PayeeView[]>;
  get(id: string): Promise<PayeeView | undefined>;
  count(): Promise<number>;
  /** `"name_taken"` when the name (case and accents ignored) is already used in the workspace. */
  insert(input: PayeeInput): Promise<PayeeView | "name_taken">;
  update(id: string, changes: Partial<PayeeInput>): Promise<PayeeView | "name_taken" | undefined>;
  /** Its operations stay without payee; those without description take its name (trigger of the database). */
  remove(id: string): Promise<boolean>;
}

const payeeColumns = { id: payee.id, name: payee.name, defaultCategoryId: payee.defaultCategoryId, defaultSubcategoryId: payee.defaultSubcategoryId, defaultCategoryOffer: payee.defaultCategoryOffer };

export function payeeQueries(db: Handle, workspaceId: string): PayeeQueries {
  const mine = (id?: string) => (id === undefined ? eq(payee.workspaceId, workspaceId) : and(eq(payee.workspaceId, workspaceId), eq(payee.id, id)));
  return {
    list: () => db.select(payeeColumns).from(payee).where(mine()).orderBy(nameOrder(payee.name), asc(payee.id)),
    get: async (id) => (await db.select(payeeColumns).from(payee).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(payee).where(mine()))[0].n,
    insert: (input) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle
          .insert(payee)
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(payeeColumns);
        return row;
      }),
    update: (id, changes) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle.update(payee).set({ ...changes, updatedAt: new Date() }).where(mine(id)).returning(payeeColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(payee).where(mine(id)).returning({ id: payee.id })).length > 0,
  };
}
