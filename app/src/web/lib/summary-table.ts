import type { CategoryNode } from "./category-manage";

/** One cell of the API answer: the absolute sum, in minor units, of one direction in one month. */
export interface SummaryApiRow {
  /** "YYYY-MM". */
  month: string;
  categoryId: string | null;
  subcategoryId: string | null;
  direction: "in" | "out";
  total: number;
}

/** One cell of the API answer for transfers: the signed net, in minor units, with one account outside the selection in one month. */
export interface SummaryTransferRow {
  /** "YYYY-MM". */
  month: string;
  /** The account outside the selection. */
  accountId: string;
  /** Positive: money came into the selection; negative: it left. Never 0. */
  total: number;
}

export type RowKind = "category" | "subcategory" | "none";

/** Every amount of a line is an exact integer in minor units; `cells` has one entry per month (0: no operation). */
export interface Line {
  cells: number[];
  total: number;
  /** Total over the number of months, rounded to the minor unit. */
  average: number;
}

export interface SummaryRowView extends Line {
  kind: RowKind;
  /** Identifier of the category or subcategory; null for "none". */
  id: string | null;
  name: string;
  swatch: string | null;
  /** Subcategories of a category row, in display order, "without subcategory" last. Empty: no chevron. */
  subrows: SummaryRowView[];
}

export interface SummarySection {
  direction: "in" | "out";
  rows: SummaryRowView[];
  totals: Line;
}

/** The net of the transfers with one account outside the selection (signed). */
export interface TransferRowView extends Line {
  accountId: string;
  name: string;
  /** The sign of the net of the period: "in" (money came in), "out", or "even". */
  direction: "in" | "out" | "even";
}

/** The transfers crossing the border of the selection, signed because they are nets (the other sections are positive). */
export interface TransferSection {
  rows: TransferRowView[];
  totals: Line;
}

export interface SummaryTable {
  sections: [SummarySection, SummarySection];
  /** Absent when no transfer crosses the border of the selection. */
  transfers: TransferSection | null;
  /** Income minus expenses plus the net transfers, signed: the change of the balance of the selected accounts. */
  balance: Line;
  isEmpty: boolean;
}

/** The twelve months of a calendar year, "YYYY-MM". */
export const monthsOfYear = (year: number): string[] =>
  Array.from({ length: 12 }, (_, i) => `${String(year).padStart(4, "0")}-${String(i + 1).padStart(2, "0")}`);

/**
 * Index of the first of the `size` consecutive months a phone shows by default: centred on the current month when it
 * belongs to the period, inside the period's bounds; a past period ends the window, a future one starts it.
 */
export function defaultWindow(months: readonly string[], today: string, size = 3): number {
  const last = Math.max(0, months.length - size);
  const at = months.indexOf(today.slice(0, 7));
  if (at < 0) return months.length > 0 && today.slice(0, 7) < months[0] ? 0 : last;
  return Math.min(Math.max(at - 1, 0), last);
}

/**
 * Which edges of a horizontally scrolling box hide content: `before` when it was scrolled away from the start,
 * `after` when more lies beyond the right edge (a pixel of slack absorbs sub-pixel rounding). Both false when everything fits.
 */
export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number): { before: boolean; after: boolean } {
  return { before: scrollLeft > 1, after: scrollWidth - clientWidth - scrollLeft > 1 };
}

/** Past, current or future month, from the day of the browser (never the server's). */
export function monthState(month: string, today: string): "past" | "current" | "future" {
  const now = today.slice(0, 7);
  return month < now ? "past" : month > now ? "future" : "current";
}

/** Integer division rounded half away from zero, in BigInt: the sums are never turned into a float. */
function divideRounded(numerator: number, denominator: bigint): number {
  const n = BigInt(numerator);
  const half = denominator / 2n;
  const q = n >= 0n ? (n + half) / denominator : -((-n + half) / denominator);
  return Number(q);
}

/** Whole units of the currency, from an exact amount in minor units. */
export const toUnits = (minor: number, digits: number): number => divideRounded(minor, 10n ** BigInt(digits));

/** The average per month, in minor units, from the exact total. */
export const averageMinor = (total: number, months: number): number => divideRounded(total, BigInt(months));

/**
 * a + b, refused when the result leaves the safe integer range (a float would round it silently). Two safe integers
 * add exactly when the sum is safe, and the float of an unsafe sum is never safe: one check per addition is enough.
 */
function add(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new RangeError(`Total out of the safe integer range: ${a} + ${b}`);
  return sum;
}

const line = (cells: number[]): Line => {
  const total = cells.reduce(add, 0);
  return { cells, total, average: averageMinor(total, cells.length) };
};

/**
 * The table of the Summary from the API rows. Throws a RangeError when a total leaves the safe integer range. `tree` is the categories in display order (the order is not redone here).
 */
export function buildSummary(
  rows: SummaryApiRow[],
  tree: CategoryNode[],
  months: string[],
  transfers: readonly SummaryTransferRow[] = [],
  accounts: readonly { id: string; name: string }[] = [],
): SummaryTable {
  const monthIndex = new Map(months.map((m, i) => [m, i]));
  const known = new Map(tree.map((c) => [c.id, c]));
  const zeros = () => months.map(() => 0);

  const sectionOf = (direction: "in" | "out"): SummarySection => {
    // Cells per key: category id (or null) -> subcategory id (or null) -> months.
    const cells = new Map<string | null, Map<string | null, number[]>>();
    for (const r of rows) {
      const i = monthIndex.get(r.month);
      if (r.direction !== direction || i === undefined) continue;
      // A category or subcategory the loaded tree lacks is left out: filed under "none", its link would list other operations.
      if (r.categoryId !== null && !known.has(r.categoryId)) continue;
      const category = r.categoryId;
      if (r.subcategoryId !== null && (category === null || !known.get(category)!.subcategories.some((s) => s.id === r.subcategoryId))) continue;
      const subcategory = r.subcategoryId;
      const subs = cells.get(category) ?? new Map<string | null, number[]>();
      const months_ = subs.get(subcategory) ?? zeros();
      months_[i] = add(months_[i], r.total);
      subs.set(subcategory, months_);
      cells.set(category, subs);
    }
    const sum = (lists: number[][]) => zeros().map((_, i) => lists.reduce((a, l) => add(a, l[i]), 0));
    const rowOf = (kind: RowKind, id: string | null, name: string, swatch: string | null, lines: number[][], subrows: SummaryRowView[] = []): SummaryRowView => ({
      kind,
      id,
      name,
      swatch,
      ...line(sum(lines)),
      subrows,
    });

    const out: SummaryRowView[] = [];
    for (const c of tree) {
      const subs = cells.get(c.id);
      if (!subs) continue;
      const active = c.subcategories.filter((s) => subs.has(s.id));
      const subrows = active.map((s) => rowOf("subcategory", s.id, s.name, null, [subs.get(s.id)!]));
      // "Without subcategory" only matters beside real subcategories.
      if (active.length > 0 && subs.has(null)) subrows.push(rowOf("none", null, "", null, [subs.get(null)!]));
      out.push(rowOf("category", c.id, c.name, c.swatch, [...subs.values()], subrows));
    }
    const none = cells.get(null);
    if (none) out.push(rowOf("none", null, "", null, [...none.values()]));
    return { direction, rows: out, totals: line(sum(out.map((r) => r.cells))) };
  };

  // Transfers: one net row per account outside the selection, in the order of the accounts list (an unknown one last).
  const nets = new Map<string, number[]>();
  for (const t of transfers) {
    const i = monthIndex.get(t.month);
    if (i === undefined) continue;
    const cells = nets.get(t.accountId) ?? zeros();
    cells[i] = add(cells[i], t.total);
    nets.set(t.accountId, cells);
  }
  const order = (id: string) => {
    const at = accounts.findIndex((a) => a.id === id);
    return at < 0 ? accounts.length : at;
  };
  const transferRows: TransferRowView[] = [...nets]
    .sort(([a], [b]) => order(a) - order(b))
    .map(([accountId, cells]) => {
      const l = line(cells);
      return { accountId, name: accounts.find((a) => a.id === accountId)?.name ?? "", direction: l.total > 0 ? "in" : l.total < 0 ? "out" : "even", ...l };
    });
  const transferSection: TransferSection | null =
    transferRows.length === 0 ? null : { rows: transferRows, totals: line(zeros().map((_, i) => transferRows.reduce((a, r) => add(a, r.cells[i]), 0))) };

  const income = sectionOf("in");
  const expenses = sectionOf("out");
  return {
    sections: [income, expenses],
    transfers: transferSection,
    balance: line(income.totals.cells.map((c, i) => add(add(c, -expenses.totals.cells[i]), transferSection?.totals.cells[i] ?? 0))),
    isEmpty: rows.length === 0 && transferSection === null,
  };
}

/** A whole-unit amount of a currency for a cell: no decimals, a true minus sign, zero without sign. */
export function formatUnits(units: number, currency: string, locale: string): string {
  const text = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(Math.abs(units));
  return units < 0 ? `−${text}` : text;
}
