<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { createAccount, deleteAccount, fetchAccountList, updateAccount, type AccountList } from "../lib/api";
  import type { Account } from "../lib/accounts";
  import {
    accountConfirmationMatches,
    accountErrorKey,
    accountPayload,
    defaultCurrency,
    firstUnusedAccountSwatch,
    validateAccountForm,
  } from "../lib/account-form";
  import AmountInput from "./AmountInput.svelte";
  import CurrencyPicker from "./CurrencyPicker.svelte";
  import SwatchPicker from "./SwatchPicker.svelte";

  /**
   * Creates (`account` absent), edits or deletes an account, in a modal dialog that is a bottom sheet on a
   * phone. `onsaved` is called after any change of the list, `onclose` when the dialog goes away.
   */
  let { workspaceId, account, onsaved, onclose }: {
    workspaceId: string;
    account?: Account;
    onsaved: () => void;
    onclose: () => void;
  } = $props();

  const text = (key: string, params?: Record<string, string>) =>
    (m as unknown as Record<string, (p?: Record<string, string>) => string>)[key](params);

  let dialog: HTMLDialogElement;
  let list = $state<AccountList | null>(null);
  let loadFailed = $state(false);

  // The dialog is remounted for each account (`{#key}` in App): the initial values are read once.
  const initial = untrack(() => account);
  let name = $state(initial?.name ?? "");
  let color = $state(initial?.color ?? "blue");
  let currency = $state(initial?.currency ?? "EUR");
  let openingBalance = $state<number | null>(initial ? initial.openingBalance : 0);
  let error = $state<string | null>(null);
  let busy = $state(false);

  /** `form` or the permanent deletion confirmation. */
  let view = $state<"form" | "delete">("form");
  let typed = $state("");
  /** Transfers the deletion turns into plain operations (the list was read when the dialog opened). */
  const transferCount = $derived(list?.accounts.find((a) => a.id === account?.id)?.transferCount ?? 0);
  const upcomingTransfers = $derived(list?.accounts.find((a) => a.id === account?.id)?.upcomingTransferCount ?? 0);
  const canDelete = $derived(!!account && accountConfirmationMatches(typed, account.name));
  const nameInvalid = $derived(["account_error_empty", "account_error_too_long", "account_error_taken", "account_error_name_invalid"].includes(error ?? ""));
  const currencyChanged = $derived(!!account && currency !== account.currency);

  onMount(() => {
    dialog.showModal();
    fetchAccountList(workspaceId)
      .catch(() => null)
      .then((result) => {
        if (!result) {
          loadFailed = true;
          return;
        }
        list = result;
        // Defaults of a new account depend on the others of the workspace.
        if (!account) {
          color = firstUnusedAccountSwatch(result.accounts);
          currency = defaultCurrency(result.lastCurrency);
        }
      });
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!list || busy) return;
    const fields = { name, color, currency, openingBalance };
    error = validateAccountForm(fields, list.accounts, account?.id);
    if (error) {
      if (error === "account_error_balance_empty") document.getElementById("account-balance")?.focus();
      return;
    }
    busy = true;
    const body = accountPayload(fields);
    let out: Awaited<ReturnType<typeof createAccount>>;
    try {
      out = account ? await updateAccount(workspaceId, account.id, body) : await createAccount(workspaceId, body);
    } catch {
      out = { code: "network" };
    } finally {
      busy = false;
    }
    if ("code" in out) {
      error = accountErrorKey(out.code);
      return;
    }
    onsaved();
    dialog.close();
  }

  async function confirmDelete(event: SubmitEvent) {
    event.preventDefault();
    if (!account || !canDelete || busy) return;
    busy = true;
    let code: string | null;
    try {
      code = await deleteAccount(workspaceId, account.id, typed);
    } catch {
      code = "network";
    } finally {
      busy = false;
    }
    if (code) {
      error = accountErrorKey(code);
      return;
    }
    onsaved();
    dialog.close();
  }

  function askDelete() {
    error = null;
    typed = "";
    view = "delete";
  }
</script>

<dialog bind:this={dialog} class="dialog dialog-sheet" aria-labelledby="account-dialog-title" {onclose}>
  {#if view === "delete" && account}
    <form class="flex flex-col gap-4" onsubmit={confirmDelete}>
      <h2 id="account-dialog-title" class="text-xl">{m.account_delete_title({ name: account.name })}</h2>
      <p class="alert alert-danger">{m.account_delete_warning()}</p>
      {#if upcomingTransfers > 0}
        <p class="text-sm" data-testid="account-delete-recurring">
          {upcomingTransfers === 1 ? m.account_delete_recurring_one() : m.account_delete_recurring_many({ count: upcomingTransfers })}
        </p>
      {/if}
      {#if transferCount > 0}
        <p class="text-sm" data-testid="account-delete-transfers">
          {transferCount === 1 ? m.account_delete_transfers_one({ name: account.name }) : m.account_delete_transfers_many({ count: transferCount, name: account.name })}
        </p>
      {/if}
      <label class="label flex flex-col gap-2"><span>{m.account_delete_confirm_label()} <span class="typed-name">{account.name}</span></span>
        <input name="confirm" class="input" bind:value={typed} autocomplete="off" />
      </label>
      {#if error}<p role="alert" class="alert alert-danger">{text(error)}</p>{/if}
      <div class="flex flex-wrap gap-3">
        <button type="submit" class="btn btn-primary" disabled={!canDelete || busy}>{m.account_delete_submit()}</button>
        <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
      </div>
    </form>
  {:else}
    <form class="flex flex-col gap-5" onsubmit={save} novalidate>
      <h2 id="account-dialog-title" class="text-xl">{account ? m.account_dialog_edit_title() : m.account_dialog_create_title()}</h2>
      {#if loadFailed}
        <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
      {:else if !list}
        <p class="text-ink-muted" role="status">{m.account_dialog_loading()}</p>
      {:else}
        <label class="label flex flex-col gap-2">{m.account_name_label()}
          <input name="name" class="input" bind:value={name} aria-invalid={nameInvalid ? "true" : undefined} autocomplete="off" />
        </label>
        <SwatchPicker name="account-color" legend={m.account_color_label()} value={color} onchoose={(key) => (color = key)} />
        <CurrencyPicker id="account-currency" label={m.account_currency_label()} value={currency} onchoose={(code) => (currency = code)} />
        {#if currencyChanged}<p class="m-0 text-sm text-ink-muted" role="note">{m.account_currency_change_note()}</p>{/if}
        <AmountInput id="account-balance" label={m.account_opening_balance_label()} bind:value={openingBalance} {currency} showEmpty={error === "account_error_balance_empty"} />
      {/if}
      {#if error && error !== "account_error_balance_empty"}<p role="alert" class="alert alert-danger">{text(error)}</p>{/if}
      <div class="flex flex-wrap gap-3">
        <button type="submit" class="btn btn-primary" disabled={!list || busy}>{account ? m.account_save_submit() : m.account_create_submit()}</button>
        <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
        {#if account}
          <button type="button" class="btn btn-secondary ml-auto" onclick={askDelete}>{m.account_delete()}</button>
        {/if}
      </div>
    </form>
  {/if}
</dialog>
