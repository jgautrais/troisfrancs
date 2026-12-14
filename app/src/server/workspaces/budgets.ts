import { isCurrencyCode } from "../../shared/currency";
import { isValidDay } from "../../shared/day";
import { isValidMinor, MAX_MINOR } from "../../shared/money";
import type { BudgetRevisionFields, BudgetView, ScopeQueries, WorkspaceScope } from "./scoped";
import type { Failure, Outcome } from "./service";

/**
 * Budgets: a limit on the spending of a category or a subcategory. This module validates and writes; the
 * consumed amount and the remainder are computed elsewhere. Every field error is a 422 with the code of the field;
 * only an unknown workspace or Budget is a 404.
 */
const fail = (error: string, status: Failure["status"] = 422): { ok: false } & Failure => ({ ok: false, error, status });

export type BudgetInput = {
  categoryId?: unknown;
  subcategoryId?: unknown;
  currency?: unknown;
  period?: unknown;
  startMonth?: unknown;
  month?: unknown;
  amount?: unknown;
  active?: unknown;
  projected?: unknown;
  accountId?: unknown;
  today?: unknown;
};

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const isMonth = (value: unknown): value is string => typeof value === "string" && MONTH.test(value) && isValidDay(`${value}-01`);

/** The month of the user's today ("YYYY-MM"), from the browser. The sole 400 of the module: a client bug, not a user field. */
function currentMonth(today: unknown): Outcome<string> {
  return isValidDay(today) ? { ok: true, value: today.slice(0, 7) } : fail("invalid_today", 400);
}

/** What a revision write holds, once validated (absent fields stay out). */
interface RevisionAsk {
  amount?: number;
  active?: boolean;
  projected?: boolean;
  accountId?: string | null;
  /** The request names an account. */
  accountGiven: boolean;
}

function parseRevision(input: BudgetInput): Outcome<RevisionAsk> {
  const ask: RevisionAsk = { accountGiven: input.accountId !== undefined };
  if (input.amount !== undefined) {
    if (!isValidMinor(input.amount) || input.amount <= 0 || input.amount > MAX_MINOR) return fail("invalid_amount");
    ask.amount = input.amount;
  }
  if (input.active !== undefined) {
    if (typeof input.active !== "boolean") return fail("invalid_active");
    ask.active = input.active;
  }
  if (input.projected !== undefined) {
    if (typeof input.projected !== "boolean") return fail("invalid_projected");
    ask.projected = input.projected;
  }
  if (input.accountId !== undefined) {
    if (typeof input.accountId !== "string" || input.accountId === "") return fail("invalid_account");
    ask.accountId = input.accountId;
  }
  return { ok: true, value: ask };
}

/**
 * Settles the carrying account of a revision: none when it is not projected; when projected, the one asked for or kept,
 * else the first account of the currency. An account that is unknown, of another workspace or of another currency is the
 * same 422 `invalid_account`.
 */
async function settleAccount(q: ScopeQueries, currency: string, projected: boolean, asked: string | null | undefined, accountGiven: boolean): Promise<Outcome<string | null>> {
  if (!projected) return accountGiven ? fail("invalid_account") : { ok: true, value: null };
  const id = asked ?? (await q.accounts.firstOfCurrency(currency))?.id;
  if (id === undefined) return fail("invalid_account");
  const account = await q.accounts.get(id);
  return account && account.currency === currency ? { ok: true, value: id } : fail("invalid_account");
}

export async function listBudgets(scope: WorkspaceScope): Promise<{ budgets: BudgetView[] }> {
  return { budgets: await scope.budgets.list() };
}

export async function getBudget(scope: WorkspaceScope, id: string): Promise<Outcome<BudgetView>> {
  const found = await scope.budgets.get(id);
  return found ? { ok: true, value: found } : fail("budget_not_found", 404);
}

/** The revision in force in `month`: the latest one at or before it. */
export const inForce = (budget: BudgetView, month: string) => [...budget.revisions].reverse().find((r) => r.month <= month);

/**
 * Creates a Budget and its first revision, at the start month: the current month (from the browser's `today`) or a
 * future one. `projected` without an account takes the first account of the currency.
 */
export async function createBudget(scope: WorkspaceScope, input: BudgetInput): Promise<Outcome<BudgetView>> {
  const month = currentMonth(input.today);
  if (!month.ok) return month;
  const { categoryId, subcategoryId } = input;
  if ((categoryId === undefined || categoryId === null) === (subcategoryId === undefined || subcategoryId === null)) return fail("category_or_subcategory");
  const target = categoryId ?? subcategoryId;
  if (typeof target !== "string" || target === "") return fail(categoryId === undefined || categoryId === null ? "invalid_subcategory" : "invalid_category");
  if (!isCurrencyCode(input.currency)) return fail("invalid_currency");
  if (input.period !== "month" && input.period !== "year") return fail("invalid_period");
  const startMonth = input.startMonth === undefined ? month.value : input.startMonth;
  if (!isMonth(startMonth)) return fail("invalid_month");
  if (startMonth < month.value) return fail("month_past");
  const ask = parseRevision(input);
  if (!ask.ok) return ask;
  if (ask.value.amount === undefined) return fail("invalid_amount");
  const { amount } = ask.value;
  const { currency, period } = input as { currency: string; period: "month" | "year" };
  return scope.locked(async (q): Promise<Outcome<BudgetView>> => {
    if (typeof categoryId === "string" && !(await q.categories.get(categoryId))) return fail("category_gone");
    if (typeof subcategoryId === "string" && !(await q.subcategories.get(subcategoryId))) return fail("subcategory_gone");
    const projected = ask.value.projected ?? false;
    const account = await settleAccount(q, currency, projected, ask.value.accountId, ask.value.accountGiven);
    if (!account.ok) return account;
    const row = await q.budgets.insert({
      categoryId: typeof categoryId === "string" ? categoryId : null,
      subcategoryId: typeof subcategoryId === "string" ? subcategoryId : null,
      currency,
      period,
      startMonth,
      first: { amount, active: ask.value.active ?? true, projected, accountId: account.value },
    });
    return row === "exists" ? fail("budget_exists") : { ok: true, value: row };
  });
}

/**
 * Changes a Budget by writing a revision, never by editing the past: at `month` (default the current month; the current
 * or a future one), what the request does not say is taken from the revision in force at that month. A revision that
 * exists for that month is corrected. Category, subcategory, currency, period and start month cannot change (422).
 */
export async function reviseBudget(scope: WorkspaceScope, id: string, input: BudgetInput): Promise<Outcome<BudgetView>> {
  const today = currentMonth(input.today);
  if (!today.ok) return today;
  for (const key of ["categoryId", "subcategoryId", "currency", "period", "startMonth"] as const) {
    if (input[key] !== undefined) return fail(`${key === "startMonth" ? "start_month" : key.replace(/Id$/, "")}_locked`);
  }
  const month = input.month === undefined ? today.value : input.month;
  if (!isMonth(month)) return fail("invalid_month");
  if (month < today.value) return fail("month_past");
  const ask = parseRevision(input);
  if (!ask.ok) return ask;
  const { amount, active, projected, accountId, accountGiven } = ask.value;
  if (amount === undefined && active === undefined && projected === undefined && !accountGiven) return fail("nothing_to_change");
  return scope.locked(async (q): Promise<Outcome<BudgetView>> => {
    const current = await q.budgets.get(id);
    if (!current) return fail("budget_not_found", 404);
    if (month < current.startMonth) return fail("month_before_start");
    const base = inForce(current, month)!;
    const nextProjected = projected ?? base.projected;
    // Turning the projection on without naming an account takes the default one; keeping it on keeps the account.
    const asked = accountGiven ? accountId : base.projected && nextProjected ? base.accountId : undefined;
    const account = await settleAccount(q, current.currency, nextProjected, asked, accountGiven);
    if (!account.ok) return account;
    const fields: BudgetRevisionFields = { amount: amount ?? base.amount, active: active ?? base.active, projected: nextProjected, accountId: account.value };
    const row = await q.budgets.upsertRevision(id, month, fields);
    return row ? { ok: true, value: row } : fail("budget_not_found", 404);
  });
}

/** Deletes a Budget and its history. */
export function deleteBudget(scope: WorkspaceScope, id: string): Promise<Outcome<null>> {
  return scope.locked(async ({ budgets }): Promise<Outcome<null>> => ((await budgets.remove(id)) ? { ok: true, value: null } : fail("budget_not_found", 404)));
}
