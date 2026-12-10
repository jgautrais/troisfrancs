<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { m } from "../paraglide/messages";
  import { confirmationAmountValid } from "../lib/estimated-pointing";
  import AmountInput from "./AmountInput.svelte";

  /**
   * The step that pointing an estimated operation or transfer opens (DESIGN.md, "Pointing an estimated operation"): the
   * amount, prefilled with the estimate and focused, to correct or keep before the pointing confirms it. `onconfirm`
   * gets the amount typed and answers null when the pointing was saved (the dialog closes), else the message to show.
   * Cancel, Escape and the close button leave the item as it was; the focus returns to the pointing box.
   */
  let { description, amount, currency, unsigned = false, onconfirm, onclose }: {
    /** What the item is called: its description or payee, or the sentence of a transfer. */
    description: string;
    /** Signed minor units for an operation, absolute for a transfer. */
    amount: number;
    currency: string;
    /** A transfer has no sign. */
    unsigned?: boolean;
    onconfirm: (amount: number) => Promise<string | null>;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let value = $state<number | null>(untrack(() => amount));
  let busy = $state(false);
  let showEmpty = $state(false);
  let refused = $state(false);
  let failure = $state<string | null>(null);

  onMount(() => {
    dialog.showModal();
    document.getElementById("confirm-amount")?.focus();
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    failure = null;
    if (!confirmationAmountValid(value)) {
      showEmpty = value === null;
      refused = value === 0;
      document.getElementById("confirm-amount")?.focus();
      return;
    }
    refused = false;
    busy = true;
    let message: string | null;
    try {
      message = await onconfirm(value);
    } catch {
      message = m.error_generic();
    } finally {
      busy = false;
    }
    if (message === null) dialog.close();
    else failure = message;
  }

  function onbackdrop(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} class="dialog dialog-sheet" aria-labelledby="confirm-amount-title" data-testid="confirm-amount" {onclose} onclick={onbackdrop}>
  <form class="flex flex-col gap-4" onsubmit={submit} novalidate>
    <div class="flex items-start justify-between gap-3">
      <h2 id="confirm-amount-title" class="m-0 text-xl">{m.estimated_confirm_title()}</h2>
      <button type="button" class="sheet-close" aria-label={m.operation_close()} onclick={() => dialog.close()}>×</button>
    </div>
    <p class="m-0 font-semibold text-ink [overflow-wrap:anywhere]">{description}</p>
    <p class="m-0 text-sm text-ink-muted">{m.estimated_confirm_help()}</p>
    <AmountInput id="confirm-amount" label={m.operation_field_amount()} bind:value {currency} {unsigned} {showEmpty} />
    {#if refused}<p class="m-0 text-sm text-danger" role="alert">{m.operation_error_amount()}</p>{/if}
    <p class="m-0 text-sm text-ink-muted">{m.estimated_confirm_hint()}</p>
    {#if failure}<p class="alert alert-danger" role="alert">{failure}</p>{/if}
    <div class="flex flex-wrap justify-end gap-3">
      <button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>{m.account_cancel()}</button>
      <button type="submit" class="btn btn-primary" disabled={busy}>{m.estimated_confirm_submit()}</button>
    </div>
  </form>
</dialog>
