import { and, sql } from "drizzle-orm";
import { type AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../../db";

export const isUniqueViolation = (error: unknown): boolean => {
  for (let e = error as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
};

/** Runs a write in a savepoint of its own: a unique violation leaves the transaction unusable otherwise. */
export async function guardedWrite<T>(
  db: Pick<Database["db"], "transaction">,
  write: (handle: Pick<Database["db"], "select" | "insert" | "update">) => Promise<T>,
): Promise<T | "name_taken"> {
  try {
    return await db.transaction((handle) => write(handle));
  } catch (error) {
    if (isUniqueViolation(error)) return "name_taken";
    throw error;
  }
}

// Same order as the unique index: case and accents ignored.
export const nameOrder = (column: AnyPgColumn) => sql`lower(unaccent_immutable(${column}))`;

export type Handle = Pick<Database["db"], "select" | "insert" | "update" | "delete" | "transaction">;
