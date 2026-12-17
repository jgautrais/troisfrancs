import { Hono } from "hono";
import type { WorkspaceEnv } from "./routes";
import { isValidDay } from "../../shared/day";
import { ownsAccounts, parseAccountIds } from "./account-ids";
import { projectedRemainders } from "./budget-tracking";
import type { WorkspaceScope } from "./scoped";

/** Most days (so points per account) a series covers. */
export const SERIES_MAX_DAYS = 366;

const invalid = { error: "invalid_query" } as const;
const DAY_MS = 86_400_000;

export interface BalancePoint {
  /** "YYYY-MM-DD". */
  date: string;
  /** Minor units: the Balance up to `today` included, the Projected balance after it. */
  balance: number;
  /** True after `today`: the day is forecast, with the Budget remainders. */
  projected: boolean;
}

export interface BalanceSeries {
  accountId: string;
  currency: string;
  /** One point per day from `from` to `to`, both included. */
  points: BalancePoint[];
}

const safe = (n: number): number => {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Balance out of the safe integer range: ${n}`);
  return n;
};

const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/**
 * The daily balance of accounts from `from` to `to` (inclusive): the opening balance plus the operations dated up to the day
 * (as `listAccountsWithBalances`), and after `today` minus the Budget remainders of the Projected Budgets of the account, each
 * one from the last day of its month (from the day after `today` when it falls on `today`). `accountIds` (default: every account)
 * and `currency` narrow the series; an account of another workspace is unknown (the route answers 404).
 */
export async function balanceSeries(
  scope: WorkspaceScope,
  query: { from: string; to: string; today: string; accountIds?: readonly string[]; currency?: string },
): Promise<BalanceSeries[]> {
  const { from, to, today } = query;
  const accounts = (await scope.accounts.list())
    .filter((a) => (query.accountIds === undefined || query.accountIds.includes(a.id)) && (query.currency === undefined || a.currency === query.currency))
    .sort((x, y) => (x.id < y.id ? -1 : 1));
  if (accounts.length === 0) return [];
  const ids = accounts.map((a) => a.id);
  const [sums, remainders] = await Promise.all([
    scope.operations.dailySums({ from, to, accountIds: ids }),
    to > today ? projectedRemainders(scope, { today, to, accountIds: ids }) : [],
  ]);
  return accounts.map((a) => {
    const days = sums.days.get(a.id);
    const steps = new Map<string, number>();
    for (const r of remainders) if (r.accountId === a.id) steps.set(r.date, (steps.get(r.date) ?? 0) + r.amount);
    const points: BalancePoint[] = [];
    let running = safe(a.openingBalance + (sums.before.get(a.id) ?? 0));
    // A remainder dated `today` (none is dated earlier) weighs from the next day: the Balance of `today` never carries one.
    // A window after `today` starts with every remainder of the days from `today` to `from` (excluded) already owed.
    let owed = 0;
    let pending = 0;
    for (const [date, amount] of steps) {
      if (from > today && date < from) owed += amount;
      else if (date === today) pending += amount;
    }
    for (let day = from; day <= to; day = dayAfter(day)) {
      running = safe(running + (days?.get(day) ?? 0));
      const projected = day > today;
      if (projected) {
        owed += (steps.get(day) ?? 0) + pending;
        pending = 0;
      }
      points.push({ date: day, balance: safe(running - owed), projected });
    }
    return { accountId: a.id, currency: a.currency, points };
  });
}

/**
 * `GET /:id/balance-series?from&to&today[&accountId=…][&currency]`: the daily balance series of the accounts (the repeated
 * `accountId`, else all) for the Balance chart, at most 366 days. `today` is the browser's and required (400 without a valid one).
 * An account of another workspace is a 404. Answers `{ from, to, today, series: BalanceSeries[] }`, series sorted by account id.
 */
export function balanceSeriesRoutes() {
  const routes = new Hono<WorkspaceEnv>();
  routes.get("/:id/balance-series", async (c) => {
    const { from, to, today, currency } = c.req.query();
    if (!isValidDay(from) || !isValidDay(to) || !isValidDay(today) || from > to) return c.json(invalid, 400);
    if (currency !== undefined && !/^[A-Z]{3}$/.test(currency)) return c.json(invalid, 400);
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
    if (days > SERIES_MAX_DAYS) return c.json(invalid, 400);
    const accountIds = parseAccountIds(new URL(c.req.url).searchParams);
    if (accountIds === "invalid") return c.json(invalid, 400);
    const scope = c.get("scope");
    if (accountIds !== undefined && !(await ownsAccounts(scope.accounts, accountIds))) return c.json({ error: "account_not_found" }, 404);
    return c.json({ from, to, today, series: await balanceSeries(scope, { from, to, today, accountIds, currency }) });
  });
  return routes;
}
