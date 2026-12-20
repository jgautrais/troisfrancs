<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import type { AccountWithBalances } from "../lib/accounts";
  import { accountConfirmationMatches } from "../lib/account-form";

  /**
   * The permanent deletion of an account: its transfers become plain transactions on the other account and the upcoming
   * occurrences of its recurring transfers go with it; the name is retyped to confirm. `onconfirm` runs the deletion and
   * answers null, or the message key of an error; the page closes the dialog.
   */
  let { account, onconfirm, onclose }: {
    account: AccountWithBalances;
    onconfirm: (typed: string) => Promise<string | null>;
    onclose: () => void;
  } = $props();

  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();

  let dialog: HTMLDialogElement;
  let typed = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);
  const transferCount = $derived(account.transferCount ?? 0);
  const upcomingTransfers = $derived(account.upcomingTransferCount ?? 0);
  const canDelete = $derived(accountConfirmationMatches(typed, account.name));

  onMount(() => dialog.showModal());

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canDelete || busy) return;
    busy = true;
    try {
      error = await onconfirm(typed);
    } catch {
      error = "error_generic";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="dialog dialog-sheet" aria-labelledby="account-delete-title" {onclose}>
  <form class="flex flex-col gap-4" onsubmit={submit}>
    <h2 id="account-delete-title" class="text-xl title">{m.account_delete_title({ name: account.name })}</h2>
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
</dialog>

<style>
  .title { overflow-wrap: anywhere; }
</style>
