import { isValidDay } from "../../shared/day";
import { horizonOf } from "../../shared/recurrence";
import { isProjected, revisionAt, type TrackBudget, type TrackMonth, trackBudgets as trackMonths } from "../../shared/budget-remainder";
import type { BudgetView, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";

const fail = (error: string, status: Failure["status"] = 422): { ok: false } & Failure => ({ ok: false, error, status });

export interface BudgetTrackingView {
  id: string;
  currency: string;
  period: "month" | "year";
  /** One entry per month with a line (active, from the start month on), January first. */
  months: TrackMonth[];
}

export interface BudgetTracking {
  year: number;
  /** The last day remainders are computed up to (the horizon of the Schedules). */
  horizon: string;
  /** The Budgets with at least one line in the year (all of them when one Budget is asked for). */
  budgets: BudgetTrackingView[];
}

/** The Budgets as the calculation reads them: a subcategory Budget knows its category (what nests it under a category Budget). */
async function withParentCategory(scope: WorkspaceScope, budgets: readonly BudgetView[]): Promise<TrackBudget[]> {
  const parents = new Map((await scope.subcategories.list()).map((s) => [s.id, s.categoryId]));
  return budgets.map((b) => ({ ...b, parentCategoryId: b.subcategoryId === null ? null : (parents.get(b.subcategoryId) ?? null) }));
}

const pad = (year: number) => String(year).padStart(4, "0");

/**
 * Per calendar year from `fromYear` to `toYear`, then per Budget id, the 12 monthly net outflows (January first): one grouped
 * sum per currency over the whole span, from `since` (default: January 1st of the first year; the months before it read as 0) (a Budget measures every account of its currency); outflow = minus the signed sum.
 */
async function consumedByBudget(scope: WorkspaceScope, budgets: readonly TrackBudget[], fromYear: number, toYear: number, since = `${pad(fromYear)}-01-01`): Promise<Map<number, Map<string, number[]>>> {
  const byYear = new Map<number, Map<string, number[]>>();
  for (let y = fromYear; y <= toYear; y++) byYear.set(y, new Map());
  for (const currency of new Set(budgets.map((b) => b.currency))) {
    const own = budgets.filter((b) => b.currency === currency);
    // Only the categories and subcategories the Budgets name are summed: the rest of the currency is never read.
    const categoryIds = own.flatMap((b) => (b.categoryId === null ? [] : [b.categoryId]));
    const subcategoryIds = own.flatMap((b) => (b.subcategoryId === null ? [] : [b.subcategoryId]));
    const rows = await scope.operations.consumption({ from: since, to: `${pad(toYear)}-12-31`, currency, categoryIds, subcategoryIds });
    const byCategory = new Map<string, typeof rows>();
    const bySubcategory = new Map<string, typeof rows>();
    const file = (index: Map<string, typeof rows>, key: string | null, r: (typeof rows)[number]) => {
      if (key !== null) (index.get(key) ?? index.set(key, []).get(key)!).push(r);
    };
    for (const r of rows) {
      file(byCategory, r.categoryId, r);
      file(bySubcategory, r.subcategoryId, r);
    }
    for (const b of own) {
      for (const consumed of byYear.values()) consumed.set(b.id, Array<number>(12).fill(0));
      for (const r of (b.categoryId !== null ? byCategory.get(b.categoryId) : bySubcategory.get(b.subcategoryId!)) ?? []) byYear.get(Number(r.month.slice(0, 4)))!.get(b.id)![Number(r.month.slice(5, 7)) - 1] -= r.total;
    }
  }
  return byYear;
}

/** What a Projected Budget still weighs on one account in one month: its remainder, counted at the last day of the month. */
export interface ProjectedRemainder {
  budgetId: string;
  accountId: string;
  currency: string;
  categoryId: string | null;
  subcategoryId: string | null;
  /** The category a subcategory belongs to (null for a category Budget). */
  parentCategoryId: string | null;
  /** "YYYY-MM". */
  month: string;
  /** The last day of the month: the day the remainder is imputed to (Projected balance, Summary range, lists). */
  date: string;
  /** Minor units: money still to go out; positive, except for the lists that ask for the spent Budgets (`withZero`). */
  amount: number;
  /** The amount the remainder is counted against: the monthly amount in force, or the limit of the whole year for a yearly Budget. */
  limit: number;
  period: "month" | "year";
}

const lastDayOf = (month: string): string => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/**
 * The remainders of the Projected Budgets (active, with a carrying account: a deleted account no longer carries) whose
 * imputation date falls between `from` and `to` (default: today). Each remainder is dated the last day of its month, so the
 * current month counts once it is over. Only the current month up to the horizon has any. Nothing is read, not even the
 * sums, when no Budget is Projected; `currency` and `accountIds` narrow what is computed and returned. A spent Budget (remainder 0) is left out, unless `withZero` (the lists show it as "0").
 */
export async function projectedRemainders(scope: WorkspaceScope, query: { today: string; from?: string; to: string; currency?: string; accountIds?: readonly string[]; withZero?: boolean }): Promise<ProjectedRemainder[]> {
  const from = query.from === undefined || query.from < query.today ? query.today : query.from;
  const horizon = horizonOf(query.today);
  const to = query.to < horizon ? query.to : horizon;
  if (from > to) return [];
  // No month ends inside the period (the usual projection date is today): nothing to read.
  if (lastDayOf(from.slice(0, 7)) > to) return [];
  const all = (await scope.budgets.list()).filter((b) => query.currency === undefined || b.currency === query.currency);
  // A Budget that is never Projected neither counts nor deducts anything from another one.
  const budgets = all.filter((b) => b.revisions.some(isProjected));
  if (budgets.length === 0) return [];
  const tracked = await withParentCategory(scope, budgets);
  const fromYear = Number(from.slice(0, 4));
  const toYear = Number(to.slice(0, 4));
  // Monthly Budgets only need the months still open: reading from the first of the current month spares the scan of the year, which a yearly Budget needs (it counts the whole calendar year).
  const since = tracked.some((b) => b.period === "year") ? undefined : `${from.slice(0, 7)}-01`;
  const consumed = await consumedByBudget(scope, tracked, fromYear, toYear, since);
  const out: ProjectedRemainder[] = [];
  for (let year = fromYear; year <= toYear; year++) {
    const tracking = trackMonths(tracked, consumed.get(year)!, year, query.today);
    for (const b of tracked) {
      for (const row of tracking.get(b.id)!) {
        const date = lastDayOf(row.month);
        const revision = revisionAt(b.revisions, row.month);
        if (row.remainder === null || row.remainder < (query.withZero ? 0 : 1) || date < from || date > to || !revision || !isProjected(revision)) continue;
        if (query.accountIds !== undefined && !query.accountIds.includes(revision.accountId!)) continue;
        out.push({ budgetId: b.id, accountId: revision.accountId!, currency: b.currency, categoryId: b.categoryId, subcategoryId: b.subcategoryId, parentCategoryId: b.parentCategoryId, month: row.month, date, amount: row.remainder, limit: row.amount, period: b.period });
      }
    }
  }
  return out;
}

/**
 * Follow-up of the Budgets of a workspace over one calendar year: per month the amount in force, the consumed amount and the
 * remainder, plus the cumulative sums for the yearly Budgets. `GET /budgets/tracking?year&today` for all the Budgets,
 * `GET /budgets/:id/tracking?year&today` for one (404 when it is not in the workspace). `today` ("YYYY-MM-DD") is the
 * browser's; a bad one is a 400, a bad `year` a 422. Nothing is stored: the sums are one SQL query per currency, then the
 * pure calculation of `shared/budget-remainder.ts`.
 */
export async function trackBudgets(scope: WorkspaceScope, input: { year?: string; today?: string; budgetId?: string }): Promise<Outcome<BudgetTracking>> {
  if (!isValidDay(input.today)) return fail("invalid_today", 400);
  if (input.year === undefined || !/^\d{4}$/.test(input.year) || Number(input.year) < 1) return fail("invalid_year");
  const year = Number(input.year);
  const today = input.today;
  const all = await scope.budgets.list();
  if (input.budgetId !== undefined && !all.some((b) => b.id === input.budgetId)) return fail("budget_not_found", 404);
  const tracked = await withParentCategory(scope, all);

  const consumed = (await consumedByBudget(scope, tracked, year, year)).get(year)!;
  const tracking = trackMonths(tracked, consumed, year, today);
  const budgets = tracked
    .filter((b) => (input.budgetId === undefined ? tracking.get(b.id)!.length > 0 : b.id === input.budgetId))
    .map((b) => ({ id: b.id, currency: b.currency, period: b.period, months: tracking.get(b.id)! }));
  return { ok: true, value: { year, horizon: horizonOf(today), budgets } };
}

/** A Budget that is active now, with its months of the current year (the home page card needs the target and the revisions too). */
export interface ActiveBudgetTracking extends BudgetView {
  months: TrackMonth[];
}

export interface ActiveTracking {
  year: number;
  horizon: string;
  budgets: ActiveBudgetTracking[];
}

/**
 * `GET /budgets/dashboard?today`: the Budgets active in the current month (a revision in force that is active, so one that
 * has not started or is turned off is left out) with their follow-up of the current calendar year: one request for the home
 * page, the same figures as `/budgets/tracking`.
 */
export async function trackActiveBudgets(scope: WorkspaceScope, input: { today?: string }): Promise<Outcome<ActiveTracking>> {
  if (!isValidDay(input.today)) return fail("invalid_today", 400);
  const today = input.today;
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);
  const all = await scope.budgets.list();
  const tracked = await withParentCategory(scope, all);
  const tracking = trackMonths(tracked, (await consumedByBudget(scope, tracked, year, year)).get(year)!, year, today);
  const budgets = all
    .filter((b) => revisionAt(b.revisions, month)?.active === true && tracking.get(b.id)!.length > 0)
    .map((b) => ({ ...b, months: tracking.get(b.id)! }));
  return { ok: true, value: { year, horizon: horizonOf(today), budgets } };
}

/** A Summary cell as the endpoint answers it (see `OperationQueries.summary`). */
interface SummaryCell {
  month: string;
  categoryId: string | null;
  subcategoryId: string | null;
  direction: "in" | "out";
  total: number;
  estimated: number;
  planned?: number;
}

/**
 * The Summary rows with the Budget remainders added to the "out" cell of their category (or subcategory), per month. `total`
 * stays the exact sum in minor units, remainder included; `remainder` is the part of it that comes from Budgets (present on those cells only), so a
 * client can mark the cell; `planned` (the planned part of the cell: after today, plus the remainder) includes it. A Budget on a category lands on the cell with no subcategory, as a Budget on a subcategory
 * lands on its own; a cell with no operation is created. Nesting is settled upstream (the remainder of a category Budget
 * already excludes those of its Projected subcategory Budgets): no remainder is counted twice.
 */
export function withRemainders(rows: readonly SummaryCell[], remainders: readonly ProjectedRemainder[]): (SummaryCell & { remainder?: number })[] {
  const out: (SummaryCell & { remainder?: number })[] = rows.map((r) => ({ ...r }));
  const at = new Map(out.map((r) => [`${r.month}|${r.categoryId}|${r.subcategoryId}|${r.direction}`, r]));
  for (const rem of remainders) {
    // A Budget on a subcategory files its cell under the parent category too, as the operations do.
    const categoryId = rem.categoryId ?? rem.parentCategoryId;
    const key = `${rem.month}|${categoryId}|${rem.subcategoryId}|out`;
    const cell = at.get(key) ?? { month: rem.month, categoryId, subcategoryId: rem.subcategoryId, direction: "out" as const, total: 0, estimated: 0 };
    if (!at.has(key)) {
      at.set(key, cell);
      out.push(cell);
    }
    cell.total += rem.amount;
    cell.remainder = (cell.remainder ?? 0) + rem.amount;
    // A remainder is planned money: it joins the planned part of the cell.
    cell.planned = (cell.planned ?? 0) + rem.amount;
  }
  return out;
}
