import { and, asc, count, desc, eq, gt, gte, inArray, lt, lte, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db";
import { financialAccount, operation, workspace } from "../db/schema";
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
  description: string;
  cleared: boolean;
}

export interface OperationInput {
  accountId: string;
  amount: number;
  date: string;
  description: string;
  cleared?: boolean;
}

/**
 * Queries on the operations of one workspace. An `accountId` of another workspace is as unknown as a missing one:
 * `insert` and `update` answer `undefined`. Lists and balances come with their own queries.
 */
export interface OperationQueries {
  insert(input: OperationInput): Promise<OperationView | undefined>;
  get(id: string): Promise<OperationView | undefined>;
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
  /** Sum of the absolute values of every amount of the workspace (exact, whatever its size). */
  absoluteTotal(): Promise<bigint>;
  /** One page of the filtered, sorted operations of the workspace (name, colour and currency of the account included). */
  list(query: OperationListQuery): Promise<OperationPage>;
}

/** Sums of the operations of one account, in minor units (all integers). */
export interface OperationSums {
  /** Operations dated up to and including `today`. */
  upToToday: number;
  /** Cleared operations, whatever their date. */
  cleared: number;
  /** Operations dated up to and including `until`; 0 when `until` is not given. */
  upToUntil: number;
}

/** A page of the operations of a workspace; every field was validated by `operations-list.ts`. */
export interface OperationListQuery {
  accountId?: string;
  /** "YYYY-MM-DD", both bounds included. */
  from?: string;
  to?: string;
  cleared?: boolean;
  direction?: "in" | "out";
  /** Raw text to search for in the description (wildcards are escaped here). */
  q?: string;
  sort: "date" | "amount" | "description";
  dir: "asc" | "desc";
  /** Offset pagination, `page` from 1. */
  page: number;
  pageSize: number;
  /** Balance of the account after each row: only meaningful for one account and no filter (the caller checks). */
  runningBalance: boolean;
}

export interface OperationListRow extends OperationView {
  accountName: string;
  accountColor: string;
  currency: string;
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
}

export interface WorkspaceScope {
  readonly workspaceId: string;
  readonly db: Database["db"];
  /** Operation queries of the workspace. */
  readonly operations: OperationQueries;
  /** Account queries outside of any lock (reads). */
  readonly accounts: AccountQueries;
  /**
   * Runs `fn` in a transaction holding a lock on the workspace row: two requests of one workspace cannot both pass
   * a limit or a uniqueness check. Account and operation queries given to `fn` belong to that transaction.
   */
  locked<T>(fn: (accounts: AccountQueries, operations: OperationQueries) => Promise<T>): Promise<T>;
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

const operationColumns = {
  id: operation.id,
  accountId: operation.accountId,
  amount: operation.amount,
  date: operation.date,
  description: operation.description,
  cleared: operation.cleared,
};

function operationQueries(db: Pick<Database["db"], "select" | "insert" | "update" | "delete">, workspaceId: string): OperationQueries {
  const mine = (id: string) => and(eq(operation.workspaceId, workspaceId), eq(operation.id, id));
  const ownsAccount = async (accountId: string) =>
    (
      await db
        .select({ id: financialAccount.id })
        .from(financialAccount)
        .where(and(eq(financialAccount.workspaceId, workspaceId), eq(financialAccount.id, accountId)))
    ).length > 0;
  return {
    insert: async (input) => {
      if (!(await ownsAccount(input.accountId))) return undefined;
      const [row] = await db
        .insert(operation)
        // clock_timestamp(): microseconds, so two operations never share a creation time.
        .values({ id: generateId(), workspaceId, ...input, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
        .returning(operationColumns);
      return row;
    },
    get: async (id) => (await db.select(operationColumns).from(operation).where(mine(id)))[0],
    update: async (id, changes) => {
      if (changes.accountId !== undefined && !(await ownsAccount(changes.accountId))) return undefined;
      const [row] = await db
        .update(operation)
        .set({ ...changes, updatedAt: new Date() })
        .where(mine(id))
        .returning(operationColumns);
      return row;
    },
    remove: async (id) => (await db.delete(operation).where(mine(id)).returning({ id: operation.id })).length > 0,
    count: async () => (await db.select({ n: count() }).from(operation).where(eq(operation.workspaceId, workspaceId)))[0].n,
    countOfAccount: async (accountId) =>
      (await db.select({ n: count() }).from(operation).where(and(eq(operation.workspaceId, workspaceId), eq(operation.accountId, accountId))))[0].n,
    sums: async ({ today, until }) => {
      const total = (condition: SQL) => sql<string | null>`sum(${operation.amount}) filter (where ${condition})::text`;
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
          { upToToday: sumToInteger(r.upToToday), cleared: sumToInteger(r.cleared), upToUntil: sumToInteger(r.upToUntil) },
        ]),
      );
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
      const conditions: (SQL | undefined)[] = [q.accountId !== undefined ? ownAccount(q.accountId) : eq(operation.workspaceId, workspaceId)];
      if (q.from !== undefined) conditions.push(gte(operation.date, q.from));
      if (q.to !== undefined) conditions.push(lte(operation.date, q.to));
      if (q.cleared !== undefined) conditions.push(eq(operation.cleared, q.cleared));
      if (q.direction === "in") conditions.push(gt(operation.amount, 0));
      if (q.direction === "out") conditions.push(lt(operation.amount, 0));
      if (q.q) {
        // "Contains", whatever the case and the accents; the user's own % _ and \\ are taken literally.
        // `unaccent_immutable` is the function of the trigram index (migration 0007).
        const pattern = `%${q.q.replace(/[\\%_]/g, "\\$&")}%`;
        conditions.push(sql`unaccent_immutable(${operation.description}) ilike unaccent_immutable(${pattern}::text)`);
      }
      const where = and(...conditions);
      // Column names come from this table, never from the request.
      const column = { date: operation.date, amount: operation.amount, description: operation.description }[q.sort];
      const order = q.dir === "asc" ? asc : desc;
      const ordering = [order(column), order(operation.createdAt), order(operation.id)] as const;
      // The page is cut on the ids alone (an index-only scan when the filters allow it, which keeps a deep OFFSET
      // cheap), then the rows and their account are read for those 50 ids only.
      const page = db
        .select({ id: operation.id })
        .from(operation)
        .where(where)
        .orderBy(...ordering)
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize)
        .as("page");
      // The microseconds of `created_at` do not survive a JS Date: it travels as text.
      const rows = await db
        .select({
          ...operationColumns,
          createdAt: sql<string>`${operation.createdAt}::text`,
          accountName: financialAccount.name,
          accountColor: financialAccount.color,
          currency: financialAccount.currency,
          openingBalance: financialAccount.openingBalance,
        })
        .from(page)
        .innerJoin(operation, eq(operation.id, page.id))
        .innerJoin(financialAccount, eq(financialAccount.id, operation.accountId))
        .where(eq(operation.workspaceId, workspaceId))
        .orderBy(...ordering);
      const [{ n }] = await db.select({ n: count() }).from(operation).where(where);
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
      if (q.runningBalance && q.accountId !== undefined && rows.length > 0) {
        // Balance after a row = opening balance + every operation up to it in the stable order. One range sum up to
        // the newest row of the page, then the amounts of the page rows that come after each row are taken off.
        const ascending = q.dir === "asc" ? rows : [...rows].reverse();
        const newest = ascending[ascending.length - 1];
        const [{ upTo }] = await db
          .select({ upTo: sql<string>`coalesce(sum(${operation.amount}), 0)::text` })
          .from(operation)
          .where(
            and(
              ownAccount(q.accountId),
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
        rows: rows.map(({ createdAt: _createdAt, openingBalance: _openingBalance, ...r }, i) => ({ ...r, runningBalance: balances[i] })),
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

export function createScope(database: Database, workspaceId: string): WorkspaceScope {
  return {
    workspaceId,
    db: database.db,
    inWorkspace: (column) => eq(column, workspaceId),
    accounts: accountQueries(database.db, workspaceId),
    operations: operationQueries(database.db, workspaceId),
    locked: (fn) =>
      database.db.transaction(async (tx) => {
        await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.id, workspaceId)).for("update");
        return fn(accountQueries(tx, workspaceId), operationQueries(tx, workspaceId));
      }),
  };
}
