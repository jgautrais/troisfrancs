<script lang="ts">
  import { onMount, tick } from "svelte";
  import { m } from "../paraglide/messages";
  import { deleteAccount, fetchAccountList, createAccount, updateAccount, type AccountList, type WorkspaceSummary } from "../lib/api";
  import { sortAccounts, type AccountWithBalances } from "../lib/accounts";
  import { ACCOUNTS_MAX, accountErrorKey, accountLimitReached, accountPayload, newAccountFields, validateAccountName } from "../lib/account-form";
  import { SELECTION_KEYS, parseSelectionParam, resolveSelection, selectionAfterDelete, selectionSearchParam } from "../lib/master-detail";
  import { accountsPath } from "../lib/routes";
  import { plainToast, type ToastData } from "../lib/toast";
  import { onDataChanged, wrote } from "../lib/app-events";
  import { latestOnly } from "../lib/latest";
  import { swatchColor } from "../lib/workspace-menu";
  import AccountDeleteDialog from "../components/AccountDeleteDialog.svelte";
  import AccountDetail from "../components/AccountDetail.svelte";
  import Amount from "../components/Amount.svelte";
  import MasterDetail from "../components/MasterDetail.svelte";
  import NameForm from "../components/NameForm.svelte";
  import Toast from "../components/Toast.svelte";
  import EmptyMark from "../components/EmptyMark.svelte";

  /** `oncount` tells the header menu how many accounts there are, so it never counts them again. */
  let { workspace, oncount }: { workspace: WorkspaceSummary; oncount: (count: number) => void } = $props();

  const id = $derived(workspace.id);
  const text = (key: string, params?: Record<string, string | number>) =>
    (m as unknown as Record<string, (p?: Record<string, string | number>) => string>)[key](params);
  const isNarrow = () => matchMedia("(max-width: 47.5rem)").matches;
  const KEY = SELECTION_KEYS.accounts;

  let loaded = $state<AccountList | null>(null);
  let failed = $state(false);
  /** The account of the address (`?a=`); on a wide screen the first one stands in when there is none. */
  let param = $state<string | null>(parseSelectionParam(location.search, KEY));
  let toast = $state<ToastData | null>(null);
  let confirming = $state<{ account: AccountWithBalances; opener: HTMLElement } | null>(null);

  const accounts = $derived(loaded ? sortAccounts(loaded.accounts) : []);
  const chosen = $derived(accounts.find((a) => a.id === param) ?? null);
  const shown = $derived(chosen ?? accounts[0] ?? null);
  const full = $derived(accountLimitReached(accounts));
  const pane = $derived(chosen ? "detail" : "list");

  $effect(() => {
    if (loaded) oncount(loaded.accounts.length);
  });

  async function load() {
    failed = false;
    const result = await fetchAccountList(id);
    if (!result) {
      failed = true;
      return;
    }
    loaded = result;
    // An address naming an account that is gone drops it; a wide screen starts on the first one.
    param = resolveSelection(result.accounts, param, isNarrow());
    history.replaceState(null, "", accountsPath(id) + selectionSearchParam(KEY, param));
  }

  /** Reads the list again after a change (balances move with the opening balance), keeping the selection. */
  const nextRefresh = latestOnly();
  async function refresh() {
    const isLatest = nextRefresh();
    const result = await fetchAccountList(id);
    if (result && isLatest()) loaded = result;
  }

  onMount(() => {
    load();
    return onDataChanged(() => void (loaded ? refresh() : load()));
  });

  function select(next: string | null, replace = false) {
    param = next;
    history[replace ? "replaceState" : "pushState"](null, "", accountsPath(id) + selectionSearchParam(KEY, next));
    if (isNarrow()) focusMain();
  }

  const onpopstate = () => (param = parseSelectionParam(location.search, KEY));

  async function focusMain() {
    await tick();
    document.querySelector<HTMLElement>("main")?.focus();
  }

  const say = (message: string) => (toast = plainToast(message));

  async function create(name: string) {
    if (!loaded) return null;
    const out = await createAccount(id, accountPayload(newAccountFields(name, loaded.accounts, loaded.lastCurrency)));
    if ("code" in out) return accountErrorKey(out.code);
    wrote();
    await refresh();
    // On a phone the list stays in view, ready for the next name.
    if (!isNarrow()) select(out.account.id);
    say(m.account_created({ name: out.account.name }));
    return null;
  }

  async function change(account: AccountWithBalances, changes: Parameters<typeof updateAccount>[2]): Promise<string | null> {
    const out = await updateAccount(id, account.id, changes);
    if ("code" in out) return accountErrorKey(out.code);
    wrote();
    await refresh();
    return null;
  }

  async function rename(account: AccountWithBalances, name: string) {
    const error = await change(account, { name });
    if (!error) say(m.account_renamed());
    return error;
  }

  async function recolor(account: AccountWithBalances, color: string) {
    if (color === account.color) return;
    const error = await change(account, { color });
    say(error ? text(error) : m.account_color_saved());
  }

  async function recurrency(account: AccountWithBalances, currency: string) {
    const error = await change(account, { currency });
    say(error ? text(error) : m.account_currency_saved());
  }

  async function rebalance(account: AccountWithBalances, openingBalance: number) {
    const error = await change(account, { openingBalance });
    if (!error) say(m.account_balance_saved());
    return error;
  }

  async function remove(typed: string): Promise<string | null> {
    if (!confirming || !loaded) return null;
    const { account } = confirming;
    const code = await deleteAccount(id, account.id, typed);
    if (code) return accountErrorKey(code);
    wrote();
    const next = selectionAfterDelete(accounts, account.id);
    loaded = { ...loaded, accounts: loaded.accounts.filter((a) => a.id !== account.id) };
    confirming = null;
    select(isNarrow() ? null : next, true);
    await focusMain();
    say(m.account_deleted({ name: account.name }));
    // Transfers of the account became plain transactions on the others: their balances may have moved.
    refresh();
    return null;
  }

  function closeConfirm() {
    const opener = confirming?.opener;
    confirming = null;
    // Cancelled: the focus returns to the button that opened the dialog.
    if (opener && document.contains(opener)) opener.focus();
  }
</script>

<svelte:window {onpopstate} />

<MasterDetail title={m.account_page_title()} counter={loaded ? { text: `${accounts.length}/${ACCOUNTS_MAX}`, label: m.account_counter_label({ count: accounts.length, max: ACCOUNTS_MAX }), full } : null}
  {pane} hasDetail={!!loaded && accounts.length > 0 && !!shown} backLabel={m.account_back()} onback={() => select(null)} busy={!loaded && !failed}>
  {#snippet list()}
    {#if failed}
      <div class="state">
        <p class="alert alert-danger" role="alert">{m.account_load_error()}</p>
        <button type="button" class="btn btn-secondary mt-3" onclick={load}>{m.account_retry()}</button>
      </div>
    {:else if !loaded}
      <p class="state muted" role="status">{m.account_loading()}</p>
    {:else}
      <div class="create">
        {#if full}
          <p class="note" role="status">{m.account_limit_note()}</p>
        {:else}
          <NameForm id="account-new" label={m.account_new_label()} placeholder={m.account_new_placeholder()} submit={m.account_add_submit()} siblings={accounts}
            validate={validateAccountName} fallbackError="error_generic" clear onsubmit={create} />
        {/if}
      </div>

      {#if accounts.length === 0}
        <div class="empty">
          <EmptyMark name="accounts" />
          <h2 class="empty-title">{m.account_empty_title()}</h2>
          <p class="muted">{m.account_empty_text()}</p>
        </div>
      {/if}

      <ul class="list" aria-label={m.account_list_label()}>
        {#each accounts as account (account.id)}
          <li>
            <button type="button" class="row" data-account={account.name} aria-current={chosen?.id === account.id ? "true" : undefined} onclick={() => select(account.id)}>
              <span class="dot" style:background-color={swatchColor(account.color)} aria-hidden="true"></span>
              <span class="row-main">
                <span class="row-name" title={account.name}>{account.name}</span>
                <span class="cur">{account.currency}</span>
              </span>
              <Amount value={account.balance} currency={account.currency} kind="balance" />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/snippet}

  {#snippet detail()}
    {@const account = shown!}
    {#key account.id}
      <AccountDetail {account} workspaceId={id} siblings={accounts.filter((a) => a.id !== account.id)}
        onrename={(name) => rename(account, name)} onrecolor={(color) => recolor(account, color)} oncurrency={(currency) => recurrency(account, currency)}
        onbalance={(value) => rebalance(account, value)} onremove={(opener) => (confirming = { account, opener })} />
    {/key}
  {/snippet}
</MasterDetail>

{#if confirming}
  {#key confirming.account.id}
    <AccountDeleteDialog account={confirming.account} onconfirm={remove} onclose={closeConfirm} />
  {/key}
{/if}

{#if toast}
  {#key toast.id}
    <Toast message={toast.message} duration={toast.duration} onclose={() => (toast = null)} />
  {/key}
{/if}

<style>
  .create { padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .note { margin: 0; font-size: var(--text-sm); color: var(--alert-danger); }
  .state { padding: var(--space-4); border-top: 1px solid var(--line-strong); }
  .muted { color: var(--ink-muted); }
  .list { margin: 0; padding: 0; list-style: none; }
  .row { display: flex; width: 100%; min-height: 3rem; align-items: center; gap: var(--space-3); padding: 0 var(--space-4) 0 calc(var(--space-4) - 3px); font: inherit; font-size: var(--text-sm); color: var(--ink); text-align: left; cursor: pointer; background: transparent; border: 0; border-left: 3px solid transparent; border-top: 1px solid var(--line); }
  .row:hover { background: var(--bg-active); }
  .row[aria-current="true"] { font-weight: var(--weight-semibold); background: var(--bg-active); border-left-color: var(--ink); }
  .row:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  .row-main { display: flex; flex: 1; min-width: 0; flex-direction: column; }
  .row-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cur { font-family: var(--font-mono); font-size: var(--text-xs); font-weight: var(--weight-regular); color: var(--ink-muted); }
  .empty { display: flex; flex-direction: column; align-items: center; gap: var(--space-2); padding: var(--space-6) var(--space-4); text-align: center; color: var(--ink-faint); }
  .empty-title { margin: 0; font-size: var(--text-lg); font-weight: var(--weight-medium); color: var(--ink); }
  .empty .muted { margin: 0; font-size: var(--text-sm); }
</style>
