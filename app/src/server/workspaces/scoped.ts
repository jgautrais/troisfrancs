import { eq, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db";

/**
 * The only code allowed to read or write business tables (the future accounts, transactions, ...).
 * It is built from the workspace the middleware resolved (`c.get("scope")`), never from a request value,
 * so a query cannot leave that workspace. A query on a business table anywhere else is a bug.
 *
 * Every business table has a `workspace_id` column: add its queries here, each one filtered with `inWorkspace`.
 */
export interface WorkspaceScope {
  readonly workspaceId: string;
  readonly db: Database["db"];
  /** Condition restricting a business table to this workspace: `and(scope.inWorkspace(t.workspaceId), ...)`. */
  inWorkspace(column: AnyPgColumn): SQL;
}

export function createScope(database: Database, workspaceId: string): WorkspaceScope {
  return {
    workspaceId,
    db: database.db,
    inWorkspace: (column) => eq(column, workspaceId),
  };
}
