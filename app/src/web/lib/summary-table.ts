import type { CategoryNode } from "./category-manage";

/** One cell of the API answer: the absolute sum, in minor units, of one direction in one month. */
export interface SummaryApiRow {
  /** "YYYY-MM". */
  month: string;
  categoryId: string | null;
  subcategoryId: string | null;
  direction: "in" | "out";
  total: number;
  /** How many of the summed operations are estimated; the sum stays exact. */
  estimated: number;
  /** The part of `total` that is the remainder of Projected Budgets (computed, no operation behind it); 0 or absent when none. */
  remainder?: number;
  /** The part of `total` that is planned: dated after today (future Operations, Occurrences) plus the remainder; absent when none. */
  planned?: number;
}

/** One cell of the API answer for transfers: the signed net, in minor units, with one account outside the selection in one month. */
export interface SummaryTransferRow {
  /** "YYYY-MM". */
  month: string;
  /** The account outside the selection. */
  accountId: string;
  /** Positive: money came into the selection; negative: it left. Never 0. */
  total: number;
  /** How many of the summed transfer sides are estimated. */
  estimated: number;
  /** The part of `total` dated after today, signed like it; absent when none. */
  planned?: number;
}

export type RowKind = "category" | "subcategory" | "none";

/** Every amount of a line is an exact integer in minor units; `cells` has one entry per month (0: no operation). */
export interface Line {
  cells: number[];
  total: number;
  /** Total over the number of months, rounded to the minor unit. */
  average: number;
  /** Per month: the cell holds at least one estimated operation, or a term that does. */
  marks: boolean[];
  /** Some cell is marked: the Total and the Average rest on an estimate too. */
  estimated: boolean;
  /** Per month: the cell holds the remainder of a Projected Budget, or a term that does. */
  budgets: boolean[];
  /** Some cell holds a Budget remainder: the Total and the Average include one too. */
  budget: boolean;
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
 * Index of the month a table that does not fit opens on, with room for `count` months between the pinned columns: the
 * smallest scroll that shows the current month and the next one. A past period shows its last months, a future one its first.
 */
export function openingMonth(months: readonly string[], today: string, count: number): number {
  const last = Math.max(0, months.length - count);
  const now = today.slice(0, 7);
  const at = months.indexOf(now);
  if (at < 0) return months.length > 0 && now < months[0] ? 0 : last;
  const next = Math.min(at + 1, months.length - 1);
  // With room for one month only, the current one wins over the next.
  return Math.min(Math.max(next - count + 1, 0), at, last);
}

/**
 * How many months show in `room` pixels and how wide each is, so that a whole number fills it: never narrower than
 * `natural`, the width the figures need. Rounded down to the layout unit of the browsers (1/64 px).
 */
export function fitMonths(room: number, natural: number, months: number): { count: number; width: number } {
  const count = Math.min(Math.max(Math.floor(room / natural), 1), months);
  return { count, width: Math.max(natural, Math.floor((room / count) * 64) / 64) };
}

/**
 * What a horizontally scrolling table hides (a pixel or two of slack absorbs the rounding of the browsers): `before` when it was scrolled
 * away from the start; `under` while months lie beneath the pinned Total; `after` when only what follows the Total,
 * `trailing` pixels wide, is still beyond the right edge. `under` and `after` are never both true.
 */
export function scrollCues(scrollLeft: number, scrollWidth: number, clientWidth: number, trailing: number): { before: boolean; under: boolean; after: boolean } {
  const remaining = scrollWidth - clientWidth - scrollLeft;
  const under = remaining > trailing + 2;
  return { before: scrollLeft > 1, under, after: !under && remaining > 1 };
}

/** How far to scroll so that an element spanning `left` to `right` shows between `from` and `to`; 0 when it already does. */
export function revealDelta(left: number, right: number, from: number, to: number): number {
  if (left < from) return left - from;
  if (right > to) return Math.min(right - to, left - from);
  return 0;
}

/** Past, current or future month, from the day of the browser (never the server's). */
export function monthState(month: string, today: string): "past" | "current" | "future" {
  const now = today.slice(0, 7);
  return month < now ? "past" : month > now ? "future" : "current";
}

/**
 * The months of the table the recurrences are not computed for: those that end after `horizon` ("YYYY-MM-DD", from the
 * server; null: nothing to say). The month the horizon falls in counts as covered once the horizon is its last day.
 */
export function monthsBeyondHorizon(months: readonly string[], horizon: string | null): string[] {
  if (horizon === null) return [];
  return months.filter((month) => {
    const [y, mo] = month.split("-").map(Number);
    const last = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
    return last > horizon;
  });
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

/** The cells of a line and which of them rest on an estimate; the mark goes to the Total and the Average when any cell has it. */
const line = (cells: number[], marks: boolean[], budgets: boolean[] = marks.map(() => false)): Line => {
  const total = cells.reduce(add, 0);
  return { cells, total, average: averageMinor(total, cells.length), marks, estimated: marks.some(Boolean), budgets, budget: budgets.some(Boolean) };
};

/** A month-by-month series: sums and estimate marks. */
interface Series {
  sums: number[];
  marks: boolean[];
  /** The month holds a Budget remainder (not an estimate: it has its own mark). */
  budgets: boolean[];
}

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
  const empty = (): Series => ({ sums: zeros(), marks: months.map(() => false), budgets: months.map(() => false) });

  const sectionOf = (direction: "in" | "out"): SummarySection => {
    // Cells per key: category id (or null) -> subcategory id (or null) -> months.
    const cells = new Map<string | null, Map<string | null, Series>>();
    // The remainders of Budgets on a whole category: part of the category row, in no subrow (there is no operation to list under "without subcategory").
    const wholeCategory = new Map<string, Series>();
    for (const r of rows) {
      const i = monthIndex.get(r.month);
      if (r.direction !== direction || i === undefined) continue;
      // A category or subcategory the loaded tree lacks is left out: filed under "none", its link would list other operations.
      if (r.categoryId !== null && !known.has(r.categoryId)) continue;
      const category = r.categoryId;
      if (r.subcategoryId !== null && (category === null || !known.get(category)!.subcategories.some((s) => s.id === r.subcategoryId))) continue;
      const subcategory = r.subcategoryId;
      const subs = cells.get(category) ?? new Map<string | null, Series>();
      cells.set(category, subs);
      const remainder = r.remainder ?? 0;
      const operations = r.total - remainder;
      if (remainder > 0 && subcategory === null && category !== null) {
        const whole = wholeCategory.get(category) ?? empty();
        whole.sums[i] = add(whole.sums[i], remainder);
        whole.budgets[i] = true;
        wholeCategory.set(category, whole);
      }
      // The operations part of the cell, and the remainder of a Budget on a subcategory (a cell of its own).
      const kept = subcategory === null && category !== null ? operations : r.total;
      if (remainder > 0 && kept === 0 && r.estimated === 0) continue;
      const series = subs.get(subcategory) ?? empty();
      series.sums[i] = add(series.sums[i], kept);
      series.marks[i] ||= r.estimated > 0;
      series.budgets[i] ||= remainder > 0 && subcategory !== null;
      subs.set(subcategory, series);
    }
    const sum = (lists: Series[]): Series => ({
      sums: zeros().map((_, i) => lists.reduce((a, l) => add(a, l.sums[i]), 0)),
      marks: months.map((_, i) => lists.some((l) => l.marks[i])),
      budgets: months.map((_, i) => lists.some((l) => l.budgets[i])),
    });
    const lineOf = (lists: Series[]) => {
      const total = sum(lists);
      return line(total.sums, total.marks, total.budgets);
    };
    const rowOf = (kind: RowKind, id: string | null, name: string, swatch: string | null, lines: Series[], subrows: SummaryRowView[] = []): SummaryRowView => ({
      kind,
      id,
      name,
      swatch,
      ...lineOf(lines),
      subrows,
    });

    const out: SummaryRowView[] = [];
    for (const c of tree) {
      const subs = cells.get(c.id);
      if (!subs) continue;
      const active = c.subcategories.filter((s) => subs.has(s.id));
      const whole = wholeCategory.get(c.id);
      const subrows = active.map((s) => rowOf("subcategory", s.id, s.name, c.swatch, [subs.get(s.id)!]));
      // "Without subcategory" only matters beside real subcategories.
      if (active.length > 0 && subs.has(null)) subrows.push(rowOf("none", null, "", c.swatch, [subs.get(null)!]));
      out.push(rowOf("category", c.id, c.name, c.swatch, whole ? [...subs.values(), whole] : [...subs.values()], subrows));
    }
    const none = cells.get(null);
    if (none) out.push(rowOf("none", null, "", null, [...none.values()]));
    return { direction, rows: out, totals: lineOf(out.map((r) => ({ sums: r.cells, marks: r.marks, budgets: r.budgets }))) };
  };

  // Transfers: one net row per account outside the selection, in the order of the accounts list (an unknown one last).
  const nets = new Map<string, Series>();
  for (const t of transfers) {
    const i = monthIndex.get(t.month);
    if (i === undefined) continue;
    const net = nets.get(t.accountId) ?? empty();
    net.sums[i] = add(net.sums[i], t.total);
    net.marks[i] ||= t.estimated > 0;
    nets.set(t.accountId, net);
  }
  const order = (id: string) => {
    const at = accounts.findIndex((a) => a.id === id);
    return at < 0 ? accounts.length : at;
  };
  const transferRows: TransferRowView[] = [...nets]
    .sort(([a], [b]) => order(a) - order(b))
    .map(([accountId, net]) => {
      const l = line(net.sums, net.marks);
      return { accountId, name: accounts.find((a) => a.id === accountId)?.name ?? "", direction: l.total > 0 ? "in" : l.total < 0 ? "out" : "even", ...l };
    });
  const transferSection: TransferSection | null =
    transferRows.length === 0
      ? null
      : { rows: transferRows, totals: line(zeros().map((_, i) => transferRows.reduce((a, r) => add(a, r.cells[i]), 0)), months.map((_, i) => transferRows.some((r) => r.marks[i]))) };

  const income = sectionOf("in");
  const expenses = sectionOf("out");
  return {
    sections: [income, expenses],
    transfers: transferSection,
    // The balance rests on an estimate in a month as soon as one of its terms does.
    balance: line(
      income.totals.cells.map((c, i) => add(add(c, -expenses.totals.cells[i]), transferSection?.totals.cells[i] ?? 0)),
      months.map((_, i) => income.totals.marks[i] || expenses.totals.marks[i] || (transferSection?.totals.marks[i] ?? false)),
      months.map((_, i) => income.totals.budgets[i] || expenses.totals.budgets[i]),
    ),
    isEmpty: rows.length === 0 && transferSection === null,
  };
}

/** A whole-unit amount of a currency for a cell: no decimals, a true minus sign, zero without sign. */
export function formatUnits(units: number, currency: string, locale: string): string {
  const text = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0, minimumFractionDigits: 0 }).format(Math.abs(units));
  return units < 0 ? `−${text}` : text;
}
