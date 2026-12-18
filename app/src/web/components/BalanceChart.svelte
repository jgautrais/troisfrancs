<script lang="ts">
  import { scaleLinear } from "d3-scale";
  import { line } from "d3-shape";
  import { m } from "../paraglide/messages";
  import { formatAmount, formatAmountSpoken, currencyDigits } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import {
    LONG_PRESS_MS,
    accountMark,
    dayIndexAt,
    describeSeries,
    firstBelowZero,
    initialCursor,
    isFuture,
    moveCursor,
    pressCancelled,
    shownSeries,
    signRuns,
    splitPastFuture,
    tableRows,
    todayMarker,
    toggleAccount,
    type BalanceAccount,
    type SignRun,
    type ChartMark,
  } from "../lib/balance-chart";
  import { bubbleLeft, bubbleSide, compactAmount, longAxis, shortAxis, yAxis, zeroY } from "../lib/balance-chart-axis";

  /**
   * The Balance chart: the Balance of one or more Accounts day by day, in minor units of one Currency. One thick line for the
   * total (the sum of the Accounts shown), a thin one per Account, solid up to `today` and dashed after it. Reading: a bar that follows
   * the pointer, the arrow keys or a long press, and a bubble above the plot. The same data is a text summary and a "Data" table.
   * The part of a curve under 0 is drawn in the alert colour, and the line at 0 is marked. The container gives the width. No colour literal: tokens and Swatch variables only. See DESIGN.md, "Balance chart".
   */
  let { title, days, accounts, today, currency, view = "short", height = 220, legend = "toggle", singleLine = "total", table = true, hidden: controlledHidden, ontoggle }: {
    /** Accessible name of the chart ("Balance over time"). */
    title: string;
    /** One `YYYY-MM-DD` per day of the period, consecutive (366 at most). */
    days: readonly string[];
    /** The Accounts, in the order of the Accounts list (that order gives the marks); each `values` has one entry per day. */
    accounts: readonly BalanceAccount[];
    /** The day the Balance stops being known: up to it the line is solid, after it dashed. */
    today: string;
    currency: string;
    /** `short`: 2 months, one tick per Monday, 0 not forced, one row per day. `long`: 12 months or a year, 0 always shown, one row per month. */
    view?: "short" | "long";
    /** Height of the plot in px. */
    height?: number;
    /** `toggle`: a button per Account (mark and name) that hides or shows its curve; `none`. */
    legend?: "toggle" | "none";
    /** Colour of the line when a single Account is shown: `total` (ink: dashboard, Summary) or `account` (its Swatch: the Account page). */
    singleLine?: "total" | "account";
    /** Draw the "Data" fold under the chart (default). */
    table?: boolean;
    /** Controlled mode (with `ontoggle`): the ids of the Accounts hidden, owned by the parent (the Summary keeps them in its address). Without it the chart keeps them itself. */
    hidden?: ReadonlySet<string>;
    /** Controlled mode: an Account was clicked. Never called for the last Account shown. */
    ontoggle?: (id: string) => void;
  } = $props();

  const uid = $props.id();
  const PAD = { right: 8, top: 10 };
  const locale = $derived(currentLocale.value);
  const money = (minor: number) => formatAmount(minor, locale, currency);
  const spoken = (minor: number) => formatAmountSpoken(minor, locale, currency);
  const dateFmt = $derived(new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
  const longDateFmt = $derived(new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }));
  const monthFmt = $derived(new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }));
  const dayText = (d: string) => dateFmt.format(new Date(`${d}T00:00:00Z`));
  const longDay = (d: string) => longDateFmt.format(new Date(`${d}T00:00:00Z`));

  // Which Accounts are hidden is not remembered: it resets when the list of Accounts or the Currency changes.
  const hideKey = $derived(`${currency}|${accounts.map((a) => a.id).join(",")}`);
  let hiddenState = $state<{ key: string; ids: Set<string> }>({ key: "", ids: new Set() });
  const hidden = $derived<ReadonlySet<string>>(controlledHidden ?? (hiddenState.key === hideKey ? hiddenState.ids : new Set<string>()));
  // Forgotten for good when the key changes: coming back to a previous selection does not bring the hidden Accounts back.
  $effect.pre(() => {
    if (!controlledHidden && hiddenState.key !== hideKey) hiddenState = { key: hideKey, ids: new Set() };
  });
  const series = $derived(shownSeries(accounts, hidden));
  /** The single line drawn when one Account is shown: its values, colour and rank. */
  const single = $derived(series.accounts.length === 1 ? series.accounts[0]! : null);

  let boxWidth = $state(0);
  const width = $derived(Math.max(boxWidth, 200));
  const n = $derived(days.length);
  const bottomPad = $derived(view === "long" ? 36 : 22);
  const plot = $derived({ left: 0, right: width - PAD.right, top: PAD.top, bottom: height - bottomPad });
  const factor = $derived(10 ** currencyDigits(currency));
  const xOf = (i: number) => (n <= 1 ? plot.left : plot.left + (i * (plot.right - plot.left)) / (n - 1));

  const drawn = $derived.by(() => {
    const all = series.hasTotal ? [series.total, ...series.accounts.map((a) => a.account.values)] : series.accounts.map((a) => a.account.values);
    const flat = all.flat();
    return flat.length ? { min: Math.min(...flat), max: Math.max(...flat) } : null;
  });
  const axis = $derived(drawn ? yAxis({ min: drawn.min, max: drawn.max, forceZero: view === "long", plotHeight: plot.bottom - plot.top, factor }) : null);
  const yOf = $derived(axis ? scaleLinear().domain(axis.domain).range([plot.bottom, plot.top]) : null);
  const xAxis = $derived(view === "long" ? null : shortAxis(days, locale, width, plot.left, plot.right));
  const xAxisLong = $derived(view === "long" ? longAxis(days, locale, plot.left, plot.right) : null);
  const split = $derived(splitPastFuture(days, today));
  const marker = $derived(todayMarker(days, today));

  type Piece = { d: string; negative: boolean };
  type Path = { id: string; solid: Piece[]; dashed: Piece[]; width: number; color: string; dash: string };
  /** The part `range` of a series as paths, cut where it crosses 0: one piece per side of the line at 0. */
  function piecesOf(values: readonly number[], range: [number, number] | null): Piece[] {
    if (!range || !yOf) return [];
    const [a, b] = range;
    const y = yOf;
    return signRuns(values, [a, b]).map((r: SignRun) => ({
      negative: r.negative,
      d: a === b ? `M${xOf(a) - 4},${y(values[a]! / factor)}H${xOf(a) + 4}` : (line<[number, number]>().x((p) => xOf(p[0])).y((p) => y(p[1] / factor))(r.points) ?? ""),
    }));
  }
  const paths = $derived.by((): Path[] => {
    const make = (id: string, values: readonly number[], w: number, color: string, dash: string): Path => ({
      id,
      solid: piecesOf(values, split.solid),
      dashed: piecesOf(values, split.dashed),
      width: w,
      color,
      dash,
    });
    if (single) return [make(single.account.id, single.account.values, 2.25, singleLine === "account" ? swatchColor(single.account.swatch) : "var(--chart-1)", singleLine === "account" ? "5 4" : "6 4")];
    const out = series.accounts.map((x) => make(x.account.id, x.account.values, 1.25, swatchColor(x.account.swatch), "5 4"));
    if (series.hasTotal) out.push(make("__total", series.total, 2.5, "var(--chart-1)", "6 4"));
    return out;
  });
  /** The line at 0, when 0 is in the scale; its gridline is not drawn twice. */
  const zero = $derived(axis ? zeroY(axis.domain, plot.top, plot.bottom) : null);

  const yLabels = $derived(axis && yOf ? axis.ticks.map((t) => ({ value: t, y: yOf(t), text: compactAmount(t, locale, currency, axis.step) })) : []);

  // ---- cursor
  let cursor = $state<number | null>(null);
  let focused = $state(false);
  let touching = $state(false);
  let live = $state("");
  let plotEl = $state<HTMLElement>();
  let bubbleWidth = $state(216);
  // Two columns beyond three Accounts shown (a hidden Account takes no row).
  const compact = $derived(series.accounts.length > 3);

  const cursorDay = $derived(cursor !== null ? days[cursor] : undefined);
  const cursorFuture = $derived(cursorDay !== undefined && isFuture(cursorDay, today));
  const rows = $derived.by(() => {
    if (cursor === null) return null;
    const list = series.accounts.map((x) => ({ ...x, value: x.account.values[cursor!]! }));
    return { total: series.hasTotal ? series.total[cursor]! : null, list };
  });

  /** Runs `fn` at most once per animation frame (the bar follows the pointer). */
  let frame = 0;
  let pendingX: number | null = null;
  function follow(clientX: number) {
    pendingX = clientX;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (pendingX === null || !plotEl) return;
      const box = plotEl.getBoundingClientRect();
      cursor = dayIndexAt(pendingX - box.left, plot.left, plot.right, n);
    });
  }

  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  function announce(index: number | null) {
    clearTimeout(liveTimer);
    if (index === null) {
      live = "";
      return;
    }
    liveTimer = setTimeout(() => {
      const day = days[index];
      if (day === undefined) return;
      const parts = [longDay(day), isFuture(day, today) ? m.balance_chart_projected() : m.balance_chart_balance()];
      if (series.hasTotal) parts.push(m.balance_chart_live_total({ amount: spoken(series.total[index]!) }));
      for (const x of series.accounts) parts.push(`${x.account.name} ${spoken(x.account.values[index]!)}`);
      live = parts.join(", ");
    }, 120);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || n === 0) return;
    const move = moveCursor(cursor ?? initialCursor(days, today), e.key, days);
    if (!move) return;
    e.preventDefault();
    cursor = move.index;
    announce(move.index);
  }
  function onfocus() {
    focused = true;
    if (cursor === null && n > 0) cursor = initialCursor(days, today);
    if (cursor !== null) announce(cursor);
  }
  function onblur() {
    focused = false;
    cursor = null;
    announce(null);
  }
  function onpointermove(e: PointerEvent) {
    if (e.pointerType === "mouse" && n > 0) follow(e.clientX);
  }
  function onpointerleave(e: PointerEvent) {
    if (e.pointerType === "mouse" && !focused) cursor = null;
  }

  // Touch: a long press shows the bar and keeps the page from scrolling; a swipe that starts sooner scrolls the page.
  $effect(() => {
    const el = plotEl;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number } | null = null;
    let active = false;
    const end = () => {
      clearTimeout(timer);
      start = null;
      if (active) cursor = focused ? cursor : null;
      active = false;
      touching = false;
    };
    const onstart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || n === 0) return end();
      const t = e.touches[0]!;
      start = { x: t.clientX, y: t.clientY };
      clearTimeout(timer);
      timer = setTimeout(() => {
        active = true;
        touching = true;
        navigator.vibrate?.(8);
        follow(start!.x);
      }, LONG_PRESS_MS);
    };
    const onmove = (e: TouchEvent) => {
      if (e.touches.length !== 1) return end();
      const t = e.touches[0]!;
      if (active) {
        e.preventDefault();
        follow(t.clientX);
      } else if (start && pressCancelled(t.clientX - start.x, t.clientY - start.y)) {
        clearTimeout(timer);
        start = null;
      }
    };
    const block = (e: Event) => e.preventDefault();
    el.addEventListener("touchstart", onstart, { passive: true });
    el.addEventListener("touchmove", onmove, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    el.addEventListener("contextmenu", block);
    return () => {
      clearTimeout(timer);
      el.removeEventListener("touchstart", onstart);
      el.removeEventListener("touchmove", onmove);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
      el.removeEventListener("contextmenu", block);
    };
  });

  // The bubble: opposite the bar, kept inside, above the plot.
  const barX = $derived(cursor !== null ? xOf(cursor) : 0);
  const side = $derived(bubbleSide(barX, plot.left, plot.right));
  const bubbleX = $derived(bubbleLeft(side, barX, bubbleWidth, width));

  // ---- legend
  function toggle(id: string) {
    if (ontoggle) {
      if (!hidden.has(id) && series.accounts.length <= 1) live = m.balance_chart_last_account();
      else {
        live = "";
        ontoggle(id);
      }
      return;
    }
    const r = toggleAccount(hidden, id, accounts.map((a) => a.id));
    if (r.refused) {
      live = m.balance_chart_last_account();
      return;
    }
    hiddenState = { key: hideKey, ids: r.hidden };
    live = "";
  }

  // ---- text for screen readers
  const summary = $derived.by(() => {
    if (!n) return "";
    const parts = [m.balance_chart_summary_period({ from: longDay(days[0]!), to: longDay(days[n - 1]!) })];
    const one = (name: string, values: readonly number[]) => {
      const d = describeSeries(values, days);
      if (!d) return;
      const below = firstBelowZero(values, days);
      parts.push(
        m.balance_chart_summary_series({
          name,
          first: money(d.first.value),
          firstAt: longDay(d.first.day),
          last: money(d.last.value),
          lastAt: longDay(d.last.day),
          min: money(d.min.value),
          minAt: longDay(d.min.day),
          max: money(d.max.value),
          maxAt: longDay(d.max.day),
        }),
      );
      if (below) parts.push(m.balance_chart_summary_negative({ name, at: longDay(below.day) }));
    };
    if (series.hasTotal) one(m.balance_chart_total(), series.total);
    for (const x of series.accounts) one(x.account.name, x.account.values);
    if (days.some((d) => isFuture(d, today))) parts.push(m.balance_chart_summary_future());
    return parts.join(" ");
  });
  /** Account columns of the table: the long view of a single line has none (its end-of-month column is the Account). */
  const cols = $derived(view === "long" && !series.hasTotal ? [] : series.accounts);
  const dataRows = $derived(tableRows(view, days, series, today));
  const empty = $derived(n === 0 || accounts.length === 0);
  const markPath = (kind: ChartMark, c: number, s: number): { rect?: { x: number; y: number; w: number }; circle?: { cx: number; cy: number; r: number }; d?: string } => {
    const h = s / 2;
    if (kind === "square") return { rect: { x: c - h, y: c - h, w: s } };
    if (kind === "circle") return { circle: { cx: c, cy: c, r: h } };
    if (kind === "triangle") return { d: `M${c},${c - h}L${c + h},${c + h}H${c - h}Z` };
    return { d: `M${c},${c - h}L${c + h},${c}L${c},${c + h}L${c - h},${c}Z` };
  };
</script>

{#snippet mark(kind: ChartMark, color: string, hollow: boolean)}
  {@const shape = markPath(kind, 6, 10)}
  <svg class="bc-mark" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false" style:--c={color}>
    <g class:bc-hollow={hollow}>
      {#if shape.rect}<rect x={shape.rect.x} y={shape.rect.y} width={shape.rect.w} height={shape.rect.w} rx="1" />
      {:else if shape.circle}<circle cx={shape.circle.cx} cy={shape.circle.cy} r={shape.circle.r} />
      {:else}<path d={shape.d} />{/if}
    </g>
  </svg>
{/snippet}

<figure class="bc" class:bc-compact={compact}>
  {#if !empty && legend !== "none"}
    <ul class="bc-legend">
      {#each accounts as a, rank (a.id)}
        {@const off = hidden.has(a.id)}
        {@const last = !off && series.accounts.length === 1}
        <li>
          <button type="button" class="bc-toggle" class:bc-off={off} aria-pressed={!off} aria-disabled={last ? "true" : undefined} onclick={() => toggle(a.id)}>
            {@render mark(accountMark(rank), swatchColor(a.swatch), off)}
            <span>{a.name}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  {#if !empty}
  <div class="bc-wrap" bind:clientWidth={boxWidth}>
    {#if rows && cursorDay !== undefined}
      <div class="bc-bubble" class:bc-touch={touching} style:left="{bubbleX}px" bind:clientWidth={bubbleWidth} aria-hidden="true">
        <div class="bc-head">
          <span class="bc-date">{dayText(cursorDay)}</span>
          <span class="bc-kind" class:bc-proj={cursorFuture}>{cursorFuture ? m.balance_chart_projected() : m.balance_chart_balance()}</span>
        </div>
        {#if rows.total !== null}<div class="bc-total" class:bc-under={rows.total < 0}>{money(rows.total)}</div>{/if}
        <ul class="bc-rows" class:bc-two={compact}>
          {#each rows.list as r (r.account.id)}
            <li>
              <span class="bc-name">{@render mark(accountMark(r.rank), swatchColor(r.account.swatch), false)}<span>{r.account.name}</span></span>
              <span class="bc-val" class:bc-under={r.value < 0}>{money(r.value)}</span>
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      class="bc-plot"
      bind:this={plotEl}
      role="group"
      aria-roledescription={m.balance_chart_role()}
      aria-label={title}
      aria-describedby="{uid}-summary {uid}-help"
      tabindex="0"
      {onkeydown}
      {onfocus}
      {onblur}
      {onpointermove}
      {onpointerleave}
    >
      <svg viewBox="0 0 {width} {height}" {width} {height} aria-hidden="true" focusable="false">
        {#each yLabels.filter((t) => t.value !== 0) as t (t.y)}
          <line class="bc-grid" x1={plot.left} x2={plot.right} y1={t.y} y2={t.y} />
        {/each}
        {#each xAxis?.ticks ?? [] as t (t.index)}
          <line class="bc-grid" x1={t.x} x2={t.x} y1={plot.top} y2={plot.bottom + 4} />
        {/each}
        {#each xAxisLong?.ticks ?? [] as t (t.index)}
          <line class="bc-grid" x1={t.x} x2={t.x} y1={plot.top} y2={plot.bottom + 4} />
        {/each}
        {#each xAxis?.labels ?? [] as l (l.index)}
          <text class="bc-axis" x={l.x} y={plot.bottom + 16} text-anchor={l.anchor}>{l.text}</text>
        {/each}
        {#each xAxisLong?.labels ?? [] as l (l.index)}
          <text class="bc-axis bc-initial" x={l.x} y={plot.bottom + 16} text-anchor="middle">{l.text}</text>
        {/each}
        {#each xAxisLong?.years ?? [] as y (y.text)}
          <text class="bc-axis bc-year" x={y.x} y={plot.bottom + 29} text-anchor={y.anchor}>{y.text}</text>
        {/each}
        {#if zero !== null}
          <line class="bc-zero" x1={plot.left} x2={plot.right} y1={zero} y2={zero} />
        {/if}
        {#if marker !== null}
          {@const mx0 = xOf(marker)}
          <line class="bc-today" x1={mx0} x2={mx0} y1={plot.top} y2={plot.bottom} />
        {/if}
        {#each paths as p (p.id)}
          <g class="bc-line" style:--c={p.color} style:--w={p.width}>
            {#each p.solid as piece, k (k)}<path class="bc-solid" class:bc-neg={piece.negative} d={piece.d} />{/each}
            {#each p.dashed as piece, k (k)}<path class="bc-dashed" class:bc-neg={piece.negative} d={piece.d} stroke-dasharray={p.dash} />{/each}
          </g>
        {/each}
        <!-- Texts last, so that a line never cuts them (halo of the surface colour). -->
        {#each yLabels as t (t.y)}
          <text class="bc-ylabel" class:bc-ylabel-zero={t.value === 0} x={plot.left + 2} y={t.y - 4}>{t.text}</text>
        {/each}
        {#if marker !== null}
          {@const mx = xOf(marker)}
          <text class="bc-ylabel bc-todaylabel" x={plot.right - mx < 70 ? mx - 4 : mx + 4} y={plot.top + 10} text-anchor={plot.right - mx < 70 ? "end" : "start"}>{m.balance_chart_today()}</text>
        {/if}
        {#if cursor !== null && yOf}
          <line class="bc-bar" x1={barX} x2={barX} y1={plot.top} y2={plot.bottom} />
          {#each series.accounts as x (x.account.id)}
            {#if !single}
              <circle class="bc-dot bc-dot-acc" class:bc-future={cursorFuture} cx={barX} cy={yOf(x.account.values[cursor]! / factor)} r="3.5" style:--c={swatchColor(x.account.swatch)} />
            {/if}
          {/each}
          {#if series.hasTotal}
            <circle class="bc-dot bc-dot-total" class:bc-future={cursorFuture} cx={barX} cy={yOf(series.total[cursor]! / factor)} r="4.5" />
          {:else if single}
            <circle
              class="bc-dot bc-dot-total"
              class:bc-future={cursorFuture}
              cx={barX}
              cy={yOf(single.account.values[cursor]! / factor)}
              r="4.5"
              style:--c={singleLine === "account" ? swatchColor(single.account.swatch) : undefined}
            />
          {/if}
        {/if}
      </svg>
    </div>
  </div>
  {/if}

  {#if empty}<p class="bc-empty">{m.chart_empty()}</p>{/if}
  <p id="{uid}-summary" class="sr-only">{summary}</p>
  <p id="{uid}-help" class="sr-only">{m.balance_chart_keys_help()}</p>
  <p class="sr-only" role="status">{live}</p>

  {#if table && !empty}
    <details class="bc-data">
      <summary><span>{m.balance_chart_data()}</span><span class="bc-chev" aria-hidden="true"></span></summary>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="bc-scroll" role="region" tabindex="0" aria-label={m.balance_chart_data_region({ title })}>
        <table>
          <caption class="sr-only">{view === "short" ? m.balance_chart_caption_day({ title }) : m.balance_chart_caption_month({ title })}</caption>
          <thead>
            <tr>
              <th scope="col">{view === "short" ? m.balance_chart_col_date() : m.balance_chart_col_month()}</th>
              {#if series.hasTotal || view === "long"}
                <th scope="col">{view === "short" ? m.balance_chart_total() : single ? m.balance_chart_col_end() : `${m.balance_chart_total()}, ${m.balance_chart_col_end()}`}</th>
              {/if}
              {#if view === "long"}<th scope="col">{m.balance_chart_col_min()}</th>{/if}
              {#each cols as x (x.account.id)}<th scope="col">{x.account.name}</th>{/each}
            </tr>
          </thead>
          <tbody>
            {#each dataRows as r, k (k)}
              {#if r.kind === "day"}
                <tr class:bc-fut={r.future}>
                  <th scope="row">{longDay(r.day)}{#if r.future}<span class="bc-tag"> {m.balance_chart_proj_tag()}</span>{/if}</th>
                  {#if series.hasTotal}<td class:bc-under={r.total !== null && r.total < 0}>{r.total === null ? "" : money(r.total)}</td>{/if}
                  {#each r.accounts as v, j (j)}<td class:bc-under={v < 0}>{money(v)}</td>{/each}
                </tr>
              {:else}
                <tr class:bc-fut={r.future}>
                  <th scope="row">{monthFmt.format(new Date(`${r.month}-01T00:00:00Z`))}{#if r.future}<span class="bc-tag"> {m.balance_chart_proj_tag()}</span>{/if}</th>
                  <td class:bc-under={r.end !== null && r.end < 0}>{r.end === null ? "" : money(r.end)}</td>
                  <td class:bc-under={r.min !== null && r.min < 0}>{r.min === null ? "" : money(r.min)} <span class="bc-tag">{m.balance_chart_on_day({ day: r.minDay })}</span></td>
                  {#each cols.length ? r.endAccounts : [] as v, j (j)}<td class:bc-under={v < 0}>{money(v)}</td>{/each}
                </tr>
              {/if}
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}
</figure>

<style>
  .bc { margin: 0; min-width: 0; }
  .bc-wrap { position: relative; width: 100%; min-width: 0; }
  .bc-plot { position: relative; width: 100%; touch-action: pan-y; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; cursor: crosshair; }
  .bc-plot:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .bc-plot svg { display: block; max-width: 100%; overflow: visible; }

  .bc-grid { stroke: var(--chart-grid); stroke-width: 1; }
  .bc-axis { fill: var(--chart-axis); font: var(--text-xs) var(--font-mono); }
  .bc-initial { font-family: var(--font-sans); }
  .bc-year { fill: var(--ink-muted); }
  .bc-todaylabel { fill: var(--ink-muted); }
  .bc-ylabel { fill: var(--chart-axis); font: var(--text-xs) var(--font-mono); stroke: var(--bg-card); stroke-width: 3px; paint-order: stroke; stroke-linejoin: round; }
  .bc-zero { stroke: var(--ink-muted); stroke-width: 2; }
  .bc-ylabel.bc-ylabel-zero { fill: var(--ink); font-weight: var(--weight-semibold); }
  .bc-today { stroke: var(--line-strong); stroke-width: 1; }

  .bc-line { fill: none; stroke: var(--c); stroke-width: calc(var(--w) * 1px); }
  .bc-solid { fill: none; stroke-linejoin: round; stroke-linecap: round; }
  .bc-dashed { fill: none; stroke-linecap: butt; stroke-linejoin: round; }
  .bc-line .bc-neg { stroke: var(--amount-over); }
  .bc-bar { stroke: var(--ink); stroke-width: 1; }
  .bc-dot { fill: var(--bg-card); }
  .bc-dot-acc { stroke: var(--c); stroke-width: 2; }
  .bc-dot-total { stroke: var(--c, var(--ink)); stroke-width: 2.5; }
  .bc-dot.bc-future { fill: none; }

  .bc-legend { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0 0 var(--space-2) calc(-1 * var(--space-2)); padding: 0; list-style: none; font-size: var(--text-sm); color: var(--ink-body); }
  .bc-toggle { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); min-height: 28px; padding: 0 var(--space-2); border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-body); font: inherit; cursor: pointer; max-width: 100%; }
  .bc-toggle > span:not(.bc-mark) { overflow-wrap: anywhere; text-align: left; text-decoration: underline transparent; text-underline-offset: 3px; text-decoration-thickness: 1px; }
  .bc-toggle:hover { background: var(--bg-active); color: var(--ink); }
  .bc-toggle:hover > span:not(.bc-mark) { text-decoration-color: currentColor; }
  .bc-toggle:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .bc-toggle[aria-disabled="true"] { cursor: not-allowed; }
  .bc-off { color: var(--ink-muted); }
  .bc-off > span:not(.bc-mark) { text-decoration: line-through; }
  @media (pointer: coarse) {
    .bc-toggle::after { content: ""; position: absolute; inset: -8px 0; }
    .bc-legend { gap: var(--space-2) var(--space-3); }
  }
  .bc-mark { flex: none; }
  .bc-mark g { fill: var(--c); stroke: var(--c); stroke-width: 1.5; }
  .bc-mark g.bc-hollow { fill: none; }

  .bc-bubble { position: absolute; bottom: calc(100% + 4px); z-index: 2; box-sizing: border-box; width: 16rem; max-width: calc(100% - 4px); padding: var(--space-2) var(--space-3); border: 1px solid var(--ink); border-radius: var(--radius); background: var(--bg-card); color: var(--ink); font-size: var(--text-xs); pointer-events: none; }
  .bc-bubble.bc-touch { border-width: 2px; }
  .bc-head { display: flex; flex-direction: column; gap: 2px; }
  .bc-date { font-size: var(--text-sm); }
  .bc-kind { font: var(--text-xs) var(--font-mono); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--ink-muted); }
  .bc-kind.bc-proj { font-style: italic; color: var(--ink); }
  .bc-total { margin-top: var(--space-1); padding-bottom: var(--space-1); border-bottom: 1px solid var(--line); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
  .bc-rows { margin: var(--space-1) 0 0; padding: 0; list-style: none; display: grid; grid-template-columns: 1fr; gap: 2px var(--space-3); }
  .bc-rows li { display: flex; justify-content: space-between; gap: var(--space-2); min-width: 0; }
  .bc-name { display: inline-flex; align-items: center; gap: var(--space-1); flex: 1 1 auto; min-width: 0; }
  .bc-name > span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bc-val { font-variant-numeric: tabular-nums; white-space: nowrap; }

  @media (max-width: 760px) {
    .bc-bubble { width: 13.5rem; }
    .bc-head { flex-direction: row; justify-content: space-between; align-items: baseline; gap: var(--space-2); }
    .bc-total { font-weight: var(--weight-semibold); }
    .bc-bubble :global(.bc-rows.bc-two) { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
    /* Two columns: the name takes the whole column width (ellipsis), the amount sits under it, whole. */
    .bc-bubble :global(.bc-rows.bc-two li) { flex-direction: column; gap: 0; }
  }

  .bc-empty { margin: var(--space-3) 0 0; font-size: var(--text-sm); color: var(--ink-muted); }

  .bc-data { margin-top: var(--space-2); }
  .bc-data summary { display: flex; align-items: center; padding: 0 var(--space-2); min-height: 44px; border-top: 1px solid var(--line); cursor: pointer; font: var(--text-xs) var(--font-mono); text-transform: uppercase; letter-spacing: var(--tracking-label); color: var(--ink); }
  .bc-data summary:hover { background: var(--bg-active); }
  .bc-data summary:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  /* A drawn triangle, centred in its box, so its centre is that of the label whatever the font; it turns around its own centre. */
  .bc-chev { position: relative; flex: none; width: 1.5rem; height: 1.5rem; }
  .bc-chev::before { content: ""; position: absolute; left: 50%; top: 50%; width: 0; height: 0; margin: -4px 0 0 -3px; border-block: 4px solid transparent; border-left: 6px solid currentColor; }
  .bc-data[open] .bc-chev { transform: rotate(90deg); }
  @media (prefers-reduced-motion: no-preference) { .bc-chev { transition: transform 0.12s; } }
  .bc-under { color: var(--amount-over); }
  .bc-scroll { max-width: 100%; max-height: 18rem; overflow: auto; border: 1px solid var(--line-strong); border-radius: var(--radius); font-size: var(--text-xs); }
  .bc-scroll:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .bc-scroll table { border-collapse: separate; border-spacing: 0; min-width: 100%; }
  .bc-scroll th, .bc-scroll td { padding: var(--space-2) var(--space-3); border-bottom: 1px solid var(--line); text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; background: var(--bg-card); }
  .bc-scroll thead th { position: sticky; top: 0; z-index: 2; background: var(--bg-sunken); }
  .bc-scroll tbody th { position: sticky; left: 0; text-align: left; font-weight: var(--weight-medium); z-index: 1; }
  .bc-scroll thead th:first-child { left: 0; z-index: 3; text-align: left; }
  .bc-fut > * { font-style: italic; }
  .bc-tag { color: var(--ink-muted); font-style: normal; }
</style>
