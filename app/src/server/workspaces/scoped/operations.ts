import { and, asc, count, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Database } from "../../db";
import { category, financialAccount, operation, payee, subcategory, transfer, workspace } from "../../db/schema";
import { generateId } from "../../ids";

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
  sums(dates: { today: string; until?: string; from?: string; transfersInNet?: boolean }): Promise<Map<string, OperationSums>>;
  /**
   * The sums behind a daily balance series: per account the sum of the operations dated before `from` (`before`) and the
   * sum of each day from `from` to `to` (`days`, "YYYY-MM-DD" keys; days without operation are absent). Accounts without
   * operation are absent. Two grouped queries; throws a RangeError when a sum leaves the safe integer range.
   */
  dailySums(range: { from: string; to: string; accountIds?: readonly string[] }): Promise<{ before: Map<string, number>; days: Map<string, Map<string, number>> }>;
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
  /** Gives every operation of one payee to another of this workspace; nothing else changes (no exception, no new description). */
  movePayee(fromId: string, toId: string): Promise<void>;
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
   * With `today`, a cell also carries `planned`: the part of its sum dated after that day (future Operations and Occurrences),
   * absent when none. Throws a RangeError when a sum leaves the safe integer range: it is never rounded.
   */
  summary(query: { from: string; to: string; currency: string; accountIds?: readonly string[]; today?: string }): Promise<SummaryAnswerRows>;
  /** The years with at least one operation (any currency, ascending) and the operation count of each currency (most frequent first). */
  summaryFacets(): Promise<{ years: number[]; currencies: { currency: string; count: number }[] }>;
  /**
   * The signed sum of the operations of one currency (every account of the workspace in it), by month, category and
   * subcategory, between two days included: what a Budget consumes. Transfers are left out, every state counts.
   * `categoryIds` and `subcategoryIds` keep the operations of those categories (any subcategory) or subcategories only:
   * the Budgets in play, so the sums of the other categories are never read.
   */
  consumption(query: { from: string; to: string; currency: string; categoryIds?: readonly string[]; subcategoryIds?: readonly string[] }): Promise<{ month: string; categoryId: string | null; subcategoryId: string | null; total: number }[]>;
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
  /** The part of `total` dated after today (signed like `total`); absent when none or when no `today` was given. */
  planned?: number;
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
  /** The part of `total` dated after today (future Operations and Occurrences); absent when none or when no `today` was given. */
  planned?: number;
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
  /** Income minus expenses: the operations that are not a side of a transfer, dated from `from` to `until` (both included); 0 without both. */
  periodNet: number;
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
  /**
   * The "Budget remaining" lines that pass the filters (already filtered by the caller; a promise, so they are computed while
   * the operations are counted): they count in `total`, in the day
   * sums and in the pagination. By date they sit before the operations of their day, whatever the direction; by amount or
   * description they come after every operation, by date.
   */
  budgetLines?: Promise<readonly BudgetListLine[]>;
}

/**
 * A "Budget remaining" line of a list: not an operation and never stored, the remainder of a Projected Budget in one month,
 * dated the last day of the month. Built and filtered by `budget-lines.ts`; `list` only places it among the rows.
 */
export interface BudgetListLine {
  /** `budget:<budget id>:<month>`: stable, never the id of an operation. */
  id: string;
  budgetId: string;
  /** The carrying account. */
  accountId: string;
  accountName: string;
  accountColor: string;
  currency: string;
  /** "YYYY-MM". */
  month: string;
  /** The last day of the month. */
  date: string;
  /** Minor units, positive: what the Budget still lets go out. */
  remainder: number;
  /** The amount it is counted against (the monthly amount, or the yearly envelope). */
  limit: number;
  period: "month" | "year";
  /** The Budget's category; for a subcategory Budget, its category and the subcategory. */
  categoryId: string | null;
  subcategoryId: string | null;
  categoryName: string | null;
  categorySwatch: string | null;
  subcategoryName: string | null;
}

/** A line of the page, with where it sits: `at` rows of the page come before it. */
export interface BudgetPageLine extends BudgetListLine {
  at: number;
  /**
   * Balance of the account after this line, when the rows carry theirs (`hasRunningBalance`): the remainder counts as spent,
   * so it is an estimate, never a real balance. Null otherwise.
   */
  balance: number | null;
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
  /**
   * Balance of the account after this operation in the stable order, when asked for. The "Budget remaining" lines before it
   * count as spent (see `list`).
   */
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
  /** The "Budget remaining" lines of this page (empty without any); `total` counts them with the rows. */
  budgetLines: BudgetPageLine[];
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

// An account is restricted to the workspace through the account itself, so the filter reads the index only
// (no `workspace_id` on the operation row to check): an account of another workspace has no operation here.
const ownAccount = (workspaceId: string, accountId: string) =>
  eq(
    operation.accountId,
    sql`(select ${financialAccount.id} from ${financialAccount} where ${financialAccount.id} = ${accountId} and ${financialAccount.workspaceId} = ${workspaceId})`,
  );

/** The filters of a list, without its pagination. */
export type OperationFilterQuery = Omit<OperationListQuery, "page" | "pageSize" | "runningBalance" | "budgetLines">;

/** The condition and the order of the operations a query selects: shared by the list and the export. */
export async function operationFilter(db: Pick<Database["db"], "select">, workspaceId: string, q: OperationFilterQuery) {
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
        ? ownAccount(workspaceId, single)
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
  // Column names come from this table, never from the request.
  const column = { date: operation.date, amount: operation.amount, description: operation.description }[q.sort];
  const order = q.dir === "asc" ? asc : desc;
  // Operations without description (their payee stands in) come last in both directions.
  const primary = q.sort === "description" ? sql`${operation.description} ${sql.raw(q.dir)} nulls last` : order(column);
  const ordering = [primary, order(operation.createdAt), order(operation.id)] as const;
  return { where, ordering, wanted, single, ownedIds, payeeApplied };
}

export function operationQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete">, workspaceId: string): OperationQueries {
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
    sums: async ({ today, until, from, transfersInNet = false }) => {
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
          periodNet:
            until === undefined || from === undefined
              ? sql<null>`null`
              : total(sql`${transfersInNet ? sql`true` : sql`${operation.transferId} is null`} and ${operation.date} >= ${from}::date and ${operation.date} <= ${until}::date`),
        })
        .from(operation)
        .where(eq(operation.workspaceId, workspaceId))
        .groupBy(operation.accountId);
      return new Map(
        rows.map((r) => [
          r.accountId,
          { upToToday: sumToInteger(r.upToToday), cleared: sumToInteger(r.cleared), upToUntil: sumToInteger(r.upToUntil), estimatedUpToUntil: estimatedAccounts.has(r.accountId), periodNet: sumToInteger(r.periodNet) },
        ]),
      );
    },
    dailySums: async ({ from, to, accountIds }) => {
      // The accounts of the workspace as an array rather than the workspace column: the planner then reads the covering index
      // `operation_account_order` (index-only, no heap) instead of filtering every row of the workspace (see the Database finding).
      const mine = eq(operation.accountId, sql`any(array(select ${financialAccount.id} from ${financialAccount} where ${financialAccount.workspaceId} = ${workspaceId}))`);
      const selected = and(mine, accountIds === undefined ? undefined : inArray(operation.accountId, [...accountIds]));
      const [before, days] = await Promise.all([
        db
          .select({ accountId: operation.accountId, total: sql<string>`sum(${operation.amount})::text` })
          .from(operation)
          .where(and(selected, lt(operation.date, from)))
          .groupBy(operation.accountId),
        db
          .select({ accountId: operation.accountId, date: sql<string>`${operation.date}::text`, total: sql<string>`sum(${operation.amount})::text` })
          .from(operation)
          .where(and(selected, gte(operation.date, from), lte(operation.date, to)))
          .groupBy(operation.accountId, operation.date),
      ]);
      const perAccount = new Map<string, Map<string, number>>();
      for (const r of days) {
        const mine = perAccount.get(r.accountId) ?? new Map<string, number>();
        mine.set(r.date, sumToInteger(r.total));
        perAccount.set(r.accountId, mine);
      }
      return { before: new Map(before.map((r) => [r.accountId, sumToInteger(r.total)])), days: perAccount };
    },
    summary: async ({ from, to, currency, accountIds, today }) => {
      // Grouped on cheap keys (a truncated date, a boolean); the text forms are computed on the few result rows only.
      const month = sql`date_trunc('month', ${operation.date}::timestamp)`;
      const positive = sql`(${operation.amount} > 0)`;
      // The estimated operations are few: their counter comes from a second grouping over the partial indexes on `estimated`,
      // so that the sums above keep the cost they had.
      const categoryRows = (only: "estimated" | "planned" | undefined) =>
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
              only === "estimated" ? eq(operation.estimated, true) : undefined,
              only === "planned" ? gt(operation.date, today!) : undefined,
            ),
          )
          .groupBy(month, operation.categoryId, operation.subcategoryId, positive);
      // Transfers: the sides in the selection whose other side is outside it (with every account selected, none is).
      const crossingRows = (only: "estimated" | "planned" | undefined) =>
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
                  only === "estimated" ? eq(operation.estimated, true) : undefined,
                  only === "planned" ? gt(operation.date, today!) : undefined,
                ),
              )
              .groupBy(month, counterpart.accountId)
              // Zero nets are dropped from the sums only; an estimated count or a planned net is looked up by key.
              .having(only === undefined ? sql`sum(${operation.amount}) <> 0` : undefined);
      const rows = await categoryRows(undefined);
      const crossing = await crossingRows(undefined);
      const estimatedRows = await categoryRows("estimated");
      const estimatedCrossing = await crossingRows("estimated");
      // The planned part comes from a third grouping over the operations after today (none to read when today is past the period).
      const reads = today !== undefined && today < to;
      const plannedRows = reads ? await categoryRows("planned") : [];
      const plannedCrossing = reads ? await crossingRows("planned") : [];
      const categoryKey = (r: { month: string; categoryId: string | null; subcategoryId: string | null; positive: boolean }) => `${r.month}|${r.categoryId}|${r.subcategoryId}|${r.positive}`;
      const estimatedByCell = new Map(estimatedRows.map((r) => [categoryKey(r), r.count]));
      const plannedByCell = new Map(plannedRows.map((r) => [categoryKey(r), Math.abs(sumToInteger(r.total))]));
      const plannedByNet = new Map(plannedCrossing.map((r) => [`${r.month}|${r.accountId}`, sumToInteger(r.total)]));
      const estimatedByNet = new Map(estimatedCrossing.map((r) => [`${r.month}|${r.accountId}`, r.count]));
      return {
        rows: rows.map((r) => ({
          month: r.month.slice(0, 7),
          categoryId: r.categoryId,
          subcategoryId: r.subcategoryId,
          direction: r.positive ? ("in" as const) : ("out" as const),
          total: Math.abs(sumToInteger(r.total)),
          estimated: estimatedByCell.get(categoryKey(r)) ?? 0,
          ...(plannedByCell.get(categoryKey(r)) ? { planned: plannedByCell.get(categoryKey(r)) } : {}),
        })),
        transfers: crossing.map((r) => ({ month: r.month.slice(0, 7), accountId: r.accountId, total: sumToInteger(r.total), estimated: estimatedByNet.get(`${r.month}|${r.accountId}`) ?? 0, ...(plannedByNet.get(`${r.month}|${r.accountId}`) ? { planned: plannedByNet.get(`${r.month}|${r.accountId}`) } : {}) })),
      };
    },
    consumption: async ({ from, to, currency, categoryIds, subcategoryIds }) => {
      const targets = categoryIds === undefined && subcategoryIds === undefined ? undefined : or(categoryIds?.length ? inArray(operation.categoryId, [...categoryIds]) : undefined, subcategoryIds?.length ? inArray(operation.subcategoryId, [...subcategoryIds]) : undefined);
      if ((categoryIds ?? subcategoryIds) !== undefined && !categoryIds?.length && !subcategoryIds?.length) return [];
      const month = sql`date_trunc('month', ${operation.date}::timestamp)`;
      const rows = await db
        .select({ month: sql<string>`${month}::date::text`, categoryId: operation.categoryId, subcategoryId: operation.subcategoryId, total: sql<string>`sum(${operation.amount})::text` })
        .from(operation)
        .where(
          and(
            eq(operation.workspaceId, workspaceId),
            // Same shape as the summary: the accounts of the currency as an array, so the planner hashes the groups.
            eq(operation.accountId, sql`any(array(select ${financialAccount.id} from ${financialAccount} where ${financialAccount.workspaceId} = ${workspaceId} and ${financialAccount.currency} = ${currency}))`),
            isNull(operation.transferId),
            isNotNull(operation.categoryId),
            gte(operation.date, from),
            lte(operation.date, to),
            targets,
          ),
        )
        .groupBy(month, operation.categoryId, operation.subcategoryId);
      return rows.map((r) => ({ month: r.month.slice(0, 7), categoryId: r.categoryId, subcategoryId: r.subcategoryId, total: sumToInteger(r.total) }));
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
    movePayee: async (fromId, toId) => {
      if (!(await ownsPayee(toId))) return;
      await db.update(operation).set({ payeeId: toId, updatedAt: new Date() }).where(and(eq(operation.workspaceId, workspaceId), eq(operation.payeeId, fromId)));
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
      const { where, ordering, wanted, single, ownedIds, payeeApplied } = await operationFilter(db, workspaceId, q);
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
      // The page is cut on the ids alone (an index-only scan when the filters allow it, which keeps a deep OFFSET
      // cheap), then the rows and their account are read for those 50 ids only.
      // A search matches thousands of rows that the count would read a second time (the heap, not an index, answers
      // it): the page carries the total as a window count instead, one pass over the matches.
      const countInPage = Boolean(q.q);
      // The count of the rows is the count of the sides minus the hidden sides: the first stays an index-only count, the second
      // reads the (few) sides of transfers; a count with the test on `transfer_id` in its filter would read the heap of every row.
      const countListed = async (extra?: SQL) => {
        const [{ n: all }] = await db.select({ n: count() }).from(operation).where(and(where, extra));
        if (listed === where) return all;
        const [{ n: merged }] = await db.select({ n: count() }).from(operation).where(and(where, extra, hidden));
        return all - merged;
      };
      // The "Budget remaining" lines are few and never stored: they are placed among the rows by counting the operations
      // that come before each of them (the future side of the date index, a handful of rows), then the page asks the
      // database for the operations that remain once the lines of the page and those before it are taken off.
      const wantsLines = q.budgetLines !== undefined && !countInPage;
      // The operations are counted while the lines are computed.
      const pendingTotal = wantsLines ? countListed() : undefined;
      // One chronological order for the lines: by date, then by descending id. The descending list is its exact inverse
      // (the lines of a day by ascending id), so each line has the same balance in both directions.
      const chronological = wantsLines ? [...(await q.budgetLines!)].sort((a, b) => a.date.localeCompare(b.date) || b.id.localeCompare(a.id)) : [];
      const lines = q.sort === "date" && q.dir === "desc" ? [...chronological].reverse() : chronological;
      const opsTotal = pendingTotal === undefined ? undefined : await pendingTotal;
      const placed: { line: BudgetListLine; position: number }[] = [];
      const first = (q.page - 1) * q.pageSize;
      let opsOffset = first;
      let opsLimit = q.pageSize;
      if (lines.length > 0) {
        // The lines are dated from today on: one grouped count of the operations from the first of them (the future side of
        // the date index) gives the rank of each line, without a query per line.
        const perDate = new Map<string, number>();
        if (q.sort === "date") {
          const firstDate = lines.reduce((min, l) => (l.date < min ? l.date : min), lines[0].date);
          for (const d of await db.select({ date: operation.date, n: count() }).from(operation).where(and(listed, gte(operation.date, firstDate))).groupBy(operation.date)) perDate.set(d.date, d.n);
        }
        const dates = [...perDate.keys()].sort();
        const rankOf = (date: string): number => {
          if (q.sort !== "date") return opsTotal!;
          // In time, the lines of a day come after its operations: below them by ascending date, above them by descending date.
          const after = dates.filter((d) => d > date).reduce((sum, d) => sum + perDate.get(d)!, 0);
          return q.dir === "desc" ? after : opsTotal! - after;
        };
        lines.forEach((line, i) => placed.push({ line, position: rankOf(line.date) + i }));
        const before = placed.filter((p) => p.position < first).length;
        opsOffset = first - before;
        opsLimit = q.pageSize - placed.filter((p) => p.position >= first && p.position < first + q.pageSize).length;
      }
      const pageLines: BudgetPageLine[] = placed
        .filter((p) => p.position >= first && p.position < first + q.pageSize)
        .map((p, k) => ({ ...p.line, at: p.position - first - k, balance: null }));
      const page = db
        .select({ id: operation.id, matches: countInPage ? sql<number>`(count(*) over ())::int`.as("matches") : sql<number>`0`.as("matches") })
        .from(operation)
        .where(listed)
        .orderBy(...ordering)
        .limit(Math.max(1, opsLimit))
        .offset(opsOffset)
        .as("page");
      // The microseconds of `created_at` do not survive a JS Date: it travels as text.
      const rows = opsLimit <= 0 ? [] : await db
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
      const n = opsTotal ?? (countInPage && rows.length > 0 ? rows[0].matches : await countListed());
      const dayTotals: Record<string, number | null> = {};
      if (q.sort === "date" && (rows.length > 0 || pageLines.length > 0)) {
        const dates = [...new Set([...rows.map((r) => r.date), ...pageLines.map((l) => l.date)])];
        const days = await db
          .select({ date: operation.date, total: sql<string>`sum(${operation.amount})::text`, accounts: sql<number>`count(distinct ${operation.accountId})::int` })
          .from(operation)
          .where(and(where, inArray(operation.date, dates)))
          .groupBy(operation.date);
        for (const d of days) dayTotals[d.date] = d.accounts === 1 ? sumToInteger(d.total) : null;
        // A day with a line: the line counts in the sum (as the remainder counts in the Summary cell), and in the accounts of the day.
        const lineDates = dates.filter((d) => lines.some((l) => l.date === d));
        if (lineDates.length > 0) {
          const accountsOf = await db.select({ date: operation.date, accountId: operation.accountId }).from(operation).where(and(where, inArray(operation.date, lineDates))).groupBy(operation.date, operation.accountId);
          for (const date of lineDates) {
            const onDay = lines.filter((l) => l.date === date);
            const accounts = new Set([...accountsOf.filter((a) => a.date === date).map((a) => a.accountId), ...onDay.map((l) => l.accountId)]);
            dayTotals[date] = accounts.size === 1 ? (dayTotals[date] ?? 0) - onDay.reduce((a, l) => a + l.remainder, 0) : null;
          }
        }
      }
      let balances: (number | null)[] = rows.map(() => null);
      const hasRunningBalance = q.runningBalance && single !== undefined && !payeeApplied;
      // The "Budget remaining" lines count in the running balance, as they count in the day sums and the Projected balance.
      // There is one order in time, whichever the sort direction: on a date, the operations first, then the lines. A row
      // therefore has the same balance in both directions, and the lines of a day before it are those of earlier dates.
      const remainderBefore = (date: string) => chronological.reduce((sum, l) => (l.date < date ? sum + BigInt(l.remainder) : sum), 0n);
      if (hasRunningBalance && single !== undefined && rows.length > 0) {
        // Balance after a row = opening balance + every operation up to it in the stable order - the lines before it. One range sum up to
        // the newest row of the page, then the amounts of the page rows that come after each row are taken off.
        const ascending = q.dir === "asc" ? rows : [...rows].reverse();
        const newest = ascending[ascending.length - 1];
        const [{ upTo }] = await db
          .select({ upTo: sql<string>`coalesce(sum(${operation.amount}), 0)::text` })
          .from(operation)
          .where(
            and(
              ownAccount(workspaceId, single),
              sql`(${operation.date}, ${operation.createdAt}, ${operation.id}) <= (${newest.date}::date, ${newest.createdAt}::timestamp, ${newest.id})`,
            ),
          );
        let balance = BigInt(newest.openingBalance) + BigInt(upTo);
        const byId = new Map<string, number>();
        for (let i = ascending.length - 1; i >= 0; i--) {
          byId.set(ascending[i].id, sumToInteger((balance - remainderBefore(ascending[i].date)).toString()));
          balance -= BigInt(ascending[i].amount);
        }
        balances = rows.map((r) => byId.get(r.id) ?? null);
      }
      if (hasRunningBalance && single !== undefined && pageLines.length > 0) {
        // Balance after a line = opening balance + the operations that come before it - the lines up to it (itself included).
        // The operations before each date of a line: one scan with a sum per date.
        const opening =
          rows[0]?.openingBalance ??
          (await db.select({ openingBalance: financialAccount.openingBalance }).from(financialAccount).where(and(eq(financialAccount.id, single), eq(financialAccount.workspaceId, workspaceId))))[0]?.openingBalance;
        if (opening !== undefined) {
          const dates = [...new Set(pageLines.map((l) => l.date))].sort();
          const sums = Object.fromEntries(dates.map((d, i) => [`s${i}`, sql<string>`coalesce(sum(${operation.amount}) filter (where ${operation.date} <= ${d}::date), 0)::text`]));
          const [before] = await db.select(sums).from(operation).where(and(ownAccount(workspaceId, single), lte(operation.date, dates[dates.length - 1])));
          for (const l of pageLines) {
            const upToLine = chronological.slice(0, chronological.findIndex((c) => c.id === l.id) + 1).reduce((sum, c) => sum + BigInt(c.remainder), 0n);
            l.balance = sumToInteger((BigInt(opening) + BigInt(before[`s${dates.indexOf(l.date)}`]) - upToLine).toString());
          }
        }
      }
      return {
        total: n + lines.length,
        dayTotals,
        budgetLines: pageLines,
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

/** A `SUM(bigint)` is a numeric (a string for the driver): back to an integer, refused when it is not a safe one. */
export function sumToInteger(value: string | null): number {
  const text = value ?? "0";
  const n = Number(text);
  if (!/^-?\d+$/.test(text) || !Number.isSafeInteger(n)) throw new RangeError(`Sum out of the safe integer range: ${text}`);
  return n;
}
