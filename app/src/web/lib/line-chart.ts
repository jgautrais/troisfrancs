import { scaleLinear, scalePoint } from "d3-scale";
import { curveLinear, curveStepAfter, line } from "d3-shape";
import { MINUS, currencyDigits, type MoneyLocale } from "../../shared/money";

/** Shapes of the marks drawn on the points of a series: a second cue next to the colour. */
export type ChartMark = "square" | "circle" | "triangle" | "diamond";

export type ChartCategory = {
  /** Full name, for the readout and the table ("March 2026"). */
  label: string;
  /** Short name under the axis ("Mar"). */
  short: string;
};

export type ChartSeries = {
  id: string;
  label: string;
  /** One value per category, in minor units; `null` is a gap (no value, the line is cut). Shorter than the categories: the rest are gaps. */
  values: readonly (number | null)[];
  /** `step`: the value holds until the next category (a Budget amount); `line`: straight between points. */
  shape?: "step" | "line";
  mark?: ChartMark;
};

export type ChartPoint = { index: number; x: number; y: number; value: number };

export type ChartLayout = {
  width: number;
  height: number;
  plot: { left: number; right: number; top: number; bottom: number };
  yTicks: { value: number; y: number; label: string }[];
  xLabels: { index: number; x: number; text: string }[];
  /** x of every category, gaps included (the cursor and the hit areas use it). */
  xs: number[];
  series: { id: string; path: string; points: ChartPoint[] }[];
};

const MARGIN = { top: 14, right: 14, bottom: 28 };
/** Approximate width of a character of the axis labels (mono `--text-xs`), and the gap kept between two labels. */
const CHAR_WIDTH = 7;
const LABEL_GAP = 8;

/** Every how many categories a label can be written without touching its neighbour. */
export function labelStride(count: number, plotWidth: number, maxChars: number): number {
  if (count <= 1) return 1;
  const step = plotWidth / (count - 1);
  return Math.max(1, Math.ceil((maxChars * CHAR_WIDTH + LABEL_GAP) / Math.max(step, 1)));
}

type Extreme = { index: number; value: number };

/** First, last, lowest and highest value of a series, with their index; `null` when it holds no value. */
export function seriesStats(values: readonly (number | null)[]): { count: number; first: Extreme; last: Extreme; min: Extreme; max: Extreme } | null {
  let count = 0;
  let first: Extreme | undefined;
  let last: Extreme | undefined;
  let min: Extreme | undefined;
  let max: Extreme | undefined;
  values.forEach((value, index) => {
    if (value === null) return;
    count++;
    first ??= { index, value };
    last = { index, value };
    if (!min || value < min.value) min = { index, value };
    if (!max || value > max.value) max = { index, value };
  });
  return first && last && min && max ? { count, first, last, min, max } : null;
}

/** Compact, signed, in the currency: `−€1.2K`, `120 €`. Ticks are round numbers, so rounding the compact form is safe. */
function tickFormatter(locale: MoneyLocale, currency: string): (major: number) => string {
  const nf = new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 });
  return (major) => nf.format(major).replace(/^-/, MINUS);
}

/** Runs of consecutive points: a gap ends a run. */
function runs(points: ChartPoint[]): ChartPoint[][] {
  const out: ChartPoint[][] = [];
  for (const p of points) {
    const run = out.at(-1);
    if (run && run.at(-1)!.index === p.index - 1) run.push(p);
    else out.push([p]);
  }
  return out;
}

/**
 * Everything the chart draws, computed from data: scales and paths come from d3-scale and d3-shape, the
 * component only turns them into SVG. `width` is the width of the container; values are minor units of `currency`.
 */
export function chartLayout(input: {
  width: number;
  height: number;
  categories: readonly ChartCategory[];
  series: readonly ChartSeries[];
  currency: string;
  locale: MoneyLocale;
}): ChartLayout {
  const { width, height, categories, series, currency, locale } = input;
  const factor = 10 ** currencyDigits(currency);

  const all = series.flatMap((s) => s.values.slice(0, categories.length).filter((v): v is number => v !== null));
  // The axis always shows zero; an empty or all-zero chart still gets a span.
  let lo = Math.min(0, ...all) / factor;
  let hi = Math.max(0, ...all) / factor;
  if (lo === hi) hi = lo + 1;
  const yScale = scaleLinear().domain([lo, hi]).nice(4);
  const ticks = yScale.ticks(4);
  const format = tickFormatter(locale, currency);
  const labels = ticks.map(format);
  const widest = Math.max(0, ...labels.map((l) => l.length));
  const left = Math.max(28, Math.ceil(widest * CHAR_WIDTH) + 12);
  const right = left + Math.max(width - left - MARGIN.right, 10);
  const top = MARGIN.top;
  const bottom = Math.max(height - MARGIN.bottom, top + 10);
  yScale.range([bottom, top]);

  const x = scalePoint<number>().domain(categories.map((_, i) => i)).range([left, right]);
  const xs = categories.map((_, i) => x(i)!);

  const stride = labelStride(categories.length, right - left, Math.max(0, ...categories.map((c) => c.short.length)));
  const xLabels = categories.flatMap((c, index) => (index % stride === 0 ? [{ index, x: xs[index]!, text: c.short }] : []));

  const laid = series.map((s) => {
    const points: ChartPoint[] = [];
    s.values.slice(0, categories.length).forEach((value, index) => {
      if (value !== null) points.push({ index, x: xs[index]!, y: yScale(value / factor), value });
    });
    const generator = line<ChartPoint>()
      .x((p) => p.x)
      .y((p) => p.y)
      .curve(s.shape === "step" ? curveStepAfter : curveLinear);
    // A run of one point has no segment: a short stub, so that the series stays visible as a line too.
    const path = runs(points)
      .map((run) => (run.length === 1 ? `M${run[0]!.x - 5},${run[0]!.y}H${run[0]!.x + 5}` : generator(run)!))
      .join("");
    return { id: s.id, path, points };
  });

  return {
    width,
    height,
    plot: { left, right, top, bottom },
    yTicks: ticks.map((t, i) => ({ value: Math.round(t * factor), y: yScale(t), label: labels[i]! })),
    xLabels,
    xs,
    series: laid,
  };
}
