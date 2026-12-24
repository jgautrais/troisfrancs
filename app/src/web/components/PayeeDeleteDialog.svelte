<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";
  import { deleteBody, type PayeeNode } from "../lib/payee-manage";

  /**
   * The confirmation of a payee deletion: it announces how many operations lose their payee, and that those without
   * description keep the name. No name to retype. "Cancel" has the focus. `onconfirm` runs the deletion; the page closes the dialog.
   * A payee that a recurrence needs cannot be deleted: the refusal replaces the announcement, and only "Close" is left.
   */
  let { payee, onconfirm, onclose }: {
    payee: PayeeNode;
    onconfirm: () => Promise<string | null>;
    onclose: () => void;
  } = $props();

  const text = (key: string, params?: Record<string, number | string>) =>
    (m as unknown as Record<string, (p?: Record<string, number | string>) => string>)[key](params);

  let dialog: HTMLDialogElement;
  let dismiss: HTMLButtonElement;
  let busy = $state(false);
  let error = $state<string | null>(null);
  const parts = $derived(deleteBody(payee.operationCount, payee.unlabelledCount));
  const refused = $derived(error === "payee_error_schedule");

  onMount(() => dialog.showModal());

  async function confirm() {
    if (busy) return;
    busy = true;
    try {
      error = await onconfirm();
    } catch {
      error = "payee_error_generic";
    } finally {
      busy = false;
    }
    // The confirm button goes away: the focus moves to the one that remains.
    if (refused) dismiss.focus();
  }
</script>

<dialog bind:this={dialog} class="dialog confirm" aria-labelledby="payee-delete-title" aria-describedby={refused ? "payee-delete-error" : "payee-delete-body"} {onclose}>
  <h2 id="payee-delete-title" class="text-xl title">{m.payee_delete_title({ name: payee.name })}</h2>
  {#if !refused}
    <p id="payee-delete-body" class="mt-4 body">{#each parts as part, i (part.key)}{i > 0 ? " " : ""}{text(part.key, { ...part.params, name: payee.name })}{/each}</p>
  {/if}
  {#if error}<p id="payee-delete-error" role="alert" class="alert alert-danger mt-4">{text(error)}</p>{/if}
  <div class="mt-6 flex flex-wrap justify-end gap-3">
    <!-- svelte-ignore a11y_autofocus -- the safe default of a destructive dialog -->
    <button bind:this={dismiss} type="button" class="btn btn-secondary" autofocus onclick={() => dialog.close()}>{refused ? m.payee_delete_close() : m.payee_delete_cancel()}</button>
    {#if !refused}
      <button type="button" class="btn btn-danger" disabled={busy} onclick={confirm}>{m.payee_delete_confirm()}</button>
    {/if}
  </div>
</dialog>

<style>
  .confirm { width: min(30rem, calc(100vw - 1rem)); }
  .title, .body { margin: 0; overflow-wrap: anywhere; }
  .body { margin-top: var(--space-4); }
</style>
