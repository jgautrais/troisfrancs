<script lang="ts">
  import { m } from "../paraglide/messages";
  import { workspaceCall } from "../lib/api";
  import { latestOnly } from "../lib/latest";
  import { balanceSeriesPath, chartData, type BalanceSeriesAnswer } from "../lib/summary-balance";
  import type { Account } from "../lib/accounts";
  import type { BalanceAccount } from "../lib/balance-chart";
  import BalanceChart from "./BalanceChart.svelte";

  /**
   * The Balance chart of the Summary: the Balance over the period of the table, for the Currency and Accounts of the table (every
   * Account of the Currency without a selection). One request per change of period, Currency, selection or `refreshKey`; the chart
   * on screen stays until the next answer arrives. `accounts`: the Accounts of the displayed Currency. The legend is the chart's own:
   * it starts over when the Currency or the selection changes.
   */
  let { workspaceId, range, currency, selection, accounts, today, refreshKey = 0 }: {
    workspaceId: string;
    range: { from: string; to: string };
    currency: string;
    /** Ids of the Accounts selected in the Summary (empty: every Account of the Currency). */
    selection: readonly string[];
    accounts: readonly Pick<Account, "id" | "name" | "color" | "currency">[];
    today: string;
    refreshKey?: number;
  } = $props();

  let shown = $state<{ days: string[]; accounts: BalanceAccount[]; currency: string } | "error" | null>(null);
  const next = latestOnly();

  $effect(() => {
    const path = balanceSeriesPath(workspaceId, range, today, { currency, accountIds: selection });
    const list = accounts;
    const cur = currency;
    void refreshKey;
    const isLatest = next();
    workspaceCall(path, "GET")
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
    <BalanceChart title={m.summary_balance_title()} days={shown.days} accounts={shown.accounts} {today} currency={shown.currency} view="long" height={260} legend="toggle" singleLine="total" />
    {#if shown.accounts.length === 1}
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
