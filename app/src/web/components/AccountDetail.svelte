<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { fetchOperations } from "../lib/api";
  import type { AccountWithBalances } from "../lib/accounts";
  import { validateAccountName } from "../lib/account-form";
  import { onDataChanged } from "../lib/app-events";
  import { accountPath } from "../lib/routes";
  import { swatchColor } from "../lib/workspace-menu";
  import AmountInput from "./AmountInput.svelte";
  import CurrencyPicker from "./CurrencyPicker.svelte";
  import NameForm from "./NameForm.svelte";
  import SwatchPicker from "./SwatchPicker.svelte";

  /** The right pane: the selected account. Each callback answers null, or the message key of an error (the colour and the currency report it themselves). */
  let { account, workspaceId, siblings, onrename, onrecolor, oncurrency, onbalance, onremove }: {
    account: AccountWithBalances;
    workspaceId: string;
    /** The other accounts, for the uniqueness of the name. */
    siblings: { id: string; name: string }[];
    onrename: (name: string) => Promise<string | null>;
    onrecolor: (color: string) => void;
    oncurrency: (currency: string) => void;
    onbalance: (openingBalance: number) => Promise<string | null>;
    onremove: (opener: HTMLElement) => void;
  } = $props();

  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();
  const short = (name: string) => (name.length > 30 ? `${name.slice(0, 29)}…` : name);

  /** How many transactions the account has: undefined while asked, null when the answer failed (the server then still refuses a change). */
  let operations = $state<number | null | undefined>(undefined);
  const locked = $derived(operations === undefined || (operations ?? 0) > 0);

  const count = () =>
    fetchOperations(workspaceId, `accountId=${encodeURIComponent(account.id)}&page=1&pageSize=1`).then((section) => (operations = section ? section.total : null));

  onMount(() => {
    void count();
    // A transaction added to the account locks its currency.
    return onDataChanged(() => void count());
  });

  // The pane is remounted for each account (`{#key}`): the opening balance is read once.
  let balance = $state<number | null>(untrack(() => account.openingBalance));
  let balanceError = $state<string | null>(null);
  let showEmpty = $state(false);
  let saving = $state(false);

  async function saveBalance(event: SubmitEvent) {
    event.preventDefault();
    if (saving) return;
    balanceError = null;
    showEmpty = balance === null;
    if (balance === null) return document.getElementById("account-balance")?.focus();
    saving = true;
    try {
      balanceError = await onbalance(balance);
    } catch {
      balanceError = "error_generic";
    } finally {
      saving = false;
    }
  }
</script>

<div class="detail">
  <header class="head">
    <span class="swatch" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
    <h2 class="name">{account.name}</h2>
    <div class="meta">
      <span class="cur">{account.currency}</span>
      <a class="link" href={accountPath(workspaceId, account.id)}>{m.account_see_operations()}</a>
    </div>
  </header>

  <section class="section" aria-labelledby="account-name-title">
    <h3 id="account-name-title" class="label">{m.account_section_name()}</h3>
    <NameForm id="account-name" label={m.account_name_field_label()} submit={m.account_save_submit()} value={account.name} {siblings} ownId={account.id}
      validate={validateAccountName} fallbackError="error_generic" onsubmit={onrename} />
  </section>

  <section class="section">
    <SwatchPicker name="account-color" legend={m.category_section_color()} value={account.color} onchoose={onrecolor} />
  </section>

  <section class="section">
    {#if locked}
      <h3 class="label">{m.account_currency_label()}</h3>
      <p class="locked-value" data-testid="account-currency-locked">{account.currency}</p>
      {#if (operations ?? 0) > 0}<p class="note" role="note">{m.account_currency_locked_note()}</p>{/if}
    {:else}
      <CurrencyPicker id="account-currency" label={m.account_currency_label()} value={account.currency} onchoose={(code) => code !== account.currency && oncurrency(code)} />
    {/if}
  </section>

  <section class="section">
    <form class="balance" onsubmit={saveBalance} novalidate>
      <AmountInput id="account-balance" label={m.account_opening_balance_label()} bind:value={balance} currency={account.currency} {showEmpty} />
      {#if balanceError}<p class="error" role="alert">{text(balanceError)}</p>{/if}
      <button type="submit" class="btn btn-primary" disabled={saving}>{m.account_save_submit()}</button>
    </form>
  </section>

  <section class="section danger">
    <button type="button" class="btn btn-danger" onclick={(e) => onremove(e.currentTarget)}>{m.account_delete_button({ name: short(account.name) })}</button>
  </section>
</div>

<style>
  .detail { min-width: 0; }
  .head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); padding-bottom: var(--space-4); }
  .swatch { flex: none; width: 1.25rem; height: 1.25rem; border-radius: var(--radius); }
  .name { flex: 1 1 8rem; min-width: 0; margin: 0; font-size: var(--text-2xl); overflow-wrap: anywhere; }
  .meta { display: contents; }
  .cur { font-family: var(--font-mono); font-size: var(--text-xs); color: var(--ink-muted); }
  .link { font-size: var(--text-sm); color: var(--ink); text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }
  .link:hover { background: var(--bg-active); }
  .link:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .section { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-5) 0; border-top: 1px solid var(--line-strong); }
  .danger { align-items: flex-start; }
  .locked-value { margin: 0; font-family: var(--font-mono); font-size: var(--text-sm); }
  .note { margin: 0; font-size: var(--text-sm); color: var(--ink-muted); }
  .balance { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; max-width: 28rem; }
  .balance .btn { align-self: flex-start; }
  .error { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  @media (max-width: 47.5rem) {
    .name { flex-basis: calc(100% - 1.25rem - var(--space-3)); }
    .meta { display: flex; flex: 1 0 100%; align-items: center; gap: var(--space-3); }
  }
</style>
