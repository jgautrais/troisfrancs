<script lang="ts">
  import { tick, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchSummary } from "../lib/summary-api";
  import { fetchCategories } from "../lib/categories-api";
  import { drillHref, type Drill } from "../lib/summary-drill";
  import { chooseCurrency, offeredYears, periodBounds, periodMonths, reconcileAccounts, reconcileFlow, reconcileNav, showMonthInFlow, soloSummaryAccount, toggleSummaryAccount, type SummaryFacets, type SummaryNav } from "../lib/summary-nav";
  import { swatchColor } from "../lib/workspace-menu";
  import BudgetMark from "./BudgetMark.svelte";
  import SummaryBalance from "./SummaryBalance.svelte";
  import SummaryChartTabs from "./SummaryChartTabs.svelte";
  import SummaryFlow from "./SummaryFlow.svelte";
  import type { SummaryData } from "../lib/summary-flow";
  import { latestOnly } from "../lib/latest";
  import SelectMenu from "./SelectMenu.svelte";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { formatDayShort } from "../lib/day-format";
  import { currencyDigits, formatAmount } from "../../shared/money";
  import {
    averageMinor,
    buildSummary,
    defaultWindow,
    fitMonths,
    formatUnits,
    monthState,
    monthsBeyondHorizon,
    openingMonth,
    revealDelta,
    scrollCues,
    toUnits,
    type Line,
    type SummaryRowView,
    type TransferRowView,
    type SummaryTable,
  } from "../lib/summary-table";

  /**
   * The Summary: twelve months by category, in one currency. Read-only; every figure links to the operations behind it.
   * The period and currency are `nav`, owned by the page (its address); `onnav` asks the page to change it (`replace`: without a history entry).
   * `accounts`: the accounts of the workspace (null while they load): the selector offers those of the displayed currency.
   * `refreshKey` changes when the operations were modified elsewhere on the page.
   */
  let { workspaceId, nav, accounts, today, refreshKey = 0, onnav }: { workspaceId: string; nav: SummaryNav; accounts: readonly { id: string; name: string; color: string; currency: string }[] | null; today: string; refreshKey?: number; onnav: (nav: SummaryNav, replace?: boolean) => void } = $props();

  const currentYear = $derived(Number(today.slice(0, 4)));
  /** A primitive of its own: the months below keep their identity when only the chart tab or the flow month of `nav` changes. */
  const period = $derived(nav.period);
  const wanted = $derived(periodMonths(period, today));
  const bounds = $derived(periodBounds(wanted));
  const locale = $derived(currentLocale.value);

  let table = $state<SummaryTable | "error" | null>(null);
  /** What the table was built from: the Money flow chart draws from the same rows, transfers and categories. */
  let flowData = $state<Omit<SummaryData, "accounts"> | null>(null);
  /** The months of the table on screen: those of its answer, not yet those of a period being loaded. */
  let months = $state<string[]>([]);
  /** The currency of the table, and what the workspace offers: from the last answer. */
  let currency = $state<string | null>(null);
  /** The day the recurrences are computed up to, from the server; null when no Schedule goes on past it. */
  let horizon = $state<string | null>(null);
  let facets = $state<SummaryFacets>({ years: [], currencies: [] });
  const cur = $derived(currency ?? "");
  const digits = $derived(currencyDigits(cur || "EUR"));
  const years = $derived(offeredYears(facets.years, currentYear, horizon !== null));
  /** The value of the period selector: a year, or "12m". */
  const periodValue = $derived(nav.period === "rolling" ? "12m" : String(nav.period ?? currentYear));
  /** Expanded categories, "<section>:<id>". Never persisted, never in the URL. */
  let open = $state<Record<string, boolean>>({});
  const next = latestOnly();

  /** What the table depends on: the chart tab and the month of the flow do not ask for the answer again. */
  const dataKey = $derived(JSON.stringify([nav.period, nav.currency, nav.accounts]));
  $effect(() => {
    const id = workspaceId;
    void dataKey;
    const asked = untrack(() => nav);
    const list = wanted;
    const { from, to } = bounds;
    void refreshKey;
    // The accounts of an address are checked against the workspace's own before they are asked for (an unknown one is a 404).
    // Without a selection the list is not read: the table does not wait for it, nor is it fetched again when it arrives.
    const known = asked.accounts.length > 0 ? accounts : [];
    if (known === null) return;
    const unknownGone = reconcileAccounts(asked, known, null);
    if (unknownGone !== asked) return onnav(unknownGone, true);
    const isLatest = next();
    Promise.all([fetchSummary(id, from, to, asked.currency, asked.accounts, today), fetchCategories(id)])
      .catch(() => [null, null] as const)
      .then(([answer, tree]) => {
        if (!isLatest()) return;
        if (!answer || !tree) {
          table = "error";
          return;
        }
        // An address naming a year or a currency the workspace has not (or the default currency): back to the default, then fetched again.
        const fixed = reconcileAccounts(reconcileNav(asked, answer, currentYear), known, answer.currency);
        if (fixed.period !== asked.period || fixed.currency !== asked.currency || fixed.accounts.join() !== asked.accounts.join()) return onnav(fixed, true);
        facets = { years: answer.years, currencies: answer.currencies };
        currency = answer.currency;
        horizon = answer.recurrenceHorizon ?? null;
        months = list;
        try {
          table = buildSummary(answer.rows, tree.categories, list, answer.transfers, known ?? []);
          flowData = { rows: answer.rows, transfers: answer.transfers, tree: tree.categories };
        } catch {
          // A total out of the safe integer range: no figure rather than a wrong one.
          table = "error";
        }
      });
  });

  // The month of the Money flow chart belongs to the period: otherwise the whole period, and the address loses it.
  $effect(() => {
    const kept = reconcileFlow(nav, wanted);
    if (kept !== nav) onnav(kept, true);
  });

  const monthName = (month: string) =>
    new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const monthLong = (month: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

  const show = (minor: number) => formatUnits(toUnits(minor, digits), cur, locale);
  const exact = (minor: number) => formatAmount(minor, locale, cur);
  const nameOf = (row: SummaryRowView, sub: boolean) =>
    row.kind === "none" ? (sub ? m.summary_none_subcategory() : m.summary_none_category()) : row.name;
  const key = (direction: string, row: SummaryRowView) => `${direction}:${row.id}`;
  const href = (drill: Omit<Drill, "currency" | "accounts">) => drillHref(workspaceId, { currency: cur, accounts: nav.accounts, ...drill });
  /** The accounts of the displayed currency: what the chart legend offers. */
  const offered = $derived((accounts ?? []).filter((a) => a.currency === cur));
  /** The chart follows the table's currency; a workspace without operation has none yet: its first account's. */
  const chartCurrency = $derived(cur || (accounts ?? [])[0]?.currency || "");
  const chartAccounts = $derived((accounts ?? []).filter((a) => a.currency === chartCurrency));
  const span = $derived(periodBounds(months));
  /** The whole table period of a figure: both bounds, 12 months. */
  const whole = $derived({ from: span.from, to: span.to });
  /** What a row stands for in the Operations filters: its category (or none), its subcategory (or none) beside a parent category. */
  const targetOf = (row: SummaryRowView, parent?: SummaryRowView): Pick<Drill, "categoryId" | "subcategoryId"> =>
    parent ? { categoryId: parent.id, subcategoryId: row.kind === "none" ? null : row.id } : { categoryId: row.kind === "none" ? null : row.id };
  /** The operations a figure of a row adds up: the month (or the whole period) of that row, in that direction. */
  const rowLink = (row: SummaryRowView, direction: "in" | "out", parent?: SummaryRowView) => (at: number | "total") =>
    href({ ...(at === "total" ? whole : { month: months[at] }), ...targetOf(row, parent), direction });
  /** The transfers a figure of the Transfers section adds up: those touching the selection, in that month or over the whole period (no filter on the account across). */
  const transferLink = (at: number | "total") => href({ ...(at === "total" ? whole : { month: months[at] }), type: "transfer" });
  const transferName = (row: TransferRowView) =>
    row.direction === "in" ? m.summary_transfer_in({ name: row.name }) : row.direction === "out" ? m.summary_transfer_out({ name: row.name }) : m.summary_transfer_even({ name: row.name });
  const sectionLink = (direction: "in" | "out") => (at: number | "total") => href({ ...(at === "total" ? whole : { month: months[at] }), direction });
  /** January and the first column of a window spanning two years carry the year. */
  const spansYears = $derived(months.length > 0 && months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4));
  const headLabel = (month: string, i: number) => (spansYears && (i === 0 || month.endsWith("-01")) ? `${monthName(month)} ${month.slice(2, 4)}` : monthName(month));
  /** The menus follow the address (back button, fallback to the default), also after the person changed them. */
  const periodOptions = $derived([...years.map((y) => ({ value: String(y), label: String(y) })), { value: "12m", label: m.summary_period_rolling() }]);
  const currencyOptions = $derived(facets.currencies.map((c) => ({ value: c.currency, label: c.currency })));
  const chart = $derived(nav.chart === "flow" ? "flow" : "balance");
  const flowMonth = $derived(nav.flow && months.includes(nav.flow) ? nav.flow : null);
  function chooseChart(value: "balance" | "flow") {
    const { chart: _chart, flow: _flow, ...rest } = nav;
    onnav(value === "flow" ? { ...rest, chart: "flow" } : rest);
  }
  function chooseFlowMonth(month: string | null) {
    const { flow: _flow, ...rest } = nav;
    onnav(month ? { ...rest, flow: month } : rest);
  }
  let section = $state<HTMLElement>();
  /** The icon of a month header: the Flow tab on that month, the chart scrolled into view (not animated under `prefers-reduced-motion`), the focus on the month selector. */
  async function showInFlow(month: string) {
    onnav(showMonthInFlow(nav, month));
    for (let tries = 0; tries < 30; tries++) {
      await tick();
      const select = section?.querySelector<HTMLSelectElement>("[data-flow-month]");
      if (select && select.value === month) {
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
        select.closest("[data-summary-flow]")?.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "start" });
        select.focus({ preventScroll: true });
        return;
      }
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    }
  }
  function choosePeriod(value: string) {
    const period = value === "12m" ? "rolling" : Number(value) === currentYear ? null : Number(value);
    onnav({ ...nav, period });
  }
  /** A figure of the table rests on an estimate: the legend explains the italics. */
  const hasEstimated = $derived(table !== null && table !== "error" && (table.balance.estimated || table.sections.some((s) => s.totals.estimated) || (table.transfers?.totals.estimated ?? false)));
  /** The months past the horizon: their recurring operations are not all created yet, so they say so. */
  /** A figure includes the remainder of a Budget: the legend explains the mark. */
  const hasBudget = $derived(table !== null && table !== "error" && (table.balance.budget || table.sections.some((s) => s.totals.budget)));
  const partial = $derived(new Set(monthsBeyondHorizon(months, horizon)));
  const toggle = (k: string) => (open = { ...open, [k]: !open[k] });

  /**
   * The table scrolls in its box when it does not fit, the Total pinned on the right. On a phone the widths are those of
   * the style sheet and it opens on three months. Above, the script widens the months so that a whole number of them
   * fills the room between the names and the Total (`data-scrolls`, `--sum-month`), and opens on the current month.
   * `data-before`, `data-under`, `data-after` draw the rules on the hidden edges.
   */
  let scroller = $state<HTMLElement>();
  const windowStart = $derived(defaultWindow(months, today));
  /** Measures the columns again after the content of the table changed. */
  let refit: () => void = () => {};
  $effect(() => {
    const box = scroller;
    const columns = months;
    const now = today;
    const phoneStart = windowStart;
    const table = box?.querySelector<HTMLTableElement>("table");
    const name = table?.querySelector<HTMLElement>("thead th.sum-name");
    const total = table?.querySelector<HTMLElement>("thead th.sum-total");
    const average = table?.querySelector<HTMLElement>("thead th.sum-avg");
    const heads = columns.map((month) => table?.querySelector<HTMLElement>(`th[data-col="${month}"]`));
    if (!box || !table || !name || !total || !average || !heads[0]) return;
    const phone = matchMedia("(max-width: 760px)");
    const width = (e: Element) => e.getBoundingClientRect().width;
    /** Width given to each month and number of months in view; 0 when the style sheet alone decides. */
    let month = 0;
    let count = 0;

    // The natural widths are read without ours, so the result only depends on the box and the figures: it cannot feed itself.
    const fit = () => {
      const left = box.scrollLeft;
      const previous = month;
      table.removeAttribute("data-scrolls");
      table.style.removeProperty("--sum-month");
      month = 0;
      if (!phone.matches && box.scrollWidth > box.clientWidth) {
        table.setAttribute("data-scrolls", "");
        const natural = Math.max(...heads.map((th) => width(th!)));
        const fitted = fitMonths(width(box) - width(name) - width(total), natural, columns.length);
        month = fitted.width;
        count = fitted.count;
        table.style.setProperty("--sum-month", `${month}px`);
      }
      // Same months in view as before the measure.
      box.scrollLeft = previous && month ? (left / previous) * month : left;
    };
    const open = () => {
      const start = phone.matches ? phoneStart : month ? openingMonth(columns, now, count) : 0;
      box.scrollLeft = heads[start]!.getBoundingClientRect().left - name.getBoundingClientRect().right + box.scrollLeft;
    };
    const mark = () => {
      const cues = scrollCues(box.scrollLeft, box.scrollWidth, box.clientWidth, width(average));
      box.toggleAttribute("data-before", cues.before);
      box.toggleAttribute("data-under", cues.under);
      box.toggleAttribute("data-after", cues.after);
    };

    // Before the first paint, then whenever the width of the box changes.
    let lastWidth = width(box);
    let opened = 0;
    const place = () => {
      fit();
      open();
      opened = box.scrollLeft;
      mark();
    };
    place();
    const watch = new ResizeObserver(() => {
      if (width(box) !== lastWidth) {
        lastWidth = width(box);
        place();
      } else mark();
    });
    watch.observe(box);
    watch.observe(table);
    refit = () => {
      fit();
      mark();
    };
    // A font that arrives late changes the natural widths: open again, unless the person has scrolled since.
    const fonts = () => (Math.abs(box.scrollLeft - opened) < 1 ? place() : refit());
    document.fonts.addEventListener("loadingdone", fonts);
    // Reached with the keyboard, a link must not stay beneath the pinned columns (a click must not move it).
    const reveal = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (!target.matches(":focus-visible") || target.closest(".sum-name, .sum-total, .sum-avg")) return;
      requestAnimationFrame(() => {
        // The whole cell: the flow icon of a header leans into the next one.
        const r = (target.closest("th, td") ?? target).getBoundingClientRect();
        box.scrollLeft += revealDelta(r.left, r.right, name.getBoundingClientRect().right, total.getBoundingClientRect().left);
      });
    };
    box.addEventListener("focusin", reveal);
    box.addEventListener("scroll", mark, { passive: true });
    return () => {
      watch.disconnect();
      refit = () => {};
      document.fonts.removeEventListener("loadingdone", fonts);
      box.removeEventListener("focusin", reveal);
      box.removeEventListener("scroll", mark);
    };
  });
  // New figures, rows unfolded or another language: the natural widths may differ. The scroll is kept.
  $effect(() => {
    void [table, open, locale, partial];
    untrack(() => refit());
  });
</script>

<!-- `estimated`: the figure rests on at least one estimated operation (italic and colour, never colour alone: the exact amount in the title says so, assistive technology reads "estimated"). `budget`: it includes the remainder of a Budget: italic like an estimate, plus the Budget icon and a double rule on the left of the cell (`data-budget`), and "includes budget remaining" for assistive technology. Its link lists all the operations of the figure, the estimated ones included. -->
{#snippet cell(minor: number, to: string | null = null, estimated = false, budget = false, name = "")}
  {@const marked = estimated || budget}
  {@const title = budget ? m.summary_budget_title({ amount: exact(minor) }) : estimated ? m.summary_estimated_title({ amount: exact(minor) }) : exact(minor)}
  {#snippet notes()}{#if estimated}<span class="sr-only">{m.amount_estimated_sr()}</span>{/if}{#if budget}<span class="sr-only">{m.amount_budget_sr()}</span>{/if}{/snippet}
  {#if minor === 0}
    <span class="sum-dash" class:sum-est={marked} aria-label={estimated ? `${m.summary_empty_cell()}${m.amount_estimated_sr()}` : m.summary_empty_cell()}>–</span>
  {:else if to}
    <!-- A cell with a Budget remaining stays a link to the list; its name says what it is: "<row>, <month>: <amount>, includes a Budget remaining". -->
    <a class="sum-link" class:sum-est={marked} href={to} {title} aria-label={budget && name ? m.summary_budget_cell({ name, amount: exact(minor) }) : undefined}>{#if budget}<BudgetMark />{/if}{show(minor)}{@render notes()}</a>
  {:else}
    <span class:sum-est={marked} {title}>{#if budget}<BudgetMark />{/if}{show(minor)}{@render notes()}</span>
  {/if}
{/snippet}

<!-- `link` gives the address of a month cell (its index) or of the Total column ("total"); null: not a link (Balance). The Average is never one. -->
{#snippet dot(swatch: string | null)}
  {#if swatch}<span class="dot" style:background-color={swatchColor(swatch)} aria-hidden="true"></span>{/if}
{/snippet}

{#snippet cells(line: Line, link: ((at: number | "total") => string) | null, label = "")}
  {#each line.cells as value, i (months[i])}
    <td class="sum-num" data-negative={value < 0 ? "" : undefined} data-month={monthState(months[i], today)} data-flow-on={flowMonth === months[i] ? "" : undefined} data-estimated={line.marks[i] ? "" : undefined} data-budget={line.budgets[i] ? "" : undefined}>{@render cell(value, link ? link(i) : null, line.marks[i], line.budgets[i], label ? `${label}, ${monthLong(months[i])}` : "")}</td>
  {/each}
  <td class="sum-num sum-total" data-negative={line.total < 0 ? "" : undefined} data-estimated={line.estimated ? "" : undefined} data-budget={line.budget ? "" : undefined}>{@render cell(line.total, link ? link("total") : null, line.estimated, line.budget, label ? `${label}, ${m.summary_total()}` : "")}</td>
  <td class="sum-num sum-avg" data-negative={line.total < 0 ? "" : undefined} data-estimated={line.estimated ? "" : undefined} data-budget={line.budget ? "" : undefined}>{#if line.total === 0}<span class="sum-dash" class:sum-est={line.estimated || line.budget} aria-label={m.summary_empty_cell()}>–</span>{:else}{@const mean = averageMinor(line.total, months.length)}<span class:sum-est={line.estimated || line.budget} title={line.budget ? m.summary_budget_title({ amount: exact(mean) }) : line.estimated ? m.summary_estimated_title({ amount: exact(mean) }) : exact(mean)}>{#if line.budget}<BudgetMark />{/if}{show(mean)}{#if line.estimated}<span class="sr-only">{m.amount_estimated_sr()}</span>{/if}{#if line.budget}<span class="sr-only">{m.amount_budget_sr()}</span>{/if}</span>{/if}</td>
{/snippet}

<section aria-labelledby="summary-title" data-section="summary" class="panel" bind:this={section}>
  <div class="home-sechead">
    <h2 id="summary-title" class="label">{m.summary_title()}</h2>
    <span class="home-count">{cur}</span>
  </div>
  <div class="sum-pickers">
    <div class="field-small">
      <span class="label" id="summary-period-label">{m.summary_period_label()}</span>
      <SelectMenu id="summary-period" labelledBy="summary-period-label" label={m.summary_period_label()} value={periodValue} options={periodOptions} onchange={choosePeriod} />
    </div>
    {#if facets.currencies.length > 1}
      <div class="field-small">
        <span class="label" id="summary-currency-label">{m.summary_currency_label()}</span>
        <SelectMenu id="summary-currency" labelledBy="summary-currency-label" label={m.summary_currency_label()} value={cur} options={currencyOptions}
          onchange={(v) => onnav(chooseCurrency(nav, v, facets.currencies))} />
      </div>
    {/if}
  </div>
  {#if table !== null && table !== "error" && months.length > 0 && chartAccounts.length > 0}
    <SummaryChartTabs {chart} onchoose={chooseChart}>
      {#snippet balance()}
        <SummaryBalance {workspaceId} range={span} currency={chartCurrency} selection={nav.accounts} accounts={chartAccounts} {today} {refreshKey} ontoggle={(id) => onnav(toggleSummaryAccount(nav, id, offered))} onsolo={(id) => onnav(soloSummaryAccount(nav, id, offered))} />
        {#if partial.size > 0 && horizon}
          <p class="mt-2 text-xs text-ink-muted" data-note="balance-horizon">{m.summary_horizon_note({ date: formatDayShort(horizon, locale) })}</p>
        {/if}
      {/snippet}
      {#snippet flow()}
        {#if flowData}
          <SummaryFlow {workspaceId} data={{ ...flowData, accounts: accounts ?? [] }} {months} month={flowMonth} currency={chartCurrency} accounts={chartAccounts} selection={nav.accounts} onmonth={chooseFlowMonth} ontoggle={(id) => onnav(toggleSummaryAccount(nav, id, offered))} onsolo={(id) => onnav(soloSummaryAccount(nav, id, offered))} />
        {/if}
      {/snippet}
    </SummaryChartTabs>
  {/if}
  <p class="home-help">{m.summary_help()}</p>
  {#if hasEstimated}
    <p class="mt-2 text-xs text-ink-muted" data-note="estimated-legend"><span class="estimated-legend-sample">{m.estimated_legend_sample()}</span>{m.estimated_legend_text()}</p>
  {/if}
  {#if hasBudget}
    <p class="mt-2 text-xs text-ink-muted" data-note="budget-legend"><span class="estimated-legend-sample budget-legend-sample"><BudgetMark /></span>{m.summary_budget_legend_text()}</p>
  {/if}
  {#if table === null}
    <p class="text-ink-muted" role="status">{m.summary_loading()}</p>
  {:else if table === "error"}
    <p role="alert" class="alert alert-danger">{m.summary_error()}</p>
  {:else if table.isEmpty}
    <p class="op-none" data-empty="summary">{m.summary_empty()}</p>
  {:else}
    <div class="sum-frame">
    <div class="sum-scroll" data-summary-table bind:this={scroller}>
      <table class="sum-table">
        <caption class="sr-only">{m.summary_title()} {months[0]} – {months[months.length - 1]}, {cur}</caption>
        <thead>
          <tr>
            <th scope="col" class="sum-name">{m.summary_category_label()}</th>
            {#each months as month, i (month)}
              {@const state = monthState(month, today)}
              <th scope="col" class="sum-num" data-col={month} data-month={state} data-flow-on={flowMonth === month ? "" : undefined} aria-current={state === "current" ? "date" : undefined} title={monthLong(month)}>
                <span class="sum-headline">
                  <a class="sum-link sum-link-head" href={href({ month })}>{headLabel(month, i)}</a>
                  <button type="button" class="sum-flow-icon" data-flow-icon={month} aria-label={m.summary_flow_icon({ month: monthLong(month) })} title={m.summary_flow_icon_title()} onclick={() => showInFlow(month)}>
                    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><path d="M2 4h4c4 0 4 6 8 6h4M2 16h4c4 0 4-6 8-6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><rect x="1" y="2" width="2.4" height="4" fill="currentColor" /><rect x="1" y="14" width="2.4" height="4" fill="currentColor" /><rect x="16.6" y="7.5" width="2.4" height="5" fill="currentColor" /></svg>
                  </button>
                </span>
                {#if state !== "past"}<span class="sum-tag">{state === "current" ? m.summary_current() : m.summary_future()}</span>{/if}
                {#if partial.has(month)}<span class="sum-tag sum-partial" data-beyond-horizon>{m.summary_horizon_tag()}</span>{/if}
              </th>
            {/each}
            <th scope="col" class="sum-num sum-total">{m.summary_total()}</th>
            <th scope="col" class="sum-num sum-avg">{m.summary_average()}</th>
          </tr>
        </thead>
        {#each table.sections as section (section.direction)}
          <tbody data-direction={section.direction}>
            <tr class="sum-sechead">
              <th scope="row" class="sum-name">{section.direction === "in" ? m.summary_income() : m.summary_expenses()}</th>
              <td colspan={months.length}></td>
              <td class="sum-total"></td>
              <td class="sum-avg"></td>
            </tr>
            {#each section.rows as row (key(section.direction, row))}
              {@const k = key(section.direction, row)}
              <tr data-row={k}>
                <th scope="row" class="sum-name">
                  {#if row.subrows.length > 0}
                    <button type="button" class="sum-cell sum-toggle" aria-expanded={!!open[k]} aria-label={open[k] ? m.summary_collapse({ name: nameOf(row, false) }) : m.summary_expand({ name: nameOf(row, false) })} onclick={() => toggle(k)}>
                      <span class="sum-mark" aria-hidden="true">{@render dot(row.swatch)}<span class="disclosure" data-open={open[k] ? "" : undefined}></span></span>
                      <span class="sum-label" title={nameOf(row, false)}>{nameOf(row, false)}</span>
                    </button>
                  {:else}
                    <div class="sum-cell">
                      <span class="sum-mark" aria-hidden="true">{@render dot(row.swatch)}</span>
                      <span class="sum-label" title={nameOf(row, false)}>{nameOf(row, false)}</span>
                    </div>
                  {/if}
                </th>
                {@render cells(row, rowLink(row, section.direction), nameOf(row, false))}
              </tr>
              {#if open[k]}
                {#each row.subrows as sub (sub.id ?? "none")}
                  <tr class="sum-sub" data-row={`${k}/${sub.id}`}>
                    <th scope="row" class="sum-name">
                      <div class="sum-cell">
                        <span class="sum-mark" aria-hidden="true">{@render dot(sub.swatch)}</span>
                        <span class="sum-label" title={nameOf(sub, true)}>{nameOf(sub, true)}</span>
                      </div>
                    </th>
                    {@render cells(sub, rowLink(sub, section.direction, row), nameOf(sub, true))}
                  </tr>
                {/each}
              {/if}
            {/each}
            <tr class="sum-subtotal" data-total={section.direction}>
              <th scope="row" class="sum-name">{m.summary_total()} {section.direction === "in" ? m.summary_income() : m.summary_expenses()}</th>
              {@render cells(section.totals, sectionLink(section.direction), `${m.summary_total()} ${section.direction === "in" ? m.summary_income() : m.summary_expenses()}`)}
            </tr>
          </tbody>
        {/each}
        {#if table.transfers}
          <tbody data-direction="transfer">
            <tr class="sum-sechead">
              <th scope="row" class="sum-name">{m.summary_transfers()}</th>
              <td colspan={months.length}></td>
              <td class="sum-total"></td>
              <td class="sum-avg"></td>
            </tr>
            {#each table.transfers.rows as row (row.accountId)}
              <tr data-row={`transfer:${row.accountId}`}>
                <th scope="row" class="sum-name">
                  <div class="sum-cell">
                    <span class="sum-mark" aria-hidden="true"></span>
                    <span class="sum-label" title={transferName(row)}>{transferName(row)}</span>
                  </div>
                </th>
                {@render cells(row, transferLink)}
              </tr>
            {/each}
            <tr class="sum-subtotal" data-total="transfer">
              <th scope="row" class="sum-name">{m.summary_total()} {m.summary_transfers()}</th>
              {@render cells(table.transfers.totals, transferLink)}
            </tr>
          </tbody>
        {/if}
        <tfoot>
          <tr class="sum-balance" data-total="balance">
            <th scope="row" class="sum-name">{m.summary_balance()}</th>
            {@render cells(table.balance, null)}
          </tr>
        </tfoot>
      </table>
    </div>
    {#if horizon !== null && partial.size > 0}
      <p class="sum-horizon" data-note="horizon">{m.summary_horizon_note({ date: formatDayShort(horizon, locale) })}</p>
    {/if}
    </div>
  {/if}
</section>
