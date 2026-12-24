<script lang="ts">
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { flowMonthSteps } from "../lib/summary-nav";
  import { FLOW_DESKTOP_QUERY, flowHasNothing, flowInputOf, type SummaryData } from "../lib/summary-flow";
  import AccountLegend from "./AccountLegend.svelte";
  import FlowChart from "./FlowChart.svelte";
  import FlowDrill from "./FlowDrill.svelte";

  /**
   * The Money flow chart of the Summary (tab "Flux"): the legend of Accounts (the Summary's Account filter), the month selector, then the
   * chart of the figures the table already holds (`data`, no request of its own): the desktop form from 760px, the drill-down under it,
   * or the empty message when there is nothing to draw. `month` (null: the whole period) is the address's; `onmonth` asks to change it.
   */
  let { workspaceId, data, months, month, currency, accounts, selection, onmonth, ontoggle, onsolo }: {
    workspaceId: string;
    data: SummaryData;
    /** The months of the table. */
    months: readonly string[];
    month: string | null;
    currency: string;
    /** The Accounts of the displayed Currency (the legend). */
    accounts: readonly { id: string; name: string; color: string }[];
    /** Ids of the Accounts selected in the Summary (empty: all). */
    selection: readonly string[];
    onmonth: (month: string | null) => void;
    ontoggle: (id: string) => void;
    onsolo: (id: string) => void;
  } = $props();

  const locale = $derived(currentLocale.value);
  const monthLong = (value: string) => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
  const input = $derived(flowInputOf(workspaceId, data, { months, month, currency, selected: selection }));
  const nothing = $derived(flowHasNothing(input));
  const steps = $derived(flowMonthSteps(month, months));
  const periodText = $derived(month ? monthLong(month) : `${monthLong(months[0]!)} – ${monthLong(months[months.length - 1]!)}`);
  const shown = $derived(selection.length === 0 ? accounts.map((a) => a.id) : accounts.filter((a) => selection.includes(a.id)).map((a) => a.id));
  const legendAccounts = $derived(accounts.map((a) => ({ id: a.id, name: a.name, swatch: a.color })));
  const hiddenAccounts = $derived<ReadonlySet<string>>(new Set(accounts.filter((a) => !shown.includes(a.id)).map((a) => a.id)));
  let live = $state("");

  let wide = $state(typeof matchMedia === "function" && matchMedia(FLOW_DESKTOP_QUERY).matches);
  $effect(() => {
    const query = matchMedia(FLOW_DESKTOP_QUERY);
    const sync = () => (wide = query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  });

  function toggle(id: string) {
    if (shown.includes(id) && shown.length <= 1) live = m.flow_account_last();
    else {
      live = "";
      ontoggle(id);
    }
  }
  function solo(id: string) {
    const name = accounts.find((a) => a.id === id)?.name;
    if (name === undefined) return;
    live = shown.length === 1 && shown[0] === id ? m.account_legend_all() : m.account_legend_solo({ name });
    onsolo(id);
  }
</script>

<div class="sf" data-summary-flow>
  {#if accounts.length > 0}
    <AccountLegend accounts={legendAccounts} hidden={hiddenAccounts} last={shown.length <= 1} label={m.flow_accounts_legend()} ontoggle={toggle} onsolo={solo} />
  {/if}
  <p class="sr-only" role="status" aria-live="polite">{live}</p>

  <div class="sf-month" role="group" aria-label={m.flow_month_group()}>
    <button type="button" class="sf-step" aria-label={m.flow_month_prev()} disabled={!steps.canPrevious} onclick={() => onmonth(steps.previous)}>‹</button>
    <select class="sf-select" data-flow-month aria-label={m.flow_month_select()} value={month ?? ""} onchange={(e) => onmonth(e.currentTarget.value || null)}>
      <option value="">{m.flow_month_all()}</option>
      {#each months as value (value)}<option {value}>{monthLong(value)}</option>{/each}
    </select>
    <button type="button" class="sf-step" aria-label={m.flow_month_next()} disabled={!steps.canNext} onclick={() => onmonth(steps.next)}>›</button>
  </div>

  {#if nothing}
    <p class="op-none" data-empty="flow">{m.summary_empty()}</p>
  {:else if wide}
    <FlowChart {input} period={periodText} />
  {:else}
    <FlowDrill {input} />
  {/if}
</div>

<style>
  .sf { margin-block: var(--space-4); min-width: 0; }
  .sf-month { display: flex; align-items: stretch; width: fit-content; max-width: 100%; margin-bottom: var(--space-3); border: 1px solid var(--ink); border-radius: var(--radius); }
  .sf-step { width: 44px; min-height: 44px; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-lg); cursor: pointer; }
  .sf-step:disabled { color: var(--ink-muted); cursor: not-allowed; }
  .sf-step:hover:not(:disabled) { background: var(--bg-active); }
  .sf-select { box-sizing: border-box; width: 12rem; max-width: 55vw; min-height: 44px; min-width: 0; padding: 0 var(--space-2); border: 0; border-inline: 1px solid var(--ink); background: var(--bg-card); color: var(--ink); font: inherit; }
  .sf-step:focus-visible, .sf-select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
</style>
