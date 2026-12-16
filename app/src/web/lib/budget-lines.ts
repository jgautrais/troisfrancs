import type { OperationRow } from "./operations-api";

/** A "Budget remaining" line of the list, as the API answers: computed, never stored, never an operation. */
export interface BudgetLine {
  /** `budget:<budget id>:<month>`. */
  id: string;
  budgetId: string;
  accountId: string;
  accountName: string;
  accountColor: string;
  currency: string;
  /** "YYYY-MM". */
  month: string;
  /** The last day of the month. */
  date: string;
  /** Minor units, 0 or more: what the Budget still lets go out. */
  remainder: number;
  /** The monthly amount, or the yearly envelope. */
  limit: number;
  period: "month" | "year";
  categoryId: string | null;
  subcategoryId: string | null;
  categoryName: string | null;
  categorySwatch: string | null;
  subcategoryName: string | null;
  /** How many operations of the page come before it. */
  at: number;
  /** The account balance after this line, the remainder counted as spent (an estimate); null when the list shows no balance. */
  balance: number | null;
}

/** What the table lists: an operation or a Budget line, with what the grouping by day and the amount column need. */
export interface ListItem {
  id: string;
  date: string;
  currency: string;
  row?: OperationRow;
  line?: BudgetLine;
}

/** The page in order: the lines of the API go where `at` says. */
export function mergeItems(rows: readonly OperationRow[], lines: readonly BudgetLine[]): ListItem[] {
  const items: ListItem[] = [];
  let next = 0;
  for (let k = 0; k <= rows.length; k++) {
    for (; next < lines.length && lines[next].at <= k; next++) items.push({ id: lines[next].id, date: lines[next].date, currency: lines[next].currency, line: lines[next] });
    if (k < rows.length) items.push({ id: rows[k].id, date: rows[k].date, currency: rows[k].currency, row: rows[k] });
  }
  return items;
}

/** The Budget the line names: the subcategory when it has one, else the category. */
export const budgetLineName = (line: Pick<BudgetLine, "categoryName" | "subcategoryName">): string => line.subcategoryName || line.categoryName || "";

/** The amount of the line in the amount column: minus the remainder, never a negative zero. */
export const budgetLineAmount = (line: Pick<BudgetLine, "remainder">): number => (line.remainder === 0 ? 0 : -line.remainder);
