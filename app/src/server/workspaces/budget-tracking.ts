import { isValidDay } from "../../shared/day";
import { horizonOf } from "../../shared/recurrence";
import { type TrackBudget, type TrackMonth, trackBudgets as compute } from "../../shared/budget-remainder";
import type { WorkspaceScope } from "./scoped";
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
  const parents = new Map((await scope.subcategories.list()).map((s) => [s.id, s.categoryId]));
  const tracked: TrackBudget[] = all.map((b) => ({ ...b, parentCategoryId: b.subcategoryId === null ? null : (parents.get(b.subcategoryId) ?? null) }));

  // One grouped sum per currency (a Budget measures every account of its currency); outflow = minus the signed sum.
  const consumed = new Map<string, number[]>();
  for (const currency of new Set(all.map((b) => b.currency))) {
    const rows = await scope.operations.consumption({ from: `${String(year).padStart(4, "0")}-01-01`, to: `${String(year).padStart(4, "0")}-12-31`, currency });
    for (const b of all) {
      if (b.currency !== currency) continue;
      const months = Array<number>(12).fill(0);
      for (const r of rows) if (b.categoryId !== null ? r.categoryId === b.categoryId : r.subcategoryId === b.subcategoryId) months[Number(r.month.slice(5, 7)) - 1] -= r.total;
      consumed.set(b.id, months);
    }
  }
  const tracking = compute(tracked, consumed, year, today);
  const budgets = tracked
    .filter((b) => (input.budgetId === undefined ? tracking.get(b.id)!.length > 0 : b.id === input.budgetId))
    .map((b) => ({ id: b.id, currency: b.currency, period: b.period, months: tracking.get(b.id)! }));
  return { ok: true, value: { year, horizon: horizonOf(today), budgets } };
}
