<script lang="ts">
  import { m } from "../paraglide/messages";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { flowMonthSteps } from "../lib/summary-nav";
  import { FLOW_DESKTOP_QUERY, flowHasNothing, flowInputOf, type SummaryData } from "../lib/summary-flow";
  import { swatchColor } from "../lib/workspace-menu";
  import FlowChart from "./FlowChart.svelte";
  import FlowDrill from "./FlowDrill.svelte";

  /**
   * The Money flow chart of the Summary (tab "Flux"): the legend of Accounts (the Summary's Account filter), the month selector, then the
   * chart of the figures the table already holds (`data`, no request of its own): the desktop form from 760px, the drill-down under it,
   * or the empty message when there is nothing to draw. `month` (null: the whole period) is the address's; `onmonth` asks to change it.
   */
  let { workspaceId, data, months, month, currency, accounts, selection, onmonth, ontoggle }: {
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
  } = $props();

  const locale = $derived(currentLocale.value);
  const monthLong = (value: string) => new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}-01T00:00:00Z`));
  const input = $derived(flowInputOf(workspaceId, data, { months, month, currency, selected: selection }));
  const nothing = $derived(flowHasNothing(input));
  const steps = $derived(flowMonthSteps(month, months));
  const periodText = $derived(month ? monthLong(month) : `${monthLong(months[0]!)} – ${monthLong(months[months.length - 1]!)}`);
  const shown = $derived(selection.length === 0 ? accounts.map((a) => a.id) : accounts.filter((a) => selection.includes(a.id)).map((a) => a.id));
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
</script>

<div class="sf" data-summary-flow>
  {#if accounts.length > 0}
    <ul class="sf-legend" aria-label={m.flow_accounts_legend()}>
      {#each accounts as a (a.id)}
        {@const off = !shown.includes(a.id)}
        <li>
          <button type="button" class="sf-toggle" class:sf-off={off} aria-pressed={!off} aria-disabled={!off && shown.length <= 1 ? "true" : undefined} onclick={() => toggle(a.id)}>
            <span class="sf-mark" class:sf-hollow={off} style:--c={swatchColor(a.color)} aria-hidden="true"></span>
            <span>{a.name}</span>
          </button>
        </li>
      {/each}
    </ul>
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
  .sf-legend { display: flex; flex-wrap: wrap; gap: 0 var(--space-3); margin: 0 0 var(--space-2) calc(-1 * var(--space-2)); padding: 0; list-style: none; font-size: var(--text-sm); color: var(--ink-body); }
  .sf-toggle { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); min-height: 28px; max-width: 100%; padding: 0 var(--space-2); border: 0; border-radius: var(--radius); background: transparent; color: var(--ink-body); font: inherit; cursor: pointer; }
  .sf-toggle > span:last-child { overflow-wrap: anywhere; text-align: left; }
  .sf-toggle:hover { background: var(--bg-active); color: var(--ink); }
  .sf-toggle:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 1px; }
  .sf-toggle[aria-disabled="true"] { cursor: not-allowed; }
  .sf-off { color: var(--ink-muted); }
  .sf-off > span:last-child { text-decoration: line-through; }
  .sf-mark { flex: none; width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid var(--c); background: var(--c); }
  .sf-hollow { background: transparent; }
  @media (pointer: coarse) {
    .sf-toggle::after { content: ""; position: absolute; inset: -8px 0; }
    .sf-legend { gap: var(--space-2) var(--space-3); }
  }
  .sf-month { display: flex; align-items: stretch; width: fit-content; max-width: 100%; margin-bottom: var(--space-3); border: 1px solid var(--ink); border-radius: var(--radius); }
  .sf-step { width: 44px; min-height: 44px; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: var(--text-lg); cursor: pointer; }
  .sf-step:disabled { color: var(--ink-muted); cursor: not-allowed; }
  .sf-step:hover:not(:disabled) { background: var(--bg-active); }
  .sf-select { box-sizing: border-box; width: 12rem; max-width: 55vw; min-height: 44px; min-width: 0; padding: 0 var(--space-2); border: 0; border-inline: 1px solid var(--ink); background: var(--bg-card); color: var(--ink); font: inherit; }
  .sf-step:focus-visible, .sf-select:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
</style>
