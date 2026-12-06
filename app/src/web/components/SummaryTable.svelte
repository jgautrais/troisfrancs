<script lang="ts">
  import { m } from "../paraglide/messages";
  import { fetchSummary } from "../lib/summary-api";
  import { fetchCategories } from "../lib/categories-api";
  import { latestOnly } from "../lib/latest";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { currencyDigits, formatAmount } from "../../shared/money";
  import {
    averageMinor,
    buildSummary,
    defaultWindow,
    formatUnits,
    monthState,
    monthsOfYear,
    toUnits,
    type Line,
    type SummaryRowView,
    type SummaryTable,
  } from "../lib/summary-table";

  /**
   * The Summary: months by category over the current calendar year, in one currency. Read-only.
   * `refreshKey` changes when the operations were modified elsewhere on the page.
   */
  let { workspaceId, currency, today, refreshKey = 0 }: { workspaceId: string; currency: string; today: string; refreshKey?: number } = $props();

  const year = $derived(Number(today.slice(0, 4)));
  const months = $derived(monthsOfYear(year));
  const locale = $derived(currentLocale.value);
  const digits = $derived(currencyDigits(currency));

  let table = $state<SummaryTable | "error" | null>(null);
  /** Expanded categories, "<section>:<id>". Never persisted, never in the URL. */
  let open = $state<Record<string, boolean>>({});
  const next = latestOnly();

  $effect(() => {
    const id = workspaceId;
    const cur = currency;
    const list = months;
    void refreshKey;
    const isLatest = next();
    Promise.all([fetchSummary(id, `${list[0]}-01`, `${list[11]}-31`, cur), fetchCategories(id)])
      .catch(() => [null, null] as const)
      .then(([rows, tree]) => {
        if (!isLatest()) return;
        if (!rows || !tree) {
          table = "error";
          return;
        }
        try {
          table = buildSummary(rows, tree.categories, list);
        } catch {
          // A total out of the safe integer range: no figure rather than a wrong one.
          table = "error";
        }
      });
  });

  const monthName = (month: string) =>
    new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const monthLong = (month: string) =>
    new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));

  const show = (minor: number) => formatUnits(toUnits(minor, digits), currency, locale);
  const exact = (minor: number) => formatAmount(minor, locale, currency);
  const nameOf = (row: SummaryRowView, sub: boolean) =>
    row.kind === "none" ? (sub ? m.summary_none_subcategory() : m.summary_none_category()) : row.name;
  const key = (direction: string, row: SummaryRowView) => `${direction}:${row.id}`;
  const toggle = (k: string) => (open = { ...open, [k]: !open[k] });

  /** On a phone the container opens on the default window of three months (the Total stays pinned); desktop shows it all. */
  let scroller = $state<HTMLElement>();
  const windowStart = $derived(defaultWindow(months, today));
  $effect(() => {
    const box = scroller;
    const first = box?.querySelector<HTMLElement>(`th[data-col="${months[windowStart]}"]`);
    const name = box?.querySelector<HTMLElement>("thead th.sum-name");
    if (!box || !first || !name) return;
    // Placed once the layout is known (the container's width comes from container queries), then when its width changes.
    let lastWidth = -1;
    const place = () => {
      if (box.clientWidth === lastWidth) return;
      lastWidth = box.clientWidth;
      const phone = matchMedia("(max-width: 760px)").matches;
      box.scrollLeft = phone ? first.getBoundingClientRect().left - name.getBoundingClientRect().right + box.scrollLeft : 0;
    };
    const watch = new ResizeObserver(place);
    watch.observe(box);
    return () => watch.disconnect();
  });
</script>

{#snippet cell(minor: number)}
  {#if minor === 0}
    <span class="sum-dash" aria-label={m.summary_empty_cell()}>–</span>
  {:else}
    <span title={exact(minor)}>{show(minor)}</span>
  {/if}
{/snippet}

{#snippet cells(line: Line)}
  {#each line.cells as value, i (months[i])}
    <td class="sum-num" data-month={monthState(months[i], today)}>{@render cell(value)}</td>
  {/each}
  <td class="sum-num sum-total">{@render cell(line.total)}</td>
  <td class="sum-num sum-avg">{#if line.total === 0}<span class="sum-dash" aria-label={m.summary_empty_cell()}>–</span>{:else}<span title={exact(averageMinor(line.total, months.length))}>{show(averageMinor(line.total, months.length))}</span>{/if}</td>
{/snippet}

<section aria-labelledby="summary-title" data-section="summary">
  <div class="home-sechead">
    <h2 id="summary-title" class="label">{m.summary_title()}</h2>
    <span class="home-count">{currency}</span>
  </div>
  <p class="home-help">{m.summary_help({ year, currency })}</p>
  {#if table === null}
    <p class="text-ink-muted" role="status">{m.summary_loading()}</p>
  {:else if table === "error"}
    <p role="alert" class="alert alert-danger">{m.summary_error()}</p>
  {:else if table.isEmpty}
    <p class="op-none" data-empty="summary">{m.summary_empty()}</p>
  {:else}
    <div class="sum-scroll" data-summary-table bind:this={scroller}>
      <table class="sum-table">
        <caption class="sr-only">{m.summary_title()} {year}, {currency}</caption>
        <thead>
          <tr>
            <th scope="col" class="sum-name">{m.summary_category_label()}</th>
            {#each months as month (month)}
              {@const state = monthState(month, today)}
              <th scope="col" class="sum-num" data-col={month} data-month={state} aria-current={state === "current" ? "date" : undefined} title={monthLong(month)}>
                {monthName(month)}
                {#if state !== "past"}<span class="sum-tag">{state === "current" ? m.summary_current() : m.summary_future()}</span>{/if}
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
              <td colspan={months.length + 2}></td>
            </tr>
            {#each section.rows as row (key(section.direction, row))}
              {@const k = key(section.direction, row)}
              <tr data-row={k}>
                <th scope="row" class="sum-name">
                  {#if row.subrows.length > 0}
                    <button type="button" class="sum-chevron" aria-expanded={!!open[k]} aria-label={open[k] ? m.summary_collapse({ name: nameOf(row, false) }) : m.summary_expand({ name: nameOf(row, false) })} onclick={() => toggle(k)}>{open[k] ? "▾" : "▸"}</button>
                  {/if}
                  <span class="sum-label" class:sum-indent={row.subrows.length === 0} title={nameOf(row, false)}>{nameOf(row, false)}</span>
                </th>
                {@render cells(row)}
              </tr>
              {#if open[k]}
                {#each row.subrows as sub (sub.id ?? "none")}
                  <tr class="sum-sub" data-row={`${k}/${sub.id}`}>
                    <th scope="row" class="sum-name"><span class="sum-label sum-indent sum-sub-label">{nameOf(sub, true)}</span></th>
                    {@render cells(sub)}
                  </tr>
                {/each}
              {/if}
            {/each}
            <tr class="sum-subtotal" data-total={section.direction}>
              <th scope="row" class="sum-name">{m.summary_total()} {section.direction === "in" ? m.summary_income() : m.summary_expenses()}</th>
              {@render cells(section.totals)}
            </tr>
          </tbody>
        {/each}
        <tfoot>
          <tr class="sum-balance" data-total="balance">
            <th scope="row" class="sum-name">{m.summary_balance()}</th>
            {@render cells(table.balance)}
          </tr>
        </tfoot>
      </table>
    </div>
  {/if}
</section>
