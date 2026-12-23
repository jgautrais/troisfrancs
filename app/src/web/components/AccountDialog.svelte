<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { createAccount, fetchAccountList, type AccountList } from "../lib/api";
  import { accountErrorKey, accountPayload, newAccountFields, validateAccountForm } from "../lib/account-form";
  import AmountInput from "./AmountInput.svelte";
  import CurrencyPicker from "./CurrencyPicker.svelte";
  import SwatchPicker from "./SwatchPicker.svelte";

  /**
   * Creates an account (name, colour, currency, opening balance), in a modal dialog that is a bottom sheet on a phone. It is the
   * way to the first account, from the empty home page or from a request to add a transaction; later accounts are managed on the accounts page. `onsaved` is called
   * after the creation, `onclose` when the dialog goes away.
   */
  let { workspaceId, note, onsaved, onclose }: {
    workspaceId: string;
    /** Why the dialog is there, when something else was asked for. */
    note?: string;
    onsaved: () => void;
    onclose: () => void;
  } = $props();

  const text = (key: string, params?: Record<string, string>) =>
    (m as unknown as Record<string, (p?: Record<string, string>) => string>)[key](params);

  let dialog: HTMLDialogElement;
  let list = $state<AccountList | null>(null);
  let loadFailed = $state(false);

  let name = $state("");
  let color = $state("blue");
  let currency = $state("EUR");
  let openingBalance = $state<number | null>(0);
  let error = $state<string | null>(null);
  let busy = $state(false);

  const nameInvalid = $derived(["account_error_empty", "account_error_too_long", "account_error_taken", "account_error_name_invalid"].includes(error ?? ""));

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
        const defaults = newAccountFields("", result.accounts, result.lastCurrency);
        color = defaults.color;
        currency = defaults.currency;
      });
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!list || busy) return;
    const fields = { name, color, currency, openingBalance };
    error = validateAccountForm(fields, list.accounts);
    if (error) {
      if (error === "account_error_balance_empty") document.getElementById("account-balance")?.focus();
      return;
    }
    busy = true;
    let out: Awaited<ReturnType<typeof createAccount>>;
    try {
      out = await createAccount(workspaceId, accountPayload(fields));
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
</script>

<dialog bind:this={dialog} class="dialog dialog-sheet" aria-labelledby="account-dialog-title" {onclose}>
  <form class="flex flex-col gap-5" onsubmit={save} novalidate>
    <h2 id="account-dialog-title" class="text-xl">{m.account_dialog_create_title()}</h2>
    {#if note}<p class="m-0 text-ink-muted">{note}</p>{/if}
    {#if loadFailed}
      <p role="alert" class="alert alert-danger">{m.accounts_error()}</p>
    {:else if !list}
      <p class="text-ink-muted" role="status">{m.account_dialog_loading()}</p>
    {:else}
      <label class="label flex flex-col gap-2">{m.account_name_label()}
        <input name="name" class="input" bind:value={name} aria-invalid={nameInvalid ? "true" : undefined} autocomplete="off" />
      </label>
      <SwatchPicker name="account-color" legend={m.category_section_color()} value={color} onchoose={(key) => (color = key)} />
      <CurrencyPicker id="account-currency" label={m.account_currency_label()} value={currency} onchoose={(code) => (currency = code)} />
      <AmountInput id="account-balance" label={m.account_opening_balance_label()} bind:value={openingBalance} {currency} showEmpty={error === "account_error_balance_empty"} />
    {/if}
    {#if error && error !== "account_error_balance_empty"}<p role="alert" class="alert alert-danger">{text(error)}</p>{/if}
    <div class="flex flex-wrap gap-3">
      <button type="submit" class="btn btn-primary" disabled={!list || busy}>{m.account_create_submit()}</button>
      <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
    </div>
  </form>
</dialog>
