<script lang="ts">
  import { untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { workspaceCall } from "../lib/api";
  import { latestOnly } from "../lib/latest";
  import { balanceSeriesPath, chartData, type BalanceSeriesAnswer } from "../lib/summary-balance";
  import type { Account } from "../lib/accounts";
  import type { BalanceAccount } from "../lib/balance-chart";
  import BalanceChart from "./BalanceChart.svelte";

  /**
   * The Balance chart of the Summary: the Balance over the period of the table, of every Account of the Currency. One request per
   * change of period, Currency or `refreshKey` (hiding an Account asks for nothing); the chart on screen stays until the next answer
   * arrives. `accounts`: the Accounts of the displayed Currency. Its legend is the Summary's Account filter: the Accounts hidden are
   * those outside `selection`, and a click goes up through `ontoggle` (a long press through `onsolo`).
   */
  let { workspaceId, range, currency, selection, accounts, today, refreshKey = 0, ontoggle, onsolo }: {
    workspaceId: string;
    range: { from: string; to: string };
    currency: string;
    /** Ids of the Accounts selected in the Summary (empty: every Account of the Currency). */
    selection: readonly string[];
    accounts: readonly Pick<Account, "id" | "name" | "color" | "currency">[];
    today: string;
    refreshKey?: number;
    /** An Account of the legend was clicked. */
    ontoggle: (id: string) => void;
    /** "Show only this one" asked in the legend. */
    onsolo: (id: string) => void;
  } = $props();

  let shown = $state<{ days: string[]; accounts: BalanceAccount[]; currency: string } | "error" | null>(null);
  const next = latestOnly();
  const hidden = $derived<ReadonlySet<string>>(selection.length === 0 ? new Set() : new Set(accounts.filter((a) => !selection.includes(a.id)).map((a) => a.id)));
  const shownCount = $derived(accounts.filter((a) => !hidden.has(a.id)).length);

  const path = $derived(balanceSeriesPath(workspaceId, range, today, { currency }));
  const listKey = $derived(accounts.map((a) => `${a.id}|${a.name}|${a.color}`).join("\n"));

  $effect(() => {
    const asked = path;
    void listKey;
    const list = untrack(() => accounts);
    const cur = untrack(() => currency);
    void refreshKey;
    const isLatest = next();
    workspaceCall(asked, "GET")
      .then((out) => (out.ok ? (out.body as BalanceSeriesAnswer) : null))
      .catch(() => null)
      .then((answer) => {
        if (!isLatest()) return;
        if (!answer) return void (shown = "error");
        const data = chartData(answer, list);
        shown = data ? { ...data, currency: cur } : null;
      });
  });
</script>

{#if shown === "error"}
  <p role="alert" class="alert alert-danger">{m.summary_balance_error()}</p>
{:else if shown}
  <div class="sum-balance" data-summary-balance>
    <BalanceChart title={m.summary_balance_title()} days={shown.days} accounts={shown.accounts} {today} currency={shown.currency} view="long" height={260} singleLine="total" {hidden} {ontoggle} {onsolo} />
    {#if shownCount === 1}
      <p class="mt-2 text-xs text-ink-muted" data-note="balance-single">{m.summary_balance_single()}</p>
    {/if}
  </div>
{/if}

<style>
  .sum-balance {
    margin-block: var(--space-4);
    min-width: 0;
  }
</style>
