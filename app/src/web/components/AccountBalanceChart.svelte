<script lang="ts">
  import { m } from "../paraglide/messages";
  import { workspaceCall } from "../lib/api";
  import { latestOnly } from "../lib/latest";
  import { chartDays, chartView, shiftYear } from "../lib/account-chart";
  import type { Account } from "../lib/accounts";
  import { balanceSeriesPath, chartAccount, type AccountSeries } from "../lib/summary-balance";
  import { accountPeriodMonths, periodBounds, type AccountPeriod } from "../lib/summary-nav";
  import BalanceChart from "./BalanceChart.svelte";

  /**
   * The Balance chart of one Account: one line in its Swatch, with its own period selector (2 months, 12 months or a year; the address
   * keeps it, the page owns it). `refreshKey` changes whenever an operation is saved, edited or deleted: the series is read again.
   */
  let { workspaceId, account, today, period, refreshKey = 0, onperiod }: {
    workspaceId: string;
    account: Pick<Account, "id" | "name" | "color" | "currency">;
    today: string;
    period: AccountPeriod;
    refreshKey?: number;
    onperiod: (period: AccountPeriod) => void;
  } = $props();

  const bounds = $derived(periodBounds(accountPeriodMonths(period, today)));
  const currentYear = $derived(Number(today.slice(0, 4)));
  const year = $derived(typeof period === "number" ? period : null);
  const next = latestOnly();
  let answer = $state<{ key: string; series: AccountSeries | undefined } | "error" | null>(null);
  const key = $derived(`${account.id}|${bounds.from}|${bounds.to}`);

  $effect(() => {
    const asked = key;
    const { from, to } = bounds;
    void refreshKey;
    const isLatest = next();
    workspaceCall(balanceSeriesPath(workspaceId, { from, to }, today, { accountIds: [account.id] }), "GET").then((out) => {
      if (!isLatest()) return;
      answer = out.ok ? { key: asked, series: (out.body.series as AccountSeries[]).find((s) => s.accountId === account.id) } : "error";
    });
  });

  const ready = $derived(answer !== null && answer !== "error" && answer.key === key ? answer : null);
  const days = $derived(chartDays(bounds.from, bounds.to));
  const line = $derived(ready ? chartAccount(account, ready.series, days.length) : null);
  const previous = $derived(year === null ? null : shiftYear(year, -1));
  const following = $derived(year === null ? null : shiftYear(year, 1));
</script>

<div class="acb" data-section="balance-chart">
  <div class="acb-bar" role="group" aria-label={m.account_period_label()}>
    <button type="button" class="btn btn-secondary acb-btn" data-period="2m" aria-pressed={period === "short"} onclick={() => onperiod("short")}>{m.account_period_short()}</button>
    <button type="button" class="btn btn-secondary acb-btn" data-period="12m" aria-pressed={period === "rolling"} onclick={() => onperiod("rolling")}>{m.account_period_rolling()}</button>
    <button type="button" class="btn btn-secondary acb-btn" data-period="year" aria-pressed={year !== null} onclick={() => onperiod(currentYear)}>{m.account_period_year()}</button>
    {#if year !== null}
      <span class="acb-years" role="group" aria-label={m.account_year_label()}>
        <button type="button" class="btn btn-secondary acb-step" aria-label={m.account_year_previous()} disabled={previous === null} onclick={() => previous !== null && onperiod(previous)}>‹</button>
        <output class="acb-year" aria-live="polite">{year}</output>
        <button type="button" class="btn btn-secondary acb-step" aria-label={m.account_year_next()} disabled={following === null} onclick={() => following !== null && onperiod(following)}>›</button>
      </span>
    {/if}
  </div>
  {#if answer === "error"}
    <p role="alert" class="alert alert-danger">{m.account_chart_error()}</p>
  {:else if !line}
    <p class="text-ink-muted" role="status">{m.account_chart_loading()}</p>
  {:else}
    <BalanceChart title={m.account_chart_title()} {days} accounts={[line]} {today} currency={account.currency} view={chartView(period)} height={200} legend="none" singleLine="account" />
  {/if}
</div>

<style>
  .acb { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
  .acb-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
  .acb-btn { min-height: 2.75rem; }
  .acb-btn[aria-pressed="true"] { background: var(--bg-active); border-color: var(--ink); font-weight: var(--weight-semibold); }
  .acb-years { display: flex; align-items: center; gap: var(--space-1); }
  .acb-step { min-width: 2.75rem; min-height: 2.75rem; padding: 0; }
  .acb-year { min-width: 3.5rem; text-align: center; font: var(--weight-semibold) var(--text-base) var(--font-mono); }
</style>
