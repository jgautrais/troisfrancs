<script lang="ts">
  import type { Snippet } from "svelte";
  import { m } from "../paraglide/messages";

  /**
   * The tabs "Balance | Flow" of the chart area of the Summary. The choice is `chart`, owned by the page's address; `onchoose` asks to
   * change it. Left and Right (Home and End too) move to the other tab and select it. Each panel is rendered by the caller.
   */
  let { chart, onchoose, balance, flow }: { chart: "balance" | "flow"; onchoose: (chart: "balance" | "flow") => void; balance: Snippet; flow: Snippet } = $props();

  const uid = $props.id();
  const tabs = $derived([
    { id: "balance" as const, label: m.summary_tab_balance() },
    { id: "flow" as const, label: m.summary_tab_flow() },
  ]);

  function key(e: KeyboardEvent) {
    const at = tabs.findIndex((t) => t.id === chart);
    const to = e.key === "ArrowRight" ? (at + 1) % tabs.length : e.key === "ArrowLeft" ? (at + tabs.length - 1) % tabs.length : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onchoose(tabs[to]!.id);
    (e.currentTarget as HTMLElement).parentElement?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  }
</script>

<div class="sct" role="tablist" aria-label={m.summary_chart_tabs()}>
  {#each tabs as tab (tab.id)}
    <button type="button" role="tab" id="{uid}-{tab.id}-tab" class="sct-tab" data-chart-tab={tab.id} aria-selected={chart === tab.id} aria-controls="{uid}-{tab.id}" tabindex={chart === tab.id ? 0 : -1} onclick={() => onchoose(tab.id)} onkeydown={key}>{tab.label}</button>
  {/each}
</div>
<!-- The Balance panel stays mounted when hidden: coming back to it asks for nothing. The Flow panel is drawn only while shown (it measures its width). -->
<div role="tabpanel" id="{uid}-balance" aria-labelledby="{uid}-balance-tab" hidden={chart !== "balance"} data-chart-panel="balance">{@render balance()}</div>
{#if chart === "flow"}
  <div role="tabpanel" id="{uid}-flow" aria-labelledby="{uid}-flow-tab" data-chart-panel="flow">{@render flow()}</div>
{/if}

<style>
  .sct { display: flex; gap: var(--space-4); margin-top: var(--space-4); border-bottom: 1px solid var(--line-strong); }
  .sct-tab { min-height: 44px; min-width: 44px; padding: 0 var(--space-2); margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--ink-muted); font: inherit; cursor: pointer; }
  .sct-tab[aria-selected="true"] { color: var(--ink); border-bottom-color: var(--ink); }
  .sct-tab:hover { color: var(--ink); }
  .sct-tab:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
</style>
