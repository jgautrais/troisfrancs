import { and, asc, Column, eq, getTableColumns, inArray, is, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "../../db";
import { budget, budgetRevision, category, financialAccount, operation, payee, schedule, scheduleSkippedSlot, subcategory, transfer, workspace } from "../../db/schema";
import { accountQueries } from "./accounts";
import { operationFilter, type OperationFilterQuery } from "./operations";

/** Rows fetched from a cursor at once. */
const BATCH = 1000;

export type Transaction = Parameters<Parameters<Database["db"]["transaction"]>[0]>[0];

type Fields = Record<string, AnyPgColumn | SQL<unknown>>;
export type ExportedRow = Record<string, unknown>;

/** The rows of a query through a server cursor, batch after batch: nothing is read before the next one is asked for. */
async function* batches<Row extends object = ExportedRow>(
  tx: Transaction,
  columns: Record<keyof NoInfer<Row>, Fields[string]>,
  query: (selection: Record<string, SQL.Aliased>) => { getSQL(): SQLWrapper | SQL },
): AsyncGenerator<Row[]> {
  const fields: Fields = columns;
  const selection = Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, sql`${field}`.as(name)]));
  await tx.execute(sql`declare export_rows no scroll cursor for ${query(selection).getSQL()}`);
  for (;;) {
    const rows = (await tx.execute(sql.raw(`fetch forward ${BATCH} from export_rows`))) as unknown as ExportedRow[];
    if (rows.length === 0) break;
    // A cursor gives the values of the driver (a bigint is a string): mapped as Drizzle would.
    yield [...rows].map((row) =>
      Object.fromEntries(
        Object.entries(fields).map(([name, field]) => [name, row[name] !== null && is(field, Column) ? field.mapFromDriverValue(row[name]) : row[name]]),
      ),
    ) as Row[];
  }
  await tx.execute(sql`close export_rows`);
}

/** ISO 8601 UTC with the microseconds, which a JS Date drops: `createdAt` orders the operations of a day. */
const instant = (column: AnyPgColumn) => sql<string>`to_char(${column}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** The columns named, and the two timestamps every table but the links carries. */
const stamps = (table: { createdAt: AnyPgColumn; updatedAt: AnyPgColumn }) => ({ createdAt: instant(table.createdAt), updatedAt: instant(table.updatedAt) });
const pick = <T extends PgTable, K extends keyof T["_"]["columns"] & string>(table: T, ...names: K[]) =>
  Object.fromEntries(names.map((name) => [name, getTableColumns(table)[name]])) as unknown as Record<K, AnyPgColumn>;

const workspaceFields = { ...pick(workspace, "id", "name", "color"), ...stamps(workspace) };
const accountFields = { ...pick(financialAccount, "id", "name", "color", "currency", "openingBalance"), ...stamps(financialAccount) };
const categoryFields = { ...pick(category, "id", "name", "swatch"), ...stamps(category) };
const subcategoryFields = { ...pick(subcategory, "id", "categoryId", "name"), ...stamps(subcategory) };
const payeeFields = { ...pick(payee, "id", "name", "defaultCategoryId", "defaultSubcategoryId", "defaultCategoryOffer"), ...stamps(payee) };
const transferFields = pick(transfer, "id");
const scheduleFields = {
  ...pick(schedule, "id", "accountId", "targetAccountId", "amount", "description", "payeeId", "categoryId", "subcategoryId", "estimated", "startDate", "anchorDay", "frequency", "interval", "endDate"),
  ...stamps(schedule),
};
const slotFields = pick(scheduleSkippedSlot, "slot");
const operationFields = {
  ...pick(operation, "id", "accountId", "amount", "date", "description", "cleared", "estimated", "transferId", "categoryId", "subcategoryId", "payeeId", "scheduleId", "slot", "exception"),
  ...stamps(operation),
};
const budgetFields = { ...pick(budget, "id", "categoryId", "subcategoryId", "currency", "period", "startMonth"), ...stamps(budget) };
const revisionFields = { ...pick(budgetRevision, "budgetId", "month", "amount", "active", "projected", "accountId"), ...stamps(budgetRevision) };

/** A line of the CSV: an operation with the names that stand for its links. */
export interface CsvRow {
  date: string;
  account: string;
  currency: string;
  amount: number;
  payee: string | null;
  description: string | null;
  category: string | null;
  subcategory: string | null;
  cleared: boolean;
  estimated: boolean;
  transferId: string | null;
}

/** Reads of the two exports, all on the transaction that holds their snapshot. */
export function exportQueries(tx: Transaction, workspaceId: string) {
  const inWorkspace = (table: { workspaceId: AnyPgColumn }) => eq(table.workspaceId, workspaceId);
  /** The rows of a table of the workspace, in a stable order. */
  const all = (table: PgTable & { workspaceId: AnyPgColumn }, fields: Fields, ...order: AnyPgColumn[]) =>
    batches(tx, fields, (selection) => tx.select(selection).from(table as PgTable).where(inWorkspace(table)).orderBy(...order.map((column) => asc(column))));

  /** Adds to each parent of a batch the rows of a table that has no `workspace_id`: filtered through the parents. */
  async function* nested(parents: AsyncGenerator<ExportedRow[]>, name: string, children: (ids: string[]) => Promise<{ parent: string; value: unknown }[]>) {
    for await (const rows of parents) {
      const found = Map.groupBy(await children(rows.map((r) => r.id as string)), (c) => c.parent);
      yield rows.map((row) => ({ ...row, [name]: (found.get(row.id as string) ?? []).map((c) => c.value) }));
    }
  }

  const skippedSlots = async (ids: string[]) =>
    (
      await tx
        .select({ parent: scheduleSkippedSlot.scheduleId, value: scheduleSkippedSlot.slot })
        .from(scheduleSkippedSlot)
        .innerJoin(schedule, eq(schedule.id, scheduleSkippedSlot.scheduleId))
        .where(and(inWorkspace(schedule), inArray(schedule.id, ids)))
        .orderBy(asc(scheduleSkippedSlot.slot))
    );
  const revisions = async (ids: string[]) =>
    (
      await tx
        .select(revisionFields)
        .from(budgetRevision)
        .innerJoin(budget, eq(budget.id, budgetRevision.budgetId))
        .where(and(inWorkspace(budget), inArray(budget.id, ids)))
        .orderBy(asc(budgetRevision.month))
    ).map((row) => ({ parent: row.budgetId as string, value: row }));

  return {
    accounts: accountQueries(tx, workspaceId),
    workspace: async () => (await tx.select(workspaceFields).from(workspace).where(eq(workspace.id, workspaceId)))[0],
    /** The arrays of the JSON file, in its order; each one is read only when the one before is done. */
    collections: (): [string, () => AsyncGenerator<ExportedRow[]>][] => [
      ["accounts", () => all(financialAccount, accountFields, financialAccount.createdAt, financialAccount.id)],
      ["categories", () => all(category, categoryFields, category.createdAt, category.id)],
      ["subcategories", () => all(subcategory, subcategoryFields, subcategory.createdAt, subcategory.id)],
      ["payees", () => all(payee, payeeFields, payee.createdAt, payee.id)],
      ["transfers", () => all(transfer, transferFields, transfer.id)],
      ["schedules", () => nested(all(schedule, scheduleFields, schedule.createdAt, schedule.id), "skippedSlots", skippedSlots)],
      ["operations", () => all(operation, operationFields, operation.date, operation.createdAt, operation.id)],
      ["budgets", () => nested(all(budget, budgetFields, budget.createdAt, budget.id), "revisions", revisions)],
    ],
    /** The lines of the CSV: every operation of the query, both sides of a transfer, in the order of the list. */
    operations: async (query: OperationFilterQuery) => {
      const { where, ordering } = await operationFilter(tx, workspaceId, query);
      const fields = {
        date: operation.date,
        account: financialAccount.name,
        currency: financialAccount.currency,
        amount: operation.amount,
        payee: payee.name,
        description: operation.description,
        category: category.name,
        subcategory: subcategory.name,
        cleared: operation.cleared,
        estimated: operation.estimated,
        transferId: operation.transferId,
      };
      return batches<CsvRow>(tx, fields, (selection) =>
        tx
          .select(selection)
          .from(operation)
          .innerJoin(financialAccount, eq(financialAccount.id, operation.accountId))
          .leftJoin(payee, eq(payee.id, operation.payeeId))
          .leftJoin(category, eq(category.id, operation.categoryId))
          .leftJoin(subcategory, eq(subcategory.id, operation.subcategoryId))
          .where(and(inWorkspace(operation), where))
          .orderBy(...ordering),
      );
    },
  };
}
