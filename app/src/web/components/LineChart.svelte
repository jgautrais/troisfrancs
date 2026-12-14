<script lang="ts">
  import { m } from "../paraglide/messages";
  import { formatAmount } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { chartLayout, seriesStats, type ChartCategory, type ChartMark, type ChartSeries } from "../lib/line-chart";

  /**
   * A line chart of one or several series over categories (one point per month for the Budgets), in minor units of one currency.
   * d3-scale and d3-shape compute the scales and paths (lib/line-chart.ts); Svelte draws the SVG.
   * Each series has the colour of its rank (tokens `--chart-1`..`--chart-4`) AND its own dash pattern and mark, so colour is never alone.
   * Accessible: the plot is an image named by `title`, described by a text summary of every series; it takes the focus, and the arrow keys
   * (Home, End) move a cursor whose point is read aloud (polite live region); the same values are in a table under the chart.
   */
  let { title, categories, series, currency, height = 240, categoryLabel, table = true }: {
    /** Accessible name of the chart, also the caption of its table. */
    title: string;
    categories: readonly ChartCategory[];
    series: readonly ChartSeries[];
    currency: string;
    height?: number;
    /** Header of the first column of the table (default "Period"). */
    categoryLabel?: string;
    /** Draw the table of values under the chart (default). A page that shows its own table of the same values turns it off. */
    table?: boolean;
  } = $props();

  const uid = $props.id();
  const DASHES = ["", "7 3", "1.5 4", "10 3 2 3"];
  const MARKS: ChartMark[] = ["square", "circle", "triangle", "diamond"];

  let boxWidth = $state(0);
  let cursor = $state<number | null>(null);

  // 200 px floor: before the first measure, and for a container squeezed by a parent.
  const layout = $derived(chartLayout({ width: Math.max(boxWidth, 200), height, categories, series, currency, locale: currentLocale.value }));
  const money = (minor: number) => formatAmount(minor, currentLocale.value, currency);
  const markOf = (s: ChartSeries, i: number) => s.mark ?? MARKS[i % MARKS.length]!;
  const hasData = $derived(series.some((s) => seriesStats(s.values.slice(0, categories.length)) !== null));

  const summary = $derived(
    series
      .map((s) => {
        const st = seriesStats(s.values.slice(0, categories.length));
        if (!st) return m.chart_summary_none({ series: s.label });
        const at = (i: number) => categories[i]!.label;
        return m.chart_summary_series({
          series: s.label,
          count: st.count,
          first: money(st.first.value),
          firstAt: at(st.first.index),
          last: money(st.last.value),
          lastAt: at(st.last.index),
          min: money(st.min.value),
          minAt: at(st.min.index),
          max: money(st.max.value),
          maxAt: at(st.max.index),
        });
      })
      .join(" "),
  );

  const readout = $derived(
    cursor === null || !categories[cursor]
      ? ""
      : `${categories[cursor]!.label} · ${series.map((s) => `${s.label} ${s.values[cursor!] == null ? m.chart_no_value() : money(s.values[cursor!]!)}`).join(" · ")}`,
  );

  function move(next: number) {
    if (categories.length) cursor = Math.max(0, Math.min(categories.length - 1, next));
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const at = cursor ?? (e.key === "ArrowLeft" ? categories.length : -1);
    if (e.key === "ArrowRight") move(at + 1);
    else if (e.key === "ArrowLeft") move(at - 1);
    else if (e.key === "Home") move(0);
    else if (e.key === "End") move(categories.length - 1);
    else return;
    e.preventDefault();
  }
  /** A press on the plot puts the cursor on the nearest category (touch and mouse). */
  function onpointerdown(e: PointerEvent) {
    const box = e.currentTarget as HTMLElement;
    const x = e.clientX - box.getBoundingClientRect().left;
    let best = -1;
    layout.xs.forEach((cx, i) => {
      if (best < 0 || Math.abs(cx - x) < Math.abs(layout.xs[best]! - x)) best = i;
    });
    if (best >= 0) cursor = best;
  }
  function onblur() {
    cursor = null;
  }
</script>

<figure class="lc">
  <!-- The plot is one image with one tab stop: arrow keys read the points (a screen reader gets the same through the summary and the table). -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="lc-box" bind:clientWidth={boxWidth} role="img" tabindex="0" aria-label={title} aria-describedby="{uid}-summary" {onkeydown} {onpointerdown} {onblur}>
    <svg viewBox="0 0 {layout.width} {layout.height}" width={layout.width} height={layout.height} aria-hidden="true" focusable="false">
      {#each layout.yTicks as tick (tick.value)}
        <line class="lc-grid" class:lc-zero={tick.value === 0} x1={layout.plot.left} x2={layout.plot.right} y1={tick.y} y2={tick.y} />
        <text class="lc-axis" x={layout.plot.left - 6} y={tick.y + 4} text-anchor="end">{tick.label}</text>
      {/each}
      {#each layout.xLabels as label (label.index)}
        <text class="lc-axis" x={label.x} y={layout.height - 8} text-anchor="middle">{label.text}</text>
      {/each}
      {#if cursor !== null && layout.xs[cursor] !== undefined}
        <line class="lc-cursor" x1={layout.xs[cursor]} x2={layout.xs[cursor]} y1={layout.plot.top - 4} y2={layout.plot.bottom} />
      {/if}
      {#each series as s, i (s.id)}
        {@const drawn = layout.series[i]!}
        {@const kind = markOf(s, i)}
        <g class="lc-s lc-s{i % 4}">
          <path class="lc-line" d={drawn.path} stroke-dasharray={DASHES[i % DASHES.length]} />
          {#each drawn.points as p (p.index)}
            <g class="lc-mark" class:lc-hollow={i > 0} class:lc-at={p.index === cursor}>
              {#if kind === "square"}
                <rect x={p.x - 3.5} y={p.y - 3.5} width="7" height="7" />
              {:else if kind === "circle"}
                <circle cx={p.x} cy={p.y} r="3.6" />
              {:else if kind === "triangle"}
                <path d="M{p.x},{p.y - 5}L{p.x + 5},{p.y + 4}H{p.x - 5}Z" />
              {:else}
                <path d="M{p.x},{p.y - 5}L{p.x + 5},{p.y}L{p.x},{p.y + 5}L{p.x - 5},{p.y}Z" />
              {/if}
            </g>
          {/each}
        </g>
      {/each}
    </svg>
  </div>

  {#if series.length}
    <ul class="lc-legend">
      {#each series as s, i (s.id)}
        {@const kind = markOf(s, i)}
        <li class="lc-s lc-s{i % 4}">
          <svg viewBox="0 0 28 12" width="28" height="12" aria-hidden="true" focusable="false">
            <path class="lc-line" d="M0 6H28" stroke-dasharray={DASHES[i % DASHES.length]} />
            <g class="lc-mark" class:lc-hollow={i > 0}>
              {#if kind === "square"}
                <rect x="10" y="2" width="8" height="8" />
              {:else if kind === "circle"}
                <circle cx="14" cy="6" r="4" />
              {:else if kind === "triangle"}
                <path d="M14 1L19.5 11H8.5Z" />
              {:else}
                <path d="M14 1L19.5 6L14 11L8.5 6Z" />
              {/if}
            </g>
          </svg>
          <span>{s.label}</span>
        </li>
      {/each}
    </ul>
  {/if}

  {#if !hasData}
    <p class="lc-empty">{m.chart_empty()}</p>
  {/if}
  <p class="lc-readout" aria-live="polite">{readout}</p>
  <p id="{uid}-summary" class="sr-only">{summary} {m.chart_keyboard_hint()}</p>

  {#if table}
  <details class="lc-table">
    <summary>{m.chart_table_toggle()}</summary>
    <div class="lc-scroll">
      <table>
        <caption class="sr-only">{title}</caption>
        <thead>
          <tr>
            <th scope="col">{categoryLabel ?? m.chart_table_period()}</th>
            {#each series as s (s.id)}<th scope="col">{s.label}</th>{/each}
          </tr>
        </thead>
        <tbody>
          {#each categories as c, row (row)}
            <tr>
              <th scope="row">{c.label}</th>
              {#each series as s (s.id)}
                {@const v = s.values[row] ?? null}
                <td>{v === null ? m.chart_no_value() : money(v)}</td>
              {/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </details>
  {/if}
</figure>

<style>
  .lc { margin: 0; min-width: 0; }
  .lc-box { position: relative; width: 100%; min-width: 0; }
  .lc-box:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .lc-box svg { display: block; max-width: 100%; height: auto; overflow: visible; }

  .lc-grid { stroke: var(--chart-grid); stroke-width: 1; }
  .lc-zero { stroke: var(--chart-axis); }
  .lc-axis { fill: var(--chart-axis); font: var(--text-xs) var(--font-mono); }
  .lc-cursor { stroke: var(--ink); stroke-width: 1; stroke-dasharray: 2 2; }

  .lc-s0 { color: var(--chart-1); }
  .lc-s1 { color: var(--chart-2); }
  .lc-s2 { color: var(--chart-3); }
  .lc-s3 { color: var(--chart-4); }
  .lc-line { fill: none; stroke: currentColor; stroke-width: 2.25; stroke-linejoin: miter; }
  .lc-mark { fill: currentColor; stroke: var(--bg-card); stroke-width: 1; }
  .lc-hollow { fill: var(--bg-card); stroke: currentColor; stroke-width: 2.25; }
  .lc-at { stroke: var(--ink); stroke-width: 2.5; }

  .lc-legend { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-5); margin: var(--space-3) 0 0; padding: 0; list-style: none; font-size: var(--text-sm); }
  .lc-legend li { display: flex; align-items: center; gap: var(--space-2); min-width: 0; }
  .lc-legend span { overflow-wrap: anywhere; color: var(--ink-body); }
  .lc-legend svg { flex: none; }

  .lc-empty { margin: var(--space-3) 0 0; font-size: var(--text-sm); color: var(--ink-muted); }
  .lc-readout { min-height: 1.5em; margin: var(--space-2) 0 0; font: var(--text-xs) var(--font-mono); color: var(--ink-body); overflow-wrap: anywhere; }

  .lc-table { margin-top: var(--space-3); font-size: var(--text-sm); }
  .lc-table summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; color: var(--ink-body); }
  .lc-scroll { max-width: 100%; overflow-x: auto; }
  .lc-table table { border-collapse: collapse; min-width: 100%; }
  .lc-table th, .lc-table td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .lc-table th:first-child { text-align: left; font-weight: var(--weight-medium); }

  @media (prefers-reduced-motion: no-preference) {
    .lc-cursor { transition: x1 80ms linear, x2 80ms linear; }
  }
</style>
