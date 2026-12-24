import { seriesStats } from "./line-chart";

/**
 * Pure logic of the Balance chart (the line chart of the Balance of one or more Accounts, one point per day):
 * what is shown, past and future, the cursor, the rows of the data table. The component draws, this module decides.
 */

/** One Account of the chart: its daily values in minor units of the chart's Currency, one per day of `days`. */
export type BalanceAccount = {
  id: string;
  name: string;
  /** Key of the Swatch of the Account (`blue`, `teal`...), drawn with `swatchColor`. */
  swatch: string;
  values: readonly number[];
};

export type ChartMark = "circle" | "square" | "triangle" | "diamond";
const MARKS: readonly ChartMark[] = ["circle", "square", "triangle", "diamond"];

/** The non-colour cue of an Account: its rank in the list of the Accounts picks one of four shapes, cycling from the fifth. */
export const accountMark = (rank: number): ChartMark => MARKS[rank % MARKS.length]!;

export type ShownSeries = {
  /** The Accounts shown, each with its rank in the whole list (marks and Swatches keep their rank when another is hidden). */
  accounts: { account: BalanceAccount; rank: number }[];
  /** Sum of the Accounts shown, per day. */
  total: number[];
  /** False when a single Account is shown: that line is the whole chart, there is no "Total". */
  hasTotal: boolean;
};

export function shownSeries(accounts: readonly BalanceAccount[], hidden: ReadonlySet<string>): ShownSeries {
  const shown = accounts.map((account, rank) => ({ account, rank })).filter((x) => !hidden.has(x.account.id));
  const length = Math.max(0, ...shown.map((x) => x.account.values.length));
  const total = Array.from({ length }, (_, i) => shown.reduce((sum, x) => sum + (x.account.values[i] ?? 0), 0));
  return { accounts: shown, total, hasTotal: shown.length > 1 };
}

/** Hides or shows an Account; the last one shown cannot be hidden (`refused`). Ids no longer in the list are dropped. */
export function toggleAccount(hidden: ReadonlySet<string>, id: string, allIds: readonly string[]): { hidden: Set<string>; refused: boolean } {
  const next = new Set([...hidden].filter((h) => allIds.includes(h)));
  if (next.has(id)) {
    next.delete(id);
    return { hidden: next, refused: false };
  }
  if (allIds.filter((a) => !next.has(a)).length <= 1) return { hidden: next, refused: true };
  next.add(id);
  return { hidden: next, refused: false };
}

/**
 * "Show only this one": every other Account hidden, even if `id` was hidden; on the only one shown, all of them back.
 * With a single Account or an unknown id, `hidden` itself comes back.
 */
export function soloAccount(hidden: ReadonlySet<string>, id: string, allIds: readonly string[]): ReadonlySet<string> {
  if (allIds.length <= 1 || !allIds.includes(id)) return hidden;
  const others = allIds.filter((a) => a !== id);
  const alone = !hidden.has(id) && others.every((a) => hidden.has(a));
  return new Set(alone ? [] : others);
}

/** A day after today is projected. Days are `YYYY-MM-DD`, which compare as text. */
export const isFuture = (day: string, today: string) => day > today;

/**
 * Index ranges (inclusive) of the solid and the future part: solid up to today, faint from today on, the two joined on today.
 * `null` when the part does not exist (a period wholly past or wholly future).
 */
export function splitPastFuture(days: readonly string[], today: string): { solid: [number, number] | null; future: [number, number] | null } {
  const last = days.length - 1;
  let past = -1;
  days.forEach((d, i) => {
    if (d <= today) past = i;
  });
  if (past < 0) return { solid: null, future: [0, last] };
  if (past === last) return { solid: [0, last], future: null };
  return { solid: [0, past], future: [past, last] };
}

/** Index of the "today" marker: only when today lies strictly inside the period. */
export function todayMarker(days: readonly string[], today: string): number | null {
  const i = days.indexOf(today);
  return i > 0 && i < days.length - 1 ? i : null;
}

/** Where the bar appears on focus: today, or the nearest day of the period. */
export function initialCursor(days: readonly string[], today: string): number {
  if (today <= days[0]!) return 0;
  if (today >= days[days.length - 1]!) return days.length - 1;
  return Math.max(0, days.indexOf(today));
}

const utc = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const DAY = 86_400_000;

/** The move a key asks of the bar: `{ index }` (`null` hides the bar), or `null` when the key is not ours. */
export function moveCursor(index: number, key: string, days: readonly string[]): { index: number | null } | null {
  const last = days.length - 1;
  const clamp = (i: number) => Math.max(0, Math.min(last, i));
  switch (key) {
    case "ArrowRight":
      return { index: clamp(index + 1) };
    case "ArrowLeft":
      return { index: clamp(index - 1) };
    case "Home":
      return { index: 0 };
    case "End":
      return { index: last };
    case "Escape":
      return { index: null };
    case "PageUp":
    case "PageDown": {
      const [y, mo, d] = days[index]!.split("-").map(Number) as [number, number, number];
      const target = new Date(Date.UTC(y, mo - 1 + (key === "PageDown" ? 1 : -1), 1));
      const length = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
      target.setUTCDate(Math.min(d, length));
      return { index: clamp(index + Math.round((target.getTime() - utc(days[index]!)) / DAY)) };
    }
    default:
      return null;
  }
}

/** The day nearest to a horizontal position of the plot. */
export function dayIndexAt(x: number, left: number, right: number, count: number): number {
  if (count <= 1 || right <= left) return 0;
  return Math.max(0, Math.min(count - 1, Math.round(((x - left) / (right - left)) * (count - 1))));
}

type Point = { value: number; day: string };

/** First, last, lowest and highest value of a series with their day; `null` for an empty series. */
export function describeSeries(values: readonly number[], days: readonly string[]): { first: Point; last: Point; min: Point; max: Point } | null {
  const st = seriesStats(values);
  if (!st) return null;
  const at = (e: { index: number; value: number }) => ({ value: e.value, day: days[e.index]! });
  return { first: at(st.first), last: at(st.last), min: at(st.min), max: at(st.max) };
}

/** One stretch of a curve on one side of 0: `points` are `[fractional day index, value]`; a run ends exactly where the curve crosses 0. */
export type SignRun = { negative: boolean; points: [number, number][] };

/**
 * Cuts the days `range` (inclusive indexes) of a series where it crosses 0: runs alternate between at or above 0 and below 0, and
 * two neighbours share the crossing point (value 0, interpolated index). A value of exactly 0 belongs to the side of its neighbour.
 */
export function signRuns(values: readonly number[], range: readonly [number, number]): SignRun[] {
  const [a, b] = range;
  const runs: SignRun[] = [];
  const push = (negative: boolean, ...pts: [number, number][]) => {
    const last = runs.at(-1);
    if (last && last.negative === negative) last.points.push(...pts.filter((p, k) => k > 0 || p[0] !== last.points.at(-1)![0] || p[1] !== last.points.at(-1)![1]));
    else runs.push({ negative, points: pts });
  };
  if (a === b) return [{ negative: values[a]! < 0, points: [[a, values[a]!]] }];
  for (let i = a; i < b; i++) {
    const v0 = values[i]!;
    const v1 = values[i + 1]!;
    if (v0 < 0 && v1 < 0 || v0 < 0 && v1 === 0 || v0 === 0 && v1 < 0) push(true, [i, v0], [i + 1, v1]);
    else if (v0 >= 0 && v1 >= 0) push(false, [i, v0], [i + 1, v1]);
    else {
      const cross: [number, number] = [i + v0 / (v0 - v1), 0];
      push(v0 < 0, [i, v0], cross);
      push(v1 < 0, cross, [i + 1, v1]);
    }
  }
  return runs;
}

/** The first day a series is below 0, with its value; `null` when it never is. */
export function firstBelowZero(values: readonly number[], days: readonly string[]): Point | null {
  const i = values.findIndex((v) => v < 0);
  return i < 0 ? null : { value: values[i]!, day: days[i]! };
}

export type DayRow = { kind: "day"; day: string; future: boolean; total: number | null; accounts: number[] };
export type MonthRow = { kind: "month"; month: string; future: boolean; end: number | null; endAccounts: number[]; min: number | null; minDay: number };
export type TableView = "short" | "long";

/**
 * The rows of the "Data" table: one per day in the short view; one per month in the long views (balance at the end of the month
 * and lowest total of the month with its day). A day or month after today (the current month holds both) is future.
 */
export function tableRows(view: "short", days: readonly string[], series: ShownSeries, today: string): DayRow[];
export function tableRows(view: "long", days: readonly string[], series: ShownSeries, today: string): MonthRow[];
export function tableRows(view: TableView, days: readonly string[], series: ShownSeries, today: string): (DayRow | MonthRow)[];
export function tableRows(view: TableView, days: readonly string[], series: ShownSeries, today: string): (DayRow | MonthRow)[] {
  const total = (i: number) => (series.hasTotal ? series.total[i]! : null);
  if (view === "short") {
    return days.map((day, i) => ({ kind: "day", day, future: isFuture(day, today), total: total(i), accounts: series.accounts.map((x) => x.account.values[i]!) }));
  }
  const rows: MonthRow[] = [];
  days.forEach((day, i) => {
    const month = day.slice(0, 7);
    const t = series.accounts.length === 1 ? series.accounts[0]!.account.values[i]! : series.total[i]!;
    let row = rows.at(-1);
    if (!row || row.month !== month) {
      row = { kind: "month", month, future: month > today.slice(0, 7), end: null, endAccounts: [], min: null, minDay: 0 };
      rows.push(row);
    }
    if (row.min === null || t < row.min) {
      row.min = t;
      row.minDay = Number(day.slice(8));
    }
    row.end = total(i) ?? t;
    row.endAccounts = series.accounts.map((x) => x.account.values[i]!);
  });
  return rows;
}

/** A touch on the plot becomes a reading after this long without moving; a swipe that starts sooner scrolls the page. */
export const LONG_PRESS_MS = 300;
const PRESS_SLOP = 9;
/** The finger moved too far before the long press: it is a swipe. */
export const pressCancelled = (dx: number, dy: number) => Math.hypot(dx, dy) > PRESS_SLOP;
