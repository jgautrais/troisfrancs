<script lang="ts">
  import { m } from "../paraglide/messages";
  import { formatAmount } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { amountPlural, formatMonth, gauge, monthRows, targetText, type BudgetRow, type MonthRow } from "../lib/budgets-page";
  import { swatchColor } from "../lib/workspace-menu";
  import BudgetMark from "./BudgetMark.svelte";
  import LineChart from "./LineChart.svelte";

  /**
   * One Budget of the register (DESIGN.md, "Budgets page"): a row (category, result, bar, sentence of the figures) that opens
   * a panel with the chart of the year and the table of its values. The figures are the API's: nothing is recalculated here.
   */
  let { row, year, today, open, ontoggle, onedit, nested = false }: {
    row: BudgetRow;
    year: number;
    today: string;
    open: boolean;
    ontoggle: () => void;
    /** Absent on the home page: a Budget is edited on its page only. */
    onedit?: (opener: HTMLElement) => void;
    /** A subcategory Budget whose category Budget is a row of the same list, above it: only then is it indented under it. Else it reads "Category › Subcategory". */
    nested?: boolean;
  } = $props();

  const uid = $props.id();
  const locale = $derived(currentLocale.value);
  const currency = $derived(row.budget.currency);
  const yearly = $derived(row.budget.period === "year");
  const sub = $derived(row.target.parent !== null);
  const money = (minor: number) => formatAmount(minor, locale, currency);
  const text = (key: string, params?: Record<string, string | number>) => (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);

  const months = $derived(open ? monthRows(row, year, today) : []);
  const chartCategories = $derived(months.map((x) => ({ label: formatMonth(x.month, locale), short: formatMonth(x.month, locale, "short") })));
  const series = $derived([
    { id: "budget", label: yearly ? m.budget_series_envelope() : m.budget_series_budget(), values: months.map((x) => x.budget), shape: "step" as const, mark: "square" as const },
    { id: "actual", label: yearly ? m.budget_series_actual_cumulative() : m.budget_series_actual(), values: months.map((x) => x.actual), shape: "line" as const, mark: "circle" as const },
  ]);
  const stateText = (x: MonthRow) => (x.state === "over" ? m.budget_state_over() : x.state === "none" ? m.budget_state_none() : x.state === "now" ? m.budget_state_now() : x.state === "future" ? m.budget_state_future() : m.budget_state_past());
  const figure = (v: number | null) => (v === null ? "–" : money(v));
  const noticeText = $derived(
    row.notice?.kind === "inactive" ? m.budget_inactive_since({ month: formatMonth(row.notice.since, locale) })
    : row.notice?.kind === "starts" ? m.budget_starts({ month: formatMonth(row.notice.month, locale) })
    : row.notice?.kind === "none" ? m.budget_none_in_year({ year })
    : null,
  );
  const focusLabel = $derived(row.focus ? formatMonth(row.focus.month, locale, "long") : null);
  const reservedText = $derived(row.reserved.length ? m.budget_reserved({ total: money(row.reserved.reduce((a, r) => a + r.amount, 0)), list: row.reserved.map((r) => `${r.name} ${money(r.amount)}`).join(", ") }) : null);
  const showBar = $derived(row.notice?.kind !== "inactive" && row.limit !== null && row.consumed !== null);
  const name = $derived(targetText(row.target));
  const hasResult = $derived(showBar && (row.over || row.remainder !== null));
  const limit = $derived(row.limit ?? row.amountInForce);
  const spent = $derived(row.consumed ?? 0);
  const bar = $derived(gauge(limit, spent, row.over));
  const figures = $derived((amountPlural(spent, currency, locale) === "one" ? m.budget_row_figures_one : m.budget_row_figures_many)({ spent: money(spent), limit: `${money(limit)}${yearly ? m.budget_per_year() : m.budget_per_month()}` }));
</script>

{#snippet label()}{#if sub && !nested}<span class="br-parent" aria-hidden="true">{row.target.parent}</span>{" "}<span class="br-sep" aria-hidden="true">›</span>{" "}{/if}{row.target.name}{#if sub}<span class="sr-only"> ({m.budget_sub_of({ parent: row.target.parent ?? "" })})</span>{/if}{/snippet}

{#snippet closedLine()}
  {#if row.focus}
    <span class="br-line sr-only">{yearly ? m.budget_closed_year({ year, spent: money(row.consumed ?? 0), limit: money(row.limit ?? 0) }) : m.budget_closed_month({ month: focusLabel ?? "", spent: money(row.consumed ?? 0), limit: money(row.limit ?? 0) })}</span>
  {/if}
{/snippet}

{#snippet projected()}<span class="br-proj" title={m.budget_tag_projected()}><BudgetMark /><span class="br-proj-word">{m.budget_tag_projected()}</span></span>{/snippet}

<li class="bitem" data-open={open ? "" : undefined} data-over={row.over ? "" : undefined} data-sub={sub ? "" : undefined} data-nested={nested ? "" : undefined} data-budget={row.budget.id}>
  <div class="brow">
    <button type="button" class="br-toggle" aria-expanded={open} aria-controls="{uid}-panel" disabled={!row.openable} onclick={ontoggle}>
      <span class="chev" aria-hidden="true"><span class="disclosure" data-open={open ? "" : undefined}></span></span>
      <span class="dot" style:background-color={swatchColor(row.target.swatch)} aria-hidden="true"></span>
      <span class="br-name">
        {@render label()}
      </span>
    </button>
    {#if hasResult}
      <span class="br-result" data-over={row.over ? "" : undefined}>
        {#if row.over}<span class="br-up" aria-hidden="true">▲</span>{m.budget_over_by({ amount: money(row.overBy) })}{:else}{m.budget_left({ amount: money(row.remainder ?? 0) })}{/if}
      </span>
    {/if}
    <div class="br-body">
      {#if showBar}
        <div class="meter" role="img" aria-label={row.over ? m.budget_progress_over({ limit: money(limit) }) : m.budget_progress({ percent: row.percent })} data-over={row.over ? "" : undefined} style:--excess={row.over ? `max(6px, ${bar.excess}%)` : "0px"}>
          <span class="meter-track">
            <span class="meter-fill" style:width={row.over ? "calc(100% - var(--excess))" : `${bar.fill}%`}></span>
            {#if row.over}<span class="meter-excess"></span>{/if}
          </span>
          {#if row.over}<span class="meter-limit"></span>{/if}
        </div>
        <div class="br-sentence">
          <!-- The visible sentence is said by the line below, which also names the month or the year. -->
          <span class="br-figures" aria-hidden="true">{figures}</span>
          {@render closedLine()}
          {#if row.projected}{@render projected()}{/if}
        </div>
      {:else}
        <div class="br-sentence">
          {#if noticeText}
            <span class="notice">{noticeText}
              {#if !row.openable && onedit}<button type="button" class="notice-edit" data-act="edit" aria-label={m.budget_edit_label({ name })} onclick={(e) => onedit?.(e.currentTarget)}>{m.budget_edit()}</button>{/if}
            </span>
          {/if}
          {@render closedLine()}
          {#if row.projected && !row.inactive}{@render projected()}{/if}
        </div>
      {/if}
    </div>
  </div>

  {#if open}
    <div id="{uid}-panel" class="br-panel" role="region" aria-label={m.budget_panel_label({ name })}>
      <div class="br-split">
        <div class="br-chart">
          <LineChart title={m.budget_chart_title({ name, year })} categories={chartCategories} {series} {currency} height={170} categoryLabel={m.budget_col_month()} table={false} />
        </div>
        <div class="br-values">
          <div class="tbl-wrap">
            <table class="mt">
              <caption class="sr-only">{m.budget_table_caption({ name, year })}</caption>
              <thead>
                <tr>
                  <th scope="col">{m.budget_col_month()}</th>
                  <th scope="col">{m.budget_col_budget()}</th>
                  <th scope="col">{yearly ? m.budget_col_actual_cumulative() : m.budget_col_actual()}</th>
                  <th scope="col">{m.budget_col_remaining()}</th>
                  <th scope="col" class="m-status">{m.budget_col_state()}</th>
                </tr>
              </thead>
              <tbody>
                {#each months as x (x.month)}
                  <tr data-over={x.state === "over" ? "" : undefined} data-future={x.state === "future" ? "" : undefined} data-now={x.state === "now" ? "" : undefined}>
                    <th scope="row">{formatMonth(x.month, locale, "long")}<span class="m-state"><span aria-hidden="true">{x.state === "over" ? "▲ " : ""}</span>{stateText(x)}</span></th>
                    <td>{figure(x.budget)}</td>
                    <td>{figure(x.actual)}</td>
                    <td>{figure(x.remainder)}</td>
                    <td class="m-status"><span aria-hidden="true">{x.state === "over" ? "▲ " : ""}</span>{stateText(x)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {#if reservedText}<p class="reserved">{reservedText}</p>{/if}
      {#if onedit}<div class="br-actions">
        <button type="button" class="btn btn-secondary" data-act="edit" aria-label={m.budget_edit_label({ name })} onclick={(e) => onedit?.(e.currentTarget)}>{m.budget_edit()}</button>
      </div>{/if}
    </div>
  {/if}
</li>

<style>
  .bitem { min-width: 0; border-bottom: 1px solid var(--line); }
  .bitem[data-open] { background: var(--bg-card); border-left: 3px solid var(--ink); }
  /* --edge: where the name starts (chevron, gap, dot and its margins, gap). Narrow table: name and result, then the bar and its sentence. */
  .brow { --edge: 3rem; position: relative; display: flex; flex-wrap: wrap; align-items: flex-start; column-gap: var(--space-3); padding: var(--space-1) var(--space-3) var(--space-3) var(--space-2); font-variant-numeric: tabular-nums; }
  .brow:hover { background: var(--bg-active); }
  .br-toggle { display: flex; align-items: flex-start; gap: var(--space-1); flex: 1 1 9rem; min-width: 0; min-height: 2.75rem; padding: 0; font-size: var(--text-sm); font-weight: var(--weight-medium); color: var(--ink); text-align: left; cursor: pointer; background: transparent; border: 0; }
  .br-toggle:disabled { cursor: default; }
  .br-toggle:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  /* 2.5rem high: the triangle is centred on the first line of the name and on the dot (both 1.25rem from the top), not on the 2.75rem row. */
  .chev { display: grid; flex: none; place-items: center; width: 1.5rem; height: 2.5rem; }
  .br-toggle .dot { margin: 0.875rem 2px 0; }
  /* A nested subcategory is indented under the row of its category, with a drawn elbow before the dot (decorative). */
  .bitem[data-nested] .brow { --edge: 4rem; }
  .bitem[data-nested] .br-toggle { padding-left: var(--space-4); }
  .bitem[data-nested] .brow::before { content: ""; position: absolute; left: calc(var(--space-2) + 0.25rem); top: 0.625rem; width: 0.5rem; height: 0.75rem; border-bottom: 1px solid var(--line-strong); border-left: 1px solid var(--line-strong); }
  .br-name { min-width: 0; padding-block: 0.6875rem 0.25rem; line-height: 1.3; overflow-wrap: break-word; }
  .br-parent, .br-sep { color: var(--ink-muted); }
  /* Same top, size and line height as the name (`.br-name`): one baseline. */
  .br-result { margin-left: auto; padding-top: 0.6875rem; font-size: var(--text-sm); font-weight: var(--weight-semibold); line-height: 1.3; white-space: nowrap; }
  .br-result[data-over] { color: var(--alert-danger); }
  .br-up { margin-right: var(--space-2); }
  .br-body { flex: 0 0 100%; min-width: 0; padding-left: var(--edge); }
  .meter { position: relative; margin-block: var(--space-1) var(--space-3); }
  .meter-track { position: relative; display: block; height: 8px; overflow: hidden; background: var(--progress-track); border: 1px solid var(--line-input); border-radius: var(--radius); }
  .meter-fill { position: absolute; inset: 0 auto 0 0; background: var(--progress); }
  .meter-excess { position: absolute; inset: 0 0 0 auto; width: var(--excess); background: repeating-linear-gradient(135deg, var(--chart-over) 0 3px, transparent 3px 6px); }
  .meter-limit { position: absolute; top: -4px; bottom: -4px; right: var(--excess); width: 2px; background: var(--ink); }
  .br-sentence { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--space-1) var(--space-3); font-size: var(--text-sm); color: var(--ink-muted); }
  .br-figures, .notice { min-width: 0; overflow-wrap: anywhere; }
  .notice { font-size: var(--text-xs); }
  .notice-edit { min-height: 2rem; margin-left: var(--space-2); padding: 0; font-size: var(--text-xs); color: var(--ink); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; background: transparent; border: 0; }
  /* As high as a line of the sentence, so that it is centred on its last line. */
  .br-proj { display: inline-flex; flex: none; align-items: center; height: calc(var(--text-sm) * var(--leading-body)); margin-left: auto; font-size: var(--text-xs); font-style: italic; color: var(--budget-mark); white-space: nowrap; }
  .bitem[data-open] .brow:hover { background: transparent; }
  .br-panel { min-width: 0; padding: var(--space-3) var(--space-3) var(--space-3) 2.25rem; }
  .br-split { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
  .br-chart, .br-values { min-width: 0; }
  .tbl-wrap { max-width: 100%; overflow-x: auto; }
  .mt { min-width: 100%; border-collapse: collapse; font-size: var(--text-xs); }
  .mt th, .mt td { padding: 2px var(--space-2); text-align: right; white-space: nowrap; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  .mt thead th { font: var(--weight-medium) var(--text-xs) var(--font-mono); color: var(--ink-muted); }
  .mt th:first-child, .mt .m-status { text-align: left; }
  .mt .m-status { white-space: normal; min-width: 6rem; }
  /* The state of a month sits in the Status column on a wide screen, under the month on a phone (the column is gone there). */
  .m-state { display: none; }
  .mt tbody th { font-weight: var(--weight-medium); text-transform: capitalize; }
  .mt tr[data-future] td, .mt tr[data-future] th { font-style: italic; color: var(--ink-muted); }
  .mt tr[data-now] th, .mt tr[data-now] td { font-weight: var(--weight-semibold); }
  .mt tr[data-over] .m-status, .mt tr[data-over] .m-state { color: var(--chart-over); font-weight: var(--weight-semibold); }
  .reserved { margin: var(--space-2) 0 0; font-size: var(--text-xs); color: var(--ink-muted); overflow-wrap: anywhere; }
  .br-actions { display: flex; justify-content: flex-end; margin-top: var(--space-2); }

  /* A full-width table: one row in fixed columns, so the bars line up, nested rows included (their indent stays in the name column). */
  @container (min-width: 62.01rem) {
    .brow { display: grid; grid-template-columns: 18rem minmax(0, 1fr) 14rem; grid-template-areas: "name body result"; column-gap: var(--space-5); }
    .br-toggle { grid-area: name; }
    .br-result { grid-area: result; justify-self: end; }
    .br-body { grid-area: body; padding-left: 0; }
    /* The bar is centred on the first line of the name, and so is the notice of a row without one. */
    .meter { margin-top: 0.9375rem; }
    .br-sentence:first-child { margin-top: 0.6875rem; }
  }
  @container (max-width: 62rem) {
    .br-split { display: block; }
    .br-values { margin-top: var(--space-3); }
    .br-panel { padding-left: var(--space-3); }
  }
  @media (max-width: 40rem) {
    .m-status { display: none; }
    .m-state { display: block; font-size: var(--text-xs); font-weight: var(--weight-regular); text-transform: none; color: var(--ink-muted); white-space: normal; }
    .mt tbody th { font-weight: var(--weight-medium); }
    .mt th, .mt td { padding-inline: var(--space-1); }
    /* The icon alone, on the line of the sentence; the word stays for screen readers and as the title. */
    .brow { padding-right: var(--space-1); }
    .br-sentence { flex-wrap: nowrap; column-gap: var(--space-2); }
    .br-proj-word { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); }
    .br-proj :global(.budget-icon) { margin-inline-end: 0; }
  }
</style>
