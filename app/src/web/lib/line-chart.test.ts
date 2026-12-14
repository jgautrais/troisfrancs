import { describe, expect, test } from "bun:test";
import { chartLayout, labelStride, seriesStats, type ChartSeries } from "./line-chart";

const months = Array.from({ length: 12 }, (_, i) => ({ label: `Month ${i + 1}`, short: `M${i + 1}` }));
const base = { width: 600, height: 240, currency: "EUR", locale: "en" };
const budget: ChartSeries = { id: "budget", label: "Budget", shape: "step", mark: "square", values: months.map(() => 10000) };
const actual: ChartSeries = { id: "actual", label: "Actual", shape: "line", mark: "circle", values: months.map((_, i) => i * 1000) };

describe("chart layout", () => {
  test("one point per category, evenly spaced inside the plot", () => {
    const l = chartLayout({ ...base, categories: months, series: [budget] });
    expect(l.series[0]!.points).toHaveLength(12);
    const xs = l.series[0]!.points.map((p) => p.x);
    expect(xs[0]).toBeCloseTo(l.plot.left, 5);
    expect(xs[11]).toBeCloseTo(l.plot.right, 5);
    expect(xs[1]! - xs[0]!).toBeCloseTo(xs[11]! - xs[10]!, 5);
  });
  test("a step series moves horizontally then vertically, a line series straight between points", () => {
    const l = chartLayout({ ...base, categories: months, series: [{ ...budget, values: months.map((_, i) => (i < 6 ? 5000 : 9000)) }, { ...actual, values: months.map((_, i) => i * 700) }] });
    const coords = (d: string) => [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    const axisAligned = (d: string) => coords(d).every((c, i, all) => i === 0 || c[0] === all[i - 1]![0] || c[1] === all[i - 1]![1]);
    expect(axisAligned(l.series[0]!.path)).toBe(true);
    expect(axisAligned(l.series[1]!.path)).toBe(false);
    // The step holds its value until the next month: the jump happens at the first month of the new amount.
    const pts = coords(l.series[0]!.path);
    expect(pts.some((c, i) => i > 0 && c[1] !== pts[i - 1]![1] && Math.abs(c[0] - l.series[0]!.points[6]!.x) < 0.01)).toBe(true);
  });
  test("a missing value (null) opens a gap: the path restarts with a new M", () => {
    const values = months.map((_, i) => (i === 4 || i === 5 ? null : 100));
    const l = chartLayout({ ...base, categories: months, series: [{ ...actual, values }] });
    expect(l.series[0]!.path.match(/M/g)).toHaveLength(2);
    expect(l.series[0]!.points).toHaveLength(10);
  });
  test("the vertical axis covers zero and every value, with round ticks", () => {
    const l = chartLayout({ ...base, categories: months, series: [{ ...actual, values: months.map((_, i) => (i % 2 ? -25000 : 87000)) }] });
    const values = l.yTicks.map((t) => t.value);
    expect(Math.min(...values)).toBeLessThanOrEqual(-25000);
    expect(Math.max(...values)).toBeGreaterThanOrEqual(87000);
    expect(values).toContain(0);
    expect(l.yTicks.every((t) => t.y >= l.plot.top - 0.001 && t.y <= l.plot.bottom + 0.001)).toBe(true);
    // Ticks are round in major units: 200 €, not 217.35 €.
    expect(values.every((v) => v % 10000 === 0)).toBe(true);
  });
  test("ticks are labelled with the currency, minus sign included", () => {
    const l = chartLayout({ ...base, categories: months, series: [{ ...actual, values: months.map((_, i) => (i % 2 ? -25000 : 87000)) }] });
    const neg = l.yTicks.find((t) => t.value < 0)!;
    expect(neg.label.startsWith("−")).toBe(true);
    expect(neg.label).toContain("€");
    const fr = chartLayout({ ...base, locale: "fr", categories: months, series: [actual] });
    expect(fr.yTicks.some((t) => t.label.includes("€") && t.value > 0)).toBe(true);
  });
  test("zero decimals currency: ticks are whole units", () => {
    const l = chartLayout({ ...base, currency: "JPY", categories: months, series: [{ ...actual, values: months.map((_, i) => i * 1000) }] });
    expect(l.yTicks.map((t) => t.value)).toContain(10000);
    expect(l.yTicks.every((t) => Number.isInteger(t.value))).toBe(true);
  });
  test("very large amounts (1e12 minor units) scale, labels stay compact and the margin small", () => {
    const small = chartLayout({ ...base, categories: months, series: [actual] });
    const big = chartLayout({ ...base, categories: months, series: [{ ...actual, values: months.map((_, i) => i * 1e11) }] });
    expect(big.yTicks.at(-1)!.value).toBeGreaterThanOrEqual(1.1e12);
    expect(big.series[0]!.points.every((p) => Number.isFinite(p.y))).toBe(true);
    expect(big.plot.left).toBeGreaterThanOrEqual(small.plot.left);
    expect(big.plot.left).toBeLessThan(base.width / 2);
  });
  test("all zeros: the axis still has a span and the points sit on the zero line", () => {
    const l = chartLayout({ ...base, categories: months, series: [{ ...actual, values: months.map(() => 0) }] });
    expect(l.yTicks.length).toBeGreaterThan(1);
    const ys = new Set(l.series[0]!.points.map((p) => p.y));
    expect(ys.size).toBe(1);
    expect([...ys][0]).toBeCloseTo(l.yTicks.find((t) => t.value === 0)!.y, 5);
  });
  test("empty series and no series do not throw", () => {
    expect(() => chartLayout({ ...base, categories: months, series: [] })).not.toThrow();
    const l = chartLayout({ ...base, categories: months, series: [{ ...actual, values: [] }] });
    expect(l.series[0]!.path).toBe("");
    expect(l.series[0]!.points).toEqual([]);
    const none = chartLayout({ ...base, categories: [], series: [actual] });
    expect(none.series[0]!.points).toEqual([]);
    expect(none.xLabels).toEqual([]);
  });
  test("a single point sits in the middle of the plot and still gets a mark and a stub of path", () => {
    const l = chartLayout({ ...base, categories: [months[0]!], series: [{ ...budget, values: [5000] }] });
    const [p] = l.series[0]!.points;
    expect(p!.x).toBeCloseTo((l.plot.left + l.plot.right) / 2, 5);
    expect(l.series[0]!.path).not.toBe("");
  });
  test("a tiny width does not produce negative or NaN geometry", () => {
    const l = chartLayout({ ...base, width: 80, categories: months, series: [actual, budget] });
    expect(l.plot.right).toBeGreaterThan(l.plot.left);
    expect(l.series.flatMap((s) => s.points).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });
  test("x labels are thinned so that they do not overlap, and always include the first one", () => {
    const narrow = chartLayout({ ...base, width: 360, categories: months, series: [actual] });
    expect(narrow.xLabels.length).toBeLessThan(12);
    expect(narrow.xLabels[0]!.index).toBe(0);
    const step = narrow.xLabels[1]!.x - narrow.xLabels[0]!.x;
    expect(step).toBeGreaterThanOrEqual(2 * 7);
    const wide = chartLayout({ ...base, width: 900, categories: months, series: [actual] });
    expect(wide.xLabels).toHaveLength(12);
  });
});

describe("label stride", () => {
  test("shows every label when there is room, fewer as the room shrinks", () => {
    expect(labelStride(12, 600, 3)).toBe(1);
    expect(labelStride(12, 300, 3)).toBeGreaterThan(1);
    expect(labelStride(12, 100, 3)).toBeGreaterThan(labelStride(12, 300, 3));
    expect(labelStride(1, 10, 3)).toBe(1);
    expect(labelStride(0, 10, 3)).toBe(1);
  });
});

describe("series stats", () => {
  test("first, last, lowest and highest value with their index, gaps ignored", () => {
    const s = seriesStats([null, 300, -50, 900, null]);
    expect(s).toEqual({ count: 3, first: { index: 1, value: 300 }, last: { index: 3, value: 900 }, min: { index: 2, value: -50 }, max: { index: 3, value: 900 } });
  });
  test("no value gives null", () => {
    expect(seriesStats([])).toBeNull();
    expect(seriesStats([null, null])).toBeNull();
  });
});
