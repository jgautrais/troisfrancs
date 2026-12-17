<script lang="ts">
  import { m } from "../paraglide/messages";
  import { workspaceCall } from "../lib/api";
  import { latestOnly } from "../lib/latest";
  import { dashboardBalancePath, dashboardBlocks, type DashboardBlock } from "../lib/dashboard-balance";
  import type { Account } from "../lib/accounts";
  import type { BalanceSeriesAnswer } from "../lib/summary-balance";
  import Amount from "./Amount.svelte";
  import BalanceChart from "./BalanceChart.svelte";

  /**
   * The Balance chart at the top of the dashboard: the current month and the next, day by day, one block per Currency (never two
   * Currencies on one chart). It does not depend on the filters of the Summary. One request for all the Currencies, made again when
   * `today` or `refreshKey` changes; the blocks on screen stay until the next answer arrives. Nothing without an Account.
   */
  let { workspaceId, accounts, today, refreshKey = 0 }: {
    workspaceId: string;
    accounts: readonly Pick<Account, "id" | "name" | "color" | "currency">[];
    today: string;
    refreshKey?: number;
  } = $props();

  let shown = $state<DashboardBlock[] | "error">([]);
  const next = latestOnly();

  /** 160px on a phone (760px and under), 220px above. */
  let phone = $state(typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches);
  $effect(() => {
    const query = matchMedia("(max-width: 760px)");
    const update = () => (phone = query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });

  $effect(() => {
    const path = dashboardBalancePath(workspaceId, today);
    const list = accounts;
    const day = today;
    void refreshKey;
    const isLatest = next();
    workspaceCall(path, "GET")
      .then((out) => (out.ok ? (out.body as BalanceSeriesAnswer) : null))
      .catch(() => null)
      .then((answer) => {
        if (!isLatest()) return;
        shown = answer ? dashboardBlocks(answer, list, day) : "error";
      });
  });
</script>

{#if shown === "error"}
  <section class="panel" aria-labelledby="dash-balance-title" data-section="dashboard-balance">
    <h2 id="dash-balance-title" class="label mb-3">{m.dashboard_balance_title()}</h2>
    <p role="alert" class="alert alert-danger">{m.dashboard_balance_error()}</p>
  </section>
{:else if shown.length > 0}
  <section class="panel" aria-labelledby="dash-balance-title" data-section="dashboard-balance">
    <h2 id="dash-balance-title" class="label mb-3">{m.dashboard_balance_title()}</h2>
    {#each shown as block (block.currency)}
      <div class="dash-block" data-currency={block.currency}>
        <div class="dash-head">
          <span class="dash-cur">{block.currency}</span>
          <Amount value={block.total} currency={block.currency} size="large" />
          <span class="text-xs text-ink-muted">{m.dashboard_balance_today()}</span>
        </div>
        <BalanceChart title={m.dashboard_balance_chart({ currency: block.currency })} days={block.days} accounts={block.accounts} {today} currency={block.currency} view="short" height={phone ? 160 : 220} legend="static" singleLine="total" />
        {#if block.accounts.length === 1}
          <p class="mt-2 text-xs text-ink-muted" data-note="balance-single">{m.summary_balance_single()}</p>
        {/if}
      </div>
    {/each}
  </section>
{/if}

<style>
  .dash-block {
    min-width: 0;
  }
  .dash-block + .dash-block {
    margin-top: var(--space-5);
    padding-top: var(--space-5);
    border-top: 1px solid var(--line);
  }
  .dash-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-1) var(--space-3);
    margin-bottom: var(--space-3);
  }
  .dash-cur {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    letter-spacing: var(--tracking-label);
  }
  .dash-head :global(.amount-large) {
    font-size: var(--text-xl);
  }
  @media (max-width: 760px) {
    .dash-head :global(.amount-large) {
      font-size: var(--text-lg);
    }
  }
</style>
