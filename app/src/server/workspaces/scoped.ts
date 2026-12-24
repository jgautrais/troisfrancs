import { eq, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db";
import { workspace } from "../db/schema";
import { accountQueries, type AccountQueries } from "./scoped/accounts";
import { budgetQueries, type BudgetQueries } from "./scoped/budgets";
import { categoryQueries, subcategoryQueries, type CategoryQueries, type SubcategoryQueries } from "./scoped/categories";
import { operationQueries, type OperationQueries } from "./scoped/operations";
import { payeeQueries, type PayeeQueries } from "./scoped/payees";
import { scheduleQueries, type ScheduleQueries } from "./scoped/schedules";
import { transferQueries, type TransferQueries } from "./scoped/transfers";

// The queries live in one module per family under `./scoped/`; this module builds the scope and keeps the public imports.
export { type AccountInput, type AccountQueries, type AccountView } from "./scoped/accounts";
export { type BudgetInput, type BudgetQueries, type BudgetRevisionFields, type BudgetRevisionView, type BudgetView } from "./scoped/budgets";
export { type CategoryQueries, type SubcategoryQueries } from "./scoped/categories";
export {
  type CategoryCounts,
  NO_CATEGORY,
  NO_PAYEE,
  NO_SUBCATEGORY,
  type OperationInput,
  type OperationListQuery,
  type OperationQueries,
  type OperationView,
  type PayeeCounts,
} from "./scoped/operations";
export { type PayeeQueries, type PayeeView } from "./scoped/payees";
export {
  type OccurrenceContent,
  type OccurrenceRow,
  type ScheduleInput,
  type ScheduleQueries,
  type ScheduleView,
  workspacesWithSchedules,
} from "./scoped/schedules";
export { type TransferInput, type TransferQueries, type TransferView } from "./scoped/transfers";

/**
 * The only code allowed to read or write business tables (accounts, operations, ...).
 * It is built from the workspace the middleware resolved (`c.get("scope")`), never from a request value,
 * so a query cannot leave that workspace. A query on a business table anywhere else is a bug.
 *
 * Every business table has a `workspace_id` column: add its queries in the module of its family under `./scoped/`, each one filtered with `eq(<table>.workspaceId, workspaceId)`: the family modules receive the bare `workspaceId`, not the scope.
 */

/** The query objects of a workspace, as `scope.locked` hands them to its callback (all of them on the same transaction). */
export interface ScopeQueries {
  accounts: AccountQueries;
  operations: OperationQueries;
  categories: CategoryQueries;
  subcategories: SubcategoryQueries;
  payees: PayeeQueries;
  transfers: TransferQueries;
  schedules: ScheduleQueries;
  budgets: BudgetQueries;
}

export interface WorkspaceScope {
  readonly workspaceId: string;
  readonly db: Database["db"];
  /** Operation queries of the workspace. */
  readonly operations: OperationQueries;
  /** Account queries outside of any lock (reads). */
  readonly accounts: AccountQueries;
  /** Category queries of the workspace. */
  readonly categories: CategoryQueries;
  /** Subcategory queries of the workspace. */
  readonly subcategories: SubcategoryQueries;
  /** Payee queries of the workspace. */
  readonly payees: PayeeQueries;
  /** Transfer queries of the workspace. */
  readonly transfers: TransferQueries;
  /** Schedule queries of the workspace. */
  readonly schedules: ScheduleQueries;
  /** Budget queries of the workspace. */
  readonly budgets: BudgetQueries;
  /**
   * Runs `fn` in a transaction holding a lock on the workspace row: two requests of one workspace cannot both pass
   * a limit or a uniqueness check. The queries given to `fn` belong to that transaction.
   */
  locked<T>(fn: (queries: ScopeQueries) => Promise<T>): Promise<T>;
  /** Condition restricting a business table to this workspace: `and(scope.inWorkspace(t.workspaceId), ...)`. */
  inWorkspace(column: AnyPgColumn): SQL;
}

export function createScope(database: Database, workspaceId: string): WorkspaceScope {
  return {
    workspaceId,
    db: database.db,
    inWorkspace: (column) => eq(column, workspaceId),
    accounts: accountQueries(database.db, workspaceId),
    operations: operationQueries(database.db, workspaceId),
    categories: categoryQueries(database.db, workspaceId),
    subcategories: subcategoryQueries(database.db, workspaceId),
    payees: payeeQueries(database.db, workspaceId),
    transfers: transferQueries(database.db, workspaceId),
    schedules: scheduleQueries(database.db, workspaceId),
    budgets: budgetQueries(database.db, workspaceId),
    locked: (fn) =>
      database.db.transaction(async (tx) => {
        await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for("update");
        return fn({
          accounts: accountQueries(tx, workspaceId),
          operations: operationQueries(tx, workspaceId),
          categories: categoryQueries(tx, workspaceId),
          subcategories: subcategoryQueries(tx, workspaceId),
          payees: payeeQueries(tx, workspaceId),
          transfers: transferQueries(tx, workspaceId),
          schedules: scheduleQueries(tx, workspaceId),
          budgets: budgetQueries(tx, workspaceId),
        });
      }),
  };
}
