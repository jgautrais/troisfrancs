import { isProjected, revisionAt } from "../../shared/budget-remainder";
import type { Budget } from "./budgets-page";

/** The values of the Budget dialog. */
export interface BudgetFields {
  /** "c:<categoryId>" or "s:<subcategoryId>", "" while nothing is chosen. */
  target: string;
  currency: string;
  period: "month" | "year";
  /** Minor units; null while the field is empty. */
  amount: number | null;
  projected: boolean;
  accountId: string | null;
  /** "YYYY-MM": the first month (creation) or the month of effect (edit). */
  month: string;
  active: boolean;
}

export type BudgetField = "category" | "currency" | "period" | "amount" | "account" | "month";

export interface BudgetFormError {
  field: BudgetField;
  /** Message key. */
  key: string;
}

/** The first month of `today` and the 23 after it, never a past one; `from` raises the first one (a Budget that starts later). */
export function monthChoices(today: string, from?: string, count = 24): string[] {
  const start = from && from > today.slice(0, 7) ? from : today.slice(0, 7);
  let [year, month] = start.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, () => {
    const value = `${year}-${String(month).padStart(2, "0")}`;
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
    return value;
  });
}

export const categoryTargetKey = (budget: Pick<Budget, "categoryId" | "subcategoryId">): string =>
  budget.categoryId !== null ? `c:${budget.categoryId}` : `s:${budget.subcategoryId}`;

/** The fields of an existing Budget at the month of effect: what is in force then (the first revision when it has not started). */
export function fieldsOf(budget: Budget, month: string): BudgetFields {
  const revision = revisionAt(budget.revisions, month) ?? budget.revisions[0]!;
  return {
    target: categoryTargetKey(budget),
    currency: budget.currency,
    period: budget.period,
    amount: revision.amount,
    projected: isProjected(revision),
    accountId: revision.accountId,
    month,
    active: revision.active,
  };
}

/** What the form cannot send. At most one error per field, in the order of the form. */
export function validateBudgetForm(fields: BudgetFields, editing: boolean, accountCount: number): BudgetFormError[] {
  const errors: BudgetFormError[] = [];
  if (!editing && fields.target === "") errors.push({ field: "category", key: "budget_error_category" });
  if (fields.amount === null || fields.amount <= 0) errors.push({ field: "amount", key: "budget_error_amount" });
  if (fields.projected && (fields.accountId === null || accountCount === 0)) errors.push({ field: "account", key: "budget_error_account" });
  return errors;
}

/** The body of `POST /budgets`. `today` is the browser's day. */
export function createBody(fields: BudgetFields, today: string): Record<string, unknown> {
  const [kind, id] = [fields.target.slice(0, 1), fields.target.slice(2)];
  return {
    ...(kind === "s" ? { subcategoryId: id } : { categoryId: id }),
    currency: fields.currency,
    period: fields.period,
    startMonth: fields.month,
    amount: fields.amount,
    projected: fields.projected,
    ...(fields.projected ? { accountId: fields.accountId } : {}),
    active: fields.active,
    today,
  };
}

/** The body of `PATCH /budgets/:id`: a revision at the month of effect. */
export function reviseBody(fields: BudgetFields, today: string): Record<string, unknown> {
  return {
    month: fields.month,
    amount: fields.amount,
    active: fields.active,
    projected: fields.projected,
    ...(fields.projected ? { accountId: fields.accountId } : {}),
    today,
  };
}

/** The account a Budget of `currency` is carried by when it is projected and the person did not choose: the first of the currency. */
export const defaultAccount = (accounts: readonly { id: string; currency: string }[], currency: string): string | null => accounts.find((a) => a.currency === currency)?.id ?? null;
