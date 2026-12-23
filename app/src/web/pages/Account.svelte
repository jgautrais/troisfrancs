<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import SelectMenu from "../components/SelectMenu.svelte";
  import { fetchAccountList, type AccountList, type WorkspaceSummary } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import { DEFAULT_PROJECTION, PROJECTIONS, projectedIsApproximate, projectionDate, projectionStart, type Projection } from "../lib/account-balances";
  import { formatDayShort } from "../lib/day-format";
  import { latestOnly } from "../lib/latest";
  import { onDataChanged } from "../lib/app-events";
  import { localToday } from "../lib/today";
  import { currentLocale } from "../lib/current-locale.svelte";
  import { swatchColor } from "../lib/workspace-menu";
  import Amount from "../components/Amount.svelte";
  import AddOperationButton from "../components/AddOperationButton.svelte";
  import OperationsList from "../components/OperationsList.svelte";
  import AccountBalanceChart from "../components/AccountBalanceChart.svelte";
  import { parseAccountPeriod, type AccountPeriod } from "../lib/summary-nav";
  import { withPeriod } from "../lib/account-chart";
  import AccountNotFound from "./AccountNotFound.svelte";

  /** `oncount` tells the header menu how many categories there are (also after one is created from the selector), so it never counts them again. */
  let { workspace, accountId, addButton = true, oncount, onpayees = () => {} }: { workspace: WorkspaceSummary; accountId: string; addButton?: boolean; oncount: (count: number) => void; onpayees?: (count: number) => void } = $props();

  const today = localToday();

  /** The period of the chart lives in the address (`?period=`), apart from the projection and the filters of the list. */
  let period = $state<AccountPeriod>(parseAccountPeriod(location.search));
  function goPeriod(next: AccountPeriod) {
    period = next;
    history.pushState(null, "", location.pathname + withPeriod(location.search, next));
  }

  let projection = $state<Projection>(DEFAULT_PROJECTION);
  /** The table below holds a view other than the default one (the list tells us). */
  let listModified = $state(false);
  let balancesVersion = $state(0);
  let accounts = $state<AccountList | "error" | null>(null);
  let operations = $state<{ reset: () => void }>();
  const nextBalances = latestOnly();

  const account = $derived<AccountWithBalances | undefined>(accounts && accounts !== "error" ? accounts.accounts.find((a) => a.id === accountId) : undefined);
  const accountList = $derived(accounts && accounts !== "error" ? accounts.accounts : []);
  const until = $derived(projectionDate(projection, today));
  const from = $derived(projectionStart(projection, today));
  const displayModified = $derived(projection !== DEFAULT_PROJECTION || listModified);

  /** Puts the display back to its default: the projection selector and the table (filters, sort, search, end date). */
  function reset() {
    projection = DEFAULT_PROJECTION;
    operations?.reset();
  }

  $effect(() => {
    const id = workspace.id;
    const to = until;
    const start = from;
    void balancesVersion;
    const isLatest = nextBalances();
    fetchAccountList(id, today, to, start)
      .catch(() => null)
      .then((result) => {
        if (isLatest()) accounts = result ?? "error";
      });
  });

  // The balances and the chart; the list reads itself again.
  onMount(() => onDataChanged(() => balancesVersion++));

  const locale = $derived(currentLocale.value);
</script>

<svelte:window onpopstate={() => (period = parseAccountPeriod(location.search))} />

{#if accounts && accounts !== "error" && !account}
  <AccountNotFound workspaceId={workspace.id} />
{:else}
  <section class="flex flex-col gap-5" data-workspace={workspace.id} data-account={account?.name}>
    {#if accounts === "error"}
      <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
    {:else if !account}
      <p class="text-ink-muted" role="status">{m.accounts_loading()}</p>
    {:else}
      <div class="flex flex-wrap items-center gap-3">
        <span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
        <h1 class="m-0 min-w-0 text-2xl">{account.name}</h1>
        <span class="font-mono text-xs tracking-[0.1em] text-ink-muted">{account.currency}</span>
        <AddOperationButton floating={addButton} />
      </div>

      <div class="panel flex flex-col gap-5">
      <dl class="ticker" aria-label={m.account_balances_label()}>
        <div data-balance="balance">
          <dt class="label">{m.account_balance()}</dt>
          <dd><Amount value={account.balance} currency={account.currency} size="large" kind="balance" /></dd>
        </div>
        <div data-balance="cleared">
          <dt class="label">{m.account_cleared_balance()}</dt>
          <dd><Amount value={account.clearedBalance} currency={account.currency} size="large" kind="balance" /></dd>
        </div>
        <div data-balance="projected">
          <dt class="label" id="projection-label">{m.account_projected_balance()}</dt>
          <dd>
            {#if account.projectedBalance !== null}<Amount value={account.projectedBalance} currency={account.currency} size="large" kind="balance" approximate={projectedIsApproximate(account)} />{/if}
            <SelectMenu id="projection" compact labelledBy="projection-label" label={m.account_projected_balance()} value={projection} onchange={(v) => (projection = v as Projection)}
              options={PROJECTIONS.map((p) => ({ value: p, label: p === "month" ? m.projection_month() : m.projection_year() }))} />
            <span class="font-mono text-xs text-ink-muted">{formatDayShort(until, locale)}</span>
          </dd>
        </div>
        {#if account.periodNet != null}
          <div data-balance="net">
            <dt class="label">{m.account_net()}</dt>
            <dd>
              <Amount value={account.periodNet} currency={account.currency} size="large" />
              <span class="font-mono text-xs text-ink-muted">{formatDayShort(from, locale)} – {formatDayShort(until, locale)}</span>
            </dd>
          </div>
        {/if}
      </dl>
      {#if projectedIsApproximate(account)}<p class="m-0 -mt-3 text-xs text-ink-muted" data-note="approximate-balance">{m.estimated_balance_note()}</p>{/if}

      <AccountBalanceChart workspaceId={workspace.id} {account} {today} {period} refreshKey={balancesVersion} onperiod={goPeriod} />

      <OperationsList bind:this={operations} bind:modified={listModified} {workspace} accounts={accountList} {accountId} displayReset={{ visible: displayModified, onreset: reset }} {oncount} {onpayees} onchanged={() => balancesVersion++} />
      </div>
    {/if}
  </section>
{/if}
