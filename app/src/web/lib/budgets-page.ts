import { revisionAt, type TrackMonth } from "../../shared/budget-remainder";
import type { CategoryNode } from "./category-manage";
import type { Locale } from "./format";

/** What a Budget revision holds, from its month on (`GET /budgets`). */
export interface BudgetRevision {
  /** "YYYY-MM". */
  month: string;
  amount: number;
  active: boolean;
  projected: boolean;
  accountId: string | null;
}

export interface Budget {
  id: string;
  /** Exactly one of `categoryId` and `subcategoryId` is set. */
  categoryId: string | null;
  subcategoryId: string | null;
  currency: string;
  period: "month" | "year";
  /** "YYYY-MM". */
  startMonth: string;
  revisions: BudgetRevision[];
}

/** The follow-up of one Budget over a year (`GET /budgets/tracking`): only the months that have a line. */
export interface BudgetTracking {
  id: string;
  currency: string;
  period: "month" | "year";
  months: TrackMonth[];
}

export interface TrackingYear {
  year: number;
  horizon: string;
  budgets: BudgetTracking[];
}

/** The category (or subcategory) a Budget names, with the colour of the category. */
export interface BudgetTarget {
  /** The name of the category or of the subcategory. */
  name: string;
  /** The category's name for a subcategory Budget, else null. */
  parent: string | null;
  swatch: string;
  categoryId: string;
  subcategoryId: string | null;
  /** Position in the display order of the categories, then of the subcategories: the order of the list. */
  order: [number, number];
}

/** "Groceries › Bread" or "Groceries". */
export const targetText = (t: BudgetTarget): string => (t.parent ? `${t.parent} › ${t.name}` : t.name);

export function targetOf(budget: Budget, categories: readonly CategoryNode[]): BudgetTarget | null {
  const at = categories.findIndex((c) => (budget.categoryId !== null ? c.id === budget.categoryId : c.subcategories.some((s) => s.id === budget.subcategoryId)));
  const category = categories[at];
  if (!category) return null;
  if (budget.categoryId !== null) return { name: category.name, parent: null, swatch: category.swatch, categoryId: category.id, subcategoryId: null, order: [at, -1] };
  const sub = category.subcategories.findIndex((s) => s.id === budget.subcategoryId);
  return { name: category.subcategories[sub]!.name, parent: category.name, swatch: category.swatch, categoryId: category.id, subcategoryId: budget.subcategoryId, order: [at, sub] };
}

/** The month of a "YYYY-MM-DD" day. */
export const monthOf = (day: string): string => day.slice(0, 7);

/** The revision of a Budget in force in `month`. */
export const inForce = (budget: Budget, month: string): BudgetRevision | undefined => revisionAt(budget.revisions, month);

/** Whether a revision counts in the projected balance: projected and still carried by an account. */
export const isProjected = (r: BudgetRevision | undefined): boolean => !!r && r.projected && r.accountId !== null;

/**
 * The month a Budget has been inactive since, when it is inactive in `month`: the month of the revision that
 * switched it off (the first of the run of inactive revisions that reaches `month`).
 */
export function inactiveSince(budget: Budget, month: string): string | null {
  const current = inForce(budget, month);
  if (!current || current.active) return null;
  let since = current.month;
  for (const r of [...budget.revisions].reverse()) {
    if (r.month > current.month) continue;
    if (r.active) break;
    since = r.month;
  }
  return since;
}

/** The line shown on a closed row: the current month of the current year, else the last (past year) or the first (future year) month that has a line. */
export function focusMonth(months: readonly TrackMonth[], year: number, today: string): TrackMonth | null {
  if (months.length === 0) return null;
  const thisYear = Number(today.slice(0, 4));
  if (year < thisYear) return months[months.length - 1]!;
  if (year > thisYear) return months[0]!;
  const now = monthOf(today);
  return months.find((m) => m.month === now) ?? [...months].reverse().find((m) => m.month < now) ?? months[0]!;
}

/** Why a row has no figures to show for the year, when it has none. */
export type RowNotice = { kind: "inactive"; since: string } | { kind: "starts"; month: string } | { kind: "none" } | null;

export interface BudgetRow {
  budget: Budget;
  target: BudgetTarget;
  /** The tracked months of the year (those that have a line). */
  months: TrackMonth[];
  focus: TrackMonth | null;
  /** Inactive in the current month: such a Budget closes the list and shows no bar. */
  inactive: boolean;
  notice: RowNotice;
  projected: boolean;
  /** The amount in force now (the first one when the Budget has not started): what a row without a line shows as its limit. */
  amountInForce: number;
  /** Limit, consumed amount (the year's cumulative for a yearly Budget) and remainder of the focus month; null without a line. */
  limit: number | null;
  consumed: number | null;
  /** The remainder as the API gives it (null for a month that is over or beyond the horizon); a yearly Budget shows the sum of the remainders of its open months. */
  remainder: number | null;
  /** The spending is above the limit. A negative consumed amount (refunds) is never over. */
  over: boolean;
  /** Consumed minus limit when over, else 0. */
  overBy: number;
  /** 0 to 100, the fill of the bar: a negative consumed amount fills nothing. */
  percent: number;
  /** A row opens when it has a line in the year. */
  openable: boolean;
  /** Remainders the subcategory Budgets keep out of this category Budget in the focus month: name and amount. */
  reserved: { name: string; amount: number }[];
}

/** Budgets the user sees: active ones first, then the inactive ones; each group in the display order of the categories (a subcategory right under its category). */
export function sortRows<T extends { inactive: boolean; target: BudgetTarget; budget: Budget }>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      Number(a.inactive) - Number(b.inactive) ||
      a.target.order[0] - b.target.order[0] ||
      a.target.order[1] - b.target.order[1] ||
      a.budget.currency.localeCompare(b.budget.currency),
  );
}

export function budgetRow(budget: Budget, target: BudgetTarget, tracked: BudgetTracking | undefined, ctx: { year: number; today: string }): BudgetRow {
  const now = monthOf(ctx.today);
  const months = tracked?.months ?? [];
  const focus = focusMonth(months, ctx.year, ctx.today);
  const current = inForce(budget, now);
  const inactive = !!current && !current.active;
  const yearly = budget.period === "year";
  const limit = focus ? (yearly ? focus.cumulative?.envelope ?? focus.amount : focus.amount) : null;
  const consumed = focus ? (yearly ? focus.cumulative?.consumed ?? focus.consumed : focus.consumed) : null;
  const over = limit !== null && consumed !== null && consumed > limit;
  // A yearly Budget shows the sum of the API's remainders (the envelope spread over the open months, nested Budgets deducted).
  const open = months.filter((x) => x.remainder !== null);
  const remainder = focus === null ? null : yearly ? (open.length ? open.reduce((a, x) => a + x.remainder!, 0) : null) : focus.remainder;
  const percent = limit === null || consumed === null || consumed <= 0 || limit <= 0 ? 0 : Math.min(100, Math.round((consumed / limit) * 100));
  let notice: RowNotice = null;
  if (inactive) notice = { kind: "inactive", since: inactiveSince(budget, now)! };
  else if (months.length === 0) notice = budget.startMonth > `${ctx.year}-12` ? { kind: "starts", month: budget.startMonth } : { kind: "none" };
  return {
    budget, target, months, focus, inactive, notice,
    projected: isProjected(current ?? budget.revisions[0]),
    amountInForce: (current ?? budget.revisions[0]!).amount,
    limit, consumed, remainder, over,
    overBy: over ? consumed! - limit! : 0,
    percent,
    openable: months.length > 0,
    reserved: [],
  };
}

/** All the rows of the page, in order. A Budget whose category is gone from the list is left out (the page reloads it). */
export function budgetRows(budgets: readonly Budget[], categories: readonly CategoryNode[], tracking: TrackingYear | null, ctx: { year: number; today: string }): BudgetRow[] {
  const tracked = new Map((tracking?.budgets ?? []).map((t) => [t.id, t]));
  const rows = budgets.flatMap((b) => {
    const target = targetOf(b, categories);
    return target ? [budgetRow(b, target, tracked.get(b.id), ctx)] : [];
  });
  for (const row of rows) {
    if (row.target.subcategoryId !== null || !row.focus || row.budget.period !== "month") continue;
    // A category Budget gives up what its subcategory Budgets (projected, same currency, same month) still hold.
    for (const sub of rows) {
      if (sub.target.subcategoryId === null || sub.target.categoryId !== row.target.categoryId || sub.budget.currency !== row.budget.currency) continue;
      const line = sub.months.find((m) => m.month === row.focus!.month);
      if (!line || line.remainder === null || line.remainder <= 0 || !isProjected(inForce(sub.budget, line.month))) continue;
      row.reserved.push({ name: sub.target.name, amount: line.remainder });
    }
  }
  return sortRows(rows);
}

export type MonthState = "over" | "now" | "future" | "past" | "none";

export interface MonthRow {
  /** "YYYY-MM". */
  month: string;
  budget: number | null;
  /** Consumed in the month (the year's cumulative for a yearly Budget); null without a line. */
  actual: number | null;
  remainder: number | null;
  state: MonthState;
}

/** The twelve months of a year, for the chart and its table of values. */
export function monthRows(row: BudgetRow, year: number, today: string): MonthRow[] {
  const now = monthOf(today);
  const yearly = row.budget.period === "year";
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${String(i + 1).padStart(2, "0")}`;
    const line = row.months.find((m) => m.month === month);
    if (!line) return { month, budget: null, actual: null, remainder: null, state: "none" as const };
    const budget = yearly ? line.cumulative?.envelope ?? line.amount : line.amount;
    const actual = yearly ? line.cumulative?.consumed ?? line.consumed : line.consumed;
    const state: MonthState = actual > budget ? "over" : month === now ? "now" : month > now ? "future" : "past";
    return { month, budget, actual, remainder: line.remainder, state };
  });
}

/** "janvier 2027" / "January 2027", or the short name alone. */
export function formatMonth(month: string, locale: Locale, style: "long" | "short" | "year" = "year"): string {
  const date = new Date(`${month}-01T12:00:00Z`);
  const lang = locale === "en" ? "en-GB" : locale;
  if (style === "short") return new Intl.DateTimeFormat(lang, { month: "short", timeZone: "UTC" }).format(date);
  if (style === "long") return new Intl.DateTimeFormat(lang, { month: "long", timeZone: "UTC" }).format(date);
  return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

/** The Budgets a deleted category (or one subcategory) takes with it: those of the category and of its subcategories. */
export function budgetsLostWith(budgets: readonly Budget[], category: CategoryNode, subcategoryId?: string): Budget[] {
  if (subcategoryId !== undefined) return budgets.filter((b) => b.subcategoryId === subcategoryId);
  const subs = new Set(category.subcategories.map((s) => s.id));
  return budgets.filter((b) => b.categoryId === category.id || (b.subcategoryId !== null && subs.has(b.subcategoryId)));
}

/** "Groceries (€500.00/month)": a Budget as a sentence names it, the amount in force in `month` (the first revision when it has not started). */
export function budgetLabel(budget: Budget, target: BudgetTarget, month: string, format: (minor: number, currency: string) => string, per: { month: string; year: string }): string {
  const revision = inForce(budget, month) ?? budget.revisions[0]!;
  return `${targetText(target)} (${format(revision.amount, budget.currency)}${budget.period === "year" ? per.year : per.month})`;
}

/** The error code of a Budget write, as the message key of the sentence shown under the field (or in the summary). */
export function budgetErrorKey(code: string): { key: string; field: "category" | "currency" | "period" | "amount" | "account" | "month" | null } {
  switch (code) {
    case "category_or_subcategory":
    case "invalid_category":
    case "invalid_subcategory":
      return { key: "budget_error_category", field: "category" };
    case "category_gone":
    case "subcategory_gone":
      return { key: "budget_error_category_gone", field: "category" };
    case "budget_exists":
      return { key: "budget_error_exists", field: "category" };
    case "invalid_currency":
      return { key: "budget_error_currency", field: "currency" };
    case "invalid_period":
      return { key: "budget_error_period", field: "period" };
    case "invalid_amount":
      return { key: "budget_error_amount", field: "amount" };
    case "invalid_account":
      return { key: "budget_error_account", field: "account" };
    case "invalid_month":
    case "month_past":
    case "month_before_start":
      return { key: "budget_error_month", field: "month" };
    case "budget_not_found":
      return { key: "budget_error_gone", field: null };
    default:
      return { key: "budget_error_generic", field: null };
  }
}

/** What the home page gets in one request (`GET /budgets/dashboard`): the active Budgets with their months of the current year. */
export interface DashboardTracking {
  year: number;
  horizon: string;
  budgets: (Budget & { months: TrackMonth[] })[];
}

/** The rows of the active Budgets of the current year, grouped by currency (alphabetical order), each group in the display order of the register. */
export function dashboardGroups(tracking: DashboardTracking, categories: readonly CategoryNode[], today: string): { currency: string; rows: BudgetRow[] }[] {
  const tracked = { year: tracking.year, horizon: tracking.horizon, budgets: tracking.budgets.map((b) => ({ id: b.id, currency: b.currency, period: b.period, months: b.months })) };
  const rows = budgetRows(tracking.budgets, categories, tracked, { year: tracking.year, today }).filter((r) => !r.inactive && r.openable);
  const currencies = [...new Set(rows.map((r) => r.budget.currency))].sort();
  return currencies.map((currency) => ({ currency, rows: rows.filter((r) => r.budget.currency === currency) }));
}
