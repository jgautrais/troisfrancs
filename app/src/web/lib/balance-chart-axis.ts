import { MINUS } from "../../shared/money";

/** Axes and bubble placement of the Balance chart: pure geometry and text, no drawing. */

const NICE = [1, 2, 2.5, 5, 10];
const clean = (n: number) => Math.round(n * 1e9) / 1e9 + 0;

/** The smallest "nice" step (1, 2, 2.5, 5 or 10 times a power of ten) that is at least `raw`. */
function niceCeil(raw: number): number {
  const p = 10 ** Math.floor(Math.log10(raw));
  return NICE.find((f) => f * p >= raw - 1e-12)! * p;
}

export type YAxis = {
  /** Visible range, in major units, with the margin above and below. */
  domain: [number, number];
  /** Values of the gridlines, in major units. */
  ticks: number[];
  step: number;
};

/**
 * The vertical axis: about 3 gridlines (about 2 on a plot under 150px high) at nice steps, a margin of 8% of a step above the
 * highest and below the lowest value. `forceZero` keeps 0 in view (the long views); the short view fits the data. A flat line spans
 * its value plus or minus one nice step of 10% of it (one major unit at least). `min` and `max` are minor units, `factor` is
 * 10 ** the digits of the Currency.
 */
export function yAxis(input: { min: number; max: number; forceZero: boolean; plotHeight: number; factor: number }): YAxis {
  let lo = input.min / input.factor;
  let hi = input.max / input.factor;
  if (lo === hi) {
    const pad = Math.max(niceCeil(Math.abs(lo) * 0.1 || 1), 1);
    lo -= pad;
    hi += pad;
  }
  if (input.forceZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  const target = input.plotHeight < 150 ? 2 : 3;
  const ticksFor = (step: number) => {
    const out: number[] = [];
    for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) out.push(clean(k * step));
    return out;
  };
  const decade = Math.floor(Math.log10((hi - lo) / target));
  let best: { step: number; ticks: number[] } | null = null;
  for (let d = decade - 1; d <= decade + 1; d++) {
    for (const f of NICE) {
      const step = clean(f * 10 ** d);
      const ticks = ticksFor(step);
      // Closest to the target count; a tie goes to more lines, then to the larger step.
      const better =
        !best ||
        Math.abs(ticks.length - target) < Math.abs(best.ticks.length - target) ||
        (Math.abs(ticks.length - target) === Math.abs(best.ticks.length - target) &&
          (ticks.length > best.ticks.length || (ticks.length === best.ticks.length && step > best.step)));
      if (better) best = { step, ticks };
    }
  }
  const { step, ticks } = best!;
  return { domain: [lo - 0.08 * step, hi + 0.08 * step], ticks, step };
}

/** Vertical position of 0 on a plot from `top` to `bottom` for a visible `domain` (major units); `null` when 0 is out of view. */
export function zeroY(domain: readonly [number, number], top: number, bottom: number): number | null {
  const [lo, hi] = domain;
  if (lo > 0 || hi < 0 || lo === hi) return null;
  return bottom - ((0 - lo) / (hi - lo)) * (bottom - top);
}

/**
 * Compact figure with the currency symbol and a real minus: `1,2 k €`, `−300 €`. `major` is in major units. `step` is the distance
 * between two gridlines: the figure keeps as many digits as it takes to tell two lines apart (`5,2 k €`, then `5 250 €` for a step of 50).
 */
export function compactAmount(major: number, locale: string, currency: string, step = 100): string {
  const scale = Math.abs(major) >= 1_000_000 ? 1_000_000 : Math.abs(major) >= 1000 ? 1000 : 1;
  const digits = Math.max(0, Math.ceil(-Math.log10(step / scale) - 1e-9));
  const nf =
    scale > 1 && digits <= 1
      ? new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: digits })
      : new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: step >= 1 ? 0 : 2, minimumFractionDigits: 0 });
  return nf.format(major).replace(/^-/, MINUS);
}

type Label = { x: number; text: string; anchor?: "start" | "middle" | "end" };

/** Keeps the labels that do not touch the last one kept (gap in px, estimated width per character). */
export function dropOverlaps<T extends Label>(labels: readonly T[], gap: number, charWidth: number): T[] {
  const out: T[] = [];
  let edge = -Infinity;
  for (const l of labels) {
    const w = l.text.length * charWidth;
    const from = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
    if (from < edge + gap) continue;
    out.push(l);
    edge = from + w;
  }
  return out;
}

const CHAR = 6.4;
const utcDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const xScale = (count: number, left: number, right: number) => (i: number) => (count <= 1 ? left : left + (i * (right - left)) / (count - 1));

export type ShortAxis = {
  /** Hairlines, one per Monday. */
  ticks: { index: number; x: number }[];
  labels: { index: number; x: number; text: string; anchor: "start" | "middle" | "end" }[];
};

/** Short view: a tick every Monday, labelled with the day number and, the first time and when the month changes, the month. */
export function shortAxis(days: readonly string[], locale: string, width: number, left: number, right: number): ShortAxis {
  const x = xScale(days.length, left, right);
  const withMonth = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const dayOnly = new Intl.DateTimeFormat(locale, { day: "numeric", timeZone: "UTC" });
  const ticks: ShortAxis["ticks"] = [];
  const raw: ShortAxis["labels"] = [];
  let month = "";
  days.forEach((day, index) => {
    const d = utcDate(day);
    if (d.getUTCDay() !== 1) return;
    ticks.push({ index, x: x(index) });
    const first = day.slice(0, 7) !== month;
    month = day.slice(0, 7);
    const text = (first ? withMonth : dayOnly).format(d);
    const half = (text.length * CHAR) / 2;
    const px = x(index);
    raw.push({ index, x: px, text, anchor: px - half < 0 ? "start" : px + half > width ? "end" : "middle" });
  });
  return { ticks, labels: dropOverlaps(raw, 6, CHAR) };
}

export type LongAxis = {
  /** Hairlines, one on the first day of each month. */
  ticks: { index: number; x: number }[];
  /** Initial of the month, centred in the part of the month that is shown. */
  labels: { index: number; x: number; text: string }[];
  /** The year, on a second row, under the first month of the period and under every January. */
  years: { x: number; text: string; anchor: "start" | "middle" }[];
};

/** Long views: a hairline per month, the initial of each month centred in it, the year on a second row. */
export function longAxis(days: readonly string[], locale: string, left: number, right: number): LongAxis {
  const x = xScale(days.length, left, right);
  const initial = new Intl.DateTimeFormat(locale, { month: "narrow", timeZone: "UTC" });
  const months: { first: number; last: number; month: string }[] = [];
  days.forEach((day, i) => {
    const month = day.slice(0, 7);
    const m = months.at(-1);
    if (m && m.month === month) m.last = i;
    else months.push({ first: i, last: i, month });
  });
  const ticks = months.filter((m) => days[m.first]!.endsWith("-01")).map((m) => ({ index: m.first, x: x(m.first) }));
  const spans = months.map((m) => ({ ...m, cx: (x(m.first) + x(m.last)) / 2, shown: m.last - m.first + 1 }));
  const dayWidth = days.length > 1 ? (right - left) / (days.length - 1) : right - left;
  const monthWidth = (Math.max(...spans.map((s) => s.shown)) * dayWidth) || 1;
  const stride = Math.max(1, Math.ceil(14 / monthWidth));
  const labels = spans
    .map((s, k) => ({ ...s, k }))
    .filter((s) => s.shown >= 10 && s.k % stride === 0)
    .map((s) => ({ index: s.first, x: s.cx, text: initial.format(utcDate(`${s.month}-01`)) }));
  const years = spans
    .filter((s, k) => k === 0 || s.month.endsWith("-01"))
    .map((s) => ({ x: s.cx, text: s.month.slice(0, 4), anchor: (s.cx - 13 < left ? "start" : "middle") as "start" | "middle" }));
  return { ticks, labels, years };
}

export type Side = "left" | "right";

/** The bubble sits opposite the bar: right of it while the bar is in the left half of the plot, left of it in the right half. */
export const bubbleSide = (barX: number, left: number, right: number): Side => (barX <= (left + right) / 2 ? "right" : "left");

/** Left edge of the bubble: 14px from the bar on its side, kept inside the chart (2px from each edge). */
export function bubbleLeft(side: Side, barX: number, width: number, boxWidth: number): number {
  const wanted = side === "right" ? barX + 14 : barX - 14 - width;
  return Math.max(2, Math.min(boxWidth - width - 2, wanted));
}
