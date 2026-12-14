<script lang="ts">
  import { onMount } from "svelte";
  import { m } from "../paraglide/messages";

  /**
   * The confirmation of the deletion of a Budget (DESIGN.md, "Deleting"): the history goes for good, and turning the Budget off keeps it.
   * "Cancel" has the focus. `ondeactivate` and `onconfirm` return null on success, else the message key of the error; the page closes the dialog.
   * `inactive`: the Budget is already off, so "Turn off" is not offered.
   */
  let { name, inactive, ondeactivate, onconfirm, onclose }: {
    name: string;
    inactive: boolean;
    ondeactivate: () => Promise<string | null>;
    onconfirm: () => Promise<string | null>;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let busy = $state(false);
  let error = $state<string | null>(null);

  onMount(() => dialog.showModal());

  const text = (key: string) => (m as unknown as Record<string, () => string>)[key]();

  async function run(action: () => Promise<string | null>) {
    if (busy) return;
    busy = true;
    try {
      error = await action();
    } catch {
      error = "budget_error_generic";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="dialog confirm" aria-labelledby="budget-delete-title" aria-describedby="budget-delete-body" {onclose}>
  <h2 id="budget-delete-title" class="text-xl">{m.budget_delete_title({ name })}</h2>
  <p id="budget-delete-body" class="alert alert-danger mt-4">{m.budget_delete_warning()}</p>
  {#if error}<p role="alert" class="alert alert-danger mt-4">{text(error)}</p>{/if}
  <div class="mt-6 flex flex-wrap justify-end gap-3">
    <!-- svelte-ignore a11y_autofocus -- the safe default of a destructive dialog -->
    <button type="button" class="btn btn-secondary" autofocus onclick={() => dialog.close()}>{m.account_cancel()}</button>
    {#if !inactive}<button type="button" class="btn btn-secondary" data-act="deactivate" disabled={busy} onclick={() => run(ondeactivate)}>{m.budget_deactivate()}</button>{/if}
    <button type="button" class="btn btn-danger-solid" data-act="confirm-delete" disabled={busy} onclick={() => run(onconfirm)}>{m.budget_delete()}</button>
  </div>
</dialog>

<style>
  .confirm { width: min(30rem, calc(100vw - 2rem)); }
</style>
