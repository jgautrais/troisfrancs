import { projectedRemainders } from "./budget-tracking";
import { NO_CATEGORY, NO_SUBCATEGORY, type BudgetListLine, type OperationListQuery } from "./scoped/operations";
import type { WorkspaceScope } from "./scoped";

/**
 * The "Budget remaining" lines a list shows: one per Projected Budget and month (a spent one shows "0"), from the current month to the
 * horizon, dated the last day of the month, on the carrying account. A line is not an operation: it is never stored, never
 * pointed, never late, and it passes only the filters that can mean something for it. Without the browser's `today`, none.
 *
 * Left out by a filter: pointed or not pointed (a line is neither), estimated, income, transfers, a search text, a payee
 * (a line has none), "no category". Kept by the others: accounts, currency, period (the date of the line), category
 * (a subcategory Budget belongs to its category), subcategory ("without subcategory" keeps the Budgets of the category itself).
 */
export async function budgetListLines(scope: WorkspaceScope, query: Omit<OperationListQuery, "runningBalance">, today: string | undefined): Promise<BudgetListLine[]> {
  if (today === undefined) return [];
  if (query.cleared !== undefined || query.estimated || query.direction === "in" || query.type === "transfer" || query.q !== undefined || query.payeeId !== undefined || query.categoryId === NO_CATEGORY) return [];
  const remainders = await projectedRemainders(scope, { today, from: query.from, to: query.to ?? "9999-12-31", currency: query.currency, accountIds: query.accountIds?.length ? query.accountIds : undefined, withZero: true });
  if (remainders.length === 0) return [];
  const [accounts, categories, subcategories] = await Promise.all([scope.accounts.list(), scope.categories.list(), scope.subcategories.list()]);
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const subcategoryById = new Map(subcategories.map((s) => [s.id, s]));
  // A subcategory filter that is not one of the category is dropped, as the operations do.
  const subcategory = query.subcategoryId !== undefined && query.subcategoryId !== NO_SUBCATEGORY && (query.categoryId === undefined || subcategoryById.get(query.subcategoryId)?.categoryId === query.categoryId) ? query.subcategoryId : undefined;
  const withoutSubcategory = query.subcategoryId === NO_SUBCATEGORY && query.categoryId !== undefined;
  const lines: BudgetListLine[] = [];
  for (const r of remainders) {
    const categoryId = r.categoryId ?? r.parentCategoryId;
    if (query.categoryId !== undefined && categoryId !== query.categoryId) continue;
    if (subcategory !== undefined && r.subcategoryId !== subcategory) continue;
    if (withoutSubcategory && r.subcategoryId !== null) continue;
    const account = accountById.get(r.accountId);
    if (!account) continue;
    const category = categoryId === null ? undefined : categoryById.get(categoryId);
    lines.push({
      id: `budget:${r.budgetId}:${r.month}`,
      budgetId: r.budgetId,
      accountId: r.accountId,
      accountName: account.name,
      accountColor: account.color,
      currency: r.currency,
      month: r.month,
      date: r.date,
      remainder: r.amount,
      limit: r.limit,
      period: r.period,
      categoryId,
      subcategoryId: r.subcategoryId,
      categoryName: category?.name ?? null,
      categorySwatch: category?.swatch ?? null,
      subcategoryName: r.subcategoryId === null ? null : (subcategoryById.get(r.subcategoryId)?.name ?? null),
    });
  }
  return lines;
}
