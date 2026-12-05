/** Median of a non-empty list (the mean of the two middle values for an even count). The input is not modified. */
export function median(values: number[]): number {
  if (values.length === 0) throw new Error("median of an empty list");
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface Measure {
  name: string;
  /** Milliseconds. */
  median: number;
  max: number;
  /** Over this budget, the measure is flagged; `Infinity` for a figure that is only reported. */
  budget: number;
  /** The first measure of a line that was over its budget and measured again: `median` and `max` then hold the second. */
  first?: { median: number; max: number };
}

/** Plain-text table of the measures, one line each, with "OVER" next to the ones above their budget. */
export function formatTable(measures: Measure[], budgetMs: number): string {
  const width = Math.max(5, ...measures.map((m) => m.name.length));
  const head = `${"query".padEnd(width)}  ${"median".padStart(9)}  ${"max".padStart(9)}  budget ${budgetMs} ms`;
  const lines = measures.map((m) => {
    const over = m.budget === Number.POSITIVE_INFINITY ? "  not budgeted" : m.median >= m.budget ? "  OVER" : "";
    const again = m.first ? `  measured again (first: median ${m.first.median.toFixed(1)} ms, max ${m.first.max.toFixed(1)} ms)` : "";
    return `${m.name.padEnd(width)}  ${`${m.median.toFixed(1)} ms`.padStart(9)}  ${`${m.max.toFixed(1)} ms`.padStart(9)}${over}${again}`;
  });
  return [head, "-".repeat(head.length), ...lines].join("\n");
}
