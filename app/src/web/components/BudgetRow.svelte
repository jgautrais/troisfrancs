<script lang="ts">
  import { m } from "../paraglide/messages";
  import { formatAmount } from "../../shared/money";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatMonth, monthRows, targetText, type BudgetRow, type MonthRow } from "../lib/budgets-page";
  import { swatchColor } from "../lib/workspace-menu";
  import BudgetAmount from "./BudgetAmount.svelte";
  import LineChart from "./LineChart.svelte";

  /**
   * One Budget of the register (DESIGN.md, "Budgets page"): a grid row (category, tags, limit, consumed, bar, remainder) that opens
   * a panel with the chart of the year and the table of its values. The figures are the API's: nothing is recalculated here.
   */
  let { row, year, today, open, ontoggle, onedit, href, nested = false }: {
    row: BudgetRow;
    year: number;
    today: string;
    open: boolean;
    ontoggle: () => void;
    /** Absent on the home page: a Budget is edited on its page only. */
    onedit?: (opener: HTMLElement) => void;
    /** The home page: the name is a link to the Budgets page and only the chevron opens the row. */
    href?: string;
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
</script>

{#snippet label()}{#if sub && !nested}<span class="br-parent" aria-hidden="true">{row.target.parent}</span>{" "}<span class="br-sep" aria-hidden="true">›</span>{" "}{/if}{row.target.name}{#if sub}<span class="sr-only"> ({m.budget_sub_of({ parent: row.target.parent ?? "" })})</span>{/if}{/snippet}

<li class="bitem" data-open={open ? "" : undefined} data-over={row.over ? "" : undefined} data-sub={sub ? "" : undefined} data-nested={nested ? "" : undefined} data-budget={row.budget.id}>
  <div class="brow">
    {#if href}
      <div class="br-toggle br-linked">
        <button type="button" class="chev-btn" aria-expanded={open} aria-controls="{uid}-panel" aria-label={m.budget_toggle_label({ name })} disabled={!row.openable} onclick={ontoggle}><span class="chev" aria-hidden="true"><span class="disclosure" data-open={open ? "" : undefined}></span></span></button>
        <span class="dot" style:background-color={swatchColor(row.target.swatch)} aria-hidden="true"></span>
        <span class="br-name">
          <a class="br-link" {href}>{@render label()}</a>
        </span>
      </div>
    {:else}
    <button type="button" class="br-toggle" aria-expanded={open} aria-controls="{uid}-panel" disabled={!row.openable} onclick={ontoggle}>
      <span class="chev" aria-hidden="true"><span class="disclosure" data-open={open ? "" : undefined}></span></span>
      <span class="dot" style:background-color={swatchColor(row.target.swatch)} aria-hidden="true"></span>
      <span class="br-name">
        {@render label()}
      </span>
    </button>
    {/if}
    <span class="br-tags">
      <span class="tag">{yearly ? m.budget_period_year() : m.budget_period_month()}</span>
      <span class="tag">{currency}</span>
      {#if row.projected}<span class="tag tag-proj"><svg viewBox="0 0 16 12" width="14" height="11" aria-hidden="true" focusable="false"><rect x="1.5" y="1.5" width="13" height="9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2" /><path d="M4 8.5h8" stroke="currentColor" stroke-width="1.5" /></svg> {m.budget_tag_projected()}</span>{/if}
      {#if row.inactive}<span class="tag tag-off">{m.budget_tag_inactive()}</span>{/if}
    </span>
    <span class="br-amt"><span class="rl">{m.budget_col_limit()} </span><BudgetAmount value={row.limit ?? row.amountInForce} {currency} />{yearly ? m.budget_per_year() : m.budget_per_month()}</span>
    <span class="br-spent"><span class="rl">{m.budget_col_spent()} </span>{#if row.consumed !== null}<BudgetAmount value={row.consumed} {currency} />{:else}<span aria-hidden="true">–</span><span class="sr-only">{m.budget_none_value()}</span>{/if}</span>
    <span class="br-bar">
      {#if showBar}
        <span class="meter" role="img" aria-label={row.over ? m.budget_progress_over() : m.budget_progress({ percent: row.percent })} data-over={row.over ? "" : undefined}><span class="meter-fill" style:width="{row.percent}%"></span></span>
        {#if row.over}<span class="over-note"><span aria-hidden="true">▲ </span>{m.budget_over_by({ amount: money(row.overBy) })}</span>{/if}
      {:else if noticeText}
        <span class="notice">{noticeText}</span>
        {#if !row.openable && onedit}<button type="button" class="notice-edit" data-act="edit" aria-label={m.budget_edit_label({ name })} onclick={(e) => onedit?.(e.currentTarget)}>{m.budget_edit()}</button>{/if}
      {/if}
    </span>
    <span class="br-rest"><span class="rl">{m.budget_col_remaining()} </span>{#if row.remainder !== null}<span class="rest" data-over={row.over ? "" : undefined}><BudgetAmount value={row.remainder} {currency} /></span>{:else}<span aria-hidden="true">–</span><span class="sr-only">{m.budget_none_value()}</span>{/if}</span>
  </div>
  {#if row.focus && !open}
    <p class="br-line sr-only">{yearly ? m.budget_closed_year({ year, spent: money(row.consumed ?? 0), limit: money(row.limit ?? 0) }) : m.budget_closed_month({ month: focusLabel ?? "", spent: money(row.consumed ?? 0), limit: money(row.limit ?? 0) })}</p>
  {/if}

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
  .brow { position: relative; display: grid; grid-template-columns: var(--budget-cols); align-items: center; column-gap: var(--space-3); min-height: 2.75rem; padding: var(--space-1) var(--space-2); }
  .brow:hover { background: var(--bg-active); }
  .br-toggle { display: flex; align-items: flex-start; gap: var(--space-1); width: 100%; min-width: 0; min-height: 2.75rem; padding: 0; font-size: var(--text-sm); font-weight: var(--weight-medium); color: var(--ink); text-align: left; cursor: pointer; background: transparent; border: 0; }
  .br-linked { cursor: default; }
  .chev-btn { display: grid; flex: none; place-items: start center; width: 2.75rem; height: 2.75rem; margin-left: -0.625rem; padding: 0; color: inherit; cursor: pointer; background: transparent; border: 0; }
  .chev-btn:disabled { cursor: default; }
  .chev-btn:focus-visible, .br-link:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .br-link { color: var(--ink); text-decoration: none; }
  .br-link:hover { text-decoration: underline; text-underline-offset: 2px; }
  .br-toggle:disabled { cursor: default; }
  .br-toggle:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  /* 2.5rem high: the triangle is centred on the first line of the name and on the dot (both 1.25rem from the top), not on the 2.75rem row. */
  .chev { display: grid; flex: none; place-items: center; width: 1.5rem; height: 2.5rem; }
  .br-toggle .dot { margin: 0.875rem 2px 0; }
  /* A nested subcategory is indented under the row of its category, with a drawn elbow before the dot (decorative). */
  .bitem[data-nested] .br-toggle { padding-left: var(--space-4); }
  .bitem[data-nested] .brow::before { content: ""; position: absolute; left: calc(var(--space-2) + 0.25rem); top: 0.625rem; width: 0.5rem; height: 0.75rem; border-bottom: 1px solid var(--line-strong); border-left: 1px solid var(--line-strong); }
  .br-name { min-width: 0; padding-block: 0.6875rem 0.25rem; line-height: 1.3; overflow-wrap: break-word; }
  .br-parent, .br-sep { color: var(--ink-muted); }
  .br-tags { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
  .tag { display: inline-flex; align-items: center; gap: 4px; padding: 0 var(--space-2); font-size: var(--text-xs); color: var(--ink-muted); border: 1px solid var(--line-strong); border-radius: var(--radius); }
  .tag-proj { color: var(--budget-mark); font-style: italic; }
  .tag-off { color: var(--ink); border-style: dashed; }
  .br-amt, .br-spent { font-size: var(--text-sm); text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .br-bar { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .meter { display: block; height: 8px; overflow: hidden; background: var(--progress-track); border: 1px solid var(--line-input); border-radius: var(--radius); }
  .meter-fill { display: block; height: 100%; background: var(--progress); }
  .meter[data-over] .meter-fill { background: repeating-linear-gradient(135deg, var(--chart-over) 0 3px, transparent 3px 6px); }
  .notice-edit { align-self: flex-start; min-height: 2rem; padding: 0; font-size: var(--text-xs); color: var(--ink); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; background: transparent; border: 0; }
  .over-note { font: var(--text-xs) var(--font-mono); color: var(--chart-over); }
  .notice { font-size: var(--text-xs); color: var(--ink-muted); overflow-wrap: anywhere; }
  .br-rest { font-size: var(--text-sm); font-weight: var(--weight-semibold); text-align: right; font-variant-numeric: tabular-nums; }
  .rest[data-over] { color: var(--alert-danger); }
  .bitem[data-open] .brow:hover { background: transparent; }
  /* The column labels of a phone: visible there, spoken everywhere. */
  .rl { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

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

  /* Below the width of the full grid (a half-width panel, a tablet): two lines. The name, the tags and the remainder, then the bar, the limit and the spent. */
  @container (max-width: 62rem) {
    .brow { grid-template-columns: minmax(min-content, 1fr) 14rem 9.5rem; grid-template-areas: "name tags rest" "bar amt spent"; row-gap: 0; padding-block: var(--space-1); }
    .br-toggle { grid-area: name; }
    .br-tags { grid-area: tags; justify-content: flex-end; align-self: center; }
    .br-bar { grid-area: bar; align-self: start; margin-left: 1.5rem; }
    .br-amt { grid-area: amt; }
    .br-spent { grid-area: spent; }
    .br-rest { grid-area: rest; align-self: start; padding-top: 0.6875rem; }
    .br-amt, .br-spent { padding-bottom: var(--space-1); color: var(--ink-muted); font-size: var(--text-xs); }
    .rl { position: static; width: auto; height: auto; margin: 0; overflow: visible; clip-path: none; margin-right: 0.375rem; font: var(--text-xs) var(--font-mono); text-transform: uppercase; color: var(--ink-muted); }
    .br-split { display: block; }
    .br-values { margin-top: var(--space-3); }
    .br-panel { padding-left: var(--space-3); }
  }
  /* A phone, or a narrow panel (a dashboard card): the cells stack on four lines. The tags get their own line when the name and the tags no longer fit side by side. */
  @container (max-width: 42rem) {
    .brow { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name rest" "tags tags" "bar bar" "amt spent"; row-gap: var(--space-1); padding-block: var(--space-2); }
    .br-tags { justify-content: flex-start; flex-wrap: wrap; padding-left: 1.5rem; }
    .br-bar { align-self: auto; }
    .br-amt { margin-left: 1.5rem; text-align: left; }
    .br-spent { text-align: right; }
    .br-amt, .br-spent { padding-bottom: 0; font-size: var(--text-sm); color: inherit; }
  }
  @media (max-width: 40rem) {
    .m-status { display: none; }
    .m-state { display: block; font-size: var(--text-xs); font-weight: var(--weight-regular); text-transform: none; color: var(--ink-muted); white-space: normal; }
    .mt tbody th { font-weight: var(--weight-medium); }
    .mt th, .mt td { padding-inline: var(--space-1); }
    .br-tags { display: none; }
    .br-amt, .br-spent { font-size: var(--text-xs); color: var(--ink-muted); }
  }
</style>
