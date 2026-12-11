import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db";
import { category, financialAccount, operation, payee, schedule, scheduleSkippedSlot, subcategory, transfer, workspace } from "../db/schema";
import { generateId } from "../ids";

/**
 * The only code allowed to read or write business tables (accounts, operations, ...).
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

export interface OperationView {
  id: string;
  accountId: string;
  /** Signed integer in minor units. */
  amount: number;
  /** "YYYY-MM-DD", never converted through a time zone. */
  date: string;
  /** Null when the operation has a payee and no description. */
  description: string | null;
  cleared: boolean;
  /** The amount is approximate; clearing the operation drops the flag. */
  estimated: boolean;
  /** Null when the operation has no payee. */
  payeeId: string | null;
  /** The name of the payee, to draw the row without a second request; null when the operation has no payee. */
  payeeName: string | null;
  /** Null when the operation has no category; a subcategory always comes with its category. */
  categoryId: string | null;
  subcategoryId: string | null;
  /** To draw the badge without a second request: the name and swatch of the category, the name of the subcategory. */
  categoryName: string | null;
  categorySwatch: string | null;
  subcategoryName: string | null;
  /** Set on each side of a transfer (its id and the account of the other side), null for an ordinary operation. */
  transfer: { id: string; counterpartAccountId: string } | null;
  /** The Schedule this operation is an Occurrence of; null for an ordinary operation. */
  scheduleId: string | null;
  /** Scheduled date of an Occurrence (never changes, whatever its `date`); null for an ordinary operation. */
  slot: string | null;
  /** An Occurrence changed on its own: it no longer follows its Schedule. False for an ordinary operation. */
  exception: boolean;
}

export interface OperationInput {
  accountId: string;
  amount: number;
  date: string;
  /** At least one of `description` and `payeeId` must be set (the database refuses an operation with neither). */
  description: string | null;
  cleared?: boolean;
  estimated?: boolean;
  /** A payee of this workspace; one of another workspace is as unknown as a missing one. */
  payeeId?: string | null;
  categoryId?: string | null;
  /** Needs `categoryId` (or the operation's current category on update), and must belong to it. */
  subcategoryId?: string | null;
}

/** A transfer as the API shows it: the common fields once, and the ids of its two sides. `amount` is absolute. */
export interface TransferView {
  id: string;
  sourceAccountId: string;
  targetAccountId: string;
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  estimated: boolean;
  sourceOperationId: string;
  targetOperationId: string;
  /** The Schedule this transfer is an Occurrence of, its slot and whether it is an exception; null / false for an ordinary transfer. */
  scheduleId: string | null;
  slot: string | null;
  exception: boolean;
}

export interface TransferInput {
  sourceAccountId: string;
  targetAccountId: string;
  /** Absolute value, above 0. */
  amount: number;
  date: string;
  description: string | null;
  cleared: boolean;
  /** Absent means false. */
  estimated?: boolean;
}

/**
 * Queries on the transfers of one workspace: the only code that writes the operations of a transfer, both sides
 * together in one transaction. An account of another workspace is as unknown as a missing one (`undefined`).
 * Call them under `scope.locked` (the checks of the service rely on the workspace lock).
 */
export interface TransferQueries {
  get(id: string): Promise<TransferView | undefined>;
  insert(input: TransferInput): Promise<TransferView | undefined>;
  /** Rewrites both sides (accounts included) from `input`. */
  update(id: string, input: TransferInput): Promise<TransferView | undefined>;
  /** Deletes both sides and the transfer row. */
  remove(id: string): Promise<boolean>;
  /**
   * Transfers of each account (accounts without any are absent from the map): `upcoming` are open Occurrences of a recurrence
   * (dated `today` or later, not cleared), which the deletion of the account deletes; `plain` are all the others, which become
   * ordinary operations on the other account.
   */
  countByAccount(today: string): Promise<Map<string, { plain: number; upcoming: number }>>;
  /**
   * Before the deletion of an account: the other side of each of its transfers becomes an ordinary operation described
   * "Virement vers <name>" (it was the source) or "Virement depuis <name>" (it was the target), and the transfers go.
   * Returns how many transfers were concerned.
   */
  detachAccount(accountId: string, accountName: string): Promise<number>;
}

/** A Schedule as the API shows it. */
export interface ScheduleView {
  id: string;
  /** The account of each Occurrence; the source account for a Schedule of Transfers. */
  accountId: string;
  /** The account the money reaches when each Occurrence is a Transfer (`amount` is then absolute), null for operations. */
  targetAccountId: string | null;
  /** Signed integer in minor units, what each Occurrence receives (absolute, above 0, for a Schedule of Transfers). */
  amount: number;
  /** Null when the Schedule has a payee and no description. */
  description: string | null;
  payeeId: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  /** Default of the Occurrences. */
  estimated: boolean;
  /** "YYYY-MM-DD": first slot. */
  startDate: string;
  /** Day of the month the slots aim at: that of `startDate`, unless a split started the Schedule on a slot that fell short of it. */
  anchorDay: number;
  frequency: "day" | "week" | "month" | "year";
  interval: number;
  /** Last day a slot may fall on, included; null: no end. */
  endDate: string | null;
}

/** `anchorDay` is the day of `startDate` when absent. */
export type ScheduleInput = Omit<ScheduleView, "id" | "anchorDay" | "targetAccountId"> & { anchorDay?: number; targetAccountId?: string | null };

/** What the edit and delete scopes need to know of an Occurrence. */
export interface OccurrenceRow {
  id: string;
  date: string;
  slot: string;
  cleared: boolean;
  exception: boolean;
}

/** What the Recurrences page shows of a Schedule's Occurrences at a given day. `nextDate`: the earliest open one (null when none). */
export interface OccurrenceTally {
  scheduleId: string;
  nextDate: string | null;
  upcoming: number;
  exceptions: number;
  settled: number;
}

/** The fields an Occurrence takes from its Schedule. */
export type OccurrenceContent = Pick<ScheduleView, "accountId" | "amount" | "description" | "payeeId" | "categoryId" | "subcategoryId"> & { targetAccountId?: string | null };

export interface ScheduleQueries {
  list(): Promise<ScheduleView[]>;
  get(id: string): Promise<ScheduleView | undefined>;
  /** Undefined when the account, payee, category or subcategory is not one of this workspace. */
  insert(input: ScheduleInput): Promise<ScheduleView | undefined>;
  /** The given slots of the Schedule that have no Occurrence yet (a moved Occurrence still holds its slot). One index range, no write. */
  missingSlots(scheduleId: string, slots: readonly string[]): Promise<string[]>;
  /**
   * Creates the Occurrences of the given slots that do not exist yet ("YYYY-MM-DD" dates, the Schedule's own).
   * A slot already taken, whether its Occurrence moved or not, is left alone: the unique (Schedule, slot) makes this
   * idempotent and safe when two processes run it together. Answers how many rows it created.
   */
  materialize(scheduleId: string, slots: readonly string[]): Promise<number>;
  /** Makes an operation of the workspace (both sides of a transfer, for a Schedule of Transfers) the Occurrence of `slot` (its own date) of the Schedule; false when it is none of them. */
  adopt(scheduleId: string, operationId: string): Promise<boolean>;
  /** Changes the Schedule (workspace references are the caller's to check). Undefined when it does not exist. */
  update(id: string, changes: Partial<ScheduleInput>): Promise<ScheduleView | undefined>;
  /** Deletes the Schedule (its skipped slots go with it). The caller detaches or deletes its Occurrences first. */
  remove(id: string): Promise<boolean>;
  /** Every Occurrence still attached to the Schedule. */
  occurrences(scheduleId: string): Promise<OccurrenceRow[]>;
  /** Points every Occurrence (both sides of a Transfer) dated `date` or earlier: Cleared, and no longer estimated (pointing and estimated never go together). Answers how many rows. */
  settleThrough(scheduleId: string, date: string): Promise<number>;
  /** One grouped read for every Schedule of the workspace that still has an Occurrence: open (neither dated before `today` nor Cleared), exceptions among them, and Settled ones. */
  tallyOccurrences(today: string): Promise<OccurrenceTally[]>;
  /** Deletes the open Occurrences (neither dated before `today` nor Cleared) whose slot is `fromSlot` or later; the exceptions only with `exceptions`. Answers how many. */
  removeOpen(scheduleId: string, query: { fromSlot: string; today: string; exceptions: boolean }): Promise<number>;
  /** Detaches the open exceptions from `fromSlot` on: they become ordinary operations. Answers how many. */
  detachOpenExceptions(scheduleId: string, query: { fromSlot: string; today: string }): Promise<number>;
  /** Detaches every Occurrence still attached: they become ordinary operations. */
  detachAll(scheduleId: string): Promise<number>;
  /** Reattaches to `toId` every Occurrence and skipped slot of `fromId` from `fromSlot` on. */
  move(fromId: string, toId: string, fromSlot: string): Promise<void>;
  /** Reattaches to `toId` the skipped slots of `fromId` from `fromSlot` on, and nothing else: a deleted date stays deleted under the new Schedule. */
  moveSkipped(fromId: string, toId: string, fromSlot: string): Promise<void>;
  /** Gives the open Occurrences that are not exceptions, from `fromSlot` on, the content of a Schedule. Answers how many. */
  applyContent(scheduleId: string, query: { fromSlot: string; today: string }, content: OccurrenceContent & { estimated: boolean }): Promise<number>;
  /** Sets how an operation is attached: to a Schedule at a slot (or to none), exception or not. */
  attach(operationId: string, to: { scheduleId: string; slot: string; exception: boolean } | null): Promise<boolean>;
  /** Remembers a slot whose Occurrence was deleted: the refill leaves it alone. */
  skip(scheduleId: string, slot: string): Promise<void>;
  /** Forgets a skipped slot; false when it was not skipped. */
  unskip(scheduleId: string, slot: string): Promise<boolean>;
  /** Forgets the skipped slots from `fromSlot` on: only for the part of a Schedule that is deleted for good. */
  dropSkipped(scheduleId: string, fromSlot: string): Promise<void>;
  /** Schedules whose only identification is this payee (no description): the payee's deletion would leave them empty. */
  countNamedByPayeeOnly(payeeId: string): Promise<number>;
}

export interface CategoryView {
  id: string;
  name: string;
  /** Swatch key, never a colour value. */
  swatch: string;
}

export interface CategoryInput {
  name: string;
  swatch: string;
}

/** Queries on the categories of one workspace. */
export interface CategoryQueries {
  /** Name order, regardless of case and accents. */
  list(): Promise<CategoryView[]>;
  get(id: string): Promise<CategoryView | undefined>;
  count(): Promise<number>;
  /** `"name_taken"` when the name (case and accents ignored) is already used in the workspace. */
  insert(input: CategoryInput): Promise<CategoryView | "name_taken">;
  update(id: string, changes: Partial<CategoryInput>): Promise<CategoryView | "name_taken" | undefined>;
  /** Deletes the category and its subcategories; its operations stay, without category nor subcategory. */
  remove(id: string): Promise<boolean>;
}

export interface PayeeView {
  id: string;
  name: string;
}

export interface PayeeInput {
  name: string;
}

/** Queries on the payees of one workspace. */
export interface PayeeQueries {
  /** Name order, regardless of case and accents. */
  list(): Promise<PayeeView[]>;
  get(id: string): Promise<PayeeView | undefined>;
  count(): Promise<number>;
  /** `"name_taken"` when the name (case and accents ignored) is already used in the workspace. */
  insert(input: PayeeInput): Promise<PayeeView | "name_taken">;
  update(id: string, changes: PayeeInput): Promise<PayeeView | "name_taken" | undefined>;
  /** Its operations stay without payee; those without description take its name (trigger of the database). */
  remove(id: string): Promise<boolean>;
}

export interface SubcategoryView {
  id: string;
  categoryId: string;
  name: string;
}

export interface SubcategoryInput {
  categoryId: string;
  name: string;
}

/** Queries on the subcategories of one workspace. A `categoryId` of another workspace is as unknown as a missing one. */
export interface SubcategoryQueries {
  /** The subcategories of one category, or of the whole workspace; name order, regardless of case and accents. */
  list(categoryId?: string): Promise<SubcategoryView[]>;
  get(id: string): Promise<SubcategoryView | undefined>;
  count(): Promise<number>;
  /** `undefined` when the category is not in this workspace; `"name_taken"` when the name is used in the category. */
  insert(input: SubcategoryInput): Promise<SubcategoryView | "name_taken" | undefined>;
  /** A subcategory keeps its category: only the name changes. */
  update(id: string, changes: { name: string }): Promise<SubcategoryView | "name_taken" | undefined>;
  /** Its operations keep their category and lose the subcategory. */
  remove(id: string): Promise<boolean>;
}

/**
 * Queries on the operations of one workspace. An `accountId`, `payeeId`, `categoryId` or `subcategoryId` of another workspace
 * (or a subcategory that is not one of the category) is as unknown as a missing one: `insert` and `update` answer
 * `undefined`. On `update`, a new `categoryId` without `subcategoryId` clears the subcategory. Lists and balances come with their own queries.
 */
export interface OperationQueries {
  insert(input: OperationInput): Promise<OperationView | undefined>;
  get(id: string): Promise<OperationView | undefined>;
  /** The Occurrence of a Schedule created for a slot, if it still exists. */
  getOccurrence(scheduleId: string, slot: string): Promise<OperationView | undefined>;
  update(id: string, changes: Partial<OperationInput>): Promise<OperationView | undefined>;
  remove(id: string): Promise<boolean>;
  count(): Promise<number>;
  /** Number of operations of one account (of this workspace). */
  countOfAccount(accountId: string): Promise<number>;
  /**
   * Sums of the operations of every account of the workspace, in one grouped query. Accounts without operation are
   * absent from the map (their sums are 0). `today` and `until` are "YYYY-MM-DD" dates validated by the caller.
   * Throws a RangeError when a sum leaves the safe integer range: it is never rounded.
   */
  sums(dates: { today: string; until?: string }): Promise<Map<string, OperationSums>>;
  /**
   * Number of operations per category (subcategories included) and per subcategory, in one grouped query.
   * Categories and subcategories without operation are absent from the maps (their count is 0).
   * With `categoryId`, only the operations of that category are read (its subcategories included): the write paths
   * count what they answer about, not the whole workspace.
   */
  categoryCounts(categoryId?: string): Promise<CategoryCounts>;
  /**
   * Operations per payee, and among them those without description (they would take the payee's name on its deletion),
   * in one grouped query. Payees without operation are absent from the map. With `payeeId`, only that payee is read.
   */
  payeeCounts(payeeId?: string): Promise<Map<string, PayeeCounts>>;
  /** Operations of the workspace without payee (the partial indexes `operation_*_no_payee_order` answer it). */
  countWithoutPayee(): Promise<number>;
  /** Sum of the absolute values of every amount of the workspace (exact, whatever its size). */
  absoluteTotal(): Promise<bigint>;
  /** One page of the filtered, sorted operations of the workspace (name, colour and currency of the account included). */
  list(query: OperationListQuery): Promise<OperationPage>;
  /**
   * Exact sums of the operations of one currency dated from `from` to `to` (both included, "YYYY-MM-DD" validated by the
   * caller), per month, category, subcategory and direction. Every operation counts (cleared or not, past or future).
   * With `accountIds` (accounts of the workspace, checked by the caller), only the operations of those accounts count.
   * The sides of transfers are never in `rows`: a transfer is neither income nor expense. Those that cross the border of
   * the selection (one side in, the other out) come back as `transfers`; without `accountIds` none does.
   * Throws a RangeError when a sum leaves the safe integer range: it is never rounded.
   */
  summary(query: { from: string; to: string; currency: string; accountIds?: readonly string[] }): Promise<SummaryAnswerRows>;
  /** The years with at least one operation (any currency, ascending) and the operation count of each currency (most frequent first). */
  summaryFacets(): Promise<{ years: number[]; currencies: { currency: string; count: number }[] }>;
}

/** What `summary` returns: the category series and the transfers crossing the selection. */
export interface SummaryAnswerRows {
  rows: SummaryRow[];
  transfers: SummaryTransferRow[];
}

/** The net of the transfers between the selection and one account outside it, in one month. */
export interface SummaryTransferRow {
  /** "YYYY-MM". */
  month: string;
  /** The account outside the selection. */
  accountId: string;
  /** Signed, in minor units, never 0: positive when money came into the selection, negative when it left. */
  total: number;
  /** How many of the transfer sides summed here are estimated. */
  estimated: number;
}

/** One cell of the summary: the absolute sum, in minor units, of the operations of one direction. */
export interface SummaryRow {
  /** "YYYY-MM". */
  month: string;
  categoryId: string | null;
  subcategoryId: string | null;
  /** "in" for positive amounts, "out" for negative ones. */
  direction: "in" | "out";
  /** Never negative, never 0. */
  total: number;
  /** How many of the operations summed here are estimated (the sum itself stays exact). */
  estimated: number;
}

export interface PayeeCounts {
  operationCount: number;
  /** Operations of the payee whose description is null. */
  unlabelledCount: number;
}

export interface CategoryCounts {
  byCategory: Map<string, number>;
  bySubcategory: Map<string, number>;
  /** Operations with no category. */
  uncategorized: number;
}

/** Sums of the operations of one account, in minor units (all integers). */
export interface OperationSums {
  /** Operations dated up to and including `today`. */
  upToToday: number;
  /** Cleared operations, whatever their date. */
  cleared: number;
  /** Operations dated up to and including `until`; 0 when `until` is not given. */
  upToUntil: number;
  /** True when an estimated operation dated up to and including `until` is among `upToUntil`. */
  estimatedUpToUntil: boolean;
}

/** Reserved `categoryId` of the list filter: operations without category. Never an identifier (12 base62 characters). */
export const NO_CATEGORY = "none";

/** Reserved `subcategoryId` of the list filter: operations of the given category that have no subcategory. Never an identifier. */
export const NO_SUBCATEGORY = "none";

/** Reserved `payeeId` of the list filter: operations without payee. Never an identifier (12 base62 characters). */
export const NO_PAYEE = "none";

/** A page of the operations of a workspace; every field was validated by `operations-list.ts`. */
export interface OperationListQuery {
  /** Accounts of the workspace (checked by the caller): only their operations. A foreign identifier has no operation here. */
  accountIds?: readonly string[];
  /** "YYYY-MM-DD", both bounds included. */
  from?: string;
  to?: string;
  cleared?: boolean;
  /** True keeps the estimated operations (a transfer is listed through its estimated sides). */
  estimated?: boolean;
  direction?: "in" | "out";
  /** Raw text to search for in the description or the name of a payee (wildcards are escaped here). */
  q?: string;
  /**
   * A category of the workspace (its subcategories included), or `NO_CATEGORY` for the operations without one.
   * Unknown or foreign: no row.
   */
  categoryId?: string;
  /**
   * One subcategory alone. With a `categoryId` it does not belong to (or `NO_CATEGORY`), it is ignored. `NO_SUBCATEGORY`
   * keeps the operations of the given category that have none; without a category of the workspace in `categoryId` (absent
   * or `NO_CATEGORY`) it means nothing and is ignored too.
   */
  subcategoryId?: string;
  /** Three capital letters: only the operations of the accounts in that currency (combines with `accountIds`). */
  currency?: string;
  /** `transfer`: only the sides of transfers; `operation`: none of them. A transfer matches no category filter (it has none). */
  type?: "operation" | "transfer";
  /**
   * A payee of the workspace, or `NO_PAYEE` for the operations without one. An unknown or foreign identifier is
   * ignored (the filter is dropped, as if it was not given).
   */
  payeeId?: string;
  sort: "date" | "amount" | "description";
  dir: "asc" | "desc";
  /** Offset pagination, `page` from 1. */
  page: number;
  pageSize: number;
  /**
   * Balance of the account after each row: only meaningful for one account and no filter. The caller checks the
   * filters it can see in the request; `list` also drops it when a `payeeId` it was given applies (`hasRunningBalance`).
   */
  runningBalance: boolean;
}

export interface OperationListRow extends OperationView {
  accountName: string;
  accountColor: string;
  currency: string;
  /** Name and swatch of the account of the other side of a transfer; null for an ordinary operation. */
  counterpartAccountName: string | null;
  counterpartAccountColor: string | null;
  /**
   * True on the single row that stands for both sides of a transfer: the source side (negative amount, the account of the
   * source), whose counterpart account is the target. The target side is not listed then. False on an ordinary operation
   * and on a side listed alone (the other side is outside the filters).
   */
  merged: boolean;
  /** Balance of the account after this operation in the stable order, when asked for. */
  runningBalance: number | null;
}

export interface OperationPage {
  rows: OperationListRow[];
  /** Number of rows after the filters, whatever the page. */
  total: number;
  /**
   * Sum of the whole day, for each date of the rows (same filters as the list, so a day cut by the page break counts
   * all its rows); null when the day mixes accounts. Empty unless the list is sorted by date (the only one that groups).
   */
  dayTotals: Record<string, number | null>;
  /** Whether the rows carry their running balance: asked for, and no filter applied (an ignored `payeeId` is none). */
  hasRunningBalance: boolean;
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
  /**
   * Runs `fn` in a transaction holding a lock on the workspace row: two requests of one workspace cannot both pass
   * a limit or a uniqueness check. The queries given to `fn` belong to that transaction.
   */
  locked<T>(
    fn: (
      accounts: AccountQueries,
      operations: OperationQueries,
      categories: CategoryQueries,
      subcategories: SubcategoryQueries,
      payees: PayeeQueries,
      transfers: TransferQueries,
      schedules: ScheduleQueries,
    ) => Promise<T>,
  ): Promise<T>;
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

/** Runs a write in a savepoint of its own: a unique violation leaves the transaction unusable otherwise. */
async function guardedWrite<T>(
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
const nameOrder = (column: AnyPgColumn) => sql`lower(unaccent_immutable(${column}))`;

const categoryColumns = { id: category.id, name: category.name, swatch: category.swatch };

type Handle = Pick<Database["db"], "select" | "insert" | "update" | "delete" | "transaction">;

function categoryQueries(db: Handle, workspaceId: string): CategoryQueries {
  const mine = (id?: string) => (id === undefined ? eq(category.workspaceId, workspaceId) : and(eq(category.workspaceId, workspaceId), eq(category.id, id)));
  return {
    list: () => db.select(categoryColumns).from(category).where(mine()).orderBy(nameOrder(category.name), asc(category.id)),
    get: async (id) => (await db.select(categoryColumns).from(category).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(category).where(mine()))[0].n,
    insert: (input) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle
          .insert(category)
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(categoryColumns);
        return row;
      }),
    update: (id, changes) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle.update(category).set({ ...changes, updatedAt: new Date() }).where(mine(id)).returning(categoryColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(category).where(mine(id)).returning({ id: category.id })).length > 0,
  };
}

const payeeColumns = { id: payee.id, name: payee.name };

function payeeQueries(db: Handle, workspaceId: string): PayeeQueries {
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

const subcategoryColumns = { id: subcategory.id, categoryId: subcategory.categoryId, name: subcategory.name };

function subcategoryQueries(db: Handle, workspaceId: string): SubcategoryQueries {
  const mine = (id?: string) =>
    id === undefined ? eq(subcategory.workspaceId, workspaceId) : and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.id, id));
  return {
    list: (categoryId) =>
      db
        .select(subcategoryColumns)
        .from(subcategory)
        .where(categoryId === undefined ? mine() : and(mine(), eq(subcategory.categoryId, categoryId)))
        .orderBy(nameOrder(subcategory.name), asc(subcategory.id)),
    get: async (id) => (await db.select(subcategoryColumns).from(subcategory).where(mine(id)))[0],
    count: async () => (await db.select({ n: count() }).from(subcategory).where(mine()))[0].n,
    insert: async (input) => {
      const owner = await db
        .select({ id: category.id })
        .from(category)
        .where(and(eq(category.workspaceId, workspaceId), eq(category.id, input.categoryId)));
      if (owner.length === 0) return undefined;
      return guardedWrite(db, async (handle) => {
        const [row] = await handle
          .insert(subcategory)
          .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
          .returning(subcategoryColumns);
        return row;
      });
    },
    update: (id, changes) =>
      guardedWrite(db, async (handle) => {
        const [row] = await handle.update(subcategory).set({ name: changes.name, updatedAt: new Date() }).where(mine(id)).returning(subcategoryColumns);
        return row;
      }),
    remove: async (id) => (await db.delete(subcategory).where(mine(id)).returning({ id: subcategory.id })).length > 0,
  };
}

function accountQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete" | "transaction">, workspaceId: string): AccountQueries {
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

const scheduleColumns = {
  id: schedule.id,
  accountId: schedule.accountId,
  targetAccountId: schedule.targetAccountId,
  amount: schedule.amount,
  description: schedule.description,
  payeeId: schedule.payeeId,
  categoryId: schedule.categoryId,
  subcategoryId: schedule.subcategoryId,
  estimated: schedule.estimated,
  startDate: schedule.startDate,
  anchorDay: schedule.anchorDay,
  frequency: schedule.frequency,
  interval: schedule.interval,
  endDate: schedule.endDate,
};

/** Rows per INSERT of the Occurrences: well under the 65,535 parameters of one statement. */
const MATERIALIZE_CHUNK = 500;

function scheduleQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete">, workspaceId: string): ScheduleQueries {
  const mine = (id: string) => and(eq(schedule.workspaceId, workspaceId), eq(schedule.id, id));
  const view = (row: Omit<ScheduleView, "frequency"> & { frequency: string }) => row as ScheduleView;
  const get = async (id: string) => {
    const [row] = await db.select(scheduleColumns).from(schedule).where(mine(id));
    return row && view(row);
  };
  /** An Occurrence counts once: a Transfer has two operations, its source side (negative) stands for it. */
  const oncePerOccurrence = or(isNull(operation.transferId), lt(operation.amount, 0));
  const attached = (scheduleId: string) => and(eq(operation.workspaceId, workspaceId), eq(operation.scheduleId, scheduleId));
  /** Open: not dated before `today`, not Cleared (the opposite of Settled), from a slot on. */
  const openFrom = (fromSlot: string, today: string) => and(gte(operation.slot, fromSlot), gte(operation.date, today), eq(operation.cleared, false));
  const moveSkipped = async (fromId: string, toId: string, fromSlot: string) => {
    await db.update(scheduleSkippedSlot).set({ scheduleId: toId }).where(and(eq(scheduleSkippedSlot.scheduleId, fromId), gte(scheduleSkippedSlot.slot, fromSlot)));
  };
  return {
    list: async () =>
      (await db.select(scheduleColumns).from(schedule).where(eq(schedule.workspaceId, workspaceId)).orderBy(asc(schedule.startDate), asc(schedule.id))).map(view),
    get,
    insert: async (input) => {
      const has = async (rows: Promise<unknown[]>) => (await rows).length > 0;
      if (!(await has(db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, input.accountId)))))) return undefined;
      if (input.targetAccountId != null && !(await has(db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, input.targetAccountId)))))) return undefined;
      if (input.payeeId != null && !(await has(db.select({ id: payee.id }).from(payee).where(and(eq(payee.workspaceId, workspaceId), eq(payee.id, input.payeeId)))))) return undefined;
      if (input.categoryId != null) {
        if (!(await has(db.select({ id: category.id }).from(category).where(and(eq(category.workspaceId, workspaceId), eq(category.id, input.categoryId)))))) return undefined;
        if (input.subcategoryId != null) {
          const owner = await db
            .select({ id: subcategory.id })
            .from(subcategory)
            .where(and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.categoryId, input.categoryId), eq(subcategory.id, input.subcategoryId)));
          if (owner.length === 0) return undefined;
        }
      } else if (input.subcategoryId != null) return undefined;
      const [row] = await db
        .insert(schedule)
        .values({ id: generateId(), workspaceId, ...input, anchorDay: input.anchorDay ?? Number(input.startDate.slice(8, 10)), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
        .returning({ id: schedule.id });
      return row && (await get(row.id));
    },
    missingSlots: async (scheduleId, slots) => {
      const have = new Set((await db.select({ slot: operation.slot }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.scheduleId, scheduleId)))).map((r) => r.slot));
      // A deleted Occurrence is skipped, not created again.
      for (const r of await db.select({ slot: scheduleSkippedSlot.slot }).from(scheduleSkippedSlot).where(eq(scheduleSkippedSlot.scheduleId, scheduleId))) have.add(r.slot);
      return slots.filter((slot) => !have.has(slot));
    },
    materialize: async (scheduleId, missing) => {
      const rule = await get(scheduleId);
      if (!rule || missing.length === 0) return 0;
      let created = 0;
      if (rule.targetAccountId !== null) {
        // A Transfer per slot: the transfer row, then both sides. The unique (Schedule, slot) counts the source side only.
        const target = rule.targetAccountId;
        for (let i = 0; i < missing.length; i += MATERIALIZE_CHUNK) {
          const slots = missing.slice(i, i + MATERIALIZE_CHUNK);
          const ids = slots.map(() => generateId());
          await db.insert(transfer).values(ids.map((id) => ({ id, workspaceId })));
          const common = (slot: string, transferId: string) => ({
            workspaceId,
            date: slot,
            description: rule.description,
            estimated: rule.estimated,
            transferId,
            scheduleId,
            slot,
          });
          const made = await db
            .insert(operation)
            .values(slots.map((slot, k) => ({ id: generateId(), accountId: rule.accountId, amount: -rule.amount, ...common(slot, ids[k]), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })))
            .onConflictDoNothing({ target: [operation.scheduleId, operation.slot], where: sql`${operation.scheduleId} is not null and (${operation.transferId} is null or ${operation.amount} < 0)` })
            .returning({ transferId: operation.transferId });
          const kept = new Set(made.map((r) => r.transferId));
          const lost = ids.filter((id) => !kept.has(id));
          if (lost.length > 0) await db.delete(transfer).where(inArray(transfer.id, lost));
          const keptSlots = slots.map((slot, k) => [slot, ids[k]] as const).filter(([, id]) => kept.has(id));
          if (keptSlots.length > 0) {
            await db.insert(operation).values(keptSlots.map(([slot, id]) => ({ id: generateId(), accountId: target, amount: rule.amount, ...common(slot, id), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })));
          }
          created += made.length;
        }
        return created;
      }
      for (let i = 0; i < missing.length; i += MATERIALIZE_CHUNK) {
        const rows = await db
          .insert(operation)
          .values(
            missing.slice(i, i + MATERIALIZE_CHUNK).map((slot) => ({
              id: generateId(),
              workspaceId,
              accountId: rule.accountId,
              amount: rule.amount,
              date: slot,
              description: rule.description,
              estimated: rule.estimated,
              payeeId: rule.payeeId,
              categoryId: rule.categoryId,
              subcategoryId: rule.subcategoryId,
              scheduleId,
              slot,
              // clock_timestamp(): microseconds, so two operations never share a creation time.
              createdAt: sql`clock_timestamp()`,
              updatedAt: sql`clock_timestamp()`,
            })),
          )
          .onConflictDoNothing({ target: [operation.scheduleId, operation.slot], where: sql`${operation.scheduleId} is not null and (${operation.transferId} is null or ${operation.amount} < 0)` })
          .returning({ id: operation.id });
        created += rows.length;
      }
      return created;
    },
    adopt: async (scheduleId, operationId) => {
      const rule = await get(scheduleId);
      if (!rule) return false;
      const [op] = await db.select({ transferId: operation.transferId }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId), isNull(operation.scheduleId)));
      if (!op || (op.transferId !== null) !== (rule.targetAccountId !== null)) return false;
      const rows = await db
        .update(operation)
        .set({ scheduleId, slot: operation.date, updatedAt: new Date() })
        .where(and(eq(operation.workspaceId, workspaceId), op.transferId === null ? eq(operation.id, operationId) : eq(operation.transferId, op.transferId), isNull(operation.scheduleId)))
        .returning({ id: operation.id });
      return rows.length > 0;
    },
    update: async (id, changes) => {
      const { id: _ignored, ...set } = changes as Partial<ScheduleInput> & { id?: string };
      if (Object.keys(set).length > 0) await db.update(schedule).set({ ...set, updatedAt: new Date() }).where(mine(id));
      return get(id);
    },
    remove: async (id) => {
      if (!(await get(id))) return false;
      await db.delete(schedule).where(mine(id));
      return true;
    },
    occurrences: (scheduleId) =>
      db
        .select({ id: operation.id, date: operation.date, slot: sql<string>`${operation.slot}`, cleared: operation.cleared, exception: operation.exception })
        .from(operation)
        .where(and(attached(scheduleId), oncePerOccurrence))
        .orderBy(asc(operation.slot)),
    settleThrough: async (scheduleId, date) =>
      (await db.update(operation).set({ cleared: true, estimated: false, updatedAt: new Date() }).where(and(attached(scheduleId), lte(operation.date, date))).returning({ id: operation.id })).length,
    tallyOccurrences: (today) => {
      const open = sql`(${operation.cleared} = false and ${operation.date} >= ${today})`;
      return db
        .select({
          scheduleId: sql<string>`${operation.scheduleId}`,
          nextDate: sql<string | null>`min(${operation.date}) filter (where ${open})`,
          upcoming: sql<number>`count(*) filter (where ${open})`.mapWith(Number),
          exceptions: sql<number>`count(*) filter (where ${open} and ${operation.exception})`.mapWith(Number),
          settled: sql<number>`count(*) filter (where not ${open})`.mapWith(Number),
        })
        .from(operation)
        .where(and(eq(operation.workspaceId, workspaceId), isNotNull(operation.scheduleId), oncePerOccurrence))
        .groupBy(operation.scheduleId);
    },
    removeOpen: async (scheduleId, { fromSlot, today, exceptions }) => {
      const rows = await db
        .delete(operation)
        .where(and(attached(scheduleId), openFrom(fromSlot, today), exceptions ? undefined : eq(operation.exception, false)))
        .returning({ transferId: operation.transferId, amount: operation.amount });
      // The Transfers of the Occurrences that went: both sides are deleted, the transfer rows go too.
      const transferIds = [...new Set(rows.flatMap((r) => (r.transferId === null ? [] : [r.transferId])))];
      if (transferIds.length > 0) await db.delete(transfer).where(and(eq(transfer.workspaceId, workspaceId), inArray(transfer.id, transferIds)));
      return rows.filter((r) => r.transferId === null || r.amount < 0).length;
    },
    detachOpenExceptions: async (scheduleId, { fromSlot, today }) =>
      (
        await db
          .update(operation)
          .set({ scheduleId: null, slot: null, exception: false, updatedAt: new Date() })
          .where(and(attached(scheduleId), openFrom(fromSlot, today), eq(operation.exception, true)))
          .returning({ transferId: operation.transferId, amount: operation.amount })
      ).filter((r) => r.transferId === null || r.amount < 0).length,
    detachAll: async (scheduleId) =>
      (
        await db
          .update(operation)
          .set({ scheduleId: null, slot: null, exception: false, updatedAt: new Date() })
          .where(attached(scheduleId))
          .returning({ transferId: operation.transferId, amount: operation.amount })
      ).filter((r) => r.transferId === null || r.amount < 0).length,
    move: async (fromId, toId, fromSlot) => {
      await db.update(operation).set({ scheduleId: toId }).where(and(attached(fromId), gte(operation.slot, fromSlot)));
      await moveSkipped(fromId, toId, fromSlot);
    },
    moveSkipped,
    applyContent: async (scheduleId, { fromSlot, today }, content) => {
      const where = and(attached(scheduleId), openFrom(fromSlot, today), eq(operation.exception, false));
      const { targetAccountId, ...rest } = content;
      if (targetAccountId == null) return (await db.update(operation).set({ ...rest, updatedAt: new Date() }).where(where).returning({ id: operation.id })).length;
      // A Transfer: the source side (negative) and the target side (positive) each get their account and sign.
      const common = { description: rest.description, estimated: rest.estimated, updatedAt: new Date() };
      const out = await db.update(operation).set({ ...common, accountId: rest.accountId, amount: -Math.abs(rest.amount) }).where(and(where, lt(operation.amount, 0))).returning({ id: operation.id });
      await db.update(operation).set({ ...common, accountId: targetAccountId, amount: Math.abs(rest.amount) }).where(and(where, gt(operation.amount, 0)));
      return out.length;
    },
    attach: async (operationId, to) => {
      const set = to ? { scheduleId: to.scheduleId, slot: to.slot, exception: to.exception, updatedAt: new Date() } : { scheduleId: null, slot: null, exception: false, updatedAt: new Date() };
      // The sides of a Transfer are attached together.
      const [op] = await db.select({ transferId: operation.transferId }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId)));
      if (!op) return false;
      await db.update(operation).set(set).where(and(eq(operation.workspaceId, workspaceId), op.transferId === null ? eq(operation.id, operationId) : eq(operation.transferId, op.transferId)));
      return true;
    },
    skip: async (scheduleId, slot) => {
      if (!(await get(scheduleId))) return;
      await db.insert(scheduleSkippedSlot).values({ scheduleId, slot }).onConflictDoNothing();
    },
    unskip: async (scheduleId, slot) => {
      if (!(await get(scheduleId))) return false;
      return (await db.delete(scheduleSkippedSlot).where(and(eq(scheduleSkippedSlot.scheduleId, scheduleId), eq(scheduleSkippedSlot.slot, slot))).returning({ slot: scheduleSkippedSlot.slot })).length > 0;
    },
    dropSkipped: async (scheduleId, fromSlot) => {
      await db.delete(scheduleSkippedSlot).where(and(eq(scheduleSkippedSlot.scheduleId, scheduleId), gte(scheduleSkippedSlot.slot, fromSlot)));
    },
    countNamedByPayeeOnly: async (payeeId) =>
      (await db.select({ n: count() }).from(schedule).where(and(eq(schedule.workspaceId, workspaceId), eq(schedule.payeeId, payeeId), isNull(schedule.description))))[0].n,
  };
}

/** The workspaces that have at least one Schedule: what the daily refill walks through (every workspace is refilled under its own lock). */
export async function workspacesWithSchedules(database: Database): Promise<string[]> {
  return (await database.db.selectDistinct({ workspaceId: schedule.workspaceId }).from(schedule)).map((r) => r.workspaceId);
}

const operationColumns = {
  id: operation.id,
  accountId: operation.accountId,
  amount: operation.amount,
  date: operation.date,
  description: operation.description,
  cleared: operation.cleared,
  estimated: operation.estimated,
  payeeId: operation.payeeId,
  categoryId: operation.categoryId,
  subcategoryId: operation.subcategoryId,
  scheduleId: operation.scheduleId,
  slot: operation.slot,
  exception: operation.exception,
};
/** `operationColumns` plus the names to draw the badge; needs the two left joins of the category and subcategory. */
const counterpart = alias(operation, "counterpart");
const counterpartAccount = alias(financialAccount, "counterpart_account");
/** The join that finds the other side of a transfer (no match for an ordinary operation). */
const counterpartOn = and(eq(counterpart.transferId, operation.transferId), ne(counterpart.id, operation.id));
const viewColumns = {
  ...operationColumns,
  transferId: operation.transferId,
  counterpartAccountId: counterpart.accountId,
  categoryName: category.name,
  categorySwatch: category.swatch,
  subcategoryName: subcategory.name,
  payeeName: payee.name,
};

/** Row of `viewColumns` as an `OperationView`: the two transfer columns become the `transfer` field. */
function toView<R extends { transferId: string | null; counterpartAccountId: string | null }>(row: R) {
  const { transferId, counterpartAccountId, ...rest } = row;
  return { ...rest, transfer: transferId !== null && counterpartAccountId !== null ? { id: transferId, counterpartAccountId } : null };
}

function operationQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete">, workspaceId: string): OperationQueries {
  // A category or subcategory of another workspace is as unknown as a missing one.
  const ownsCategory = async (categoryId: string) =>
    (await db.select({ id: category.id }).from(category).where(and(eq(category.workspaceId, workspaceId), eq(category.id, categoryId)))).length > 0;
  const ownsSubcategory = async (categoryId: string, subcategoryId: string) =>
    (
      await db
        .select({ id: subcategory.id })
        .from(subcategory)
        .where(and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.categoryId, categoryId), eq(subcategory.id, subcategoryId)))
    ).length > 0;
  /** Final pair to store, or undefined when it is not one of this workspace (the database refuses the rest). */
  const checkedCategories = async (categoryId: string | null, subcategoryId: string | null): Promise<boolean> => {
    if (categoryId === null) return subcategoryId === null;
    if (!(await ownsCategory(categoryId))) return false;
    return subcategoryId === null || (await ownsSubcategory(categoryId, subcategoryId));
  };
  const mine = (id: string) => and(eq(operation.workspaceId, workspaceId), eq(operation.id, id));
  const ownsPayee = async (payeeId: string) =>
    (await db.select({ id: payee.id }).from(payee).where(and(eq(payee.workspaceId, workspaceId), eq(payee.id, payeeId)))).length > 0;
  const ownsAccount = async (accountId: string) =>
    (
      await db
        .select({ id: financialAccount.id })
        .from(financialAccount)
        .where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, accountId)))
    ).length > 0;
  const get = async (id: string) => {
    const [row] = await db
      .select(viewColumns)
      .from(operation)
      .leftJoin(counterpart, counterpartOn)
      .leftJoin(category, eq(category.id, operation.categoryId))
      .leftJoin(subcategory, eq(subcategory.id, operation.subcategoryId))
      .leftJoin(payee, eq(payee.id, operation.payeeId))
      .where(mine(id));
    return row && toView(row);
  };
  return {
    insert: async (input) => {
      if (!(await ownsAccount(input.accountId))) return undefined;
      if (input.payeeId != null && !(await ownsPayee(input.payeeId))) return undefined;
      if (!(await checkedCategories(input.categoryId ?? null, input.subcategoryId ?? null))) return undefined;
      const [row] = await db
        .insert(operation)
        // clock_timestamp(): microseconds, so two operations never share a creation time.
        .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
        .returning({ id: operation.id });
      return row && (await get(row.id));
    },
    get,
    getOccurrence: async (scheduleId, slot) => {
      const [row] = await db.select({ id: operation.id }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.scheduleId, scheduleId), eq(operation.slot, slot), or(isNull(operation.transferId), lt(operation.amount, 0))));
      return row && (await get(row.id));
    },
    update: async (id, changes) => {
      if (changes.accountId !== undefined && !(await ownsAccount(changes.accountId))) return undefined;
      if (changes.payeeId != null && !(await ownsPayee(changes.payeeId))) return undefined;
      let { categoryId, subcategoryId } = changes;
      if (categoryId !== undefined || subcategoryId !== undefined) {
        const current = (await db.select(operationColumns).from(operation).where(mine(id)))[0];
        if (!current) return undefined;
        // A new category without subcategory drops the old subcategory, which belonged to the old category.
        categoryId = categoryId === undefined ? current.categoryId : categoryId;
        subcategoryId = subcategoryId === undefined ? (categoryId === current.categoryId ? current.subcategoryId : null) : subcategoryId;
        if (!(await checkedCategories(categoryId, subcategoryId))) return undefined;
      }
      const [row] = await db
        .update(operation)
        .set({ ...changes, ...(categoryId !== undefined ? { categoryId, subcategoryId } : {}), updatedAt: new Date() })
        .where(mine(id))
        .returning({ id: operation.id });
      return row && (await get(row.id));
    },
    remove: async (id) => (await db.delete(operation).where(mine(id)).returning({ id: operation.id })).length > 0,
    count: async () => (await db.select({ n: count() }).from(operation).where(eq(operation.workspaceId, workspaceId)))[0].n,
    countOfAccount: async (accountId) =>
      (await db.select({ n: count() }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId))))[0].n,
    sums: async ({ today, until }) => {
      const total = (condition: SQL) => sql<string | null>`sum(${operation.amount}) filter (where ${condition})::text`;
      // The estimated operations are few: their own partial index answers which accounts they belong to.
      const estimatedAccounts = new Set(
        until === undefined
          ? []
          : (await db.select({ accountId: operation.accountId }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.estimated, true), lte(operation.date, until))).groupBy(operation.accountId)).map((r) => r.accountId),
      );
      const rows = await db
        .select({
          accountId: operation.accountId,
          upToToday: total(sql`${operation.date} <= ${today}::date`),
          cleared: total(sql`${operation.cleared}`),
          upToUntil: until === undefined ? sql<null>`null` : total(sql`${operation.date} <= ${until}::date`),
        })
        .from(operation)
        .where(eq(operation.workspaceId, workspaceId))
        .groupBy(operation.accountId);
      return new Map(
        rows.map((r) => [
          r.accountId,
          { upToToday: sumToInteger(r.upToToday), cleared: sumToInteger(r.cleared), upToUntil: sumToInteger(r.upToUntil), estimatedUpToUntil: estimatedAccounts.has(r.accountId) },
        ]),
      );
    },
    summary: async ({ from, to, currency, accountIds }) => {
      // Grouped on cheap keys (a truncated date, a boolean); the text forms are computed on the few result rows only.
      const month = sql`date_trunc('month', ${operation.date}::timestamp)`;
      const positive = sql`(${operation.amount} > 0)`;
      // The estimated operations are few: their counter comes from a second grouping over the partial indexes on `estimated`,
      // so that the sums above keep the cost they had.
      const categoryRows = (estimatedOnly: boolean) =>
        db
          .select({
            month: sql<string>`${month}::date::text`,
            categoryId: operation.categoryId,
            subcategoryId: operation.subcategoryId,
            positive: sql<boolean>`${positive}`,
            total: sql<string>`sum(${operation.amount})::text`,
            count: sql<number>`count(*)::int`,
          })
          .from(operation)
          .where(
            and(
              eq(operation.workspaceId, workspaceId),
              // The accounts of the currency, as an array rather than a join: the planner then estimates the group count
              // sanely even when the few accounts were never analysed, and hashes the groups instead of sorting 36,000 rows.
              eq(operation.accountId, sql`any(array(select ${financialAccount.id} from ${financialAccount} where ${financialAccount.workspaceId} = ${workspaceId} and ${financialAccount.currency} = ${currency}))`),
              isNull(operation.transferId),
              accountIds === undefined ? undefined : inArray(operation.accountId, [...accountIds]),
              gte(operation.date, from),
              lte(operation.date, to),
              estimatedOnly ? eq(operation.estimated, true) : undefined,
            ),
          )
          .groupBy(month, operation.categoryId, operation.subcategoryId, positive);
      // Transfers: the sides in the selection whose other side is outside it (with every account selected, none is).
      const crossingRows = (estimatedOnly: boolean) =>
        accountIds === undefined
          ? Promise.resolve([])
          : db
              .select({ month: sql<string>`${month}::date::text`, accountId: counterpart.accountId, total: sql<string>`sum(${operation.amount})::text`, count: sql<number>`count(*)::int` })
              .from(operation)
              .innerJoin(financialAccount, eq(financialAccount.id, operation.accountId))
              .innerJoin(counterpart, counterpartOn)
              .where(
                and(
                  eq(operation.workspaceId, workspaceId),
                  eq(financialAccount.currency, currency),
                  isNotNull(operation.transferId),
                  inArray(operation.accountId, [...accountIds]),
                  notInArray(counterpart.accountId, [...accountIds]),
                  gte(operation.date, from),
                  lte(operation.date, to),
                  estimatedOnly ? eq(operation.estimated, true) : undefined,
                ),
              )
              .groupBy(month, counterpart.accountId)
              // Zero nets are dropped from the sums only; an estimated count is looked up by key.
              .having(estimatedOnly ? undefined : sql`sum(${operation.amount}) <> 0`);
      const rows = await categoryRows(false);
      const crossing = await crossingRows(false);
      const estimatedRows = await categoryRows(true);
      const estimatedCrossing = await crossingRows(true);
      const categoryKey = (r: { month: string; categoryId: string | null; subcategoryId: string | null; positive: boolean }) => `${r.month}|${r.categoryId}|${r.subcategoryId}|${r.positive}`;
      const estimatedByCell = new Map(estimatedRows.map((r) => [categoryKey(r), r.count]));
      const estimatedByNet = new Map(estimatedCrossing.map((r) => [`${r.month}|${r.accountId}`, r.count]));
      return {
        rows: rows.map((r) => ({
          month: r.month.slice(0, 7),
          categoryId: r.categoryId,
          subcategoryId: r.subcategoryId,
          direction: r.positive ? ("in" as const) : ("out" as const),
          total: Math.abs(sumToInteger(r.total)),
          estimated: estimatedByCell.get(categoryKey(r)) ?? 0,
        })),
        transfers: crossing.map((r) => ({ month: r.month.slice(0, 7), accountId: r.accountId, total: sumToInteger(r.total), estimated: estimatedByNet.get(`${r.month}|${r.accountId}`) ?? 0 })),
      };
    },
    summaryFacets: async () => {
      // Years: one index probe per year present (a loose scan of the date index), not a read of every operation.
      const years: number[] = [];
      for (let from: string | null = "0001-01-01"; from !== null; ) {
        const [first] = await db
          .select({ date: sql<string>`min(${operation.date})::text` })
          .from(operation)
          .where(and(eq(operation.workspaceId, workspaceId), gte(operation.date, from)));
        if (!first?.date) break;
        const year = Number(first.date.slice(0, 4));
        years.push(year);
        from = year >= 9999 ? null : `${String(year + 1).padStart(4, "0")}-01-01`;
      }
      // Counts: per account, each one an index-only count (the correlated subquery), added up per currency.
      const perAccount = await db
        .select({
          currency: financialAccount.currency,
          n: sql<string>`(select count(*) from operation o where o.account_id = financial_account.id)::text`,
        })
        .from(financialAccount)
        .where(eq(financialAccount.workspaceId, workspaceId));
      const perCurrency = new Map<string, number>();
      for (const r of perAccount) perCurrency.set(r.currency, (perCurrency.get(r.currency) ?? 0) + Number(r.n));
      return {
        years,
        // Currencies without operation are left out; ties: alphabetical, so the default never depends on the order the database answers in.
        currencies: [...perCurrency]
          .filter(([, count]) => count > 0)
          .map(([currency, count]) => ({ currency, count }))
          .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency)),
      };
    },
    categoryCounts: async (categoryId) => {
      const rows = await db
        .select({ categoryId: operation.categoryId, subcategoryId: operation.subcategoryId, n: count() })
        .from(operation)
        // A transfer has no category and never matches a category filter: it is not an "uncategorized" operation.
        .where(categoryId === undefined ? and(eq(operation.workspaceId, workspaceId), isNull(operation.transferId)) : and(eq(operation.workspaceId, workspaceId), eq(operation.categoryId, categoryId)))
        .groupBy(operation.categoryId, operation.subcategoryId);
      const byCategory = new Map<string, number>();
      const bySubcategory = new Map<string, number>();
      let uncategorized = 0;
      for (const r of rows) {
        if (r.categoryId === null) {
          uncategorized += r.n;
          continue;
        }
        byCategory.set(r.categoryId!, (byCategory.get(r.categoryId!) ?? 0) + r.n);
        if (r.subcategoryId !== null) bySubcategory.set(r.subcategoryId, r.n);
      }
      return { byCategory, bySubcategory, uncategorized };
    },
    payeeCounts: async (payeeId) => {
      const rows = await db
        .select({
          payeeId: operation.payeeId,
          n: count(),
          unlabelled: sql<number>`count(*) filter (where ${operation.description} is null)`.mapWith(Number),
        })
        .from(operation)
        .where(
          payeeId === undefined
            ? and(eq(operation.workspaceId, workspaceId), isNotNull(operation.payeeId))
            : and(eq(operation.workspaceId, workspaceId), eq(operation.payeeId, payeeId)),
        )
        .groupBy(operation.payeeId);
      return new Map(rows.map((r) => [r.payeeId!, { operationCount: r.n, unlabelledCount: r.unlabelled }]));
    },
    countWithoutPayee: async () => {
      const [{ n }] = await db.select({ n: count() }).from(operation).where(and(eq(operation.workspaceId, workspaceId), isNull(operation.payeeId)));
      return n;
    },
    absoluteTotal: async () => {
      const [{ total }] = await db
        .select({ total: sql<string>`coalesce(sum(abs(${operation.amount})), 0)::text` })
        .from(operation)
        .where(eq(operation.workspaceId, workspaceId));
      return BigInt(total);
    },
    list: async (q) => {
      // An account is restricted to the workspace through the account itself, so the filter reads the index only
      // (no `workspace_id` on the operation row to check): an account of another workspace has no operation here.
      const ownAccount = (accountId: string) =>
        eq(
          operation.accountId,
          sql`(select ${financialAccount.id} from ${financialAccount} where ${financialAccount.id} = ${accountId} and ${financialAccount.workspaceId} = ${workspaceId})`,
        );
      // One account: the scalar subquery (the planner reads the account index only). Several: the ones that belong to the
      // workspace are resolved first (a handful of rows) and the workspace is kept in the condition: the planner then chooses between the
      // account indexes (a sort of the selection) and the workspace order indexes (the first rows of the order, filtered by account).
      const wanted = q.accountIds?.length ? q.accountIds : undefined;
      const single = wanted?.length === 1 ? wanted[0] : undefined;
      const ownedIds =
        wanted === undefined || single !== undefined
          ? []
          : (await db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), inArray(financialAccount.id, [...wanted])))).map((a) => a.id);
      const conditions: (SQL | undefined)[] = [
        wanted === undefined
          ? eq(operation.workspaceId, workspaceId)
          : single !== undefined
            ? ownAccount(single)
            : ownedIds.length === 0
              ? sql`false`
              : and(eq(operation.workspaceId, workspaceId), inArray(operation.accountId, ownedIds)),
      ];
      if (q.currency !== undefined) {
        // Resolved first (a handful of accounts): the planner then sees literal account ids, or a constant. A currency
        // shared by every account of the workspace filters nothing and is dropped, so the workspace indexes keep serving.
        const accounts = await db.select({ id: financialAccount.id, currency: financialAccount.currency }).from(financialAccount).where(eq(financialAccount.workspaceId, workspaceId));
        const ids = accounts.filter((a) => a.currency === q.currency).map((a) => a.id);
        if (ids.length === 0) conditions.push(sql`false`);
        else if (ids.length < accounts.length) conditions.push(inArray(operation.accountId, ids));
      }
      if (q.from !== undefined) conditions.push(gte(operation.date, q.from));
      if (q.to !== undefined) conditions.push(lte(operation.date, q.to));
      if (q.cleared !== undefined) conditions.push(eq(operation.cleared, q.cleared));
      if (q.estimated) conditions.push(eq(operation.estimated, true));
      if (q.direction === "in") conditions.push(gt(operation.amount, 0));
      if (q.direction === "out") conditions.push(lt(operation.amount, 0));
      if (q.q) {
        // "Contains", whatever the case and the accents; the user's own % _ and \\ are taken literally.
        // `description_search` (folded by the database) carries the trigram index: the pattern is folded the same way.
        const pattern = `%${q.q.replace(/[\\%_]/g, "\\$&")}%`;
        const byDescription = sql`${operation.descriptionSearch} like lower(unaccent_immutable(${pattern}::text))`;
        // The payees whose name matches come first, so the description test keeps its trigram index.
        const matching = await db
          .select({ id: payee.id })
          .from(payee)
          .where(and(eq(payee.workspaceId, workspaceId), sql`unaccent_immutable(${payee.name}) ilike unaccent_immutable(${pattern}::text)`));
        conditions.push(matching.length > 0 ? or(byDescription, inArray(operation.payeeId, matching.map((p) => p.id))) : byDescription);
      }
      let payeeApplied = false;
      if (q.payeeId === NO_PAYEE) {
        conditions.push(isNull(operation.payeeId));
        payeeApplied = true;
      } else if (q.payeeId !== undefined) {
        // An identifier that is not a payee of this workspace (unknown or foreign) drops the filter without a trace.
        const [known] = await db.select({ id: payee.id }).from(payee).where(and(eq(payee.workspaceId, workspaceId), eq(payee.id, q.payeeId)));
        if (known) {
          conditions.push(eq(operation.payeeId, q.payeeId));
          payeeApplied = true;
        }
      }
      // A transfer has no category: "no category" must not list it either.
      if (q.categoryId === NO_CATEGORY) conditions.push(isNull(operation.categoryId), isNull(operation.transferId));
      else if (q.categoryId !== undefined) conditions.push(eq(operation.categoryId, q.categoryId));
      if (q.type === "transfer") conditions.push(isNotNull(operation.transferId));
      if (q.type === "operation") conditions.push(isNull(operation.transferId));
      if (q.subcategoryId === NO_SUBCATEGORY) {
        // Only meaningful inside a category: the filter is dropped otherwise, like an inconsistent pair.
        if (q.categoryId !== undefined && q.categoryId !== NO_CATEGORY) conditions.push(isNull(operation.subcategoryId));
      } else if (q.subcategoryId !== undefined) {
        // The composite key keeps an operation's subcategory inside its category: matching the subcategory is enough
        // once the pair is consistent. An inconsistent pair drops the subcategory filter.
        let consistent = true;
        if (q.categoryId !== undefined) {
          consistent =
            q.categoryId !== NO_CATEGORY &&
            (
              await db
                .select({ id: subcategory.id })
                .from(subcategory)
                .where(and(eq(subcategory.workspaceId, workspaceId), eq(subcategory.id, q.subcategoryId), eq(subcategory.categoryId, q.categoryId)))
            ).length > 0;
        }
        if (consistent) conditions.push(eq(operation.subcategoryId, q.subcategoryId));
      }
      const where = and(...conditions);
      // Both sides of a transfer inside the account filter (all accounts without one) make one row: the source side stands
      // for the pair and the target side is left out. With a direction filter only one side can match, so nothing is merged;
      // with one account, the other side is never in the filter. Everything else (date, currency, search...) is the same on
      // both sides. The sums of a day keep both sides (they cancel), so they use `where`.
      const mergeable = q.direction === undefined && q.type !== "operation" && single === undefined;
      const hidden =
        wanted === undefined
          ? sql`${operation.transferId} is not null and ${operation.amount} > 0`
          : sql`${operation.transferId} is not null and ${operation.amount} > 0 and exists (select 1 from operation as merge_side where merge_side.transfer_id = ${operation.transferId} and merge_side.account_id in (${sql.join(ownedIds.map((id) => sql`${id}`), sql`, `)}))`;
      const listed = mergeable && (wanted === undefined || ownedIds.length > 0) ? and(where, sql`not (${hidden})`) : where;
      // Column names come from this table, never from the request.
      const column = { date: operation.date, amount: operation.amount, description: operation.description }[q.sort];
      const order = q.dir === "asc" ? asc : desc;
      // Operations without description (their payee stands in) come last in both directions.
      const primary = q.sort === "description" ? sql`${operation.description} ${sql.raw(q.dir)} nulls last` : order(column);
      const ordering = [primary, order(operation.createdAt), order(operation.id)] as const;
      // The page is cut on the ids alone (an index-only scan when the filters allow it, which keeps a deep OFFSET
      // cheap), then the rows and their account are read for those 50 ids only.
      // A search matches thousands of rows that the count would read a second time (the heap, not an index, answers
      // it): the page carries the total as a window count instead, one pass over the matches.
      const countInPage = Boolean(q.q);
      // The count of the rows is the count of the sides minus the hidden sides: the first stays an index-only count, the second
      // reads the (few) sides of transfers; a count with the test on `transfer_id` in its filter would read the heap of every row.
      const countListed = async () => {
        const [{ n: all }] = await db.select({ n: count() }).from(operation).where(where);
        if (listed === where) return all;
        const [{ n: merged }] = await db.select({ n: count() }).from(operation).where(and(where, hidden));
        return all - merged;
      };
      const page = db
        .select({ id: operation.id, matches: countInPage ? sql<number>`(count(*) over ())::int`.as("matches") : sql<number>`0`.as("matches") })
        .from(operation)
        .where(listed)
        .orderBy(...ordering)
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .as("page");
      // The microseconds of `created_at` do not survive a JS Date: it travels as text.
      const rows = await db
        .select({
          ...viewColumns,
          createdAt: sql<string>`${operation.createdAt}::text`,
          accountName: financialAccount.name,
          accountColor: financialAccount.color,
          currency: financialAccount.currency,
          openingBalance: financialAccount.openingBalance,
          counterpartAccountName: counterpartAccount.name,
          counterpartAccountColor: counterpartAccount.color,
          matches: page.matches,
        })
        .from(page)
        .innerJoin(operation, eq(operation.id, page.id))
        .innerJoin(financialAccount, eq(financialAccount.id, operation.accountId))
        .leftJoin(counterpart, counterpartOn)
        .leftJoin(counterpartAccount, eq(counterpartAccount.id, counterpart.accountId))
        .leftJoin(category, eq(category.id, operation.categoryId))
        .leftJoin(subcategory, eq(subcategory.id, operation.subcategoryId))
        .leftJoin(payee, eq(payee.id, operation.payeeId))
        .where(eq(operation.workspaceId, workspaceId))
        .orderBy(...ordering);
      // Past the last page there is no row to carry the window count: count then.
      const n = countInPage && rows.length > 0 ? rows[0].matches : await countListed();
      const dayTotals: Record<string, number | null> = {};
      if (q.sort === "date" && rows.length > 0) {
        const days = await db
          .select({ date: operation.date, total: sql<string>`sum(${operation.amount})::text`, accounts: sql<number>`count(distinct ${operation.accountId})::int` })
          .from(operation)
          .where(and(where, inArray(operation.date, [...new Set(rows.map((r) => r.date))])))
          .groupBy(operation.date);
        for (const d of days) dayTotals[d.date] = d.accounts === 1 ? sumToInteger(d.total) : null;
      }
      let balances: (number | null)[] = rows.map(() => null);
      const hasRunningBalance = q.runningBalance && single !== undefined && !payeeApplied;
      if (hasRunningBalance && single !== undefined && rows.length > 0) {
        // Balance after a row = opening balance + every operation up to it in the stable order. One range sum up to
        // the newest row of the page, then the amounts of the page rows that come after each row are taken off.
        const ascending = q.dir === "asc" ? rows : [...rows].reverse();
        const newest = ascending[ascending.length - 1];
        const [{ upTo }] = await db
          .select({ upTo: sql<string>`coalesce(sum(${operation.amount}), 0)::text` })
          .from(operation)
          .where(
            and(
              ownAccount(single),
              sql`(${operation.date}, ${operation.createdAt}, ${operation.id}) <= (${newest.date}::date, ${newest.createdAt}::timestamp, ${newest.id})`,
            ),
          );
        let balance = BigInt(newest.openingBalance) + BigInt(upTo);
        const byId = new Map<string, number>();
        for (let i = ascending.length - 1; i >= 0; i--) {
          byId.set(ascending[i].id, sumToInteger(balance.toString()));
          balance -= BigInt(ascending[i].amount);
        }
        balances = rows.map((r) => byId.get(r.id) ?? null);
      }
      return {
        total: n,
        dayTotals,
        hasRunningBalance,
        rows: rows.map(({ createdAt: _createdAt, openingBalance: _openingBalance, matches: _matches, ...r }, i) => {
          const view = toView(r);
          // The source side is listed for the pair only when its counterpart (the target) is in the account filter too.
          const merged = mergeable && r.amount < 0 && r.counterpartAccountId !== null && (wanted === undefined || ownedIds.includes(r.counterpartAccountId));
          return { ...view, merged, runningBalance: balances[i] };
        }),
      };
    },
  };
}

function transferQueries(db: Handle, workspaceId: string): TransferQueries {
  const mine = (id: string) => and(eq(transfer.workspaceId, workspaceId), eq(transfer.id, id));
  const sides = { id: operation.id, accountId: operation.accountId, amount: operation.amount, date: operation.date, description: operation.description, cleared: operation.cleared, estimated: operation.estimated, scheduleId: operation.scheduleId, slot: operation.slot, exception: operation.exception };
  const get = async (id: string): Promise<TransferView | undefined> => {
    const rows = await db
      .select(sides)
      .from(operation)
      .where(and(eq(operation.workspaceId, workspaceId), eq(operation.transferId, id)));
    const source = rows.find((r) => r.amount < 0);
    const target = rows.find((r) => r.amount > 0);
    if (!source || !target) return undefined;
    return {
      id,
      sourceAccountId: source.accountId,
      targetAccountId: target.accountId,
      amount: target.amount,
      date: target.date,
      description: target.description,
      cleared: target.cleared,
      estimated: target.estimated,
      sourceOperationId: source.id,
      targetOperationId: target.id,
      scheduleId: source.scheduleId,
      slot: source.slot,
      exception: source.exception,
    };
  };
  const ownsAccounts = async (ids: string[]) =>
    (await db.select({ id: financialAccount.id }).from(financialAccount).where(and(eq(financialAccount.workspaceId, workspaceId), inArray(financialAccount.id, ids)))).length === new Set(ids).size;
  const common = (input: TransferInput) => ({ date: input.date, description: input.description, cleared: input.cleared, estimated: input.estimated ?? false });
  return {
    get,
    insert: async (input) => {
      if (!(await ownsAccounts([input.sourceAccountId, input.targetAccountId]))) return undefined;
      const id = generateId();
      return db.transaction(async (tx) => {
        await tx.insert(transfer).values({ id, workspaceId });
        // clock_timestamp(): microseconds, so the two sides never share a creation time.
        const side = (accountId: string, amount: number) =>
          tx.insert(operation).values({ id: generateId(), workspaceId, accountId, amount, transferId: id, ...common(input), createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` });
        await side(input.sourceAccountId, -input.amount);
        await side(input.targetAccountId, input.amount);
        return get(id);
      });
    },
    update: async (id, input) => {
      if (!(await ownsAccounts([input.sourceAccountId, input.targetAccountId]))) return undefined;
      return db.transaction(async (tx) => {
        const current = await transferQueries(tx, workspaceId).get(id);
        if (!current) return undefined;
        const write = (operationId: string, accountId: string, amount: number) =>
          tx.update(operation).set({ accountId, amount, ...common(input), updatedAt: new Date() }).where(and(eq(operation.workspaceId, workspaceId), eq(operation.id, operationId)));
        await write(current.sourceOperationId, input.sourceAccountId, -input.amount);
        await write(current.targetOperationId, input.targetAccountId, input.amount);
        return transferQueries(tx, workspaceId).get(id);
      });
    },
    remove: async (id) =>
      db.transaction(async (tx) => {
        await tx.delete(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.transferId, id)));
        return (await tx.delete(transfer).where(mine(id)).returning({ id: transfer.id })).length > 0;
      }),
    countByAccount: async (today) => {
      const open = sql`${operation.scheduleId} is not null and ${operation.date} >= ${today} and not ${operation.cleared}`;
      const rows = await db
        .select({ accountId: operation.accountId, upcoming: sql<number>`count(*) filter (where ${open})`.mapWith(Number), n: count() })
        .from(operation)
        .where(and(eq(operation.workspaceId, workspaceId), isNotNull(operation.transferId)))
        .groupBy(operation.accountId);
      return new Map(rows.map((r) => [r.accountId, { plain: r.n - r.upcoming, upcoming: r.upcoming }]));
    },
    detachAccount: async (accountId, accountName) =>
      db.transaction(async (tx) => {
        const own = await tx
          .select({ id: operation.transferId })
          .from(operation)
          .where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId), isNotNull(operation.transferId)));
        const ids = own.flatMap((r) => (r.id === null ? [] : [r.id]));
        if (ids.length === 0) return 0;
        // The side of the deleted account is the source when the other one is the target: "Virement vers" it.
        await tx
          .update(operation)
          .set({
            description: sql`case when ${operation.amount} < 0 then ${`Virement vers ${accountName}`} else ${`Virement depuis ${accountName}`} end`,
            transferId: null,
            scheduleId: null,
            slot: null,
            exception: false,
            updatedAt: new Date(),
          })
          .where(and(eq(operation.workspaceId, workspaceId), inArray(operation.transferId, ids), ne(operation.accountId, accountId)));
        // The deleted account's own sides go first: unlinked they would have no description (a transfer needs none), which the
        // operation check refuses, whatever the account deletion is about to do with them.
        await tx.delete(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId), inArray(operation.transferId, ids)));
        await tx.delete(transfer).where(and(eq(transfer.workspaceId, workspaceId), inArray(transfer.id, ids)));
        return ids.length;
      }),
  };
}

/** A `SUM(bigint)` is a numeric (a string for the driver): back to an integer, refused when it is not a safe one. */
export function sumToInteger(value: string | null): number {
  const text = value ?? "0";
  const n = Number(text);
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(n)) throw new RangeError(`Sum out of the safe integer range: ${text}`);
  return n;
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
    locked: (fn) =>
      database.db.transaction(async (tx) => {
        await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for("update");
        return fn(accountQueries(tx, workspaceId), operationQueries(tx, workspaceId), categoryQueries(tx, workspaceId), subcategoryQueries(tx, workspaceId), payeeQueries(tx, workspaceId), transferQueries(tx, workspaceId), scheduleQueries(tx, workspaceId));
      }),
  };
}
